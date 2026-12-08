import { AbstractInputSuggest, App, Modal, Notice, TFile, TFolder, normalizePath, prepareFuzzySearch, setIcon } from 'obsidian';
import type ObjectsPlugin from './main';
import { CHOICE_ICON, PLACES, addOption, fuzzyFilter, colourKey, creatableTypes, editType, fieldLabel, pluralLabel, renameObjectsView, templateEdit, typeProps, typeSwatches, withOption, type PropDef, type PropKind, type Schema, type TypeEdit, typeHex, type TypeSpec } from './core';
import { IconSuggest, objectsBaseFile } from './newtype';
import { placeVars, typeVars } from './typed-links';
import { actionBar, button, field as inputField, inkRoot, keepFootClear } from './ui';

/** The colour a type shows now: its own in the schema, else its stage's light. */
export function shownColour(plugin: ObjectsPlugin, type: string): string {
  return typeHex(plugin.store.schema, type) ?? PLACES.control;
}

/** The look of a colour on an element, the way a type of that colour shows: a place's tokens, or the hex itself. */
function colourVars(hex: string): Record<string, string> {
  const place = (Object.keys(PLACES) as (keyof typeof PLACES)[]).find((k) => PLACES[k].toLowerCase() === hex.toLowerCase()) ?? null;
  return placeVars(place ? { place, hex: null } : { place: null, hex });
}

/** Writes one type's schema entry, through Obsidian (the file is in the vault). */
async function writeSpec(plugin: ObjectsPlugin, type: string, patch: (spec: Record<string, unknown>) => Record<string, unknown>) {
  const f = plugin.app.vault.getAbstractFileByPath(normalizePath(plugin.options.schemaPath));
  if (!(f instanceof TFile)) throw new Error('no _System/schema.json');
  await plugin.app.vault.process(f, (text) => {
    const s = JSON.parse(text) as { types: Record<string, Record<string, unknown>> };
    const spec = s.types[type];
    if (!spec) throw new Error(`there is no type ${type}`);
    s.types[type] = patch(spec);
    return JSON.stringify(s, null, 2) + '\n';
  });
}

async function refreshAll(plugin: ObjectsPlugin) {
  await plugin.store.load();
  plugin.refreshTypedLinks();
  plugin.baseLook?.refresh();
  plugin.typeBadges?.drawAll();
  plugin.propertyMarks?.markAll();
}

/** One more option in a type's list, added on the fly (a picker's "Add … as an option"): written into the type that holds
 *  the list (a kind of a type adds to its parent's), read fresh from the file so nothing else in it is lost. */
export async function addTypeOption(plugin: ObjectsPlugin, type: string, field: string, value: string): Promise<string> {
  const { type: owner } = addOption(plugin.store.schema, type, field, value);   // throws before anything is written
  await writeSpec(plugin, owner, (spec) => withOption(spec as unknown as TypeSpec, field, value) as unknown as Record<string, unknown>);
  await refreshAll(plugin);
  return owner;
}

/** The quick change from the badge or a base view: the colour and the icon only, applied as you pick them. */
export async function setLook(plugin: ObjectsPlugin, type: string, look: { color?: string; icon?: string }) {
  // a palette colour is written as its key ("teams"), so the type follows the palette; a colour of one's own as its hex
  const color = look.color ? colourKey(plugin.store.schema, look.color) : undefined;
  await writeSpec(plugin, type, (spec) => ({ ...spec, ...(color ? { color } : {}), ...(look.icon ? { icon: look.icon } : {}) }));
  await refreshAll(plugin);
}

/** What an edit does to the notes, counted before anything is written. */
function consequences(plugin: ObjectsPlugin, type: string, r: ReturnType<typeof editType>, folderFrom: string | null, folderTo: string | null): string[] {
  const notes = plugin.store.notesOf(type);
  const has = (field: string) => notes.filter((n) => field in (plugin.app.metadataCache.getFileCache(n)?.frontmatter ?? {})).length;
  const out: string[] = [];
  for (const [a, b] of r.renamed) {
    const n = has(a);
    if (n) out.push(`${fieldLabel(a)} is renamed ${fieldLabel(b)} in ${n} ${n === 1 ? 'note' : 'notes'}, with its value.`);
  }
  for (const f of r.removed) {
    const n = has(f);
    if (n) out.push(`${fieldLabel(f)} leaves the type; ${n} ${n === 1 ? 'note keeps its value' : 'notes keep their values'} (nothing is deleted).`);
  }
  if (folderFrom && folderTo && folderFrom !== folderTo && notes.length) out.push(`The folder ${folderFrom} becomes ${folderTo}, with its ${notes.length} ${notes.length === 1 ? 'note' : 'notes'}; links follow.`);
  return out;
}

/** Saves an edit: the schema, the template, renamed fields in the notes, the folder and the view's name. Asks first when
 *  notes are affected. */
export async function saveTypeEdit(plugin: ObjectsPlugin, type: string, edit: TypeEdit): Promise<boolean> {
  const app = plugin.app, before = plugin.store.schema.types[type];
  if (!before) throw new Error(`there is no type ${type}`);
  const r = editType(before, edit);
  const from = before.folder ? normalizePath(before.folder) : null, to = r.spec.folder ? normalizePath(r.spec.folder) : null;
  if (from && to && from !== to) {
    if (app.vault.getAbstractFileByPath(to)) throw new Error(`${to} exists already; pick another folder`);
    const inside = creatableTypes(plugin.store.schema).filter((t) => t !== type && (plugin.store.schema.types[t]?.folder ?? '').startsWith(from + '/'));
    if (inside.length) throw new Error(`${from} holds the folder of ${inside.map((t) => plugin.store.label(t)).join(', ')}; move that first`);
  }
  const said = consequences(plugin, type, r, from, to);
  if (said.length && !(await confirm(app, `Change the ${before.label} type?`, said))) return false;

  await writeSpec(plugin, type, () => r.spec as unknown as Record<string, unknown>);
  // the template: new notes get the new properties
  const tpl = app.vault.getAbstractFileByPath(normalizePath(`${plugin.options.templatesFolder}/${before.template ?? `${type}.md`}`));
  if (tpl instanceof TFile) {
    const kindOf = (f: string): PropKind => (r.spec.links[f] ? (r.spec.links[f]?.many ? 'links' : 'link') : 'text');
    const added = r.added.map((f) => ({ field: f, kind: kindOf(f) }));
    await app.vault.process(tpl, (t) => templateEdit(t, { renamed: r.renamed, removed: r.removed, added }));
  }
  // renamed fields, in the notes of this type, with their values (the person said yes above)
  if (r.renamed.length) {
    for (const n of plugin.store.notesOf(type)) {
      const fm = app.metadataCache.getFileCache(n)?.frontmatter ?? {};
      if (!r.renamed.some(([a]) => a in fm)) continue;
      await app.fileManager.processFrontMatter(n, (x: Record<string, unknown>) => {
        for (const [a, b] of r.renamed) if (a in x && !(b in x)) { x[b] = x[a]; delete x[a]; }
      });
    }
  }
  // the folder, with its notes and the type's own table; links follow (Obsidian's file manager)
  if (from && to && from !== to) {
    const folder = app.vault.getAbstractFileByPath(from);
    if (folder instanceof TFolder) {
      const parent = to.split('/').slice(0, -1).join('/');
      if (parent && !app.vault.getAbstractFileByPath(parent)) await app.vault.createFolder(parent);
      await app.fileManager.renameFile(folder, to);
    }
    const base = app.vault.getAbstractFileByPath(normalizePath(`${to}/${pluralLabel(type, before)}.base`));
    if (base instanceof TFile) await app.vault.process(base, (t) => t.split(`file.inFolder(${JSON.stringify(from)})`).join(`file.inFolder(${JSON.stringify(to)})`));
  }
  // the view in Objects.base takes the new name
  if (before.label !== r.spec.label) {
    const all = objectsBaseFile(app);
    if (all) await app.vault.process(all, (t) => renameObjectsView(t, type, pluralLabel(type, r.spec)));
  }
  await refreshAll(plugin);
  new Notice(`${r.spec.label} is saved`);
  return true;
}

function confirm(app: App, title: string, lines: string[]): Promise<boolean> {
  return new Promise((done) => {
    const m = new (class extends Modal {
      private answered = false;
      override onOpen() {
        this.modalEl.addClass('ico-modal');
        inkRoot(this.modalEl);
        this.setTitle(title);
        const ul = this.contentEl.createEl('ul', { cls: 'ico-modal__desc ico-retype' });
        for (const l of lines) ul.createEl('li', { text: l });
        const foot = actionBar(this.contentEl, [[['esc'], 'cancel']]);
        button(foot, 'Cancel').addEventListener('click', () => this.close());
        const yes = () => { this.answered = true; done(true); this.close(); };
        button(foot, 'Change it', { kind: 'primary', keys: ['↵'] }).addEventListener('click', yes);
        this.scope.register([], 'Enter', () => { yes(); return false; });
      }
      override onClose() { this.contentEl.empty(); if (!this.answered) done(false); }
    })(app);
    m.open();
  });
}

const PLACE_NAMES: Record<string, string> = { input: 'Input blue', control: 'Control green', output: 'Output pink', refine: 'Refine orange (goals)', teams: 'ICOR for Teams purple (projects)', gold: 'Gold', aynic: 'AYNIC teal' };

/** Colour swatches (the schema's palette, then INKLINE's other place lights) and a colour of your own, for a type. The
 *  chosen one holds a check. */
function swatches(parent: HTMLElement, schema: Schema, current: string, pick: (c: string) => void) {
  const row = parent.createDiv({ cls: 'ico-swatches', attr: { role: 'radiogroup', 'aria-label': 'Colour' } });
  const all = [...new Set([...typeSwatches(schema).map((c) => c.toLowerCase()), current.toLowerCase()])];
  const mark = (c: string) => row.querySelectorAll<HTMLElement>('.ico-swatch').forEach((b) => {
    const on = b.getAttribute('data-colour') === c;
    b.toggleClass('is-sel', on);
    b.setAttr('aria-checked', String(on));
    b.empty();
    if (on) setIcon(b, 'check');
  });
  for (const c of all) {
    const key = colourKey(schema, c), place = key.startsWith('#') ? undefined : key;
    const b = row.createEl('button', { cls: 'ico-swatch', attr: { type: 'button', role: 'radio', 'aria-label': place ? (PLACE_NAMES[place] ?? place) : c, 'data-colour': c } });
    b.setCssProps(colourVars(c));
    b.addEventListener('click', () => { mark(c); pick(c); });
  }
  const own = row.createEl('input', { cls: 'ico-swatch-own', attr: { type: 'color', 'aria-label': 'A colour of your own' } });
  own.value = /^#[0-9a-f]{6}$/i.test(current) ? current : PLACES.control;
  own.addEventListener('change', () => { mark(''); pick(own.value); });
  mark(current.toLowerCase());
}

function iconPicker(app: App, parent: HTMLElement, current: string, pick: (icon: string) => void) {
  const wrap = parent.createDiv({ cls: 'ico-icon-pick' });
  const preview = wrap.createSpan({ cls: 'ico-icon-pick__preview' });
  setIcon(preview, current);
  const input = inputField(wrap, { type: 'text', placeholder: 'Search icons', 'aria-label': 'Icon' }, { icon: 'search' });
  input.value = current;
  new IconSuggest(app, input, (icon) => { setIcon(preview, icon); pick(icon); });
  return input;
}

/** Colour and icon, right from a note's badge or a base view: each pick is saved at once. */
export class TypeLookModal extends Modal {
  constructor(private plugin: ObjectsPlugin, private type: string) { super(plugin.app); }

  override onOpen() {
    const spec = this.plugin.store.schema.types[this.type];
    if (!spec) { this.close(); return; }
    this.modalEl.addClass('ico-modal');
    inkRoot(this.modalEl);
    this.setTitle(`${spec.label}: colour and icon`);
    this.contentEl.createDiv({ cls: 'ico-modal__desc', text: `Every ${spec.label.toLowerCase()} shows them: its badge, links to it, its view in the bases.` });
    swatches(this.contentEl, this.plugin.store.schema, shownColour(this.plugin, this.type), (c) => { void setLook(this.plugin, this.type, { color: c }); });
    iconPicker(this.app, this.contentEl, spec.icon ?? 'shapes', (icon) => { void setLook(this.plugin, this.type, { icon }); });
    // esc shows once, on Done (run 3, #12)
    const foot = actionBar(this.contentEl);
    button(foot, 'All of the type…').addEventListener('click', () => { this.close(); new EditTypeModal(this.plugin, this.type).open(); });
    button(foot, 'Done', { kind: 'primary', keys: ['esc'] }).addEventListener('click', () => this.close());
  }

  override onClose() { this.contentEl.empty(); }
}

const KINDS: [PropKind, string, string][] = [
  ['text', 'Text', 'Anything you type'],
  ['choice', 'One of a list', 'Pick from the options you set'],
  ['link', 'One object', 'A link to one note of a type'],
  ['links', 'Several objects', 'Links to notes of a type'],
];

/** A folder of the vault, as you type its name. */
class FolderSuggest extends AbstractInputSuggest<string> {
  constructor(app: App, input: HTMLInputElement, picked: (path: string) => void) {
    super(app, input);
    this.limit = 30;
    keepFootClear(this, input);
    this.onSelect((v) => { this.setValue(v); this.close(); picked(v); });
  }
  protected getSuggestions(query: string): string[] {
    const all = this.app.vault.getAllLoadedFiles().filter((f): f is TFolder => f instanceof TFolder && !!f.path && f.path !== '/' && !f.path.startsWith('.') && !f.path.startsWith('_System'))
      .map((f) => f.path).sort((a, b) => a.localeCompare(b));
    // Obsidian's fuzzy search, best first, accents folded: "cafe" finds "Café" (1.6.4)
    return fuzzyFilter(all, (p) => p, query, prepareFuzzySearch);
  }
  renderSuggestion(path: string, el: HTMLElement) {
    el.addClass('ico-folder-suggest');
    setIcon(el.createSpan({ cls: 'ico-folder-suggest__icon' }), 'folder');
    el.createSpan({ text: path });
  }
}

/** Everything about a type in one place (2026-11-29): the type's icon, name
 *  and colour on top, its folder, then its properties as one list. Each property reads as words with chips for what it
 *  holds; a click opens it in place to change its name, what it holds, its options or the type it links to. Drag to
 *  reorder, the bin on hover takes one out. Nothing is written until Save, and Save asks first when notes are affected
 *  (a property renamed or taken out, the folder moved). */
export class EditTypeModal extends Modal {
  private edit: TypeEdit;
  private openAt = -1;
  private dragFrom = -1;

  constructor(private plugin: ObjectsPlugin, private type: string, private focusField?: string) {
    super(plugin.app);
    const spec = plugin.store.schema.types[type];
    this.edit = { label: spec?.label ?? '', icon: spec?.icon ?? 'shapes', color: spec?.color ?? null, folder: spec?.folder ?? '', props: spec ? typeProps(spec) : [] };
    if (focusField) this.openAt = this.edit.props.findIndex((p) => p.was === focusField);
  }

  override onOpen() {
    const spec = this.plugin.store.schema.types[this.type];
    if (!spec) { this.close(); return; }
    this.modalEl.addClass('ico-modal', 'ico-type-ed');
    inkRoot(this.modalEl);
    this.modalEl.setCssProps(colourVars(shownColour(this.plugin, this.type)));
    const { contentEl } = this;

    // the crumb: Object types / Note
    const crumb = contentEl.createDiv({ cls: 'ico-type-ed__crumb' });
    setIcon(crumb.createSpan({ cls: 'ico-type-ed__crumb-icon' }), 'shapes');
    crumb.createSpan({ text: 'Object types' });
    crumb.createSpan({ cls: 'ico-type-ed__crumb-sep', text: '/' });
    // the type's name opens the other types: their settings, one click away (2026-11-29)
    const switcher = crumb.createEl('button', { cls: 'ico-type-ed__switch', attr: { type: 'button', 'aria-label': 'Edit another type', 'aria-haspopup': 'menu' } });
    const crumbName = switcher.createSpan({ cls: 'ico-type-ed__crumb-name', text: this.edit.label });
    setIcon(switcher.createSpan({ cls: 'ico-type-ed__switch-icon' }), 'chevrons-up-down');
    const start = JSON.stringify(this.edit);
    // the list of types, drawn in the window itself (an Obsidian menu closes again at once inside a modal)
    const crumbWrap = crumb;
    crumbWrap.addClass('has-switch');
    const pick = async (t: string) => {
      if (t === this.type) return;
      if (JSON.stringify(this.edit) !== start && !(await confirm(this.app, `Leave the ${spec.label} type unsaved?`, ['What you changed here is not saved.']))) return;
      this.close();
      new EditTypeModal(this.plugin, t).open();
    };
    switcher.addEventListener('click', (ev) => {
      ev.preventDefault(); ev.stopPropagation();
      const open = crumbWrap.querySelector('.ico-type-ed__types');
      if (open) { open.remove(); return; }
      const box = crumbWrap.createDiv({ cls: 'ik-float ico-type-ed__types', attr: { role: 'menu', 'aria-label': 'Edit another type' } });
      for (const t of creatableTypes(this.plugin.store.schema).filter((x) => x !== 'journal')) {
        const b = box.createEl('button', { cls: 'ik-row ik-row--dense ico-type-ed__type', attr: { type: 'button', role: 'menuitem' } });
        b.toggleClass('is-current', t === this.type);
        b.toggleClass('is-sel', t === this.type);
        const ic = b.createSpan({ cls: 'ik-row__icon ico-type-ed__type-icon', attr: { 'data-ico-type': t } });
        ic.setCssProps(typeVars(this.plugin.store, t));
        setIcon(ic, this.plugin.store.icon(t));
        b.createSpan({ cls: 'ik-row__title', text: this.plugin.store.label(t) });
        if (t === this.type) setIcon(b.createSpan({ cls: 'ik-row__end ico-type-ed__type-check' }), 'check');
        b.addEventListener('click', (e2) => { e2.stopPropagation(); box.remove(); void pick(t); });
      }
      const away = (e2: MouseEvent) => { if (!crumbWrap.contains(e2.target as Node)) { box.remove(); this.modalEl.removeEventListener('mousedown', away, true); } };
      this.modalEl.addEventListener('mousedown', away, true);
      box.querySelector<HTMLElement>('.is-current')?.focus();
    });

    // icon, name, colour, folder
    const head = contentEl.createDiv({ cls: 'ico-type-ed__head' });
    const iconCol = head.createDiv({ cls: 'ico-type-ed__field' });
    iconCol.createDiv({ cls: 'ico-type-ed__label', text: 'Icon' });
    const iconBtn = iconCol.createEl('button', { cls: 'ico-type-ed__icon', attr: { type: 'button', 'aria-label': 'Change the icon' } });
    setIcon(iconBtn, this.edit.icon);
    const nameCol = head.createDiv({ cls: 'ico-type-ed__field is-wide' });
    nameCol.createDiv({ cls: 'ico-type-ed__label', text: 'Name' });
    const name = inputField(nameCol, { type: 'text', 'aria-label': 'Name' });
    name.value = this.edit.label;
    name.addEventListener('input', () => { this.edit.label = name.value; crumbName.setText(name.value); });
    const iconSearch = contentEl.createDiv({ cls: 'ico-type-ed__icon-search' });
    iconSearch.hide();
    iconBtn.addEventListener('click', () => {
      if (iconSearch.isShown()) { iconSearch.hide(); return; }
      iconSearch.empty(); iconSearch.show();
      const input = iconPicker(this.app, iconSearch, this.edit.icon, (icon) => { this.edit.icon = icon; setIcon(iconBtn, icon); iconSearch.hide(); });
      input.value = ''; input.focus();
    });
    head.after(iconSearch);
    const colour = contentEl.createDiv({ cls: 'ico-type-ed__field' });
    colour.createDiv({ cls: 'ico-type-ed__label', text: 'Colour' });
    swatches(colour, this.plugin.store.schema, shownColour(this.plugin, this.type), (c) => { this.edit.color = colourKey(this.plugin.store.schema, c); this.modalEl.setCssProps(colourVars(c)); });
    const folderRow = contentEl.createDiv({ cls: 'ico-type-ed__field' });
    folderRow.createDiv({ cls: 'ico-type-ed__label', text: 'Folder' });
    const folder = inputField(folderRow, { type: 'text', 'aria-label': 'Folder', placeholder: 'Pick or type a folder' }, { icon: 'folder' });
    folder.value = this.edit.folder;
    folder.addEventListener('input', () => { this.edit.folder = folder.value; });
    new FolderSuggest(this.app, folder, (p) => { this.edit.folder = p; });
    const n = this.plugin.store.notesOf(this.type).length;
    folderRow.createDiv({ cls: 'ico-type-ed__hint', text: `New ${pluralLabel(this.type, spec).toLowerCase()} are made here. ${n} ${n === 1 ? 'note is' : 'notes are'} of this type now; a new folder moves them, links follow.` });

    // properties
    const sec = contentEl.createDiv({ cls: 'ico-type-ed__section' });
    sec.createDiv({ cls: 'ik-section-head ico-type-ed__title', text: 'Properties' });
    sec.createDiv({ cls: 'ico-type-ed__hint', text: `What every ${spec.label.toLowerCase()} has. Click one to change it, drag to reorder.` });
    const list = sec.createDiv({ cls: 'ico-type-ed__props' });
    this.drawProps(list);
    const add = button(sec, 'Add property', { kind: 'ghost', small: true, icon: 'plus', cls: 'ico-type-ed__add' });
    add.addEventListener('click', () => {
      this.edit.props.push({ field: '', was: null, kind: 'text' });
      this.openAt = this.edit.props.length - 1;
      this.drawProps(list, true);
    });

    const foot = actionBar(contentEl, [[['esc'], 'cancel']]);
    button(foot, 'Cancel').addEventListener('click', () => this.close());
    button(foot, 'Save', { kind: 'primary', keys: ['⌘', '↵'] }).addEventListener('click', () => { void this.save(); });
    this.scope.register(['Mod'], 'Enter', () => { void this.save(); return false; });
  }

  /** The icon a property shows: what it holds, or the type it links to. */
  private propIcon(p: PropDef): string {
    if (p.kind === 'link' || p.kind === 'links') return this.plugin.store.icon(p.to ?? null);
    return p.kind === 'choice' ? CHOICE_ICON : 'text';
  }

  private drawProps(list: HTMLElement, focusName = false) {
    list.empty();
    const types = creatableTypes(this.plugin.store.schema).filter((t) => t !== 'journal');
    this.edit.props.forEach((p, i) => {
      const item = list.createDiv({ cls: 'ico-type-ed__prop', attr: { 'data-field': p.was ?? '' } });
      item.toggleClass('is-open', i === this.openAt);
      const row = item.createDiv({ cls: 'ico-type-ed__prop-row', attr: { role: 'button', tabindex: '0', 'aria-expanded': String(i === this.openAt) } });
      const grip = row.createSpan({ cls: 'ico-type-ed__grip', attr: { 'aria-label': 'Drag to reorder', draggable: 'true' } });
      setIcon(grip, 'grip-vertical');
      const ic = row.createSpan({ cls: 'ico-type-ed__prop-icon' });
      setIcon(ic, this.propIcon(p));
      if ((p.kind === 'link' || p.kind === 'links') && p.to) { ic.setAttr('data-ico-type', p.to); ic.setCssProps(typeVars(this.plugin.store, p.to)); }
      row.createSpan({ cls: 'ico-type-ed__prop-name', text: p.field.trim() ? fieldLabel(p.field.trim().replace(/\s+/g, '_')) : 'New property' });
      const chips = row.createSpan({ cls: 'ico-type-ed__chips' });
      const chip = (text: string, icon?: string, type?: string) => {
        const c = chips.createSpan({ cls: 'ik-chip ico-type-ed__chip' });
        if (icon) setIcon(c.createSpan({ cls: 'ico-type-ed__chip-icon' }), icon);
        c.createSpan({ text });
        if (type) { c.addClass('is-typed', 'ik-chip--place'); c.setAttr('data-ico-type', type); c.setCssProps(typeVars(this.plugin.store, type)); }
      };
      if (p.kind === 'text') chip('Text');
      else if (p.kind === 'choice') { chip('One of a list'); const v = (p.values ?? []).map((x) => x.trim()).filter(Boolean); chip(v.length ? `${v.length} option${v.length === 1 ? '' : 's'}` : 'No options yet'); }
      else { chip(p.kind === 'link' ? 'One object' : 'Several objects'); if (p.to) chip(this.plugin.store.label(p.to), this.plugin.store.icon(p.to), p.to); }
      const bin = row.createEl('button', { cls: 'clickable-icon ico-type-ed__bin', attr: { type: 'button', 'aria-label': 'Take it out of the type' } });
      setIcon(bin, 'trash-2');
      bin.addEventListener('click', (ev) => { ev.stopPropagation(); this.edit.props.splice(i, 1); if (this.openAt === i) this.openAt = -1; else if (this.openAt > i) this.openAt--; this.drawProps(list); });
      const toggle = () => { this.openAt = this.openAt === i ? -1 : i; this.drawProps(list, this.openAt === i); };
      row.addEventListener('click', toggle);
      row.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); toggle(); } });

      // drag to reorder, by the grip
      grip.addEventListener('dragstart', (ev) => { this.dragFrom = i; item.addClass('is-dragging'); ev.dataTransfer?.setData('text/plain', String(i)); ev.dataTransfer?.setDragImage(item, 10, 10); });
      grip.addEventListener('dragend', () => { item.removeClass('is-dragging'); list.querySelectorAll('.is-drop').forEach((e) => e.removeClass('is-drop')); });
      item.addEventListener('dragover', (ev) => { if (this.dragFrom < 0) return; ev.preventDefault(); list.querySelectorAll('.is-drop').forEach((e) => e.removeClass('is-drop')); item.addClass('is-drop'); });
      item.addEventListener('drop', (ev) => {
        ev.preventDefault();
        const from = this.dragFrom; this.dragFrom = -1;
        if (from < 0 || from === i) { this.drawProps(list); return; }
        const openField = this.edit.props[this.openAt];
        const [moved] = this.edit.props.splice(from, 1);
        if (moved) this.edit.props.splice(i, 0, moved);
        this.openAt = openField ? this.edit.props.indexOf(openField) : -1;
        this.drawProps(list);
      });

      if (i !== this.openAt) return;
      // the property, open: its name, what it holds, its options or its type
      const body = item.createDiv({ cls: 'ico-type-ed__prop-body' });
      const nameField = body.createDiv({ cls: 'ico-type-ed__field' });
      nameField.createDiv({ cls: 'ico-type-ed__label', text: 'Name' });
      const nameEl = inputField(nameField, { type: 'text', placeholder: 'Property name', 'aria-label': 'Property name' });
      nameEl.value = p.field.replace(/_/g, ' ');
      nameEl.addEventListener('input', () => { p.field = nameEl.value; row.querySelector('.ico-type-ed__prop-name')?.setText(p.field.trim() ? fieldLabel(p.field.trim().replace(/\s+/g, '_')) : 'New property'); });
      if (p.was && p.was !== p.field.trim().replace(/\s+/g, '_')) nameField.createDiv({ cls: 'ico-type-ed__hint', text: `Renamed from ${fieldLabel(p.was)}: its value moves with it.` });
      const kindField = body.createDiv({ cls: 'ico-type-ed__field' });
      kindField.createDiv({ cls: 'ico-type-ed__label', text: 'Holds' });
      const seg = kindField.createDiv({ cls: 'ico-type-ed__kinds', attr: { role: 'radiogroup', 'aria-label': 'What it holds' } });
      for (const [k, label, hint] of KINDS) {
        const b = seg.createEl('button', { cls: 'ico-type-ed__kind', attr: { type: 'button', role: 'radio', 'aria-checked': String(p.kind === k), 'aria-label': `${label}: ${hint}` } });
        b.toggleClass('is-sel', p.kind === k);
        b.createSpan({ cls: 'ico-type-ed__kind-name', text: label });
        b.createSpan({ cls: 'ico-type-ed__kind-hint', text: hint });
        b.addEventListener('click', () => { p.kind = k; if ((k === 'link' || k === 'links') && (!p.to || !types.includes(p.to))) p.to = types[0]; this.drawProps(list); });
      }
      if (p.kind === 'choice') {
        const optField = body.createDiv({ cls: 'ico-type-ed__field' });
        optField.createDiv({ cls: 'ico-type-ed__label', text: 'Options' });
        const opts = optField.createDiv({ cls: 'ico-type-ed__options' });
        const values = () => (p.values ?? []).map((x) => x.trim()).filter(Boolean);
        const drawOpts = () => {
          opts.empty();
          values().forEach((v, j) => {
            const o = opts.createSpan({ cls: 'ik-chip ico-type-ed__option' });
            o.createSpan({ text: v });
            const x = o.createEl('button', { cls: 'ico-type-ed__option-x', attr: { type: 'button', 'aria-label': `Remove ${v}` } });
            setIcon(x, 'x');
            x.addEventListener('click', () => { const vs = values(); vs.splice(j, 1); p.values = vs; drawOpts(); row.querySelector('.ico-type-ed__chips')?.lastElementChild?.setText(vs.length ? `${vs.length} option${vs.length === 1 ? '' : 's'}` : 'No options yet'); });
          });
          const input = opts.createEl('input', { cls: 'ico-type-ed__option-add', attr: { type: 'text', placeholder: 'Add an option and press Enter', 'aria-label': 'Add an option' } });
          input.addEventListener('keydown', (ev) => {
            if (ev.key !== 'Enter' || !input.value.trim()) return;
            ev.preventDefault(); ev.stopPropagation();
            const vs = values(); if (!vs.includes(input.value.trim())) vs.push(input.value.trim()); p.values = vs;
            drawOpts();
            opts.querySelector<HTMLInputElement>('.ico-type-ed__option-add')?.focus();
          });
        };
        drawOpts();
      } else if (p.kind === 'link' || p.kind === 'links') {
        const toField = body.createDiv({ cls: 'ico-type-ed__field' });
        toField.createDiv({ cls: 'ico-type-ed__label', text: 'Links to' });
        const t = toField.createEl('select', { cls: 'dropdown', attr: { 'aria-label': 'Links to' } });
        for (const x of types) t.createEl('option', { text: this.plugin.store.label(x), value: x });
        t.value = p.to ?? '';
        t.addEventListener('change', () => { p.to = t.value; this.drawProps(list); });
      }
      const done = button(body, 'Done', { small: true, cls: 'ico-type-ed__done' });
      done.addEventListener('click', () => { this.openAt = -1; this.drawProps(list); });
      if (focusName || (this.focusField && p.was === this.focusField)) { this.focusField = undefined; window.setTimeout(() => { nameEl.focus(); item.scrollIntoView({ block: 'nearest' }); }, 0); }
    });
  }

  private async save() {
    try {
      if (await saveTypeEdit(this.plugin, this.type, this.edit)) this.close();
    } catch (e) { new Notice((e as Error).message); }
  }

  override onClose() { this.contentEl.empty(); }
}
