import { HoverPopover, Keymap, Platform, TFile, getLinkpath, type HoverParent } from 'obsidian';
import type ObjectsPlugin from './main';
import { objectAvatar, typeBadge, type KitSchema } from './icor-kit';
import { noteTitle } from './titles';
import { aiLogPath, cardBody, cardProps, changedText, footText, modMeansFull, wantsCard, whoChanged } from './card';
import { linkLabel } from './core';

/* The typed hover card (1.8.0, 3 Dec 2026: "the preview I'd also expect for preview cards in obsidian when hovering
 * in general"). When Obsidian's Page preview would show a note whose type is in the schema, Objects shows the object's
 * card instead: its type badge, its title, its type, its first words, and when it last changed and by whom. Page
 * preview stays in charge of when a preview shows (its own settings, such as asking for ⌘ / Ctrl): Objects takes over
 * only the moment it draws one, through its `onLinkHover`, and gives it back when Objects unloads. Any other link (an
 * untyped note, a PDF, a picture, a heading or a block) and the card's "Full preview" get Obsidian's own preview. */

type HoverEvent = { event?: MouseEvent; source?: string };
/** A hover event older than this (ms) is not the one being drawn. */
const FRESH = 1500;
type LinkHover = (this: unknown, parent: HoverParent, targetEl: HTMLElement | null, linktext: string, sourcePath: string, state?: unknown, ...rest: unknown[]) => unknown;
type HoverLink = (this: unknown, e: HoverEvent, ...rest: unknown[]) => unknown;
interface PagePreview { onLinkHover?: LinkHover; onHoverLink?: HoverLink; options?: Record<string, unknown> }
interface Patched { inst: PagePreview; link: LinkHover; ownLink: boolean; hover: HoverLink | null; ownHover: boolean }

/** The class on the popover that holds a typed card (and on nothing else). */
export const CARD_POPOVER = 'ico-card-popover';

export class TypedCards {
  private patched: Patched | null = null;
  /** the hover event Page preview handled last, for the ⌘ key (and its source) */
  private last: (HoverEvent & { at: number }) | null = null;

  constructor(private plugin: ObjectsPlugin) {}

  start() {
    this.patch();
    // Page preview turned on later, or its instance made anew: take it over then
    this.plugin.registerEvent(this.plugin.app.workspace.on('layout-change', () => this.patch()));
    this.plugin.register(() => this.unpatch());
  }

  /** The core Page preview plugin's instance, while it is on. */
  private instance(): PagePreview | null {
    const ip = (this.plugin.app as unknown as { internalPlugins?: { getPluginById?(id: string): { enabled?: boolean; instance?: PagePreview } | null; plugins?: Record<string, { enabled?: boolean; instance?: PagePreview }> } }).internalPlugins;
    const p = ip?.getPluginById?.('page-preview') ?? ip?.plugins?.['page-preview'] ?? null;
    return p?.instance ?? null;
  }

  /** Wraps Page preview's onLinkHover (where it draws a preview, after its own checks) and onHoverLink (to see the key). */
  patch() {
    const inst = this.instance();
    if (!inst || typeof inst.onLinkHover !== 'function') return;
    if (this.patched?.inst === inst) return;
    this.unpatch();
    const show = (parent: HoverParent, targetEl: HTMLElement | null, linktext: string, sourcePath: string, own: () => unknown) => this.show(inst, parent, targetEl, linktext, sourcePath, own);
    const remember = (e: HoverEvent | null | undefined) => { this.last = e ? { ...e, at: Date.now() } : null; };
    const link = inst.onLinkHover, ownLink = Object.prototype.hasOwnProperty.call(inst, 'onLinkHover');
    const hover = typeof inst.onHoverLink === 'function' ? inst.onHoverLink : null, ownHover = Object.prototype.hasOwnProperty.call(inst, 'onHoverLink');
    // 2.4.1: a link in a dialog (ICOR Planner's task description) opens its card or preview over the dialog, not behind it
    const overModal = (parent: HoverParent, targetEl: HTMLElement | null) => {
      if (targetEl?.closest?.('.modal-container')) parent.hoverPopover?.hoverEl?.addClass('ico-over-modal');
    };
    inst.onLinkHover = function (this: unknown, parent, targetEl, linktext, sourcePath, state, ...rest) {
      const own = () => {
        const r = link.call(this, parent, targetEl, linktext, sourcePath, state, ...rest);
        overModal(parent, targetEl);
        return r;
      };
      try {
        if (show(parent, targetEl, linktext, sourcePath, own)) {
          overModal(parent, targetEl);
          return;
        }
      } catch (e) {
        console.error('ICOR Objects: the typed preview card failed; Obsidian\'s preview shows instead', e);
      }
      return own();
    };
    if (hover) inst.onHoverLink = function (this: unknown, e, ...rest) { remember(e); return hover.call(this, e, ...rest); };
    this.patched = { inst, link, ownLink, hover, ownHover };
  }

  /** Gives Page preview its own methods back (Objects unloads). */
  unpatch() {
    const p = this.patched;
    if (!p) return;
    const restore = (key: 'onLinkHover' | 'onHoverLink', fn: unknown, own: boolean) => {
      if (own) (p.inst as Record<string, unknown>)[key] = fn;
      else delete (p.inst as Record<string, unknown>)[key];
    };
    restore('onLinkHover', p.link, p.ownLink);
    if (p.hover) restore('onHoverLink', p.hover, p.ownHover);
    this.patched = null;
  }

  /** Whether Page preview asks for ⌘ / Ctrl before it shows a preview from `source`: its own setting for the source,
   *  else the source's default. */
  private requiresMod(inst: PagePreview, source: string | undefined): boolean {
    if (!source) return false;
    const own = inst.options?.[source];
    if (typeof own === 'boolean') return own;
    const sources = (this.plugin.app.workspace as unknown as { hoverLinkSources?: Record<string, { defaultMod?: boolean }> }).hoverLinkSources;
    return !!sources?.[source]?.defaultMod;
  }

  /** Draws the typed card for a hovered link, or says no (false) and leaves it to Obsidian. */
  private show(inst: PagePreview, parent: HoverParent, targetEl: HTMLElement | null, linktext: string, sourcePath: string, full: () => unknown): boolean {
    const { app } = this.plugin, store = this.plugin.store;
    const dest = app.metadataCache.getFirstLinkpathDest(getLinkpath(linktext), sourcePath);
    const file = dest instanceof TFile ? dest : null;
    const type = file ? store.typeOf(file) : null;
    const ok = wantsCard({ enabled: this.plugin.options.typedPreviewCards, linktext, ext: file?.extension ?? null, type, known: !!(type && store.schema.types[type]) });
    if (!ok || !file || !type || !targetEl) return false;
    // ⌘ / Ctrl while hovering: the full preview, when Page preview does not already ask for that key
    const last = this.last && Date.now() - this.last.at < FRESH ? this.last : null;
    const ev = last?.event ?? ((targetEl.win as unknown as { event?: Event }).event as MouseEvent | undefined);
    const mod = !!ev && (Platform.isMacOS ? !!ev.metaKey : !!ev.ctrlKey);
    if (modMeansFull({ mod, requiresMod: this.requiresMod(inst, last?.source) })) return false;
    // the card for this link already shows
    const now: (HoverPopover & { targetEl?: HTMLElement | null }) | null = parent.hoverPopover;
    if (now && now.targetEl === targetEl && now.hoverEl.hasClass(CARD_POPOVER)) return true;
    const pop = new HoverPopover(parent, targetEl);
    pop.hoverEl.addClass(CARD_POPOVER);
    this.draw(pop, targetEl, file, type, full);
    return true;
  }

  /** The card: badge, title and type; the first words; a hairline; when and who, Full preview and ↵ open. */
  private draw(pop: HoverPopover, targetEl: HTMLElement, file: TFile, type: string, full: () => unknown) {
    const { app } = this.plugin, store = this.plugin.store, schema = store.schema;
    const host = pop.hoverEl;
    const doc = targetEl.doc;
    const title = noteTitle(app, store, file), label = store.label(type);
    // INKLINERL (1.10.0): the type on top (badge and word), the name, two properties as the kit's rows, the first
    // words in the quiet colour, then a foot: how many notes mention it and when it changed; Full preview and Open ↵
    const card = host.createDiv({ cls: 'ico-card', attr: { role: 'dialog', 'aria-label': `${title}, ${label}` } });
    const kind = card.createDiv({ cls: 'ico-card__kind' });
    typeBadge(kind, { type, size: 20, schema: schema as unknown as KitSchema, label: false });
    kind.createSpan({ cls: 'ico-card__type', text: label });
    card.createDiv({ cls: 'ico-card__title', text: title });
    const spec0 = schema.types[type] as Parameters<typeof cardProps>[0];
    const fm0 = app.metadataCache.getFileCache(file)?.frontmatter ?? null;
    const props = cardProps(spec0, fm0, (f) => linkLabel(f, spec0?.links?.[f] as { label?: string } | undefined));
    if (props.length) {
      const list = card.createDiv({ cls: 'ik-props ico-card__props' });
      for (const p of props) {
        const row = list.createDiv({ cls: 'ik-prop' });
        row.createSpan({ cls: 'ik-prop__k', text: p.label });
        const v = row.createSpan({ cls: 'ik-prop__v' });
        if (p.text) { v.createSpan({ text: p.text }); continue; }
        const first = p.links?.[0] ?? '';
        const dest = app.metadataCache.getFirstLinkpathDest(first, file.path);
        const tt = dest ? store.typeOf(dest) : null;
        if (tt && schema.types[tt]) objectAvatar(v, { app, file: dest, type: tt, size: 20, schema: schema as unknown as KitSchema, label: false });
        v.createSpan({ text: [dest ? noteTitle(app, store, dest) : first, ...(p.links ?? []).slice(1)].join(', ') });
      }
    }
    const body = card.createDiv({ cls: 'ico-card__body' });
    body.hidden = true;
    const foot = card.createDiv({ cls: 'ico-card__foot' });
    // 1.24.0 (ICOR-83): from the vault index when Objects hands it in (no walk of every note's links per hover)
    const mentions = this.plugin.index.backlinkCount(file.path);
    foot.createSpan({ cls: 'ico-card__count', text: `${mentions} ${mentions === 1 ? 'mention' : 'mentions'}` });
    const when = foot.createSpan({ cls: 'ico-card__when', text: changedText(file.stat.mtime, Date.now()) });
    foot.createSpan({ cls: 'ico-card__spacer' });
    const more = foot.createEl('button', { cls: 'ik-btn ik-btn--ghost ik-btn--sm ico-card__full', text: 'Full preview', attr: { type: 'button' } });
    const openHint = foot.createSpan({ cls: 'ico-card__open' });
    openHint.createSpan({ text: 'Open' });
    openHint.createSpan({ cls: 'ik-key ik-key--bare', text: '↵' });

    // HoverPopover's hide() is Obsidian's own (not in its typings): it removes the popover and frees its parent
    const hide = () => {
      const p = pop as unknown as { hide?: () => void };
      if (typeof p.hide === 'function') p.hide();
      else host.detach();
    };
    const open = (ev?: MouseEvent | KeyboardEvent) => {
      hide();
      void app.workspace.getLeaf(ev ? Keymap.isModEvent(ev) : false).openFile(file);
    };
    card.addEventListener('click', (ev) => {
      if ((ev.target as HTMLElement | null)?.closest?.('.ico-card__full')) return;
      open(ev);
    });
    more.addEventListener('click', (ev) => {
      ev.preventDefault(); ev.stopPropagation();
      // Obsidian's own preview of the same link, in place of the card
      hide();
      full();
    });
    // Escape closes the card; ↵ opens the note while the pointer is on the card (never while you type elsewhere)
    const onKey = (ev: KeyboardEvent) => {
      if (!host.isConnected) { doc.removeEventListener('keydown', onKey, true); return; }
      if (ev.key === 'Escape') { hide(); doc.removeEventListener('keydown', onKey, true); }
      else if (ev.key === 'Enter' && host.matches(':hover')) { ev.preventDefault(); ev.stopPropagation(); open(ev); doc.removeEventListener('keydown', onKey, true); }
    };
    doc.addEventListener('keydown', onKey, true);
    // 1.24.1: the card's key listener goes with the card, not with the next key pressed (it holds the card and the
    // note's view it hovers over). HoverPopover's hide() calls its onHide() and then unload(); unload runs what was
    // registered only when the card was shown, and a pointer that passes a link quickly hides it before it shows, so the
    // listener goes in onHide (Obsidian's own, not in its typings), with register() as well in case a later Obsidian
    // stops calling onHide
    const off = () => doc.removeEventListener('keydown', onKey, true);
    const p = pop as unknown as { onHide?: () => void };
    const ownHide = typeof p.onHide === 'function' ? p.onHide.bind(pop) : null;
    p.onHide = () => { off(); ownHide?.(); };
    pop.register(off);

    // the first words, and who made the last change, read now (the note's text and that day's AI log)
    const spec = schema.types[type] as ({ fields?: string[]; owner?: unknown } | undefined);
    const hasDescription = !!spec?.fields?.includes('description');
    const fm = app.metadataCache.getFileCache(file)?.frontmatter ?? null;
    void app.vault.cachedRead(file).then((text) => {
      const words = cardBody(text, fm, hasDescription);
      body.setText(words);
      body.hidden = !words;
    }, () => undefined);
    const pluginOwned = spec?.owner === 'plugin';
    const logFile = app.vault.getAbstractFileByPath(aiLogPath(file.stat.mtime));
    const say = (log: string | null) => when.setText(footText(changedText(file.stat.mtime, Date.now()), whoChanged({ mtime: file.stat.mtime, log, note: { path: file.path, basename: file.basename }, pluginOwned })));
    if (logFile instanceof TFile) void app.vault.cachedRead(logFile).then((t) => say(t), () => say(null));
    else say(null);
  }
}
