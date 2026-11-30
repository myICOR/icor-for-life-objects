import { TFile, setIcon, type View } from 'obsidian';
import type ObjectsPlugin from './main';
import { CHANGE_TYPE_TITLE, CHOICE_ICON, fieldIcon, pickerFor } from './core';
import { openNotePicker } from './pickers';
import { dressLinkPills } from './typebadge';
import { typeVars } from './typed-links';

/* A base's table reads like the objects it lists (Tom, 2026-11-29: "are objects represented in Obsidian bases too?").
   Obsidian draws a base's cells with the same pills and link fields as a note's properties; Objects dresses them the
   same way: each row's name with its type's icon in its colour, each link as its object's pill (by the note's name,
   not a folder path), each column of links or options with that icon in its header, and a click on a cell that holds
   a list or links opens Objects' picker for that row's note. Nothing is written to the base or to a note until you
   pick; Alt-click keeps Obsidian's own editor. Obsidian draws the rows as you scroll, so each view is watched while open. */

const BODY_ROW = '.bases-tbody .bases-tr';

export class BaseCells {
  private watched = new Map<HTMLElement, () => void>();
  private views = new WeakMap<HTMLElement, View>();
  private pending = new Set<HTMLElement>();
  private frame = 0;

  constructor(private plugin: ObjectsPlugin) {}

  start() {
    const { app } = this.plugin;
    this.plugin.registerEvent(app.workspace.on('layout-change', () => this.scan()));
    this.plugin.registerEvent(app.workspace.on('active-leaf-change', () => this.scan()));
    // a note changed (its type, a link): the cells that show it are dressed again
    this.plugin.registerEvent(app.metadataCache.on('changed', () => { for (const el of this.watched.keys()) this.later(el); }));
    this.plugin.register(() => this.stop());
    this.scan();
  }

  /** Every view's watcher off, everything drawn taken back. */
  stop() {
    for (const off of this.watched.values()) off();
    this.watched.clear();
    if (this.frame) window.cancelAnimationFrame(this.frame);
    for (const el of Array.from(document.querySelectorAll('.ico-base-name-icon, .ico-base-head-icon, .ico-base-type'))) el.remove();
    for (const el of Array.from(document.querySelectorAll('.ico-has-type'))) el.removeClass('ico-has-type');
    for (const el of Array.from(document.querySelectorAll('.bases-td[data-ico-pick]'))) el.removeAttribute('data-ico-pick');
    for (const el of Array.from(document.querySelectorAll('.ico-base-name'))) { el.removeClass('ico-base-name'); el.removeAttribute('data-ico-type'); }
    for (const el of Array.from(document.querySelectorAll('.bases-table-header-icon[data-ico-field]'))) el.removeAttribute('data-ico-field');
  }

  scan() {
    for (const [el, off] of this.watched) if (!el.isConnected) { off(); this.watched.delete(el); }
    this.plugin.app.workspace.iterateAllLeaves((leaf) => {
      if (leaf.view.getViewType() !== 'bases') return;
      const el = leaf.view.containerEl;
      this.views.set(el, leaf.view);
      if (!this.watched.has(el)) this.watched.set(el, this.watch(el, leaf.view));
      this.later(el);
    });
  }

  /** Dress a view on the next frame, once, however many rows Obsidian drew in between. */
  private later(el: HTMLElement) {
    this.pending.add(el);
    if (this.frame) return;
    this.frame = window.requestAnimationFrame(() => {
      this.frame = 0;
      const views = [...this.pending];
      this.pending.clear();
      for (const v of views) if (v.isConnected) this.dress(v);
    });
  }

  private watch(el: HTMLElement, view: View): () => void {
    const o = new MutationObserver((records) => {
      // our own marks change the DOM too: only rows and cells Obsidian added count
      if (records.some((r) => Array.from(r.addedNodes).some((n) => n.instanceOf(HTMLElement) && !n.matches('.ico-base-name-icon, .ico-base-head-icon, .ico-base-type')))) this.later(el);
    });
    o.observe(el, { childList: true, subtree: true });
    const down = (ev: MouseEvent) => {
      if (ev.button !== 0 || ev.altKey) return;
      const h = this.hit(ev.target, view);
      if (!h) return;
      ev.preventDefault();
      ev.stopPropagation();
      openNotePicker(this.plugin, h.file, h.key, h.cell.getBoundingClientRect());
    };
    const click = (ev: MouseEvent) => {
      if (ev.button !== 0 || ev.altKey || !this.hit(ev.target, view)) return;
      ev.preventDefault();
      ev.stopPropagation();
    };
    el.addEventListener('mousedown', down, true);
    el.addEventListener('click', click, true);
    return () => { o.disconnect(); el.removeEventListener('mousedown', down, true); el.removeEventListener('click', click, true); };
  }

  /** The note a row shows: its Name cell links the note by its path. Null when the view hides the name. */
  private rowFile(row: Element): TFile | null {
    const link = row.querySelector('.bases-td[data-property="file.name"] .internal-link, .bases-td[data-property="file.path"] .internal-link');
    const href = link?.getAttribute('data-href');
    if (!href) return null;
    const f = this.plugin.app.vault.getAbstractFileByPath(href) ?? this.plugin.app.metadataCache.getFirstLinkpathDest(href, '');
    return f instanceof TFile ? f : null;
  }

  /** A cell that holds a list or links of its row's note, when the plugin should take the click. */
  private hit(target: EventTarget | null, view: View): { file: TFile; key: string; cell: HTMLElement } | null {
    const node = target as Node | null;
    if (!node || typeof node.instanceOf !== 'function' || !this.plugin.options.optionPickers) return null;
    const el = node.instanceOf(Element) ? node : node.parentElement;
    const cell = el?.closest<HTMLElement>('.bases-td[data-ico-pick]');
    const row = cell?.closest(BODY_ROW);
    // links stay links (a click opens the note), a pill's × still removes it
    if (!cell || !row || !view.containerEl.contains(cell) || el?.closest('a, .internal-link, .multi-select-pill-remove-button, .clickable-icon')) return null;
    const key = (cell.getAttribute('data-property') ?? '').replace(/^note\./, '');
    const file = this.rowFile(row);
    return file && key ? { file, key, cell } : null;
  }

  private dress(el: HTMLElement) {
    const store = this.plugin.store, { app } = this.plugin;
    if (!this.plugin.options.baseViewLook) return;
    // links in a cell resolve from the row's note, or else from the base itself
    const base = (this.views.get(el) as { file?: TFile | null } | undefined)?.file?.path ?? '';
    const columns = new Map<string, string>();   // a column's left edge → its property
    for (const row of Array.from(el.querySelectorAll(BODY_ROW))) {
      const file = this.rowFile(row);
      const type = file ? store.typeOf(file) : null;
      for (const cell of Array.from(row.querySelectorAll<HTMLElement>(':scope > .bases-td[data-property]'))) {
        const prop = cell.getAttribute('data-property') ?? '';
        const left = cell.style.getPropertyValue('inset-inline-start');
        if (left) columns.set(left, prop);
        // the name: its type's icon in its colour before it
        if (prop === 'file.name') {
          const name = cell.querySelector<HTMLElement>('.internal-link');
          const have = cell.querySelector<HTMLElement>('.ico-base-name-icon');
          if (!name || !type) { have?.remove(); name?.removeClass('ico-base-name'); continue; }
          if (have?.getAttribute('data-ico-type') === type) continue;
          have?.remove();
          // the name in its type's colour, as a link to it reads in a note
          name.addClass('ico-base-name');
          name.setAttribute('data-ico-type', type);
          name.setCssProps(typeVars(store, type));
          const icon = createSpan({ cls: 'ico-base-name-icon', attr: { 'data-ico-type': type, 'aria-hidden': 'true' } });
          icon.setCssProps(typeVars(store, type));
          setIcon(icon, store.icon(type));
          name.before(icon);
          continue;
        }
        if (!prop.startsWith('note.')) continue;
        const key = prop.slice(5);
        if (key === 'type') { this.typeCell(cell, file, type); continue; }
        // a list or links of an object: Objects' picker
        const pick = this.plugin.options.optionPickers && file && type ? pickerFor(store.schema, type, key, app.metadataCache.getFileCache(file)?.frontmatter?.[key]) : null;
        if (pick) { if (cell.getAttribute('data-ico-pick') !== pick.kind) cell.setAttribute('data-ico-pick', pick.kind); }
        else if (cell.hasAttribute('data-ico-pick')) cell.removeAttribute('data-ico-pick');
      }
      // each link as its object's pill
      dressLinkPills(this.plugin, row as HTMLElement, file?.path ?? base);
    }
    this.headers(el, columns);
  }

  /** The Type column reads as the type's badge (its icon, its name, its colour), as above an object's title; a click
   *  opens the same menu: change this note's type the safe way, or edit the type. The raw value stays underneath. */
  private typeCell(cell: HTMLElement, file: TFile | null, type: string | null) {
    const holder = cell.querySelector<HTMLElement>('.bases-table-cell');
    const have = holder?.querySelector<HTMLElement>(':scope > .ico-base-type');
    const known = !!type && !!this.plugin.store.schema.types[type];
    if (!holder || !file || !type || !known) { have?.remove(); cell.removeClass('ico-has-type'); return; }
    if (have?.getAttribute('data-ico-type') === type) return;
    have?.remove();
    const store = this.plugin.store;
    const b = createEl('button', { cls: 'ik-chip ik-chip--place ico-type-badge ico-base-type', attr: { type: 'button', 'data-ico-type': type, 'aria-label': `${store.label(type)}. ${CHANGE_TYPE_TITLE}` } });
    b.setCssProps(typeVars(store, type));
    setIcon(b.createSpan({ cls: 'ico-type-badge__icon' }), store.icon(type));
    b.createSpan({ text: store.label(type) });
    b.addEventListener('mousedown', (ev) => { ev.preventDefault(); ev.stopPropagation(); });
    b.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); this.plugin.typeMenu(ev, file, type); });
    holder.prepend(b);
    cell.addClass('ico-has-type');
  }

  /** A column of links shows the type it links to in its header, a column of options a list to pick from; the type is
   *  read from the first row's note that has a picker for it. */
  private headers(el: HTMLElement, columns: Map<string, string>) {
    const store = this.plugin.store;
    const types = new Set<string>();
    for (const row of Array.from(el.querySelectorAll(BODY_ROW))) { const f = this.rowFile(row); const t = f ? store.typeOf(f) : null; if (t) types.add(t); }
    for (const head of Array.from(el.querySelectorAll<HTMLElement>('.bases-thead .bases-td'))) {
      const holder = head.querySelector<HTMLElement>('.bases-table-header-icon');
      const prop = columns.get(head.style.getPropertyValue('inset-inline-start')) ?? '';
      if (!holder) continue;
      let what: ReturnType<typeof fieldIcon> = null;
      if (prop.startsWith('note.')) for (const t of types) { what = fieldIcon(store.schema, t, prop.slice(5)); if (what) break; }
      const icon = !what ? null : what.kind === 'link' ? store.icon(what.to) : CHOICE_ICON;
      const sig = !what || !icon ? '' : what.kind === 'link' ? `link|${what.to}|${icon}|${store.schema.types[what.to]?.color ?? ''}` : `choice|${icon}`;
      const have = holder.querySelector<HTMLElement>(':scope > .ico-base-head-icon');
      if (!sig) { have?.remove(); holder.removeAttribute('data-ico-field'); continue; }
      if (have && holder.getAttribute('data-ico-field') === sig) continue;
      have?.remove();
      holder.setAttribute('data-ico-field', sig);
      const span = holder.createSpan({ cls: 'ico-base-head-icon ico-field-icon', attr: { 'aria-hidden': 'true' } });
      if (what?.kind === 'link') { span.setAttribute('data-ico-type', what.to); span.setCssProps(typeVars(store, what.to)); }
      setIcon(span, icon ?? 'list');
    }
  }
}
