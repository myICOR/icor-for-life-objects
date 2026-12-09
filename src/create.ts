import { App, FuzzyMatch, FuzzySuggestModal, Modal, TFile, TFolder, normalizePath, setIcon } from 'obsidian';

import { typeVars } from './typed-links';
import { actionBar, badgeIn, button, inkRoot, objectsPicker } from './ui';
import { fileLook, pickRow } from './pickrow';
import { noteTitle } from './titles';
import type { SchemaStore } from './vaultschema';
import {
  addLink, bareNote, creatableTypes, typeGroups, dayKey, fillTemplate, tidyTop, madeInPath, noun, pathFromPattern, pruneForKind, safeName, withOriginal,
} from './core';

export interface Draft {
  type: string; title: string; values: Record<string, string>; links: Record<string, string[]>;
  /** the person's words it was made from (a line of the day), under Original Text when the note has that section */
  original?: string | null;
  /** properties of any kind a caller sets (api.createObject's `fields`), beside the dialog's `values` */
  fields?: Record<string, unknown>;
  /** text for the note's body (api.createObject): under Original Text when the note has that section, else at its end */
  body?: string | null;
}

/** What the New object dialog may carry beyond its type, title and links. */
export interface DialogExtra {
  /** values chosen already (a line about a person starts as an interaction) */
  values?: Record<string, string>;
  /** the dialog was closed without creating anything */
  cancelled?: () => void;
}

async function ensureFolder(app: App, path: string) {
  let at = '';
  for (const part of normalizePath(path).split('/')) {
    at = at ? `${at}/${part}` : part;
    const have = app.vault.getAbstractFileByPath(at);
    if (!have) await app.vault.createFolder(at);
    else if (!(have instanceof TFolder)) throw new Error(`${at} is a file, not a folder`);
  }
}

/** Creates one object: its template (or a bare note from the schema) in its folder, then the chosen values and links.
 *  A type made in a work folder first (`made_in`, the artifact; 2.0.3) is made there instead, in a folder of its own,
 *  `<made_in>/<YYYY-MM-DD> <Title>/<Title>.md`, with `entry` naming its page beside it, `<Title>.html`; only the
 *  person's AI files it into its type's folder later (file-artifact.py). */
export async function createObject(app: App, store: SchemaStore, templatesFolder: string, d: Draft): Promise<TFile> {
  const s = store.schema, spec = s.types[d.type];
  const home = store.folderOf(d.type);
  const now = new Date(), date = dayKey(now);
  const bench = madeInPath(spec, date, d.title);
  if (!spec || (!home && !bench)) throw new Error(`the schema has no folder for ${d.type}`);
  const name = safeName(d.title);
  if (!name) throw new Error('give it a title');

  // a type whose schema gives its file a pattern (a journal entry: YYYY/MM/YYYY-MM-DD_<slug>.md) is made after it; a
  // made-in type in its own work folder instead (its pattern, <Title>/<Title>.md, is where it is kept)
  const patterned = pathFromPattern(spec.path, date, d.title);
  const rel = (bench ? null : patterned) ?? `${name}.md`;
  const cut = rel.lastIndexOf('/');
  const folder = bench ? bench.folder : cut >= 0 ? `${home}/${rel.slice(0, cut)}` : (home ?? '');
  const file = bench ? bench.file : rel.slice(cut + 1);
  if (bench) {
    // one thing, one note (as new-entity.py): a work folder of that name today, or one kept already (10 Files/Artifacts/<Title>/)
    if (app.vault.getAbstractFileByPath(normalizePath(folder))) throw new Error(`${folder} already exists`);
    const kept = home ? normalizePath(`${home}/${name}`) : null;
    if (kept && app.vault.getAbstractFileByPath(kept)) throw new Error(`${name} already exists in ${home}`);
  }
  await ensureFolder(app, folder);
  let path = normalizePath(`${folder}/${file}`);
  if (app.vault.getAbstractFileByPath(path)) {
    // a dated note may have a brother of the same name that day; any other note is one of a kind
    if (!patterned || bench) throw new Error(`${name} already exists in ${folder}`);
    for (let n = 2; app.vault.getAbstractFileByPath(path); n++) path = normalizePath(`${folder}/${file.replace(/\.md$/, `-${n}.md`)}`);
  }

  let text: string | null = null;
  if (spec.template) {
    const t = app.vault.getAbstractFileByPath(normalizePath(`${templatesFolder}/${spec.template}`));
    if (t instanceof TFile) text = await app.vault.read(t);
  }
  text = text ? tidyTop(fillTemplate(text, { date, title: name }), name) : bareNote(s, d.type, date, name);
  if (d.type === 'note') text = pruneForKind(text, d.values.note_type ?? null);
  if (d.original) text = withOriginal(text, d.original);
  if (d.body?.trim()) {
    const head = text.trimEnd();
    // right under the properties when the note has no words yet (no blank first line), else after its words
    text = text.includes('## Original Text') ? withOriginal(text, d.body.trim()) : `${head}${/(^|\n)---$/.test(head) ? '\n' : '\n\n'}${d.body.trim()}\n`;
  }

  const created = await app.vault.create(path, text);
  await app.fileManager.processFrontMatter(created, (fm: Record<string, unknown>) => {
    for (const [k, v] of Object.entries(d.values)) if (v !== '') fm[k] = v;
    for (const [k, v] of Object.entries(d.fields ?? {})) if (v !== undefined) fm[k] = v;
    // its page beside it, as new-entity.py names it (the caller's entry wins: `<Title>.md` for a Markdown dashboard)
    if (bench && spec.fields.includes('entry') && (fm.entry === undefined || fm.entry === null || fm.entry === '')) fm.entry = `${name}.html`;
    for (const [k, names] of Object.entries(d.links)) {
      const many = spec.links[k]?.many ?? true;
      for (const n of names) fm[k] = addLink(fm[k], n, many);
    }
  });
  return created;
}

const NEW_TYPE = '\u0000new-type:';
const ACTION = '\u0000do:';
export type AskNewType = (name: string, done: (type: string) => void) => void;

/** A row in the type list that is not a type: something else a line can become (a Planner task), at a place in it. */
export interface PickAction { id: string; name: string; desc: string; icon: string; at: number; run: () => void; /** the type it makes, for its colour (a Planner task: output's pink) */ type?: string }

/** Pick a type: the ones a person makes, My Life first; the last row adds a type when none fits. */
export class TypePicker extends FuzzySuggestModal<string> {
  private picked = false;
  /** 1.18.0 (ICOR-77): the types made most lately, shown first as "Most used" with nothing typed, and left out of
   *  their groups below (no type twice) */
  mostUsed: string[] = [];
  /** `only`: the types to offer (api.chooseAndCreate's allowedTypes); `cancelled`: closed without a choice. */
  constructor(app: App, private store: SchemaStore, private chosen: (type: string) => void, placeholder = 'What do you want to create?', private newType?: AskNewType, private exclude: string[] = [], private actions: PickAction[] = [], private only: string[] | null = null, private cancelled?: () => void) {
    super(app);
    this.setPlaceholder(placeholder);
    objectsPicker(this);
  }
  /** What Enter does, in the key footer: 'create', 'make it'… */
  enterSays(what: string): this { objectsPicker(this, what); return this; }
  override selectSuggestion(value: FuzzyMatch<string>, evt: MouseEvent | KeyboardEvent) { this.picked = true; super.selectSuggestion(value, evt); }
  override onClose() {
    super.onClose();
    // a choice closes the list first and is told after: wait for it
    window.setTimeout(() => { if (!this.picked) this.cancelled?.(); }, 0);
  }
  getItems() {
    const items = creatableTypes(this.store.schema).filter((t) => !this.exclude.includes(t) && (!this.only || this.only.includes(t)));
    for (const a of [...this.actions].sort((x, y) => x.at - y.at)) items.splice(Math.min(a.at, items.length), 0, ACTION + a.id);
    return items;
  }
  private action(t: string) { return t.startsWith(ACTION) ? this.actions.find((a) => ACTION + a.id === t) : undefined; }
  /** the first row of each group (nothing typed): its group's name, drawn above it (INKLINERL 1.10.0) */
  private heads = new Map<string, string>();
  override getSuggestions(query: string): FuzzyMatch<string>[] {
    let out = super.getSuggestions(query);
    this.heads.clear();
    if (!query.trim()) {
      // nothing typed: the types in groups, Journal entry first (Captures, My Life, Knowledge, People, More); what a line
      // can become besides a type (a Planner task) goes with the captures, right after the journal entry
      const types = out.map((m) => m.item).filter((t) => !t.startsWith(ACTION));
      const acts = out.map((m) => m.item).filter((t) => t.startsWith(ACTION));
      const ordered: string[] = [];
      const top = this.mostUsed.filter((t) => types.includes(t)).slice(0, 3);
      if (top.length && top[0]) { this.heads.set(top[0], 'Most used'); ordered.push(...top); }
      for (const g of typeGroups(this.store.schema, types.filter((t) => !top.includes(t)))) {
        const items = [...g.types];
        if (g.name === 'Captures') items.splice(items[0] === 'journal' ? 1 : 0, 0, ...acts);
        if (items[0]) this.heads.set(items[0], g.name);
        ordered.push(...items);
      }
      if (!types.some((t) => typeGroups(this.store.schema, [t])[0]?.name === 'Captures')) {
        // no capture type offered: the actions lead
        if (acts[0]) { ordered.unshift(...acts); this.heads.set(acts[0], 'Captures'); }
      }
      out = ordered.map((item) => ({ item, match: { score: 0, matches: [] } }));
    }
    if (this.newType) out.push({ item: NEW_TYPE + query.trim(), match: { score: -1, matches: [] } });
    return out;
  }
  getItemText(t: string) {
    const a = this.action(t);
    if (a) return `${a.name}: ${a.desc}`;
    if (t.startsWith(NEW_TYPE)) {
      const q = t.slice(NEW_TYPE.length);
      return q ? `New type “${q.charAt(0).toUpperCase() + q.slice(1)}”…` : 'New type…';
    }
    const v = this.store.schema.types[t];
    if (!v) return t;
    const n = noun(t, v.label);
    return `${n.charAt(0).toUpperCase() + n.slice(1)}: ${v.description}`;
  }
  /** Each type as its icon in its colour, its name, and one short line of what it is (feedback: the list read wordy). */
  override renderSuggestion(m: FuzzyMatch<string>, el: HTMLElement) {
    const t = m.item;
    el.addClass('ico-type-pick');
    const group = this.heads.get(t);
    if (group) { el.addClass('has-group'); el.setAttr('data-group', group); }
    const icon = el.createSpan({ cls: 'ico-type-pick__icon' });
    const text = el.createDiv({ cls: 'ico-type-pick__text' });
    const a = this.action(t);
    if (a) {
      el.addClass('is-action');
      setIcon(icon, a.icon);
      // a task wears its type's colour as every type does here (R3-19), when the schema knows the type
      if (a.type && this.store.schema.types[a.type]) { icon.setAttr('data-ico-type', a.type); icon.setCssProps(typeVars(this.store, a.type)); }
      text.createDiv({ cls: 'ico-type-pick__name', text: a.name });
      text.createDiv({ cls: 'ico-type-pick__desc', text: a.desc });
      return;
    }
    if (t.startsWith(NEW_TYPE)) {
      el.addClass('is-new');
      if (this.heads.size) el.addClass('has-rule');
      setIcon(icon, 'plus');
      text.createDiv({ cls: 'ico-type-pick__name', text: this.getItemText(t) });
      return;
    }
    const v = this.store.schema.types[t];
    // each type as the kit's type badge (kit 1.2.0), 20 px in a dense row (INKLINERL 1.10.0)
    if (v) badgeIn(icon, this.store, t, 20);
    else setIcon(icon, 'shapes');
    const n = v ? noun(t, v.label) : t;
    text.createDiv({ cls: 'ico-type-pick__name', text: n.charAt(0).toUpperCase() + n.slice(1) });
    const first = ((v?.description ?? '').match(/^[^.!?]*[.!?]?/)?.[0] ?? '').replace(/\s*\([^)]*\)/g, '').replace(/[.!?]$/, '').trim();
    if (first) text.createDiv({ cls: 'ico-type-pick__desc', text: first });
    // the selected row says what ↵ does, bare, at its end (INKLINERL: keys where you look)
    el.createSpan({ cls: 'ik-key ik-key--bare ico-type-pick__enter', text: '↵' });
  }
  onChooseItem(t: string) {
    const a = this.action(t);
    if (a) { a.run(); return; }
    if (t.startsWith(NEW_TYPE)) { this.newType?.(t.slice(NEW_TYPE.length), this.chosen); return; }
    this.chosen(t);
  }
}

/** Pick a note of one type (or of several). */
export class NotePicker extends FuzzySuggestModal<TFile> {
  constructor(app: App, private store: SchemaStore, private files: TFile[], private chosen: (f: TFile) => void, placeholder: string, empty?: string) {
    super(app);
    this.setPlaceholder(placeholder);
    this.modalEl.addClass('ink-pick-modal');
    objectsPicker(this, 'link');
    this.emptyStateText = empty ?? 'No note of that kind yet. Create one first with New object.';
  }
  getItems() { return this.files; }
  // found by its title or its file name (R3-31)
  getItemText(f: TFile) { const t = noteTitle(this.app, this.store, f); return t === f.basename ? t : `${t} ${f.basename}`; }
  // each note as INKLINE's picker row: its type's icon in its colour, its name, its folder, its type
  override renderSuggestion(m: FuzzyMatch<TFile>, el: HTMLElement) { pickRow(el, this.store, fileLook(this.app, this.store, m.item)); }
  onChooseItem(f: TFile) { this.chosen(f); }
}

const NEW_NOTE = '\u0000new-note';
type PickOrNew = TFile | typeof NEW_NOTE;

/** Pick a note of one type, or make a new one: the fuzzy list of that type with "New <type>…" at the bottom, which takes
 *  what was typed as its title (api.pickNote). */
export class PickOrCreate extends FuzzySuggestModal<PickOrNew> {
  private picked = false;
  constructor(app: App, private store: SchemaStore, private type: string, placeholder: string, private chosen: (f: TFile) => void, private create: (title: string) => void, private cancelled: () => void) {
    super(app);
    this.setPlaceholder(placeholder);
    this.modalEl.addClass('ink-pick-modal');
    objectsPicker(this, 'pick or create');
  }
  getItems(): PickOrNew[] { return this.store.notesOfKind(this.type); }
  getItemText(f: PickOrNew) { if (f === NEW_NOTE) return ''; const t = noteTitle(this.app, this.store, f); return t === f.basename ? t : `${t} ${f.basename}`; }
  override getSuggestions(query: string): FuzzyMatch<PickOrNew>[] {
    const out = super.getSuggestions(query);
    if (this.store.folderOf(this.type)) out.push({ item: NEW_NOTE, match: { score: -1, matches: [] } });
    return out;
  }
  override renderSuggestion(m: FuzzyMatch<PickOrNew>, el: HTMLElement) {
    if (m.item !== NEW_NOTE) { pickRow(el, this.store, fileLook(this.app, this.store, m.item)); return; }
    el.addClass('ico-type-pick', 'is-new');
    setIcon(el.createSpan({ cls: 'ico-type-pick__icon' }), 'plus');
    const q = this.inputEl.value.trim(), what = noun(this.type, this.store.label(this.type));
    el.createDiv({ cls: 'ico-type-pick__text' }).createDiv({ cls: 'ico-type-pick__name', text: q ? `New ${what} “${q}”…` : `New ${what}…` });
  }
  override selectSuggestion(value: FuzzyMatch<PickOrNew>, evt: MouseEvent | KeyboardEvent) { this.picked = true; super.selectSuggestion(value, evt); }
  onChooseItem(f: PickOrNew) {
    if (f === NEW_NOTE) this.create(this.inputEl.value.trim());
    else this.chosen(f);
  }
  override onClose() {
    super.onClose();
    window.setTimeout(() => { if (!this.picked) this.cancelled(); }, 0);
  }
}

/** Delete an object, after saying what links to it. Obsidian's own trash setting decides where it goes. */
export class DeleteObjectModal extends Modal {
  constructor(app: App, private file: TFile, private label: string, private linkedFrom: number, private done: () => void) { super(app); }
  override onOpen() {
    this.modalEl.addClass('ico-modal');
    inkRoot(this.modalEl);
    this.setTitle(`Delete ${this.label.toLowerCase()} “${this.file.basename}”?`);
    const n = this.linkedFrom;
    this.contentEl.createDiv({ cls: 'ico-modal__desc', text: n
      ? `${n} ${n === 1 ? 'note links' : 'notes link'} to it. The links stay, pointing to nothing, until you remove them or make the note again.`
      : 'Nothing links to it.' });
    this.scope.register([], 'Enter', () => { this.go(); return false; });
    const foot = actionBar(this.contentEl, [[['esc'], 'keep']]);
    button(foot, 'Keep').addEventListener('click', () => this.close());
    button(foot, 'Delete', { kind: 'danger', keys: ['↵'] }).addEventListener('click', () => this.go());
  }
  private go() { this.close(); this.done(); }
  override onClose() { this.contentEl.empty(); }
}
