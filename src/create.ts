import { AbstractInputSuggest, App, FuzzyMatch, FuzzySuggestModal, Modal, Notice, TFile, TFolder, normalizePath, prepareFuzzySearch, setIcon } from 'obsidian';
import { typeVars } from './typed-links';
import { actionBar, button, field as inputField, inkRoot } from './ui';
import { fileLook, linkLook, pickRow } from './pickrow';
import type { SchemaStore } from './vaultschema';
import {
  CONNECT_FIELDS, aNoun, addLink, bareNote, nounPlural, creatableTypes, dayKey, fieldLabel, fillTemplate, mustConnect, tidyTop, noun, pruneForKind, safeName, slugify, withOriginal,
} from './core';

export interface Draft { type: string; title: string; values: Record<string, string>; links: Record<string, string[]>; original?: string | null }

async function ensureFolder(app: App, path: string) {
  let at = '';
  for (const part of normalizePath(path).split('/')) {
    at = at ? `${at}/${part}` : part;
    const have = app.vault.getAbstractFileByPath(at);
    if (!have) await app.vault.createFolder(at);
    else if (!(have instanceof TFolder)) throw new Error(`${at} is a file, not a folder`);
  }
}

/** Creates one object: its template (or a bare note from the schema) in its folder, then the chosen values and links. */
export async function createObject(app: App, store: SchemaStore, templatesFolder: string, d: Draft): Promise<TFile> {
  const s = store.schema, spec = s.types[d.type];
  if (!spec?.folder) throw new Error(`the schema has no folder for ${d.type}`);
  const now = new Date(), date = dayKey(now);
  const name = safeName(d.title);
  if (!name) throw new Error('give it a title');

  let folder = spec.folder, file = `${name}.md`;
  if (d.type === 'journal') {
    folder = `${spec.folder}/${date.slice(0, 4)}/${date.slice(5, 7)}`;
    file = `${date}_${slugify(d.title) || 'entry'}.md`;
  }
  await ensureFolder(app, folder);
  let path = normalizePath(`${folder}/${file}`);
  if (app.vault.getAbstractFileByPath(path)) {
    if (d.type !== 'journal') throw new Error(`${name} already exists in ${folder}`);
    for (let n = 2; app.vault.getAbstractFileByPath(path); n++) path = normalizePath(`${folder}/${file.replace(/\.md$/, `-${n}.md`)}`);
  }

  let text: string | null = null;
  if (spec.template) {
    const t = app.vault.getAbstractFileByPath(normalizePath(`${templatesFolder}/${spec.template}`));
    if (t instanceof TFile) text = await app.vault.read(t);
  }
  text = text ? tidyTop(fillTemplate(text, { date, title: name }), name) : bareNote(s, d.type, date, name);
  if (d.type === 'note') text = pruneForKind(text, d.values.note_type ?? null);
  if (d.type === 'journal' && d.original) text = withOriginal(text, d.original);

  const created = await app.vault.create(path, text);
  await app.fileManager.processFrontMatter(created, (fm: Record<string, unknown>) => {
    for (const [k, v] of Object.entries(d.values)) if (v !== '') fm[k] = v;
    for (const [k, names] of Object.entries(d.links)) {
      const many = spec.links[k]?.many ?? true;
      for (const n of names) fm[k] = addLink(fm[k], n, many);
    }
  });
  return created;
}

const NEW_TYPE = '\u0000new-type:';
export type AskNewType = (name: string, done: (type: string) => void) => void;

/** Pick a type: the ones a person makes, My Life first; the last row adds a type when none fits. */
export class TypePicker extends FuzzySuggestModal<string> {
  constructor(app: App, private store: SchemaStore, private chosen: (type: string) => void, placeholder = 'What do you want to create?', private newType?: AskNewType, private exclude: string[] = []) {
    super(app);
    this.setPlaceholder(placeholder);
  }
  getItems() { return creatableTypes(this.store.schema).filter((t) => !this.exclude.includes(t)); }
  override getSuggestions(query: string): FuzzyMatch<string>[] {
    const out = super.getSuggestions(query);
    if (this.newType) out.push({ item: NEW_TYPE + query.trim(), match: { score: -1, matches: [] } });
    return out;
  }
  getItemText(t: string) {
    if (t.startsWith(NEW_TYPE)) {
      const q = t.slice(NEW_TYPE.length);
      return q ? `New type “${q.charAt(0).toUpperCase() + q.slice(1)}”…` : 'New type…';
    }
    const v = this.store.schema.types[t];
    if (!v) return t;
    const n = noun(t, v.label);
    return `${n.charAt(0).toUpperCase() + n.slice(1)}: ${v.description}`;
  }
  /** Each type as its icon in its colour, its name, and one short line of what it is (Tom: the list read wordy). */
  override renderSuggestion(m: FuzzyMatch<string>, el: HTMLElement) {
    const t = m.item;
    el.addClass('ico-type-pick');
    const icon = el.createSpan({ cls: 'ico-type-pick__icon' });
    const text = el.createDiv({ cls: 'ico-type-pick__text' });
    if (t.startsWith(NEW_TYPE)) {
      el.addClass('is-new');
      setIcon(icon, 'plus');
      text.createDiv({ cls: 'ico-type-pick__name', text: this.getItemText(t) });
      return;
    }
    const v = this.store.schema.types[t];
    setIcon(icon, v?.icon ?? 'shapes');
    if (v) { icon.setAttr('data-ico-type', t); icon.setCssProps(typeVars(this.store, t)); }
    const n = v ? noun(t, v.label) : t;
    text.createDiv({ cls: 'ico-type-pick__name', text: n.charAt(0).toUpperCase() + n.slice(1) });
    const first = ((v?.description ?? '').match(/^[^.!?]*[.!?]?/)?.[0] ?? '').replace(/\s*\([^)]*\)/g, '').replace(/[.!?]$/, '').trim();
    if (first) text.createDiv({ cls: 'ico-type-pick__desc', text: first });
  }
  onChooseItem(t: string) {
    if (t.startsWith(NEW_TYPE)) { this.newType?.(t.slice(NEW_TYPE.length), this.chosen); return; }
    this.chosen(t);
  }
}

/** Pick a note of one type (or of several). */
export class NotePicker extends FuzzySuggestModal<TFile> {
  constructor(app: App, private store: SchemaStore, private files: TFile[], private chosen: (f: TFile) => void, placeholder: string) {
    super(app);
    this.setPlaceholder(placeholder);
    this.modalEl.addClass('ink-pick-modal');
    this.emptyStateText = 'No note of that kind yet. Create one first with New object.';
  }
  getItems() { return this.files; }
  getItemText(f: TFile) { return f.basename; }
  // each note as INKLINE's picker row: its type's icon in its colour, its name, its folder, its type
  override renderSuggestion(m: FuzzyMatch<TFile>, el: HTMLElement) { pickRow(el, this.store, fileLook(this.app, this.store, m.item)); }
  onChooseItem(f: TFile) { this.chosen(f); }
}

type LinkPick = { file?: TFile; create?: string };

/** Type to find a note of one type; the last suggestion creates one when nothing fits. */
class LinkSuggest extends AbstractInputSuggest<LinkPick> {
  open_ = false;
  constructor(app: App, private store: SchemaStore, private to: string, input: HTMLInputElement, private files: () => TFile[], private createAs: string | null, picked: (p: LinkPick) => void) {
    super(app, input);
    this.limit = 12;
    this.onSelect((v) => { this.setValue(''); this.close(); picked(v); });
  }
  override open() { super.open(); this.open_ = true; }
  override close() { super.close(); this.open_ = false; }
  protected getSuggestions(query: string): LinkPick[] {
    const q = query.trim();
    const all = this.files();
    let found = all;
    if (q) {
      const match = prepareFuzzySearch(q);
      found = all.map((f) => ({ f, r: match(f.basename) })).filter((x) => x.r).sort((a, b) => (b.r?.score ?? 0) - (a.r?.score ?? 0)).map((x) => x.f);
    }
    const out: LinkPick[] = found.slice(0, 11).map((file) => ({ file }));
    if (this.createAs && q && !all.some((f) => f.basename.toLowerCase() === q.toLowerCase())) out.push({ create: q });
    return out;
  }
  renderSuggestion(p: LinkPick, el: HTMLElement) {
    // a note as INKLINE's picker row, compact under the field: its type's icon in its colour and its name
    if (p.file) { pickRow(el, this.store, linkLook(this.app, this.store, p.file, this.to), true); return; }
    el.addClass('ico-suggest-new');
    setIcon(el.createSpan({ cls: 'ico-suggest-new__icon' }), 'plus');
    el.createSpan({ text: `New ${this.createAs ?? ''} “${p.create ?? ''}”` });
  }
}

/** New object: the title, the fields the schema requires, and the links that connect it. */
export class NewObjectModal extends Modal {
  private d: Draft;

  constructor(app: App, private store: SchemaStore, type: string, title: string, original: string | null, private done: (d: Draft) => Promise<void>, private createLinked?: (type: string, title: string) => Promise<TFile>, links: Record<string, string[]> = {}) {
    super(app);
    this.d = { type, title, values: {}, links: { ...links }, original };
  }

  override onOpen() {
    const s = this.store.schema, t = this.d.type, spec = s.types[t];
    if (!spec) { this.close(); return; }
    const what = noun(t, spec.label);
    this.modalEl.addClass('ico-modal');
    // the theme's control skins stand down here (INKLINE's data-ink-plugin contract): the kit draws every control
    inkRoot(this.modalEl);
    this.setTitle(`New ${what}`);
    const { contentEl } = this;
    contentEl.createDiv({ cls: 'ico-modal__desc', text: spec.description });

    const field = (label: string, hint?: string) => {
      const f = contentEl.createDiv({ cls: 'ico-field-row' });
      const l = f.createDiv({ cls: 'ico-field-row__label' });
      l.createSpan({ text: label });
      if (hint) l.createSpan({ cls: 'ico-field-row__hint', text: hint });
      return f.createDiv({ cls: 'ico-field-row__control' });
    };

    // the keyboard path through the dialog: Enter moves on, ⌘↵ creates from anywhere
    const stops: { el: HTMLElement; missing: () => boolean }[] = [];
    const next = (from: HTMLElement) => {
      const i = stops.findIndex((x) => x.el === from);
      // a single link that is already chosen hides its input: step over it
      const n = stops.slice(i + 1).find((x) => x.el.offsetParent !== null);
      if (n) n.el.focus(); else void this.submit();
    };
    this.scope.register(['Mod'], 'Enter', () => { void this.submit(); return false; });

    // the title
    const title = inputField(field(t === 'journal' ? 'What is it about?' : 'Title'), { type: 'text', placeholder: t === 'journal' ? 'A few words, for the name of the note' : `The ${what}'s name` });
    title.value = this.d.title;
    title.addEventListener('input', () => { this.d.title = title.value; });
    title.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter' || ev.isComposing || ev.metaKey || ev.ctrlKey) return;
      ev.preventDefault();
      const gap = stops.find((x) => x.missing());
      if (gap) gap.el.focus(); else void this.submit();
    });
    stops.push({ el: title, missing: () => !this.d.title.trim() });
    window.setTimeout(() => { title.focus(); title.select(); }, 0);

    // the fields the schema requires, then the ones a type someone added asks for: closed values as one choice
    // (arrows or the first letter), free text as an input
    const skip = new Set(['date', 'created', 'source_file', 'name', 'source_url']);
    for (const f of [...spec.required, ...(spec.ask ?? []).filter((x) => !spec.required.includes(x))]) {
      if (skip.has(f) || spec.links[f]) continue;
      const req = spec.required.includes(f);
      const vals = spec.values[f];
      if (vals) {
        if (!this.d.values[f]) this.d.values[f] = t === 'journal' && f === 'journal_type' ? 'thought' : vals[0] ?? '';
        const seg = field(fieldLabel(f)).createDiv({ cls: 'ik-seg ico-seg', attr: { role: 'radiogroup', tabindex: '0', 'aria-label': fieldLabel(f) } });
        const btns: HTMLButtonElement[] = [];
        const pick = (v: string) => {
          this.d.values[f] = v;
          vals.forEach((x, i) => { btns[i]?.toggleClass('is-sel', x === v); btns[i]?.setAttr('aria-checked', String(x === v)); });
        };
        for (const v of vals) {
          const b = seg.createEl('button', { text: v.charAt(0).toUpperCase() + v.slice(1).replace(/-/g, ' '), attr: { type: 'button', role: 'radio', tabindex: '-1' } });
          b.addEventListener('click', () => { pick(v); seg.focus(); });
          btns.push(b);
        }
        pick(this.d.values[f] ?? vals[0] ?? '');
        seg.addEventListener('keydown', (ev) => {
          const i = vals.indexOf(this.d.values[f] ?? '');
          if (ev.key === 'ArrowRight' || ev.key === 'ArrowDown') { ev.preventDefault(); pick(vals[(i + 1) % vals.length] as string); }
          else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowUp') { ev.preventDefault(); pick(vals[(i - 1 + vals.length) % vals.length] as string); }
          else if (ev.key === 'Enter' && !ev.metaKey && !ev.ctrlKey) { ev.preventDefault(); next(seg); }
          else if (ev.key.length === 1 && /[a-z]/i.test(ev.key)) {
            const hit = vals.find((x) => x.toLowerCase().startsWith(ev.key.toLowerCase()));
            if (hit) { ev.preventDefault(); pick(hit); }
          }
        });
        stops.push({ el: seg, missing: () => false });
      } else {
        const x = inputField(field(fieldLabel(f), req ? undefined : 'optional'), { type: 'text' });
        x.addEventListener('input', () => { this.d.values[f] = x.value.trim(); });
        x.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && !ev.isComposing && !ev.metaKey && !ev.ctrlKey) { ev.preventDefault(); next(x); } });
        stops.push({ el: x, missing: () => req && !(this.d.values[f] ?? '').trim() });
      }
    }
    if (t === 'source') {
      const x = inputField(field('Link', 'optional'), { type: 'url', placeholder: 'Paste the address' });
      x.addEventListener('input', () => { this.d.values.source_url = x.value.trim(); });
      x.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && !ev.isComposing && !ev.metaKey && !ev.ctrlKey) { ev.preventDefault(); next(x); } });
      stops.push({ el: x, missing: () => false });
    }

    // the links: type to find, Enter to pick, a new one when nothing fits; required ones first
    const linkFields = Object.keys(spec.links).sort((a, b) => Number(spec.required.includes(b)) - Number(spec.required.includes(a)));
    if (linkFields.length) {
      contentEl.createDiv({ cls: 'ik-section-head ico-modal__section', text: mustConnect(t) ? 'Connect it: at least one project, Key Element or topic' : 'Connect it' });
    }
    for (const f of linkFields) {
      const link = spec.links[f];
      if (!link) continue;
      const req = spec.required.includes(f);
      const target = s.types[link.to];
      const ctl = field(fieldLabel(f), req ? 'required' : undefined);
      ctl.addClass('ico-links');
      const chips = ctl.createDiv({ cls: 'ico-chips' });
      const input = chips.createEl('input', { cls: 'ico-link-input', attr: { type: 'text', placeholder: link.many ? `Type to add ${nounPlural(link.to, this.store.label(link.to))}` : `Type ${aNoun(link.to, this.store.label(link.to))}` } });
      const redraw = () => {
        chips.querySelectorAll('.ico-chip').forEach((c) => c.remove());
        for (const n of this.d.links[f] ?? []) {
          const c = createSpan({ cls: 'ik-chip ico-chip' });
          c.createSpan({ text: n });
          const x = c.createEl('button', { cls: 'ik-icon-btn ico-chip__x', attr: { type: 'button', tabindex: '-1', 'aria-label': `Remove ${n}` } });
          setIcon(x, 'x');
          x.addEventListener('click', () => { this.d.links[f] = (this.d.links[f] ?? []).filter((y) => y !== n); redraw(); input.focus(); });
          chips.insertBefore(c, input);
        }
        input.toggleClass('is-hidden-when-full', !link.many && !!this.d.links[f]?.length);
      };
      const canCreate = !!this.createLinked && !!target?.folder && link.to !== 'journal' && !mustConnect(link.to) && !(target?.required ?? []).some((r) => target?.links[r]);
      const suggest = new LinkSuggest(this.app, this.store, link.to, input, () => this.store.notesOfKind(link.to), canCreate ? noun(link.to, this.store.label(link.to)) : null, (p) => {
        void (async () => {
          let name = p.file?.basename;
          if (!name && p.create && this.createLinked) {
            try { name = (await this.createLinked(link.to, p.create)).basename; new Notice(`${this.store.label(link.to)} created: ${name}`); }
            catch (e) { new Notice(`It could not be created: ${(e as Error).message}`); return; }
          }
          if (!name) return;
          const cur = this.d.links[f] ?? [];
          this.d.links[f] = link.many ? (cur.includes(name) ? cur : [...cur, name]) : [name];
          redraw();
          if (link.many) input.focus(); else next(input);
        })();
      });
      input.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' && !ev.isComposing && !ev.metaKey && !ev.ctrlKey && !suggest.open_ && !input.value.trim()) { ev.preventDefault(); next(input); }
        else if (ev.key === 'Backspace' && !input.value) {
          const cur = this.d.links[f] ?? [];
          if (cur.length) { this.d.links[f] = cur.slice(0, -1); redraw(); }
        }
      });
      stops.push({ el: input, missing: () => req && !(this.d.links[f]?.length) });
      redraw();
    }

    const foot = actionBar(contentEl, [[['↵'], 'next'], [['↑', '↓'], 'choose']]);
    button(foot, 'Cancel').addEventListener('click', () => this.close());
    button(foot, `Create ${what}`, { kind: 'marker', keys: ['⌘', '↵'] }).addEventListener('click', () => { void this.submit(); });
  }

  private async submit() {
    const spec = this.store.schema.types[this.d.type];
    if (!spec) return;
    if (!this.d.title.trim()) { new Notice('Give it a title first.'); return; }
    const missing = spec.required.filter((f) => spec.links[f] && !(this.d.links[f]?.length));
    if (missing.length) { new Notice(`Choose the ${missing.map((f) => fieldLabel(f).toLowerCase()).join(', ')} first.`); return; }
    if (mustConnect(this.d.type) && !CONNECT_FIELDS.some((f) => this.d.links[f]?.length)) {
      new Notice('Connect it to a project, Key Element or topic first: a note that links to nothing gets lost.'); return;
    }
    this.close();
    try { await this.done(this.d); } catch (e) { new Notice(`It could not be created: ${(e as Error).message}`); }
  }

  override onClose() { this.contentEl.empty(); }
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
