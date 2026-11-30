import { TAbstractFile, TFile, parseYaml, setIcon } from 'obsidian';
import type ObjectsPlugin from './main';
import { typeOfViewName, viewTypes } from './core';
import { typeVars } from './typed-links';

const ICON = 'ico-base-view-icon';

/** Bases show each view with its object type's icon and colour (Goals with the target, People with the person…), in the
 *  views menu and on the views button. Read live: from the schema (icon, colour) and the base's own filters (which view
 *  shows which type), so a type you add or change, or a view you rename, looks right the next time it is drawn.
 *  Nothing is written to the base: Obsidian draws its own menu and this only recolours the icons it drew. */
export class BaseViewLook {
  private views = new Map<string, Record<string, string>>();   // base path → view name → type
  private watched = new WeakSet<HTMLElement>();
  private observers: MutationObserver[] = [];

  constructor(private plugin: ObjectsPlugin) {}

  start() {
    const { app } = this.plugin;
    // the views menu opens as a popover on <body>: watch only <body>'s own children, then the menu while it is open
    const body = new MutationObserver((records) => {
      for (const r of records) for (const n of Array.from(r.addedNodes)) {
        if (n.instanceOf(HTMLElement) && n.matches('.menu.bases-toolbar-views-menu')) this.watch(n, () => this.activeBase());
      }
    });
    body.observe(document.body, { childList: true });
    this.observers.push(body);
    this.plugin.register(() => { for (const o of this.observers) o.disconnect(); this.observers = []; this.restoreAll(); });

    this.plugin.registerEvent(app.workspace.on('layout-change', () => this.scan()));
    this.plugin.registerEvent(app.workspace.on('active-leaf-change', () => this.scan()));
    this.plugin.registerEvent(app.vault.on('modify', (f) => this.changed(f)));
    this.plugin.registerEvent(app.vault.on('rename', (f, old) => { this.views.delete(old); this.changed(f); }));
    this.plugin.registerEvent(app.vault.on('delete', (f) => { this.views.delete(f.path); }));
    this.scan();
  }

  /** The schema changed: icons and colours follow on everything drawn. */
  refresh() {
    this.views.clear();
    if (!this.plugin.options.baseViewLook) { this.restoreAll(); return; }
    this.scan();
    for (const menu of Array.from(document.querySelectorAll<HTMLElement>('.menu.bases-toolbar-views-menu'))) this.mark(menu, this.activeBase());
  }

  private changed(f: TAbstractFile) {
    if (!(f instanceof TFile) || f.extension !== 'base') return;
    this.views.delete(f.path);
    this.scan();
  }

  /** The views button of every open base. */
  private scan() {
    if (!this.plugin.options.baseViewLook) return;
    this.plugin.app.workspace.iterateAllLeaves((leaf) => {
      const file = (leaf.view as { file?: TFile | null }).file ?? null;
      const el = leaf.view.containerEl.querySelector<HTMLElement>('.bases-toolbar-views-menu:not(.menu)');
      if (el) this.watch(el, () => (file?.extension === 'base' ? file : null));
    });
  }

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
      if (!el.isConnected) { o.disconnect(); this.observers.remove(o); return; }
      this.mark(el, base());
    });
    o.observe(el, { childList: true, subtree: true });
    this.observers.push(o);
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
      const parsed = parseYaml(await this.plugin.app.vault.cachedRead(base)) as { views?: unknown } | null;
      this.views.set(base.path, viewTypes(parsed?.views, this.plugin.store.schema));
    } catch {
      this.views.set(base.path, {});   // a base Obsidian cannot read either: names only
    }
  }
}
