/* Instant creation (1.18.0, ICOR-77): a new object opens at once, no dialog first. The design: 08 Workbench/
 * 2026-12-04 Linear UI study and INKLINER upgrade/design - Instant creation.md. The shared behaviour (the per-device
 * fresh list, trash when untouched, Esc-undo, the name check, the hint line) is the kit's (kit 1.9.0, fresh.ts); this
 * file is Objects' part: the fresh note's rows under its title (the required and quick fields, closed lists as quiet
 * words, empty fields as invitations), the nudge row, the toasts for a line made into an object or a task, and the
 * "Most used" count. */
import { Notice, TFile, setIcon } from 'obsidian';
import type ObjectsPlugin from './main';
import { quickFieldsOf, nudgeOf, isTemporaryName, mostUsedTypes, madeEventsAfter } from './icor-kit';
import { aNoun, fieldLabel, linkLabel, noun, optionLabel } from './core';
import { openNotePicker } from './pickers';
import { choiceButton, choiceDefault } from './choice';

export const MADE_KEY = 'icor-made-types';

/** The types made most on this device in the last 30 days (Journal entry, Note, Project on a new vault). */
export function mostUsed(plugin: ObjectsPlugin, allowed: string[]): string[] {
  let ev: unknown = null;
  try { ev = plugin.app.loadLocalStorage(MADE_KEY); } catch { ev = null; }
  return mostUsedTypes(ev, allowed);
}
/** One more made of `type`, for Most used. */
export function countMade(plugin: ObjectsPlugin, type: string) {
  let ev: unknown = null;
  try { ev = plugin.app.loadLocalStorage(MADE_KEY); } catch { ev = null; }
  try { plugin.app.saveLocalStorage(MADE_KEY, madeEventsAfter(ev, type)); } catch { /* nothing to keep */ }
}

const emptyValue = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && !v.filter((x) => x !== null && String(x).trim()).length);

/** Whether a note has started: a real title, or words in its body. */
export function started(file: TFile, body: string): boolean {
  return !isTemporaryName(file.basename) || !!body.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').replace(/^#+ .*$/gm, '').trim();
}

/** The fresh note's rows, inside Obsidian's properties block (`box`), drawn only while the view wears the kit's
 *  `ik-fresh`: the required and quick fields stay (`ico-prop-quick`, shown even when empty), the rest fold
 *  (`ico-prop-rest`); a closed list reads as its values in quiet words, the chosen one filled; an empty link field as
 *  "+ Add a project". Idempotent: the box's observer calls it on every change. */
export function freshRows(plugin: ObjectsPlugin, box: HTMLElement, file: TFile) {
  const fresh = !!box.closest('.ik-fresh');
  const rows = Array.from(box.querySelectorAll<HTMLElement>('.metadata-property[data-property-key]'));
  const type = plugin.store.typeOf(file);
  const spec = type ? plugin.store.schema.types[type] : undefined;
  if (!fresh || !spec || !type) {
    for (const r of rows) {
      r.removeClass('ico-prop-quick', 'ico-prop-rest');
      r.querySelector('.ico-fresh-words')?.remove();
      r.querySelector('.ik-invite.ico-fresh-invite')?.remove();
      r.querySelector('.ico-has-quiet')?.removeClass('ico-has-quiet');
    }
    return;
  }
  const quick = quickFieldsOf(spec);
  const fm = (plugin.app.metadataCache.getFileCache(file)?.frontmatter ?? {}) as Record<string, unknown>;
  for (const row of rows) {
    const key = row.getAttribute('data-property-key') ?? '';
    const isQuick = quick.includes(key);
    row.toggleClass('ico-prop-quick', isQuick);
    row.toggleClass('ico-prop-rest', !isQuick);
    const holder = row.querySelector<HTMLElement>(':scope > .metadata-property-value');
    if (!holder || !isQuick) continue;
    const vals = spec.values[key];
    if (vals && !spec.links[key]) {
      // Journal draws its own Kind row (icj-kind-words): never two
      if (holder.querySelector('.ik-quiet-words:not(.ico-fresh-words)')) continue;
      const cur = typeof fm[key] === 'string' ? String(fm[key]).trim() : '';
      // 1.22.0: one value with a menu (a journal entry's type is a Note until you choose), never a row of chips
      let words = holder.querySelector<HTMLElement>(':scope > .ico-fresh-words');
      if (words?.getAttribute('data-ico-sig') === cur) continue;
      words?.remove();
      words = holder.createDiv({ cls: 'ico-fresh-words', attr: { 'data-ico-sig': cur } });
      holder.addClass('ico-has-quiet');
      const set = (v: string) => { void plugin.app.fileManager.processFrontMatter(file, (f: Record<string, unknown>) => { f[key] = v; }); };
      choiceButton(words, { label: fieldLabel(key), value: cur, options: vals, word: (v) => optionLabel(plugin.store.schema, type, key, v), fallback: choiceDefault(type, key), empty: 'Choose…', pick: set });
      continue;
    }
    const link = spec.links[key];
    let inv = holder.querySelector<HTMLElement>(':scope > .ico-fresh-invite');
    if (!link || !emptyValue(fm[key])) { inv?.remove(); holder.removeClass('ico-has-quiet'); continue; }
    if (inv) continue;
    inv = holder.createEl('button', { cls: 'ik-invite ico-fresh-invite', attr: { type: 'button' } });
    setIcon(inv.createSpan(), 'plus');
    inv.createSpan({ text: link.to === 'person' && link.many ? 'Add people' : `Add ${aNoun(link.to, plugin.store.label(link.to))}` });
    holder.addClass('ico-has-quiet');
    inv.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); openNotePicker(plugin, file, key, inv?.getBoundingClientRect() ?? holder.getBoundingClientRect()); });
  }
}

/** The nudge's words and field for a note now, or null (never a gate). */
export function nudgeFor(plugin: ObjectsPlugin, file: TFile, body: string): { field: string; text: string } | null {
  const type = plugin.store.typeOf(file);
  const spec = type ? plugin.store.schema.types[type] : undefined;
  if (!type || !spec) return null;
  const fm = (plugin.app.metadataCache.getFileCache(file)?.frontmatter ?? {}) as Record<string, unknown>;
  return nudgeOf(type, spec, fm, started(file, body), (f, to) => (spec.links[f] ? linkLabel(f, spec.links[f]) : noun(to, plugin.store.label(to))).replace(/s$/, ''));
}

/** Draws (or removes) the nudge row: a 13 px link glyph and the words, under the properties; ↵ or a click opens the
 *  Add a link picker for the field. */
export function nudgeRow(plugin: ObjectsPlugin, parent: HTMLElement, file: TFile, n: { field: string; text: string } | null, before?: Element | null): HTMLElement | null {
  let row = parent.querySelector<HTMLElement>(':scope > .ico-nudge');
  if (!n) { row?.remove(); return null; }
  if (row?.getAttribute('data-ico-sig') === n.text) return row;
  row?.remove();
  row = createEl('button', { cls: 'ik-nudge ico-nudge', attr: { type: 'button', 'data-ico-sig': n.text } });
  setIcon(row.createSpan({ cls: 'ik-nudge__g' }), 'link');
  row.createSpan({ text: n.text });
  if (before) parent.insertBefore(row, before.nextSibling); else parent.prepend(row);
  const go = () => { const r = row?.getBoundingClientRect() ?? parent.getBoundingClientRect(); if (!openNotePicker(plugin, file, n.field, r)) plugin.addTypedLink(file); };
  row.addEventListener('click', go);
  return row;
}

/** The nudge under every open note's properties (only when "Properties in document" shows them; else Context says it). */
export async function nudgeAll(plugin: ObjectsPlugin) {
  const hidden = (plugin.app.vault as unknown as { getConfig(k: string): unknown }).getConfig('propertiesInDocument') === 'hidden';
  for (const leaf of plugin.app.workspace.getLeavesOfType('markdown')) {
    const view = leaf.view as unknown as { file?: TFile; containerEl: HTMLElement; editor?: { getValue(): string } };
    const f = view.file;
    const box = view.containerEl.querySelector<HTMLElement>('.metadata-container');
    if (!f || !box?.parentElement) continue;
    const n = hidden ? null : nudgeFor(plugin, f, view.editor?.getValue() ?? '');
    nudgeRow(plugin, box.parentElement, f, n, box);
  }
}

/** A toast with actions ("Note made: Roof repair plan · Open ↵ · Undo"); ↵ while it shows runs the first action. */
export function toast(text: string, actions: { label: string; key?: string; run: () => unknown }[], ms = 6000): Notice {
  const n = new Notice('', ms);
  const el = (n as unknown as { messageEl?: HTMLElement }).messageEl ?? n.noticeEl;
  el.empty();
  el.addClass('ico-toast');
  el.createSpan({ cls: 'ico-toast__t', text });
  for (const a of actions) {
    const b = el.createEl('button', { cls: 'ik-btn ik-btn--ghost ik-btn--sm ico-toast__a', attr: { type: 'button' } });
    b.createSpan({ text: a.label });
    if (a.key) b.createSpan({ cls: 'ik-key ik-key--quiet', text: a.key });
    b.addEventListener('click', (ev) => { ev.stopPropagation(); n.hide(); void a.run(); });
  }
  return n;
}
