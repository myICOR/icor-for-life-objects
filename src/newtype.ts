import { AbstractInputSuggest, App, Modal, Notice, TFile, TFolder, getIconIds, normalizePath, prepareFuzzySearch, setIcon } from 'obsidian';
import { segmentedControl } from './icor-kit';
import type ObjectsPlugin from './main';
import { OBJECTS_BASE, OBJECTS_BASE_BEFORE, addObjectsView, fuzzyFilter, buildType, isAddedType, noun, parentChoices, plural, pluralLabel, removeObjectsView, singular, typeBase, type NewTypeInput } from './core';
import { actionBar, button, field as inputField, inkRoot, keepFootClear } from './ui';
import { SHIPPED } from './vaultschema';

/** Objects.base: in 11 Databases, or where it was before (05 Databases, 07 Databases, or the top of the vault in the first 3.0 builds). */
export function objectsBaseFile(app: App): TFile | null {
  const f = [OBJECTS_BASE, ...OBJECTS_BASE_BEFORE].map((p) => app.vault.getAbstractFileByPath(p)).find((x) => x) ?? null;
  return f instanceof TFile ? f : null;
}

/** Writes a new type into _System/schema.json, its template into the templates folder, and makes its folder. */
export async function addType(plugin: ObjectsPlugin, input: NewTypeInput): Promise<string> {
  const app = plugin.app;
  const { id, spec, template } = buildType(plugin.store.schema, input);
  const schemaPath = normalizePath(plugin.options.schemaPath);
  const f = app.vault.getAbstractFileByPath(schemaPath);
  const write = (text: string) => {
    const s = JSON.parse(text) as { types: Record<string, unknown> };
    if (s.types[id]) throw new Error(`a type called ${input.name} exists already`);
    s.types[id] = spec;
    return JSON.stringify(s, null, 2) + '\n';
  };
  if (f instanceof TFile) await app.vault.process(f, write);
  else await app.vault.adapter.write(schemaPath, write(await app.vault.adapter.read(schemaPath)));
  const tpl = normalizePath(`${plugin.options.templatesFolder}/${spec.template ?? `${id}.md`}`);
  if (!app.vault.getAbstractFileByPath(tpl)) await app.vault.create(tpl, template);
  let at = '';
  for (const part of normalizePath(spec.folder ?? '').split('/')) {
    at = at ? `${at}/${part}` : part;
    const have = app.vault.getAbstractFileByPath(at);
    if (!have) await app.vault.createFolder(at);
    else if (!(have instanceof TFolder)) throw new Error(`${at} is a file, not a folder`);
  }
  // the type's own table in its folder, and a view in Objects.base (all objects, a view per type)
  const base = normalizePath(`${spec.folder}/${pluralLabel(id, spec)}.base`);
  if (!app.vault.getAbstractFileByPath(base)) await app.vault.create(base, typeBase(id, spec));
  const all = objectsBaseFile(app);
  if (all) {
    let reshaped = false;
    await app.vault.process(all, (t) => { const n = addObjectsView(t, id, spec); if (n === null) { reshaped = true; return t; } return n; });
    if (reshaped) new Notice(`${all.name} has a shape of its own, so it has no view for ${spec.label} yet; ${base} shows them.`);
  }
  await plugin.store.load();
  plugin.refreshTypedLinks();
  plugin.addLineCommand(id);
  return id;
}

/** How many objects a type has: a type can be removed only when it has none. */
export const objectCount = (plugin: ObjectsPlugin, type: string) => plugin.store.notesOf(type).length;

/** Takes back a type someone added, while no object has it: its schema entry, template, base, view and empty folder. */
export async function removeType(plugin: ObjectsPlugin, type: string): Promise<void> {
  const app = plugin.app, spec = plugin.store.schema.types[type];
  if (!spec || !isAddedType(plugin.store.schema, type, SHIPPED)) throw new Error('only a type you added can be removed here');
  const n = objectCount(plugin, type);
  if (n) throw new Error(`${n} ${n === 1 ? spec.label.toLowerCase() : pluralLabel(type, spec).toLowerCase()} still exist${n === 1 ? 's' : ''}; delete or retype them first`);
  const f = app.vault.getAbstractFileByPath(normalizePath(plugin.options.schemaPath));
  const drop = (text: string) => { const s = JSON.parse(text) as { types: Record<string, unknown> }; delete s.types[type]; return JSON.stringify(s, null, 2) + '\n'; };
  if (f instanceof TFile) await app.vault.process(f, drop);
  const gone = async (path: string) => { const x = app.vault.getAbstractFileByPath(normalizePath(path)); if (x) await app.fileManager.trashFile(x); };
  await gone(`${plugin.options.templatesFolder}/${spec.template ?? `${type}.md`}`);
  await gone(`${spec.folder}/${pluralLabel(type, spec)}.base`);
  const folder = spec.folder ? app.vault.getAbstractFileByPath(spec.folder) : null;
  if (folder instanceof TFolder && !folder.children.length) await app.fileManager.trashFile(folder);
  const all = objectsBaseFile(app);
  if (all) await app.vault.process(all, (t) => removeObjectsView(t, type));
  await plugin.store.load();
  plugin.refreshTypedLinks();
  plugin.removeLineCommand(type);
}

export class IconSuggest extends AbstractInputSuggest<string> {
  constructor(app: App, input: HTMLInputElement, picked: (icon: string) => void) {
    super(app, input);
    this.limit = 40;
    keepFootClear(this, input);
    this.onSelect((v) => { this.setValue(v); this.close(); picked(v); });
  }
  protected getSuggestions(query: string): string[] {
    const ids = getIconIds().map((i) => i.replace(/^lucide-/, ''));
    const q = query.trim();
    if (!q) return ids.slice(0, 40);
    return fuzzyFilter(ids, (id) => id, q, prepareFuzzySearch);
  }
  renderSuggestion(icon: string, el: HTMLElement) {
    el.addClass('ico-mention');
    setIcon(el.createSpan({ cls: 'ico-mention__icon' }), icon);
    el.createSpan({ cls: 'ico-mention__text', text: icon });
  }
}

/** New type: a name, where it lives, an icon, a few fields. Keyboard all the way: Enter moves on, ⌘↵ creates. */
export class NewTypeModal extends Modal {
  private input: NewTypeInput;
  private folderTouched = false;

  constructor(private plugin: ObjectsPlugin, name: string, private done: (id: string) => void) {
    super(plugin.app);
    const n = singular(name.trim().replace(/[-_]+/g, ' '));
    const cap = n.charAt(0).toUpperCase() + n.slice(1);
    this.input = { name: cap, folderName: plural(cap), world: 'inner', icon: 'box', fields: [], connect: true };
  }

  override onOpen() {
    const { contentEl } = this;
    this.modalEl.addClass('ico-modal');
    inkRoot(this.modalEl);
    this.setTitle('New type');
    contentEl.createDiv({ cls: 'ico-modal__desc', text: 'A new kind of object for your vault, like a tool, a recipe or a trip. You can link it with @ right after.' });
    const stops: HTMLElement[] = [];
    const next = (from: HTMLElement) => { const n = stops.slice(stops.indexOf(from) + 1).find((x) => x.offsetParent !== null); if (n) n.focus(); else void this.submit(); };
    this.scope.register(['Mod'], 'Enter', () => { void this.submit(); return false; });
    const row = (label: string, hint?: string) => {
      const f = contentEl.createDiv({ cls: 'ico-field-row' });
      const l = f.createDiv({ cls: 'ico-field-row__label' });
      l.createSpan({ text: label });
      if (hint) l.createSpan({ cls: 'ico-field-row__hint', text: hint });
      return f.createDiv({ cls: 'ico-field-row__control' });
    };
    const text = (parent: HTMLElement, value: string, placeholder: string, set: (v: string) => void) => {
      const x = inputField(parent, { type: 'text', placeholder });
      x.value = value;
      x.addEventListener('input', () => set(x.value));
      x.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && !ev.isComposing && !ev.metaKey && !ev.ctrlKey) { ev.preventDefault(); next(x); } });
      stops.push(x);
      return x;
    };

    const folder = { el: null as HTMLInputElement | null };
    const name = text(row('Name', 'one of them, e.g. Tool'), this.input.name, 'Tool', (v) => {
      this.input.name = v;
      if (!this.folderTouched && folder.el) { this.input.folderName = plural(v.trim()); folder.el.value = this.input.folderName; }
    });
    window.setTimeout(() => { name.focus(); name.select(); }, 0);

    // a kind of another type (a restaurant is a kind of company): its fields, its links, its folder
    const kindRow = row('A kind of', 'optional: it gets that type\'s fields and counts as one');
    const kindSel = kindRow.createEl('select', { cls: 'dropdown ico-select' });
    kindSel.createEl('option', { text: 'Nothing: its own type', value: '' });
    for (const t of parentChoices(this.plugin.store.schema)) kindSel.createEl('option', { text: `A kind of ${noun(t, this.plugin.store.label(t))}`, value: t });
    kindSel.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && !ev.metaKey && !ev.ctrlKey) { ev.preventDefault(); next(kindSel); } });
    stops.push(kindSel);

    // where it lives: the person's own world, or what others made
    // kit 1.8.0: the kit's one segmented control (roving focus, arrows choose); I and O still pick
    const worldSeg = segmentedControl(row('Where it lives'), {
      label: 'Where it lives', role: 'radiogroup', cls: 'ico-seg', value: 'inner',
      options: [{ value: 'inner', label: 'Inner World: yours', key: 'I' }, { value: 'outer', label: 'Outer World: made by others', key: 'O' }],
      onChange: (w) => { this.input.world = w as NewTypeInput['world']; },
    });
    const seg = worldSeg.el;
    this.input.world = 'inner';
    seg.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' && !ev.metaKey && !ev.ctrlKey) { ev.preventDefault(); next(seg); return; }
      const k = ev.key.toLowerCase();
      if (k !== 'i' && k !== 'o') return;
      const w = k === 'i' ? 'inner' : 'outer';
      worldSeg.set(w); this.input.world = w; worldSeg.focus();
    });
    stops.push(seg);

    const folderRow = row('Folder', 'inside that world');
    folder.el = text(folderRow, this.input.folderName, 'Tools', (v) => { this.input.folderName = v; this.folderTouched = true; });
    const worldRow = seg.parentElement?.parentElement;
    kindSel.addEventListener('change', () => {
      this.input.kindOf = kindSel.value || undefined;
      const parent = this.input.kindOf ? this.plugin.store.schema.types[this.input.kindOf] : undefined;
      worldRow?.toggleClass('is-hidden', !!parent);
      const hint = folderRow.parentElement?.querySelector('.ico-field-row__hint');
      if (hint) hint.setText(parent?.folder ? `inside ${parent.folder.split('/').pop() ?? parent.folder}` : 'inside that world');
    });

    const iconRow = row('Icon', 'type to search');
    iconRow.addClass('ico-icon-row');
    const preview = iconRow.createSpan({ cls: 'ico-icon-preview' });
    setIcon(preview, this.input.icon);
    const icon = text(iconRow, this.input.icon, 'box', (v) => { this.input.icon = v.trim(); setIcon(preview, this.input.icon || 'box'); });
    new IconSuggest(this.app, icon, (v) => { this.input.icon = v; setIcon(preview, v); next(icon); });

    text(row('Fields', 'optional, separated by commas'), '', 'website, category', (v) => { this.input.fields = v.split(',').map((x) => x.trim()).filter(Boolean); });

    const connect = row('Connect to My Life').createEl('label', { cls: 'ico-check' });
    const cb = connect.createEl('input', { attr: { type: 'checkbox' } });
    cb.checked = this.input.connect;
    cb.addEventListener('change', () => { this.input.connect = cb.checked; });
    connect.createSpan({ text: 'It can link to projects, Key Elements and topics' });
    cb.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && !ev.metaKey && !ev.ctrlKey) { ev.preventDefault(); next(cb); } });
    stops.push(cb);

    const foot = actionBar(contentEl, [[['↵'], 'next'], [['↑', '↓'], 'choose']]);
    button(foot, 'Cancel').addEventListener('click', () => this.close());
    button(foot, 'Create type', { kind: 'primary', keys: ['⌘', '↵'] }).addEventListener('click', () => { void this.submit(); });
  }

  private async submit() {
    if (!this.input.name.trim()) { new Notice('Give the type a name first.'); return; }
    try {
      const id = await addType(this.plugin, this.input);
      this.close();
      new Notice(`New type: ${this.input.name.trim()}. Link one with @${id}/`);
      this.done(id);
    } catch (e) { new Notice(`The type could not be created: ${(e as Error).message}`); }
  }

  override onClose() { this.contentEl.empty(); }
}
