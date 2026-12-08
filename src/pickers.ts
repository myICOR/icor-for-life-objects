import { MarkdownView, Notice, Platform, Scope, TFile, debounce, prepareFuzzySearch, setIcon, type View } from 'obsidian';
import type ObjectsPlugin from './main';
import { createObject } from './create';
import { noteTitle } from './titles';
import { addTypeOption } from './edittype';
import { badgeIn, button, footTop, hints, inkRoot } from './ui';
import {
  currentValues, dropPlace, fieldLabel, linkRows, linkName, mustConnect, noun, nounPlural, optionRows, pickerFor, toggleLink, toggleValue,
  type PickRow, type Picker,
} from './core';

/** Writes a field's new value; `next` gets the value as it is now (in the note, or in a form) and returns the new one. */
export type Commit = (next: (cur: unknown) => unknown) => Promise<void>;

/** The one picker open at a time. */
const shown: { picker: OptionPicker | null } = { picker: null };
export const closePicker = () => shown.picker?.close();

/** Can a note of `type` be made on the spot from a picker (a name is enough), or only through the New object form
 *  (it must connect to something first)? Null: not here at all (no folder, or a journal entry). */
function createWay(plugin: ObjectsPlugin, type: string): 'direct' | 'form' | null {
  const t = plugin.store.schema.types[type];
  if (!t?.folder || type === 'journal') return null;
  return mustConnect(type) || t.required.some((r) => t.links[r]) ? 'form' : 'direct';
}

const article = (w: string) => (/^[aeiou]/i.test(w) ? 'an' : 'a');

/** A dropdown under a property: every option (the current one marked), searchable, ↑↓ and Enter; a new option or a new
 *  note when what you type is not there yet; a value outside the list flagged, with Add to options and Replace…. One
 *  value: a pick sets it and closes. Several: each pick ticks or unticks, and the list stays open. */
class OptionPicker {
  private el: HTMLElement;
  private input: HTMLInputElement;
  private list: HTMLElement;
  private rows: PickRow[] = [];
  private at = 0;
  private replacing: string | null = null;
  private options: string[];
  private scope: Scope;
  private placeholder: string;
  private outside = (ev: MouseEvent) => { if (!this.el.contains(ev.target as Node)) this.close(); };

  constructor(private plugin: ObjectsPlugin, private anchor: DOMRect, private type: string, private picker: Picker,
    private cur: unknown, private commit: Commit, private closed?: (how: 'escape' | 'done') => void) {
    this.options = picker.kind === 'choice' ? [...picker.options] : [];
    shown.picker?.close();
    shown.picker = this;
    // INKLINERL's picker (kit 1.4.0): a filter field on top with a rule under it, dense rows (glyph, label, count, a check
    // on the chosen one), the keys in a quiet foot; the field's name is its accessible name, not a heading
    this.el = inkRoot(document.body.createDiv({ cls: 'ik-picker ico-picker', attr: { role: 'dialog', 'aria-label': fieldLabel(picker.field) } }));
    this.placeholder = picker.kind === 'link' ? `Filter ${nounPlural(picker.to, plugin.store.label(picker.to))}…` : 'Filter or add an option…';
    const filter = this.el.createDiv({ cls: 'ik-picker__filter' });
    setIcon(filter.createSpan({ cls: 'ik-picker__icon' }), 'search');
    this.input = filter.createEl('input', { cls: 'ik-picker__input', attr: { type: 'text', spellcheck: 'false', placeholder: this.placeholder, 'aria-label': fieldLabel(picker.field) } });
    this.list = this.el.createDiv({ cls: 'ik-picker__list ico-picker__list', attr: { role: 'listbox' } });
    hints(this.el, [[['↑', '↓'], 'choose'], [['↵'], picker.many ? 'tick' : 'set'], [['esc'], picker.many ? 'done' : 'close']], true).addClass('ico-picker__keys');
    this.input.addEventListener('input', () => { this.at = 0; this.draw(true); });
    // the picker's own keys, above whatever is open (a form's Enter, a modal's Esc)
    this.scope = new Scope(plugin.app.scope);
    this.scope.register([], 'ArrowDown', () => { this.move(1); return false; });
    this.scope.register([], 'ArrowUp', () => { this.move(-1); return false; });
    this.scope.register([], 'Enter', () => { const r = this.rows[this.at]; if (r) void this.choose(r); return false; });
    this.scope.register([], 'Escape', () => { this.close('escape'); return false; });
    plugin.app.keymap.pushScope(this.scope);
    document.addEventListener('mousedown', this.outside, true);
    this.draw(true);
    this.place();
    window.setTimeout(() => this.input.focus(), 0);
  }

  close(how: 'escape' | 'done' = 'done') {
    if (shown.picker !== this) return;
    shown.picker = null;
    document.removeEventListener('mousedown', this.outside, true);
    this.plugin.app.keymap.popScope(this.scope);
    this.el.remove();
    this.closed?.(how);
  }

  private move(by: number) {
    if (!this.rows.length) return;
    this.at = (this.at + by + this.rows.length) % this.rows.length;
    this.draw(false);
  }

  /** how many notes link to each note, for the count on a link's row: from the vault index (1.24.0); a row with no
   *  note behind it by its name, read once when the picker opens */
  private counts: Map<string, number> | null = null;
  private countOf(name: string, file?: TFile): number {
    if (file) return this.plugin.index.backlinkCount(file.path);
    if (!this.counts) {
      this.counts = new Map();
      const all = this.plugin.app.metadataCache.resolvedLinks;
      for (const src in all) for (const dest in all[src]) {
        const n = dest.replace(/^.*\//, '').replace(/\.md$/, '');
        this.counts.set(n, (this.counts.get(n) ?? 0) + 1);
      }
    }
    return this.counts.get(name) ?? 0;
  }

  /** the notes a link field can point to, read once when the picker opens */
  private notes: { name: string; type: string | null; folder?: string; title?: string; file?: TFile }[] | null = null;

  private computeRows(): PickRow[] {
    const q = this.input.value;
    if (this.picker.kind === 'choice') return optionRows(this.options, this.cur, q, prepareFuzzySearch);
    const store = this.plugin.store;
    this.notes ??= store.notesOfKind(this.picker.to).map((f) => ({ name: f.basename, type: store.typeOf(f), folder: f.parent?.path ?? '', title: noteTitle(this.plugin.app, store, f), file: f }));
    const canCreate = !!createWay(this.plugin, this.picker.to);
    let rows = linkRows(this.notes, this.cur, q, canCreate, prepareFuzzySearch);
    // a long list shows its first matches; the new note stays the last row
    const last = rows[rows.length - 1];
    if (rows.length > 60) rows = [...rows.slice(0, 59), ...(last?.kind === 'create' ? [last] : [])];
    // nothing typed: one link reads "No goal" first (checked while empty), and "New goal…" closes the list
    if (!q.trim()) {
      if (!this.picker.many) rows = [{ kind: 'none', value: '', on: !currentValues(this.cur).length }, ...rows];
      if (canCreate) rows = [...rows, { kind: 'create', value: '' }];
    }
    return rows;
  }

  /** `fresh`: the rows are worked out again (typed, picked); else only the selection moved. */
  private draw(fresh: boolean) {
    if (fresh) {
      this.rows = this.computeRows();
      // the selection starts on the current value when nothing is typed
      if (!this.input.value.trim() && this.at === 0) { const i = this.rows.findIndex((r) => r.on); if (i > 0) this.at = i; }
      if (this.at >= this.rows.length) this.at = Math.max(0, this.rows.length - 1);
    }
    if (!fresh) {
      // only the selection moved: the rows stay (a click in progress keeps its row)
      Array.from(this.list.querySelectorAll('.ik-picker__item')).forEach((el, i) => { el.toggleClass('is-sel', i === this.at); el.setAttr('aria-selected', String(i === this.at)); });
      this.list.querySelector('.is-sel')?.scrollIntoView({ block: 'nearest' });
      return;
    }
    this.list.empty();
    if (!this.rows.length) this.list.createDiv({ cls: 'ik-picker__empty ico-picker__empty', text: this.picker.kind === 'link' ? 'No note of that kind yet.' : 'No options yet. Type one to add it.' });
    this.rows.forEach((r, i) => this.row(r, i));
    this.list.querySelector('.is-sel')?.scrollIntoView({ block: 'nearest' });
  }

  private row(r: PickRow, i: number) {
    const p = this.picker, store = this.plugin.store;
    if (r.kind === 'create' && !r.value && this.list.childElementCount) this.list.createDiv({ cls: 'ik-picker__sep' });
    const el = this.list.createDiv({ cls: 'ik-picker__item ico-picker__row', attr: { role: 'option', 'aria-selected': String(i === this.at) } });
    el.toggleClass('is-sel', i === this.at);
    el.toggleClass('is-on', !!r.on);
    const what = p.kind === 'link' ? noun(p.to, store.label(p.to)) : '';
    const check = () => setIcon(el.createSpan({ cls: 'ik-picker__check' }), 'check');
    if (r.kind === 'none') {
      el.addClass('is-quiet');
      setIcon(el.createSpan({ cls: 'ik-picker__icon' }), 'x');
      el.createSpan({ cls: 'ik-picker__label', text: `No ${what}` });
      if (r.on) check();
    } else if (r.kind === 'option' && p.kind === 'link') {
      // a note: its type's badge, its title, its folder when not the type's own, its type when another than the field's
      // (a kind of it), how many notes link to it; several: a box to tick first; one: a check at the end
      const type = r.hint ?? p.to;
      if (p.many) { const box = el.createSpan({ cls: 'ico-picker__mark is-box' }); if (r.on) setIcon(box, 'check'); }
      const note = this.notes?.find((n) => n.name === r.value), folder = note?.folder ?? '';
      const home = store.schema.types[type]?.folder ?? '';
      const icon = el.createSpan({ cls: 'ik-picker__icon' });
      if (store.schema.types[type]) badgeIn(icon, store, type, 20, note?.file); else setIcon(icon, store.icon(type));
      el.createSpan({ cls: 'ik-picker__label', text: note?.title ?? r.value });
      const meta = [type !== p.to ? store.label(type) : '', folder && folder !== home ? folder : ''].filter(Boolean).join(' · ');
      if (meta) el.createSpan({ cls: 'ico-picker__meta', text: meta });
      el.createSpan({ cls: 'ik-picker__count', text: String(this.countOf(r.value, note?.file)) });
      if (!p.many && r.on) check();
    } else if (r.kind === 'option') {
      if (p.many) { const box = el.createSpan({ cls: 'ico-picker__mark is-box' }); if (r.on) setIcon(box, 'check'); }
      el.createSpan({ cls: 'ik-picker__label', text: r.value });
      if (!p.many && r.on) check();
    } else if (r.kind === 'add') {
      setIcon(el.createSpan({ cls: 'ik-picker__icon' }), 'plus');
      el.createSpan({ cls: 'ik-picker__label', text: this.replacing ? `Add “${r.value}” as an option, instead of “${this.replacing}”` : `Add “${r.value}” as an option` });
    } else if (r.kind === 'create') {
      el.addClass('is-quiet');
      setIcon(el.createSpan({ cls: 'ik-picker__icon' }), 'plus');
      el.createSpan({ cls: 'ik-picker__label', text: r.value ? `New ${what} “${r.value}”${p.kind === 'link' && createWay(this.plugin, p.to) === 'form' ? '…' : ''}` : `New ${what}…` });
    } else {
      // a value outside the list: left as it is until you say (a word, never red)
      el.addClass('is-off');
      setIcon(el.createSpan({ cls: 'ik-picker__icon' }), 'circle-dashed');
      el.createSpan({ cls: 'ik-picker__label', text: r.value });
      el.createSpan({ cls: 'ico-picker__meta', text: this.replacing === r.value ? 'Pick what replaces it' : p.kind === 'link' ? `Not ${article(what)} ${what}` : 'Not in the options' });
      const acts = el.createSpan({ cls: 'ico-picker__acts' });
      const act = (label: string, fn: () => void) => {
        const b = button(acts, label, { small: true, kind: 'ghost', cls: 'ico-picker__act' });
        b.addEventListener('mousedown', (ev) => ev.preventDefault());
        b.addEventListener('click', (ev) => { ev.stopPropagation(); fn(); });
      };
      if (p.kind === 'choice') {
        if (r.near) act(`Use “${r.near}”`, () => { this.replacing = r.value; void this.choose({ kind: 'option', value: r.near as string }); });
        else act('Add to options', () => { void this.addToOptions(r.value, false); });
        act('Replace…', () => this.startReplace(r.value));
      } else act('Remove', () => { void this.unlink(r.value); });
    }
    if (r.kind === 'none' && this.rows.length > 1) this.list.createDiv({ cls: 'ik-picker__sep' });
    el.addEventListener('mousedown', (ev) => ev.preventDefault());   // the filter keeps the focus
    el.addEventListener('click', () => { this.at = i; void this.choose(r); });
    el.addEventListener('mousemove', () => { if (this.at !== i) { this.at = i; this.draw(false); } });
  }

  private startReplace(value: string) {
    this.replacing = value;
    this.input.value = '';
    this.input.placeholder = `Replace “${value}” with…`;
    this.at = this.rows.findIndex((r) => r.kind === 'option');
    if (this.at < 0) this.at = 0;
    this.draw(true);
    this.input.focus();
  }

  /** Below the property, or above it when there is no room; inside the window, and in a dialog never over its foot
   *  (its keys and buttons, run 3 #3). */
  private place() {
    // a phone: a sheet along the bottom, whatever the row's place (it may sit in a drawer that is closed)
    if (Platform.isPhone || (window.matchMedia('(pointer: coarse)').matches && window.innerWidth < 600)) { this.el.addClass('ico-picker--sheet'); return; }
    const a = this.anchor, gap = 4, pad = 8;
    const w = Math.min(Math.max(a.width, 280), window.innerWidth - 2 * pad);
    const x = Math.min(Math.max(pad, a.left), window.innerWidth - w - pad);
    this.el.removeClass('ico-picker--capped');
    this.el.setCssProps({ '--ico-x': `${x}px`, '--ico-y': `${a.bottom + gap}px`, '--ico-w': `${w}px` });
    const dialogs = document.querySelectorAll('.modal.ico-modal');
    const foot = footTop(dialogs[dialogs.length - 1] ?? null);
    const h = this.el.offsetHeight;
    const p = dropPlace({ top: a.top, bottom: a.bottom, height: h, foot, viewH: window.innerHeight, gap, pad });
    if (p.max !== null) { this.el.setCssProps({ '--ico-max': `${p.max}px` }); this.el.addClass('ico-picker--capped'); }
    const shown = p.max === null ? h : Math.min(h, p.max);
    if (p.side === 'above') this.el.setCssProps({ '--ico-y': `${a.top - gap - shown}px` });
  }

  /** Optimistic: the list shows the pick at once, the note follows; a failure puts it back with a word. */
  private async apply(next: (cur: unknown) => unknown, closeAfter: boolean) {
    const before = this.cur;
    this.cur = next(this.cur);
    this.replacing = null;
    this.input.placeholder = this.placeholder;
    if (closeAfter) this.close(); else { this.input.value = ''; this.draw(true); }
    try { await this.commit(next); }
    catch (e) {
      this.cur = before;
      if (shown.picker === this) this.draw(true);
      new Notice(`It could not be saved: ${(e as Error).message}`);
    }
  }

  /** What picking a value does: one value is set; of several, it is ticked or unticked (or replaces the one being replaced). */
  private pickValue(v: string) {
    const p = this.picker, was = this.replacing;
    if (p.kind === 'choice') {
      if (!p.many) return this.apply(() => v, true);
      return this.apply((cur) => (was ? [...currentValues(cur).filter((x) => x !== was && x !== v), v] : toggleValue(cur, v)), false);
    }
    if (!p.many) return this.apply(() => `[[${v}]]`, true);
    return this.apply((cur) => (was ? [...toggleLink(cur, was).filter((x) => linkName(x) !== v), `[[${v}]]`] : toggleLink(cur, v)), false);
  }

  private async choose(r: PickRow) {
    const p = this.picker;
    if (r.kind === 'none') {
      if (r.on) { this.close(); return; }
      await this.apply(() => null, true);
      return;
    }
    if (r.kind === 'option') {
      // the one value again: nothing to change
      if (!p.many && r.on && !this.replacing) { this.close(); return; }
      await this.pickValue(r.value);
    } else if (r.kind === 'add') await this.addToOptions(r.value, true);
    else if (r.kind === 'create') await this.create(r.value);
    else if (p.kind === 'choice') { if (r.near) { this.replacing = r.value; await this.pickValue(r.near); } else await this.addToOptions(r.value, false); }
    else await this.unlink(r.value);
  }

  /** A new option into the type's list in _System/schema.json; `pick`: and set as the value. */
  private async addToOptions(value: string, pick: boolean) {
    if (this.picker.kind !== 'choice') return;
    const v = value.trim();
    if (!this.options.includes(v)) this.options.push(v);
    const field = this.picker.field;
    const saved = addTypeOption(this.plugin, this.type, field, v).then(
      (owner) => new Notice(`“${v}” is an option of ${fieldLabel(field)} now, for every ${noun(owner, this.plugin.store.label(owner))}`),
      (e: Error) => { this.options = this.options.filter((o) => o !== v); if (shown.picker === this) this.draw(true); new Notice(`It could not be added: ${e.message}`); },
    );
    if (pick) await this.pickValue(v); else this.draw(true);
    await saved;
  }

  private async unlink(name: string) {
    if (this.picker.many) await this.apply((cur) => toggleLink(cur, name), false);
    else await this.apply(() => null, true);
  }

  /** A new note of the type, made the way Objects makes one (its template, its folder); a type that must connect to
   *  something first gets the New object form, named already. */
  private async create(name: string) {
    if (this.picker.kind !== 'link') return;
    const to = this.picker.to, way = createWay(this.plugin, to);
    const link = (f: TFile) => this.pickValue(f.basename);
    if (way === 'form' || !name.trim()) {
      this.close();
      this.plugin.newObject(to, name, null, async (f) => { await link(f); });
      return;
    }
    try {
      const f = await createObject(this.plugin.app, this.plugin.store, this.plugin.options.templatesFolder, { type: to, title: name, values: {}, links: {} });
      this.notes?.push({ name: f.basename, type: to });
      new Notice(`${this.plugin.store.label(to)} created: ${f.basename}`);
      await link(f);
    } catch (e) { new Notice(`It could not be created: ${(e as Error).message}`); }
  }
}

/** A picker for one property of a note, written into its front matter (plain YAML, as Obsidian writes it). Null when the
 *  field has no list and no links. */
export function openNotePicker(plugin: ObjectsPlugin, file: TFile, field: string, anchor: DOMRect, closed?: (how: 'escape' | 'done') => void): boolean {
  const type = plugin.store.typeOf(file);
  const cur: unknown = plugin.app.metadataCache.getFileCache(file)?.frontmatter?.[field];
  const p = pickerFor(plugin.store.schema, type, field, cur);
  if (!p || !type) return false;
  new OptionPicker(plugin, anchor, type, p, cur, async (next) => {
    await plugin.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => { fm[field] = next(fm[field]); });
  }, closed);
  return true;
}

/** A picker for a value that is not written yet (a form): `commit` keeps it. */
export function openDraftPicker(plugin: ObjectsPlugin, type: string, field: string, cur: unknown, anchor: DOMRect, commit: Commit): boolean {
  const p = pickerFor(plugin.store.schema, type, field, cur);
  if (!p) return false;
  new OptionPicker(plugin, anchor, type, p, cur, commit);
  return true;
}

/** What a property shows in a menu: its value, or a dash. */
export function shownValue(v: unknown): string {
  const list = Array.isArray(v) ? (v as unknown[]).map((x) => linkName(x) ?? String(x)) : currentValues(v).map((x) => linkName(x) ?? x);
  const t = list.filter(Boolean).join(', ');
  return t.length > 40 ? `${t.slice(0, 39)}…` : t || '–';
}

/** The note whose properties a view shows: a note's own, or the open note's in the File properties side pane (where
 *  ICOR Interface can put them). Null for any other view. */
export function propertiesFile(plugin: ObjectsPlugin, view: View): (() => TFile | null) | null {
  if (view instanceof MarkdownView) return () => view.file;
  if (view.getViewType() !== 'file-properties') return null;
  return () => (view as unknown as { file?: TFile | null }).file ?? plugin.app.workspace.getActiveFile();
}

/** Option pickers in the Properties of open notes. Obsidian has no public way to give a property its own editor, so this
 *  listens on each note's `.metadata-container` only (in the note, or in the File properties side pane): a click on the value of a property with a list (or links to a type)
 *  opens the picker instead of the text field. Alt-click, or Esc in the picker, leaves you in Obsidian's own field to type
 *  freely. Nothing is drawn into the note; every listener goes when the plugin unloads or the setting is turned off. */
export class OptionPickers {
  private boxes = new Map<HTMLElement, () => void>();
  /** after Esc the field gets the focus back to type in: that focus is not a request for the picker */
  private quietUntil = 0;
  private pointerAt = 0;

  constructor(private plugin: ObjectsPlugin) {}

  start() {
    const again = debounce(() => this.scan(), 80, true);
    this.plugin.registerEvent(this.plugin.app.workspace.on('layout-change', again));
    this.plugin.registerEvent(this.plugin.app.workspace.on('file-open', again));
    this.plugin.registerEvent(this.plugin.app.workspace.on('active-leaf-change', () => { closePicker(); again(); }));
    this.plugin.register(() => this.stop());
    this.scan();
  }

  /** Every listener off, every mark gone, an open picker closed. */
  stop() {
    for (const off of this.boxes.values()) off();
    this.boxes.clear();
    closePicker();
    for (const el of Array.from(document.querySelectorAll('[data-ico-pick]'))) el.removeAttribute('data-ico-pick');
  }

  scan() {
    if (!this.plugin.options.optionPickers) { this.stop(); return; }
    for (const [box, off] of this.boxes) if (!box.isConnected) { off(); this.boxes.delete(box); }
    this.plugin.app.workspace.iterateAllLeaves((leaf) => {
      const fileOf = propertiesFile(this.plugin, leaf.view);
      if (!fileOf) return;
      for (const box of Array.from(leaf.view.containerEl.querySelectorAll<HTMLElement>('.metadata-container'))) this.ensure(box, fileOf);
    });
  }

  /** Listens on a note's properties, once; `fileOf` names the note they are of (the side pane's changes as notes open). */
  ensure(box: HTMLElement, fileOf: () => TFile | null) {
    if (this.plugin.options.optionPickers && !this.boxes.has(box)) this.boxes.set(box, this.attach(box, fileOf));
  }

  /** Marks the rows that open a picker (a chevron on hover, a pointer). Called by PropertyMarks whenever it redraws. */
  mark(box: HTMLElement, file: TFile) {
    const on = this.plugin.options.optionPickers;
    const type = this.plugin.store.typeOf(file);
    const fm = this.plugin.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
    for (const row of Array.from(box.querySelectorAll<HTMLElement>('.metadata-property[data-property-key]'))) {
      const key = row.getAttribute('data-property-key') ?? '';
      const p = on ? pickerFor(this.plugin.store.schema, type, key, fm[key]) : null;
      if (!p) { if (row.hasAttribute('data-ico-pick')) row.removeAttribute('data-ico-pick'); continue; }
      if (row.getAttribute('data-ico-pick') !== p.kind) row.setAttribute('data-ico-pick', p.kind);
    }
  }

  /** The property a pointer or focus landed on, when it has a picker and the plugin should take it. */
  private hit(target: EventTarget | null, fileOf: () => TFile | null): { file: TFile; key: string; value: HTMLElement } | null {
    const node = target as Node | null;
    if (!node || typeof node.instanceOf !== 'function' || !this.plugin.options.optionPickers) return null;
    const el = node.instanceOf(Element) ? node : node.parentElement;
    const value = el?.closest<HTMLElement>('.metadata-property-value');
    const row = value?.closest<HTMLElement>('.metadata-property[data-property-key]');
    // links stay links (a click opens the note), a pill's × still removes it; a value-with-a-menu button (Objects' own
    // .ico-choice on a fresh note's row, ICOR Journal's Type) opens its menu, never this list over it (1.22.1)
    if (!value || !row || el?.closest('a, .internal-link, .metadata-link-inner, .multi-select-pill-remove-button, .clickable-icon, .ik-choice')) return null;
    const file = fileOf(), key = row.getAttribute('data-property-key') ?? '';
    if (!file || !key) return null;
    const fm = this.plugin.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
    return pickerFor(this.plugin.store.schema, this.plugin.store.typeOf(file), key, fm[key]) ? { file, key, value } : null;
  }

  private open(h: { file: TFile; key: string; value: HTMLElement }) {
    openNotePicker(this.plugin, h.file, h.key, h.value.getBoundingClientRect(), (how) => {
      // Esc: Obsidian's own field, to type freely (no picker for that focus)
      if (how !== 'escape' || !h.value.isConnected) return;
      const field = h.value.querySelector<HTMLElement>('[contenteditable="true"], input, .metadata-input-longtext');
      if (!field) return;
      this.quietUntil = Date.now() + 400;
      field.focus();
    });
  }

  private attach(box: HTMLElement, fileOf: () => TFile | null): () => void {
    const down = (ev: MouseEvent) => {
      this.pointerAt = Date.now();   // the focus a click brings is the click's, not a Tab's
      if (ev.button !== 0 || ev.altKey) return;
      const h = this.hit(ev.target, fileOf);
      if (!h) return;
      // Obsidian's text field does not take the focus: the picker opens instead
      ev.preventDefault();
      ev.stopPropagation();
      this.open(h);
    };
    const click = (ev: MouseEvent) => {
      if (ev.button !== 0 || ev.altKey || !this.hit(ev.target, fileOf)) return;
      ev.preventDefault();
      ev.stopPropagation();
    };
    const focus = (ev: FocusEvent) => {
      // Tab into a property with a list: the picker, as for a click
      if (Date.now() < this.quietUntil || Date.now() - this.pointerAt < 400) return;
      const h = this.hit(ev.target, fileOf);
      if (!h) return;
      (ev.target as HTMLElement).blur();
      this.open(h);
    };
    box.addEventListener('mousedown', down, true);
    box.addEventListener('click', click, true);
    box.addEventListener('focusin', focus, true);
    return () => {
      box.removeEventListener('mousedown', down, true);
      box.removeEventListener('click', click, true);
      box.removeEventListener('focusin', focus, true);
    };
  }
}
