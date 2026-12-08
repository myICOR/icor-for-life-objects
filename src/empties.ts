/* The empty fields under a note's own properties (1.22.6, 7 Dec 2026: "why is there a photo field in the right
 * sidebar but not in the properties?"). Obsidian's properties show only the keys in the file, so a note made before its
 * type had a field (a person before `image`) never shows it; Context shows the type's fields. Under the note's properties,
 * in Live Preview, Objects now lists the same empty fields Context does (empties-core.ts): the required and quick ones as
 * invitations ("Set relation"), the rest behind one quiet row, "+ 3 empty fields", folded until it is clicked and then
 * open for that note while Obsidian runs (Context and the note share it). Filling one writes its key; drawing writes
 * nothing, ever: a note is never changed because it was opened. Reading view shows nothing extra.
 *
 * Also here: the day field Context and the note share (1.22.6: "Wed 11 Nov" at rest, as the note's own properties read,
 * never "2026-11-11"; the ISO day while typing). */
import { Notice, TFile, setIcon, type App } from 'obsidian';
import type ObjectsPlugin from './main';
import { emptyCount, emptyFieldsOf, inviteWords, typedDay, type EmptyField } from './empties-core';
import { dayLabel } from './daylabel';
import { emptyVerb, fieldLabel, linkLabel, optionLabel } from './core';
import { choiceButton } from './choice';
import { pictureRow } from './picture';
import { openNotePicker } from './pickers';
import { avatarShapeIn, type KitSchema } from './icor-kit';

/** The notes whose "+ N empty fields" is open, by path, while Obsidian runs: in Context and under the note alike. */
export const openEmpty = new Set<string>();

/** What Obsidian stores a property as ("date", "multitext", "aliases", "text"…), or null when it does not say. */
export function widgetOf(app: App): (field: string) => string | null {
  const m = (app as unknown as { metadataTypeManager?: { getAssignedWidget?(k: string): string | null; properties?: Record<string, { widget?: string }> } }).metadataTypeManager;
  return (field) => {
    try { return m?.getAssignedWidget?.(field) ?? m?.properties?.[field.toLowerCase()]?.widget ?? null; } catch { return null; }
  };
}

/** A day field: its words at rest ("Wed 11 Nov", the year only when not this year), the ISO day while it has the focus;
 *  on leaving it (or ↵) what was typed is read as a day ("11 Nov", "tomorrow", "2026-11-11") and written, Esc keeps it
 *  as it was. Nothing is written when nothing changed. */
export function dayInput(parent: HTMLElement, o: { label: string; raw: string; write: (v: string) => void; cls?: string }): HTMLInputElement {
  const raw = o.raw.trim();
  const words = dayLabel(raw) || raw;
  const input = parent.createEl('input', { cls: `ico-prop__input ico-prop__day${o.cls ? ` ${o.cls}` : ''}`, attr: { type: 'text', placeholder: inviteWords('date', o.label), 'aria-label': words ? `${o.label}: ${words}` : o.label, spellcheck: 'false', autocomplete: 'off' } });
  input.value = words;
  let editing = false;
  input.addEventListener('focus', () => { editing = true; input.value = raw; input.select(); });
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') { ev.preventDefault(); input.blur(); }
    else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); input.value = raw; input.blur(); }
  });
  input.addEventListener('blur', () => {
    if (!editing) return;
    editing = false;
    const typed = input.value.trim();
    if (typed === raw) { input.value = words; return; }
    if (!typed) { input.value = ''; o.write(''); return; }
    const day = typedDay(typed);
    if (!day) { input.value = words; new Notice(`“${typed}” is no day Objects can read. Try 11 Nov, tomorrow or 2026-11-11.`); return; }
    input.value = dayLabel(day);
    if (day !== raw) o.write(day);
  });
  return input;
}

/** A free-text or list field's input, empty, inviting ("Add next action"); a list's words split at commas. Writes on
 *  leaving it, only when something was typed. */
export function textInput(parent: HTMLElement, label: string, list: boolean, write: (v: string | string[]) => void) {
  const input = parent.createEl('input', { cls: 'ico-prop__input', attr: { type: 'text', placeholder: inviteWords('text', label), 'aria-label': label, autocomplete: 'off' } });
  input.addEventListener('change', () => {
    const v = input.value.trim();
    if (!v) return;
    write(list ? v.split(',').map((x) => x.trim()).filter(Boolean) : v);
  });
  input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); input.blur(); } });
  return input;
}

/** One empty field's row, as Context draws it: its name, and the invitation that fills it. */
export function emptyRow(plugin: ObjectsPlugin, out: HTMLElement, file: TFile, type: string, e: EmptyField): HTMLElement {
  const store = plugin.store, spec = store.schema.types[type]!;
  const write = (v: unknown) => { void plugin.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => { fm[e.field] = v; }); };
  if (e.kind === 'picture') {
    const row = pictureRow(plugin, out, file, type);
    row.dataset.empty = '1';
    return row;
  }
  if (e.kind === 'link') {
    const link = spec.links[e.field]!;
    const row = out.createDiv({ cls: 'ik-prop is-clickable ico-prop', attr: { tabindex: '0', role: 'button', 'data-field': e.field, 'data-empty': '1' } });
    row.createSpan({ cls: 'ik-prop__k', text: linkLabel(e.field, link) });
    const toLabel = store.schema.types[link.to]?.label ?? link.to;
    row.createDiv({ cls: 'ik-prop__vals' }).createDiv({ cls: 'ik-prop__v is-empty', text: emptyVerb(link.to, toLabel, link.many !== false) });
    const pick = () => {
      row.addClass('is-open');
      if (!openNotePicker(plugin, file, e.field, row.getBoundingClientRect(), () => { row.removeClass('is-open'); if (row.isConnected) row.focus(); })) row.removeClass('is-open');
    };
    row.addEventListener('click', pick);
    row.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); pick(); } });
    return row;
  }
  const label = fieldLabel(e.field);
  const row = out.createDiv({ cls: 'ik-prop ico-prop ico-prop--plain', attr: { 'data-field': e.field, 'data-empty': '1' } });
  row.createSpan({ cls: 'ik-prop__k', text: label });
  const vals = row.createDiv({ cls: 'ik-prop__vals' });
  if (e.kind === 'choice') choiceButton(vals, { label, value: '', options: spec.values[e.field] ?? [], word: (v) => optionLabel(store.schema, type, e.field, v), empty: inviteWords('choice', label), pick: write });
  else if (e.kind === 'date') dayInput(vals, { label, raw: '', write });
  else textInput(vals, label, e.kind === 'list', write);
  return row;
}

/** Folds the rows that are not kept behind one quiet row, "+ N empty fields"; it opens them, and stays open for `key`. */
export function foldRows(out: HTMLElement, rows: HTMLElement[], key: string) {
  if (!rows.length) return;
  for (const r of rows) r.addClass('ico-prop--folded');
  const more = out.createEl('button', { cls: 'ik-invite ico-prop-more', attr: { type: 'button', 'aria-expanded': 'false' } });
  setIcon(more.createSpan(), 'plus');
  more.createSpan({ text: emptyCount(rows.length) });
  const set = (open: boolean) => { out.toggleClass('is-showing-empty', open); more.setAttr('aria-expanded', String(open)); more.toggleClass('is-hidden', open); };
  more.addEventListener('click', () => {
    // from the keyboard the focus goes on to the first field it showed (the row itself goes away); a click leaves it
    const keys = more.matches(':focus-visible');
    openEmpty.add(key);
    set(true);
    const first = rows[0];
    if (keys && first) (first.matches('[tabindex]') ? first : first.querySelector<HTMLElement>('input, button'))?.focus();
  });
  set(openEmpty.has(key));
}

/** The empty fields under the note's own properties (`box`, Obsidian's `.metadata-container`), drawn in Live Preview of a
 *  typed note only, never in Reading view, the File properties pane or a fresh note (which has its own rows). Obsidian's
 *  row of an empty field that is listed here hides (`ico-prop-invited`) unless it has the focus, so a field never shows
 *  twice; its menu (remove the key, change the property's type) is then in Source mode, Reading view or File properties,
 *  where the row shows as before. Idempotent: the box's observer calls it on every change; it draws again only when the list changed. */
export function noteEmpties(plugin: ObjectsPlugin, box: HTMLElement, file: TFile, again?: () => void) {
  const content = box.querySelector<HTMLElement>(':scope > .metadata-content') ?? box;
  let block = content.querySelector<HTMLElement>(':scope > .ico-empties');
  const rows = Array.from(box.querySelectorAll<HTMLElement>('.metadata-property[data-property-key]'));
  const store = plugin.store, type = store.typeOf(file);
  const spec = type ? store.schema.types[type] : undefined;
  const live = !!box.closest('.markdown-source-view.is-live-preview') && !box.closest('.ik-fresh');
  const fm = (plugin.app.metadataCache.getFileCache(file)?.frontmatter ?? {}) as Record<string, unknown>;
  const fields = live && spec && type ? emptyFieldsOf(spec, type, fm, { picture: !!avatarShapeIn(store.schema as unknown as KitSchema, type), widget: widgetOf(plugin.app) }) : [];
  const listed = new Set(fields.filter((x) => x.present).map((x) => x.field));
  for (const r of rows) r.toggleClass('ico-prop-invited', listed.has(r.getAttribute('data-property-key') ?? ''));
  if (!fields.length || !type) { block?.remove(); return; }
  // the open state is not in it: foldRows reads it, and opening the fold never draws the rows again under the focus
  const sig = `${file.path}|${type}|${fields.map((x) => `${x.field}:${x.kind}:${x.keep ? 1 : 0}`).join(',')}`;
  const add = content.querySelector<HTMLElement>(':scope > .metadata-add-button');
  if (block?.getAttribute('data-ico-sig') === sig) {
    // Obsidian may draw its rows again: the block stays just above "Add property"
    if (add && block.nextElementSibling !== add) content.insertBefore(block, add);
    return;
  }
  // never pull a field from under the person while they are typing in it
  // (it draws again once they leave it)
  if (block && block.contains(block.doc.activeElement) && block.doc.activeElement?.matches('input')) { block.dataset.icoStale = '1'; return; }
  block?.remove();
  block = createDiv({ cls: 'ico-empties', attr: { 'data-ico-sig': sig } });
  if (add) content.insertBefore(block, add); else content.appendChild(block);
  // Obsidian's properties take keys, a paste and a copy for their own rows: inside these rows they are ours
  // a picture dropped on the Photo row is the row's, never also an embed in the note
  for (const t of ['keydown', 'keyup', 'paste', 'copy', 'cut', 'dragover', 'drop']) block.addEventListener(t, (ev) => ev.stopPropagation());
  const own = block;
  own.addEventListener('focusout', () => {
    if (!own.dataset.icoStale) return;
    window.setTimeout(() => { if (own.isConnected && own.dataset.icoStale && !own.contains(own.doc.activeElement)) { delete own.dataset.icoStale; again?.(); } }, 0);
  });
  const folded: HTMLElement[] = [];
  for (const e of fields) {
    const row = emptyRow(plugin, block, file, type, e);
    if (!e.keep) folded.push(row);
  }
  foldRows(block, folded, file.path);
}
