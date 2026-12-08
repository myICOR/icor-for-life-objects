/* ICOR Objects' parts of Context (1.14.0, spec "design - Agenda and Context sidebar", 5 Dec 2026).
 *
 *   Connections    every Markdown note (1.24.5: not the Planner's task pages, which the Planner's Task part claims): what the note is, links by field, what links to
 *                  it, made on this page. On a daily note it is the second segment, after the Day part.
 *   Selected row   a base (Obsidian's Bases): the row last clicked, as Connections. Bases has no public selection API in
 *                  Obsidian 1.15, so the part follows the row last clicked (a capture-phase click listener on the base's
 *                  own content, reading the row's file from Obsidian's own link in it) and otherwise shows the base's
 *                  name and the count Obsidian gives ("13 goals").
 *
 * Context's host (the kit) draws them; Objects only says what to draw. */
import { TFile, debounce, type WorkspaceLeaf } from 'obsidian';
import type ObjectsPlugin from './main';
import { contextPart, kitNote, type ContextCtx, type ContextPartHandle } from './icor-kit';

export function startContextParts(plugin: ObjectsPlugin): ContextPartHandle {
  const app = plugin.app;
  const fileOf = (ctx: ContextCtx): TFile | null => {
    const f = ctx.file ? app.vault.getAbstractFileByPath(ctx.file.path) : null;
    return f instanceof TFile && f.extension === 'md' ? f : null;
  };

  // 1.24.5: Connections is a note's part, for a Markdown tab with its note open. The Planner's task pages (and its routine
  // and habit pages) are claimed by the Planner's own Task part, which draws their fields; a tab that no part claims
  // gets the kit's empty state, which says what is in front, never "No note open" (feedback, 8 Dec 2026).
  const connections = contextPart(plugin, {
    id: 'objects-connections', label: 'Connections', views: ['markdown'], order: 20,
    applies: (ctx) => !!fileOf(ctx),
    label2: () => 'Connections',
    title: (ctx) => ctx.file?.basename ?? 'Connections',
    render: (el, ctx) => plugin.connections.draw(el, fileOf(ctx)),
  });

  // the note in front changed what it links to: Connections again, at most every 300 ms (and a base's selected row,
  // whose note may be the one that changed)
  const again = debounce(() => { connections.refresh(); selected.refresh(); }, 300, true);
  const inFront = (f: unknown) => !!f && f === app.workspace.getActiveFile();
  plugin.registerEvent(app.metadataCache.on('changed', () => again()));
  plugin.registerEvent(app.metadataCache.on('resolved', () => again()));
  plugin.registerEvent(app.vault.on('delete', () => again()));
  plugin.registerEvent(app.vault.on('rename', () => again()));
  plugin.registerEvent(app.workspace.on('editor-change', (_e, info) => { if (inFront(info?.file)) again(); }));
  plugin.registerEvent(app.vault.on('modify', (m) => { if (inFront(m)) again(); }));

  /* ── a base's selected row ── */
  const picked = new WeakMap<object, TFile>();
  const rowFile = (target: HTMLElement): TFile | null => {
    const row = target.closest<HTMLElement>('.bases-tr, .bases-table-row, .bases-cards-item, [data-row-index], tr');
    if (!row) return null;
    const link = row.querySelector<HTMLElement>('a.internal-link[data-href], [data-href]');
    const href = link?.getAttribute('data-href') ?? row.getAttribute('data-path') ?? '';
    if (!href) return null;
    const f = app.metadataCache.getFirstLinkpathDest(href.split('|')[0]?.split('#')[0] ?? '', '') ?? app.vault.getAbstractFileByPath(href);
    return f instanceof TFile ? f : null;
  };
  // The base counts again after a note's data changes (a goal's status, a new row): the part follows the count Obsidian
  // shows, so it is drawn again when that count's words change. One watcher at a time, on the base in front.
  let countObs: MutationObserver | null = null;
  let countWatched: HTMLElement | null = null;
  const watchCount = (el: HTMLElement | null, said: string) => {
    if (el === countWatched && countObs) return;
    countObs?.disconnect(); countObs = null; countWatched = el;
    if (!el) return;
    let last = said;
    countObs = new MutationObserver(() => {
      const now = (el.querySelector('.ico-count') ?? el.querySelector('.text-button-label'))?.textContent?.trim() ?? '';
      if (now !== last) { last = now; selected.refresh(); }
    });
    countObs.observe(el, { childList: true, subtree: true, characterData: true });
  };
  plugin.register(() => { countObs?.disconnect(); countObs = null; });
  // 1.24.1: the base it watched closed: its watcher goes, and with it the closed view's toolbar
  plugin.registerEvent(app.workspace.on('layout-change', () => {
    if (countWatched && !countWatched.isConnected) { countObs?.disconnect(); countObs = null; countWatched = null; }
  }));
  const selected = contextPart(plugin, {
    id: 'objects-base-row', label: 'Selected row', views: ['bases'], order: 10,
    label2: (ctx) => (ctx.leaf && picked.has(ctx.leaf) ? 'Selected in the base' : 'Base'),
    title: (ctx) => (ctx.leaf ? picked.get(ctx.leaf)?.basename ?? '' : ''),
    render: (el, ctx) => {
      const f = ctx.leaf ? picked.get(ctx.leaf) ?? null : null;
      if (f && app.vault.getAbstractFileByPath(f.path)) return plugin.connections.draw(el, f);
      const view = ctx.view as { containerEl?: HTMLElement; getDisplayText?(): string } | null;
      // the count Obsidian gives (1.15.0: in the type's words, "13 goals"); the table draws only the rows in view, so its
      // rows are no count. Nothing when the base has not counted yet.
      const box = view?.containerEl;
      const countEl = box?.querySelector<HTMLElement>('.bases-toolbar-result-count') ?? null;
      const said = (countEl?.querySelector('.ico-count') ?? countEl?.querySelector('.text-button-label'))?.textContent?.trim() ?? '';
      watchCount(countEl, said);
      const head = el.createDiv({ cls: 'ico-head' });
      head.createDiv({ cls: 'ico-head__name', text: view?.getDisplayText?.() ?? ctx.file?.basename ?? 'Base' });
      if (/\d/.test(said)) head.createDiv({ cls: 'ik-chip ico-head__kind', text: said });
      kitNote(el, 'Click a row to see its note here.');
      return undefined;
    },
  });
  plugin.registerDomEvent(document, 'click', (ev) => {
    const t = ev.target as HTMLElement | null;
    const leafEl = t?.closest?.<HTMLElement>('.workspace-leaf-content[data-type="bases"]');
    if (!t || !leafEl) return;
    const f = rowFile(t);
    if (!f) return;
    let leaf: WorkspaceLeaf | null = null;
    app.workspace.iterateAllLeaves((l) => { if (l.view.containerEl === leafEl) leaf = l; });
    if (!leaf) return;
    picked.set(leaf, f);
    selected.show({ open: true, title: f.basename });
  }, { capture: true });

  return connections;
}
