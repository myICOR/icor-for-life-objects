import { TAbstractFile, TFile, parseYaml, setIcon } from 'obsidian';
import type ObjectsPlugin from './main';
import { typeOfViewName, viewGroups, viewTypes } from './core';
import { typeVars } from './typed-links';

const ICON = 'ico-base-view-icon';

/** Bases show each view with its object type's icon and colour (Goals with the target, People with the person…), in the
 *  views menu and on the views button. Read live: from the schema (icon, colour) and the base's own filters (which view
 *  shows which type), so a type you add or change, or a view you rename, looks right the next time it is drawn.
 *  Nothing is written to the base: Obsidian draws its own menu and this only recolours the icons it drew. */
export class BaseViewLook {
  private views = new Map<string, Record<string, string>>();   // base path → view name → type
  private groups = new Map<string, Record<string, string>>();  // base path → view name → group field
  private reading = new Set<string>();
  private watched = new WeakSet<HTMLElement>();
  /** 1.24.1: each watcher with the element it watches, so a watcher whose element left the page (its tab closed, its
   *  menu shut) is let go. Before, a closed base's toolbar watcher stayed, and with it the whole view: Bases' query
   *  results and table, about 4.3 MB per base opened and closed (scale test, 7 Dec 2026). */
  private observers = new Map<MutationObserver, HTMLElement>();

  constructor(private plugin: ObjectsPlugin) {}

  start() {
    const { app } = this.plugin;
    // the views menu opens as a popover on <body>: watch only <body>'s own children, then the menu while it is open
    const body = new MutationObserver((records) => {
      let gone = false;
      for (const r of records) {
        if (r.removedNodes.length) gone = true;
        for (const n of Array.from(r.addedNodes)) {
          if (n.instanceOf(HTMLElement) && n.matches('.menu.bases-toolbar-views-menu')) this.watch(n, () => this.activeBase());
        }
      }
      // a menu shut: its watcher goes with it
      if (gone) this.prune();
    });
    body.observe(document.body, { childList: true });
    this.observers.set(body, document.body);
    this.plugin.register(() => { for (const o of this.observers.keys()) o.disconnect(); this.observers.clear(); this.restoreAll(); });

    // a tab closed is a layout change: the watchers of what it showed go before anything is watched anew
    this.plugin.registerEvent(app.workspace.on('layout-change', () => this.scan()));
    this.plugin.registerEvent(app.workspace.on('active-leaf-change', () => this.scan()));
    this.plugin.registerEvent(app.vault.on('modify', (f) => this.changed(f)));
    this.plugin.registerEvent(app.vault.on('rename', (f, old) => { this.views.delete(old); this.groups.delete(old); this.changed(f); }));
    this.plugin.registerEvent(app.vault.on('delete', (f) => { this.views.delete(f.path); this.groups.delete(f.path); }));
    this.scan();
  }

  /** The schema changed: icons and colours follow on everything drawn. */
  refresh() {
    this.views.clear();
    if (!this.plugin.options.baseViewLook) { this.restoreAll(); return; }
    this.scan();
    for (const menu of Array.from(document.querySelectorAll<HTMLElement>('.menu.bases-toolbar-views-menu'))) this.mark(menu, this.activeBase());
  }

  /** What a base's view shows, as read from its file: its one type (else null) and the field it groups by (else null).
   *  Undefined until the base is read; reading it then dresses its cells again (BaseCells). */
  viewOf(base: TFile, view: string): { type: string | null; group: string | null } | undefined {
    const known = this.views.get(base.path);
    if (!known) {
      if (!this.reading.has(base.path)) { this.reading.add(base.path); void this.read(base).finally(() => { this.reading.delete(base.path); if (this.plugin.options.baseViewLook) this.plugin.baseCells?.scan(); }); }
      return undefined;
    }
    return { type: known[view] ?? typeOfViewName(view, this.plugin.store.schema), group: this.groups.get(base.path)?.[view] ?? null };
  }

  private changed(f: TAbstractFile) {
    if (!(f instanceof TFile) || f.extension !== 'base') return;
    this.views.delete(f.path);
    this.scan();
  }

  /** The views button of every open base. */
  private scan() {
    this.prune();
    if (!this.plugin.options.baseViewLook) return;
    this.plugin.app.workspace.iterateAllLeaves((leaf) => {
      const el = leaf.view.containerEl.querySelector<HTMLElement>('.bases-toolbar-views-menu:not(.menu)');
      // the base the leaf shows now (1.15.0): a leaf that opens another base keeps its toolbar, so never the one seen
      // first. 1.24.1: found from the toolbar each time, never kept: a watcher holds no leaf and no view
      if (el?.isConnected) this.watch(el, () => this.baseOf(el));
    });
  }

  /** The base shown by the open leaf that holds `el` (null when none does: its tab closed). */
  private baseOf(el: HTMLElement): TFile | null {
    let file: TFile | null = null;
    this.plugin.app.workspace.iterateAllLeaves((leaf) => {
      if (file || !leaf.view.containerEl.contains(el)) return;
      const f = (leaf.view as { file?: TFile | null }).file ?? null;
      if (f?.extension === 'base') file = f;
    });
    return file;
  }

  /** Every watcher whose element left the page is let go (1.24.1). */
  prune() {
    // a tab moved to another pane leaves the page for a moment: it is watched again when the next scan finds it
    for (const [o, el] of this.observers) if (!el.isConnected) { o.disconnect(); this.observers.delete(o); this.watched.delete(el); }
  }

  /** How many watchers are held (for the tests and the leak check). */
  watching(): number { return this.observers.size; }

  private activeBase(): TFile | null {
    const f = (this.plugin.app.workspace.getMostRecentLeaf()?.view as { file?: TFile | null } | undefined)?.file;
    return f?.extension === 'base' ? f : null;
  }

  /** Marks an element now and again whenever Obsidian redraws inside it (a view switched, the menu filtered). */
  private watch(el: HTMLElement, base: () => TFile | null) {
    this.mark(el, base());
    if (this.watched.has(el)) return;
    this.watched.add(el);
    const o = new MutationObserver(() => {
      if (!el.isConnected) { o.disconnect(); this.observers.delete(o); this.watched.delete(el); return; }
      this.mark(el, base());
    });
    o.observe(el, { childList: true, subtree: true });
    this.observers.set(o, el);
  }

  private mark(root: HTMLElement, base: TFile | null) {
    if (!this.plugin.options.baseViewLook) return;
    const known = base ? this.views.get(base.path) : undefined;
    if (base && !known) { void this.read(base).then(() => this.mark(root, base)); }
    const typeOf = (name: string) => known?.[name] ?? typeOfViewName(name, this.plugin.store.schema);
    // the menu: one row per view
    for (const row of Array.from(root.querySelectorAll<HTMLElement>('.bases-toolbar-menu-item'))) {
      const name = row.querySelector('.bases-toolbar-menu-item-name')?.textContent ?? '';
      const icon = row.querySelector<HTMLElement>('.bases-toolbar-menu-item-info-icon');
      if (icon && name) this.paint(icon, typeOf(name));
      // right-click a type's view: its colour and icon, or the whole type
      const t = name ? typeOf(name) : null;
      if (t && !row.hasAttribute('data-ico-menu')) {
        row.setAttribute('data-ico-menu', t);
        row.addEventListener('contextmenu', (ev) => { ev.preventDefault(); ev.stopPropagation(); this.plugin.typeMenu(ev, null, row.getAttribute('data-ico-menu')); });
      } else if (t) row.setAttribute('data-ico-menu', t);
    }
    // the button: the view shown now
    const label = root.matches('.menu') ? null : root.querySelector('.text-button-label')?.textContent;
    const icon = root.querySelector<HTMLElement>('.text-button-icon:not(.mod-aux)');
    if (label && icon) this.paint(icon, typeOf(label));
  }

  /** The type's icon in its colour; a view of no single type keeps Obsidian's own icon. The drawn icon carries what it
   *  shows (type, icon, colour), so a redraw by Obsidian or a change in the schema is noticed and nothing else is. */
  private paint(el: HTMLElement, type: string | null) {
    const spec = type ? this.plugin.store.schema.types[type] : undefined;
    const sig = type && spec?.icon ? `${type}|${spec.icon}|${spec.color ?? ''}` : '';
    const ours = el.querySelector(':scope > svg[data-ico]')?.getAttribute('data-ico') ?? '';
    if (ours === sig) return;
    if (!sig) { if (ours) this.restore(el); else if (el.hasClass(ICON)) this.strip(el); return; }
    if (!ours) {
      const own = Array.from(el.querySelector(':scope > svg')?.classList ?? []).find((c) => c.startsWith('lucide-'));
      el.setAttribute('data-ico-orig', own ?? 'lucide-table');
    }
    setIcon(el, spec!.icon!);
    el.querySelector(':scope > svg')?.setAttribute('data-ico', sig);
    el.addClass(ICON);
    el.setAttribute('data-ico-type', type!);
    el.setCssProps(typeVars(this.plugin.store, type!));
  }

  /** Obsidian's own icon back (the look turned off, the plugin unloaded, a view that lost its type). */
  private restore(el: HTMLElement) {
    setIcon(el, el.getAttribute('data-ico-orig') ?? 'lucide-table');
    this.strip(el);
  }

  private strip(el: HTMLElement) {
    el.removeClass(ICON);
    for (const a of ['data-ico-type', 'data-ico-orig']) el.removeAttribute(a);
    for (const p of ['--ico-i', '--place', '--place-text']) el.style.removeProperty(p);
  }

  restoreAll() {
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(`.${ICON}`))) this.restore(el);
  }

  private async read(base: TFile) {
    try {
      const parsed = parseYaml(await this.plugin.app.vault.cachedRead(base)) as { views?: unknown; filters?: unknown } | null;
      this.groups.set(base.path, viewGroups(parsed?.views));
      this.views.set(base.path, viewTypes(parsed?.views, this.plugin.store.schema, parsed?.filters));
    } catch {
      this.groups.set(base.path, {});
      this.views.set(base.path, {});   // a base Obsidian cannot read either: names only
    }
  }
}
