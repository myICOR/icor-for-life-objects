import { Keymap, MarkdownView, TFile, debounce, setIcon, setTooltip } from 'obsidian';
import type ObjectsPlugin from './main';
import { dayLabel, toDate } from './daylabel';
import { linkDay } from './days';
import { aroundSelf, clip, groupMentions, propLabel, sentence, withoutTypeWord, type Groups, type Look, type Seg, type Source } from './mentions-core';
import { noteTitle } from './titles';
import { typeVars } from './typed-links';
import { avatarInto, inkRoot } from './ui';
import { statusGlyph } from './icor-kit';

/* Linked mentions under a note, drawn by Objects (INKLINERL notes audit, decision 1, ICOR-63).
 *
 * Obsidian draws its "Backlinks in document" itself and has no API to name, group or relate what it lists. So Objects
 * draws its own block below the note, from the metadata cache only (public API): `metadataCache.resolvedLinks` says
 * which notes link here; each note's `getFileCache(...).links / embeds` (with their line) and `frontmatterLinks` (with
 * their key) say how; `vault.cachedRead` gives the line's words. The block is a view-attached element: in editing view
 * it sits in the editor's sizer right after the text (where Obsidian puts its own), in reading view at the top of the
 * reading view's footer. Nothing of Obsidian's own backlinks is changed: while the block shows, Obsidian's in-document
 * backlinks of that one view are hidden by Objects' stylesheet (a class on the view), and they come back when the
 * setting is off or Objects is. Obsidian has no public setting for "Backlinks in document", so it is never touched. */

/** a group shows five rows; the rest fold into one "N more in the text" row (1.17.0, ICOR-75) */
const MAX_ROWS = 5;
const VIEW_ON = 'ico-mn-view';

type Host = { el: HTMLElement; sig: string };

export class MentionsBlock {
  private on = false;
  /** per view, its blocks (editing and reading) */
  private hosts = new WeakMap<MarkdownView, { source?: Host; preview?: Host; obs?: MutationObserver }>();
  private views = new Set<MarkdownView>();
  /** the "more" a person opened, per note and source, kept while Obsidian runs */
  private opened = new Set<string>();

  constructor(private plugin: ObjectsPlugin) {}

  start() {
    const { app } = this.plugin;
    const again = () => this.refresh();
    this.plugin.registerEvent(app.workspace.on('layout-change', again));
    this.plugin.registerEvent(app.workspace.on('file-open', again));
    this.plugin.registerEvent(app.workspace.on('active-leaf-change', again));
    this.plugin.registerEvent(app.metadataCache.on('resolved', again));
    this.plugin.registerEvent(app.metadataCache.on('changed', again));
    this.plugin.registerEvent(app.vault.on('rename', again));
    this.plugin.registerEvent(app.vault.on('delete', again));
    // the blank lines at the note's end come and go as the person types: the gap above the block follows at once
    this.plugin.registerEvent(app.workspace.on('editor-change', () => this.liftSoon()));
    // CodeMirror draws a long note's end only when it comes into view: measured again on scroll, once per frame
    this.plugin.registerDomEvent(document, 'scroll', (ev) => { if ((ev.target as HTMLElement | null)?.classList?.contains('cm-scroller')) this.liftSoon(); }, { capture: true, passive: true });
    // 1.12.0: unloading stops it for good: no refresh still waiting in the debounce, no observer redrawing a block for a
    // plugin that is gone (a reload used to leave one behind, so the block showed twice)
    this.plugin.register(() => { this.on = false; this.refresh.cancel(); this.clear(); });
    // Objects up to 1.10 dressed Obsidian's own backlinks in place; what it left in a list still open goes
    document.querySelectorAll('.ico-bl-icon').forEach((el) => el.remove());
    document.querySelectorAll('[data-ico-bl], .ico-bl-title').forEach((el) => { el.removeAttribute('data-ico-bl'); el.removeAttribute('data-ico-title'); el.removeClass('ico-bl-title', 'is-day'); });
    this.set(this.plugin.options.mentionsBlock !== false);
    // the Connections panel may have drawn before the block was there: it folds its Linked from now
    this.plugin.refreshConnections();
  }

  /** The setting: on draws the block (and hides Obsidian's in-document backlinks there), off takes it away. */
  set(on: boolean) {
    this.on = on;
    if (on) this.scan();
    else this.clear();
  }

  /** Is the block shown for this note? (Connections then folds its Linked from to a summary.) */
  shows(f: TFile): boolean {
    return this.on && this.backlinks(f).length > 0;
  }

  readonly refresh = debounce(() => { if (this.on) this.scan(); }, 250, true);

  private clear() {
    for (const v of this.views) {
      const h = this.hosts.get(v);
      h?.source?.el.remove();
      h?.preview?.el.remove();
      h?.obs?.disconnect();
      v.containerEl.removeClass(VIEW_ON);
    }
    this.views.clear();
    this.hosts = new WeakMap();
    document.querySelectorAll('.ico-mn').forEach((el) => el.remove());
    document.querySelectorAll('.' + VIEW_ON).forEach((el) => el.removeClass(VIEW_ON));
  }

  private scan() {
    const seen = new Set<MarkdownView>();
    for (const leaf of this.plugin.app.workspace.getLeavesOfType('markdown')) {
      const v = leaf.view;
      if (!(v instanceof MarkdownView) || !v.file) continue;
      seen.add(v);
      void this.draw(v);
    }
    for (const v of [...this.views]) if (!seen.has(v)) { this.views.delete(v); this.hosts.get(v)?.obs?.disconnect(); }
  }

  /** Where the block goes in each mode: after the editor's text, and at the top of the reading view's footer. */
  private places(v: MarkdownView): { source: { parent: HTMLElement; after: Element | null } | null; preview: { parent: HTMLElement; top: boolean } | null } {
    const sizer = v.containerEl.querySelector<HTMLElement>('.markdown-source-view > .cm-editor > .cm-scroller > .cm-sizer');
    const content = sizer?.querySelector(':scope > .cm-contentContainer') ?? null;
    const psizer = v.previewMode?.containerEl.querySelector<HTMLElement>('.markdown-preview-sizer') ?? null;
    const footer = psizer?.querySelector<HTMLElement>(':scope > .mod-footer') ?? null;
    return {
      source: sizer ? { parent: sizer, after: content } : null,
      preview: psizer ? { parent: footer ?? psizer, top: !!footer } : null,
    };
  }

  private async draw(v: MarkdownView) {
    const f = v.file;
    if (!f) return;
    this.views.add(v);
    let h = this.hosts.get(v);
    if (!h) { h = {}; this.hosts.set(v, h); }
    const model = await this.model(f);
    if (v.file !== f || !this.on) return;
    v.containerEl.toggleClass(VIEW_ON, !!model);
    const at = this.places(v);
    for (const mode of ['source', 'preview'] as const) {
      const place = at[mode];
      const host = h[mode];
      if (!model || !place) { host?.el.remove(); h[mode] = undefined; continue; }
      const sig = `${f.path}|${model.sig}`;
      let el = host?.el;
      if (!el || host?.sig !== sig) {
        el?.remove();
        el = this.render(f, model);
        h[mode] = { el, sig };
      }
      const p = place;
      if ('after' in p) {
        if (el.parentElement !== p.parent || el.previousElementSibling !== p.after) {
          if (p.after) p.after.after(el); else p.parent.appendChild(el);
        }
      } else {
        // At the top of the footer. The child to go before is looked up only now: the old block may just have been
        // taken out above (a quick switch between reading and editing), and inserting before a removed node throws.
        const before = p.top ? Array.from(p.parent.children).find((c) => c !== el) ?? null : null;
        const placed = el.parentElement === p.parent && (!p.top || p.parent.firstElementChild === el);
        if (!placed) { if (before) p.parent.insertBefore(el, before); else p.parent.appendChild(el); }
      }
    }
    this.lift(v);
    // the reading view draws its sections again as the note changes: the block is put back when it was taken out
    if (!h.obs && at.preview) {
      h.obs = new MutationObserver(() => { if (h?.preview && !h.preview.el.isConnected) this.refresh(); });
      h.obs.observe(at.preview.parent, { childList: true });
    }
  }

  /** Calm notes: 40 px between the last words and the block. In editing view the note's empty last lines (the file's
   *  final newline is one) and an object box's bottom margin stand between them, so that height is taken off the
   *  block's top margin (--ico-mn-lift). */
  /** One measure per frame however fast the person types. */
  private liftQueued = false;
  private liftSoon() {
    if (this.liftQueued) return;
    this.liftQueued = true;
    window.requestAnimationFrame(() => { this.liftQueued = false; for (const v of this.views) this.lift(v); });
  }

  private lift(v: MarkdownView) {
    const el = this.hosts.get(v)?.source?.el;
    if (!el?.isConnected) return;
    const content = v.containerEl.querySelector<HTMLElement>('.markdown-source-view .cm-content');
    const box = content?.parentElement;
    if (!content || !box) return;
    // the note's end not drawn yet (a long note seen from its top): nothing to measure, the block keeps its 40 px
    const cm = (v.editor as unknown as { cm?: { viewport: { to: number }; state: { doc: { length: number } } } }).cm;
    if (cm && cm.viewport.to < cm.state.doc.length) { el.setCssProps({ '--ico-mn-lift': '0px' }); return; }
    // the last thing with words or a drawn object; an object's box is measured by its frame, not its slot's margin
    let lastBottom: number | null = null;
    for (let line = content.lastElementChild as HTMLElement | null; line; line = line.previousElementSibling as HTMLElement | null) {
      const blank = line.classList.contains('cm-line') && !line.textContent?.trim() && !line.querySelector(':scope > :not(br):not(.cm-widgetBuffer)');
      if (blank) continue;
      const frame = line.querySelector<HTMLElement>(':scope > .iio-portal') ?? line;
      lastBottom = frame.getBoundingClientRect().bottom;
      break;
    }
    // only the room under what is drawn counts, and never more than the block's own 40 px: the block never reaches up
    // into the note's area (1.21.1: up to 96 px let it overlap the editor by a few pixels; with more room under the
    // last words than 40 px, the block starts right under the editor's end)
    const px = lastBottom === null ? 0 : Math.min(40, Math.max(0, box.getBoundingClientRect().bottom - lastBottom));
    el.setCssProps({ '--ico-mn-lift': `${Math.round(px)}px` });
  }

  /* ─── the model ─────────────────────────────────────────────────────────────────────────────────────────── */

  /** 1.24.0 (ICOR-83): what links to the note comes from the vault index, not from a walk of every note's links at
   *  each draw (and each `shows`). In the vault's own order of notes, as before. */
  private backlinks(f: TFile): string[] {
    return this.plugin.index.backlinks(f.path).filter((src) => src.endsWith('.md')).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  }

  private dest(link: string, from: string): TFile | null {
    return this.plugin.app.metadataCache.getFirstLinkpathDest(link.split(/[#^|]/)[0]?.trim() ?? '', from);
  }

  /** The day a note belongs to, newest first: a daily note's day, else its `date`, else `created`, else its file's. */
  private dayOf(x: TFile): string {
    const d = this.plugin.days.dayOf(x);
    if (d) return d;
    const fm = this.plugin.app.metadataCache.getFileCache(x)?.frontmatter;
    for (const v of [fm?.date, fm?.created]) {
      const m = typeof v === 'string' ? /^\d{4}-\d{2}-\d{2}/.exec(v) : null;
      if (m) return m[0];
    }
    const c = new Date(x.stat.ctime);
    return `${c.getFullYear()}-${String(c.getMonth() + 1).padStart(2, '0')}-${String(c.getDate()).padStart(2, '0')}`;
  }

  /** On a daily note, every note the page shows: what it links and embeds, and what those embed (a task inside a
   *  journal entry made from a line). */
  shownOn(day: TFile): Set<string> {
    const mc = this.plugin.app.metadataCache;
    const out = new Set<string>();
    const c = mc.getFileCache(day);
    const embeds = new Set(c?.embeds ?? []);
    // in the order the page shows them: links and embeds by where they stand, and what an embedded object shows
    // (a task inside a journal entry) right after it
    for (const l of [...(c?.links ?? []), ...(c?.embeds ?? [])].sort((x, y) => x.position.start.offset - y.position.start.offset)) {
      const d = this.dest(l.link, day.path);
      if (!d || d === day) continue;
      out.add(d.path);
      if (!embeds.has(l) || d.extension !== 'md') continue;
      const dc = mc.getFileCache(d);
      for (const e of [...(dc?.embeds ?? []), ...(dc?.links ?? [])].sort((x, y) => x.position.start.offset - y.position.start.offset)) {
        const x = this.dest(e.link, d.path);
        if (x && x !== day) out.add(x.path);
      }
    }
    return out;
  }

  private async model(f: TFile): Promise<{ groups: Groups; lines: Map<string, string[]>; sig: string } | null> {
    const { app } = this.plugin;
    const srcs = this.backlinks(f);
    if (!srcs.length) return null;
    const sources: Source[] = [];
    for (const path of srcs) {
      const sf = app.vault.getAbstractFileByPath(path);
      if (!(sf instanceof TFile)) continue;
      const c = app.metadataCache.getFileCache(sf);
      const lines = new Set<number>();
      const lineLinks: Record<number, string[]> = {};
      const all = [...(c?.links ?? []), ...(c?.embeds ?? [])];
      for (const l of all) if (this.dest(l.link, path) === f) lines.add(l.position.start.line);
      for (const l of all) {
        const n = l.position.start.line;
        if (!lines.has(n)) continue;
        const d = this.dest(l.link, path);
        if (d && d !== f) (lineLinks[n] ??= []).push(d.path);
      }
      const fields = (c?.frontmatterLinks ?? []).filter((l) => this.dest(l.link, path) === f).map((l) => l.key);
      // the note it was made in: its `from` (written by inline objects and the line-to-object commands)
      const from = (c?.frontmatterLinks ?? []).find((l) => l.key.replace(/\.\d+$/, '') === 'from');
      const madeIn = from ? this.dest(from.link, path)?.path ?? null : null;
      sources.push({ path, lines: [...lines].sort((a, b) => a - b), fields, lineLinks, sort: toDate(this.dayOf(sf))?.getTime() ?? sf.stat.mtime, madeIn });
    }
    if (!sources.length) return null;
    const groups = groupMentions(sources, this.plugin.days.dayOf(f) ? this.shownOn(f) : new Set());
    const lines = new Map<string, string[]>();
    for (const r of groups.text) {
      const sf = app.vault.getAbstractFileByPath(r.path);
      if (sf instanceof TFile) lines.set(r.path, (await app.vault.cachedRead(sf)).split('\n'));
    }
    const sig = JSON.stringify([groups, sources.map((s) => (app.vault.getAbstractFileByPath(s.path) as TFile | null)?.stat.mtime ?? 0), dayLabel(new Date())]);
    return { groups, lines, sig };
  }

  /* ─── drawing ─────────────────────────────────────────────────────────────────────────────────────────────── */

  private open(path: string, ev?: MouseEvent | KeyboardEvent, line?: number) {
    const { app } = this.plugin;
    const t = app.vault.getAbstractFileByPath(path);
    if (!(t instanceof TFile)) return;
    void app.workspace.getLeaf(ev ? Keymap.isModEvent(ev) : false).openFile(t, line !== undefined ? { eState: { line } } : undefined);
  }

  /** A title a person reads: a daily note by its day ("Fri 4 Dec"), any other note by its title. */
  private title(t: TFile): string {
    const day = this.plugin.days.dayOf(t);
    // its type shows beside it (badge or icon): the title without the type word its file name may end in (rule 16)
    return day ? dayLabel(day) : withoutTypeWord(noteTitle(this.plugin.app, this.plugin.store, t), this.plugin.store.label(this.plugin.store.typeOf(t)));
  }

  /** A row's glyph (1.17.0, ICOR-75): the type's icon bare, 14 px, in its colour, no tinted tile (a tile is a small box);
   *  a day its calendar in text-3; a task its type icon in its colour, done the kit's tick (1.18.0). */
  private badge(slot: HTMLElement, t: TFile) {
    const store = this.plugin.store;
    slot.addClass('ico-mn__glyph');
    if (this.plugin.days.dayOf(t)) { slot.addClass('is-day'); setIcon(slot, 'calendar'); return; }
    // a task (1.18.0, 5 Dec): its type icon in its type colour (the schema's planner-item colour, Output pink);
    // done, the kit's done glyph (the green ring with a drawn tick), never a filled dot
    if (t.path.startsWith('07 Planner/')) {
      slot.addClass('is-task');
      const fm = this.plugin.app.metadataCache.getFileCache(t)?.frontmatter;
      if (fm && (fm.done_local === true || fm.status === 'done')) { slot.addClass('is-done'); statusGlyph(slot, 'done', { title: 'Done' }); return; }
      setIcon(slot, store.icon('planner-item'));
      if (store.schema.types['planner-item']) { slot.setAttr('data-ico-type', 'planner-item'); slot.setCssProps(typeVars(store, 'planner-item')); }
      return;
    }
    const type = store.typeOf(t);
    // 1.22.0: a person's or a company's picture, when it has one
    if (avatarInto(slot, store, t, type, 16)) return;
    setIcon(slot, store.icon(type));
    if (type && store.schema.types[type]) { slot.setAttr('data-ico-type', type); slot.setCssProps(typeVars(store, type)); }
  }

  /** A clickable row: ↵ or a click opens it, ⌘ / Ctrl beside. */
  private clickable(el: HTMLElement, run: (ev: MouseEvent | KeyboardEvent) => void) {
    el.setAttrs({ tabindex: '0', role: 'link' });
    el.addEventListener('click', (ev) => { if ((ev.target as HTMLElement).closest('.ico-mn__more, .ico-mn__rel')) return; run(ev); });
    el.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && ev.target === el) { ev.preventDefault(); run(ev); } });
  }

  private groupHead(parent: HTMLElement, label: string, count: number, opts: { folded: boolean; hint?: string; key: string }): HTMLElement {
    const rows = createDiv({ cls: 'ico-mn__rows' });
    const head = parent.createDiv({ cls: 'ico-mn__group' + (opts.folded ? ' is-folded' : ''), attr: { role: 'button', tabindex: '0', 'aria-expanded': String(!opts.folded) } });
    setIcon(head.createSpan({ cls: 'ico-mn__caret', attr: { 'aria-hidden': 'true' } }), 'right-triangle');
    head.createSpan({ cls: 'ico-mn__glabel', text: label });
    head.createSpan({ cls: 'ico-mn__count', text: String(count) });
    if (opts.hint) head.createSpan({ cls: 'ico-mn__hint', text: opts.hint });
    rows.hidden = opts.folded;
    parent.appendChild(rows);
    const fold = () => {
      const now = !rows.hidden;
      rows.hidden = now;
      head.toggleClass('is-folded', now);
      head.setAttr('aria-expanded', String(!now));
      if (now) this.opened.delete(opts.key); else this.opened.add(opts.key);
    };
    head.addEventListener('click', fold);
    head.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); fold(); } });
    return rows;
  }

  private segs(into: HTMLElement, segs: Seg[]) {
    const store = this.plugin.store;
    for (const s of segs) {
      if (s.kind === 'text') { into.appendText(s.text); continue; }
      if (s.kind === 'self') { into.createEl('strong', { cls: 'ico-mn__self', text: s.text }); continue; }
      const el = into.createSpan({ cls: s.kind === 'day' ? 'ico-mn__day' : 'ico-mn__link' });
      const ic = el.createSpan({ cls: 'ico-mn__licon', attr: { 'aria-hidden': 'true' } });
      if (s.kind === 'day') setIcon(ic, 'calendar');
      else {
        // 1.22.0: a person's or a company's picture, when it has one
        const tf = s.target ? this.plugin.app.vault.getAbstractFileByPath(s.target) : null;
        if (!avatarInto(ic, store, tf instanceof TFile ? tf : null, s.type ?? null, 14)) setIcon(ic, store.icon(s.type ?? null));
        if (s.type) { el.setAttr('data-ico-type', s.type); el.setCssProps(typeVars(store, s.type)); }
      }
      el.appendText(s.text);
    }
  }

  /** How a line reads: this note's name in bold, links by their titles, days by their words, the object the line
   *  became left out (it shows under the line). */
  private look(target: TFile, from: string, drop: Set<string>): Look {
    const { app, days } = this.plugin;
    return (link, embed, alias) => {
      const d = this.dest(link, from);
      if (d === target) return { kind: 'self', text: days.dayOf(target) ? dayLabel(days.dayOf(target)) : alias || this.title(target) };
      if (!d) {
        const day = linkDay(link);
        if (day) return { kind: 'day', text: dayLabel(day) };
        return { kind: 'none', text: alias || link.split('/').pop() || link };
      }
      if (d.extension !== 'md') return embed ? { kind: 'none', text: '' } : { kind: 'none', text: alias || d.basename };
      const day = days.dayOf(d);
      if (day) return { kind: 'day', text: dayLabel(day) };
      if (drop.has(d.path)) return { kind: 'drop' };
      // the link's icon says its type: "Choose the new ERP", never "Choose the new ERP (Project)" after the project icon
      const type = this.plugin.store.typeOf(d);
      return { kind: 'link', text: alias || withoutTypeWord(noteTitle(app, this.plugin.store, d), this.plugin.store.label(type)), type, target: d.path };
    };
  }

  private render(f: TFile, model: { groups: Groups; lines: Map<string, string[]> }): HTMLElement {
    const { app, store } = this.plugin;
    const g = model.groups;
    const isDay = !!this.plugin.days.dayOf(f);
    const root = inkRoot(createDiv({ cls: 'ico-mn', attr: { role: 'region', 'aria-label': 'Linked mentions' } }));
    // keep the editor's own keys and clicks out: the block is not text
    root.setAttr('contenteditable', 'false');
    const head = root.createDiv({ cls: 'ico-mn__head' });
    head.createDiv({ cls: 'ico-mn__title', text: 'Linked mentions', attr: { role: 'heading', 'aria-level': '2' } });
    head.createSpan({ cls: 'ico-mn__count', text: g.notes === 1 ? '1 note' : `${g.notes} notes` });
    // Unlinked mentions: one quiet search button at the head's right end that runs Obsidian's own search for the name
    // (decision 2; 1.17.0: a button in the head instead of a line of its own under the block)
    const find = head.createEl('button', { cls: 'ik-icon-btn ico-mn__find', attr: { type: 'button', 'aria-label': 'Look for unlinked mentions' } });
    setIcon(find, 'search');
    setTooltip(find, 'Look for unlinked mentions');
    find.addEventListener('pointerdown', (ev) => ev.preventDefault());
    find.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); this.unlinked(f, isDay); });

    if (g.made.length) {
      const key = `${f.path}|made`;
      const rows = this.groupHead(root, 'Made on this page', g.made.length, { folded: !this.opened.has(key), hint: 'shown above', key });
      rows.addClass('ico-mn__rows--made');
      for (const p of g.made) {
        const t = app.vault.getAbstractFileByPath(p);
        if (!(t instanceof TFile)) continue;
        const row = rows.createDiv({ cls: 'ico-mn__row ico-mn__row--one' });
        this.badge(row.createSpan({ cls: 'ico-mn__icon' }), t);
        row.createSpan({ cls: 'ico-mn__t', text: this.title(t) });
        const type = store.typeOf(t);
        row.createSpan({ cls: 'ico-mn__k', text: type ? store.label(type) : 'Note' });
        this.clickable(row, (ev) => this.open(p, ev));
      }
    }

    if (g.text.length) {
      const rows = this.groupHead(root, 'In the text', g.text.length, { folded: false, key: `${f.path}|text` });
      const allKey = `${f.path}|text-all`;
      const allText = this.opened.has(allKey);
      for (const r of allText ? g.text : g.text.slice(0, MAX_ROWS)) {
        const t = app.vault.getAbstractFileByPath(r.path);
        if (!(t instanceof TFile)) continue;
        const lines = model.lines.get(r.path) ?? [];
        const drop = new Set(r.became.map((b) => b.path));
        const row = rows.createDiv({ cls: 'ico-mn__row' });
        this.badge(row.createSpan({ cls: 'ico-mn__icon' }), t);
        const main = row.createDiv({ cls: 'ico-mn__main' });
        const top = main.createDiv({ cls: 'ico-mn__top' });
        top.createSpan({ cls: 'ico-mn__t', text: this.title(t) });
        if (!this.plugin.days.dayOf(t)) top.createSpan({ cls: 'ico-mn__time', text: dayLabel(this.dayOf(t)) });
        const look = this.look(f, r.path, drop);
        const key = `${f.path}|${r.path}`;
        // the line that says the most leads (a bare "- [[Paco]]" in a list says nothing); the others follow in order
        const words = (n: number) => sentence(lines[n] ?? '', look).filter((x) => x.kind !== 'self').reduce((k, x) => k + x.text.trim().length, 0);
        const lead = r.lines.reduce((best, n) => (words(n) > words(best) ? n : best), r.lines[0] ?? 0);
        const ordered = [lead, ...r.lines.filter((n) => n !== lead)];
        const shown = this.opened.has(key) ? ordered : ordered.slice(0, 1);
        for (const [i, n] of shown.entries()) {
          const snip = main.createDiv({ cls: 'ico-mn__snip ico-mn__sub' });
          this.segs(snip, clip(aroundSelf(sentence(lines[n] ?? '', look))));
          if (shown.length > 1) snip.addEventListener('click', (ev) => { ev.stopPropagation(); this.open(r.path, ev, n); });
          // what a line became shows under it; under the last line shown when its own line is folded away (it is
          // counted in the head, so it is never hidden)
          const lastShown = i === shown.length - 1;
          for (const b of r.became.filter((x) => x.line === n || (lastShown && !shown.includes(x.line)))) {
            const o = app.vault.getAbstractFileByPath(b.path);
            if (!(o instanceof TFile)) continue;
            const rel = main.createDiv({ cls: 'ico-mn__rel', attr: { role: 'link', tabindex: '0', 'aria-label': `Became ${this.title(o)}. Open it` } });
            rel.createSpan({ cls: 'ico-mn__relw', text: '→ became' });
            this.badge(rel.createSpan({ cls: 'ico-mn__icon ico-mn__icon--sm' }), o);
            rel.createSpan({ cls: 'ico-mn__relt', text: this.title(o) });
            const ot = store.typeOf(o);
            const labels = [...new Set(b.fields.map((k) => propLabel(store.schema, ot, k)))];
            if (labels.length) rel.createSpan({ cls: 'ico-mn__relk', text: `· links ${this.title(f)} in ${labels.join(', ')}` });
            rel.addEventListener('click', (ev) => { ev.stopPropagation(); this.open(b.path, ev); });
            rel.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); ev.stopPropagation(); this.open(b.path, ev); } });
          }
        }
        if (r.lines.length > 1) {
          const more = main.createDiv({ cls: 'ico-mn__more', attr: { role: 'button', tabindex: '0' } });
          const open = this.opened.has(key);
          more.setText(open ? 'Show less' : `${r.lines.length - 1} more in this note`);
          const flip = (ev: Event) => { ev.stopPropagation(); if (open) this.opened.delete(key); else this.opened.add(key); this.redraw(f); };
          more.addEventListener('click', flip);
          more.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); flip(ev); } });
        }
        this.clickable(row, (ev) => this.open(r.path, ev, lead));
      }
      if (g.text.length > MAX_ROWS) this.moreRow(rows, f, allKey, allText, g.text.length - MAX_ROWS, 'in the text', g.text.slice(MAX_ROWS).map((r) => r.path));
    }

    if (g.props.length) {
      const rows = this.groupHead(root, 'In properties', g.props.length, { folded: false, key: `${f.path}|props` });
      const key = `${f.path}|props-all`;
      const all = this.opened.has(key);
      for (const r of all ? g.props : g.props.slice(0, MAX_ROWS)) {
        const t = app.vault.getAbstractFileByPath(r.path);
        if (!(t instanceof TFile)) continue;
        const row = rows.createDiv({ cls: 'ico-mn__row ico-mn__row--one' });
        this.badge(row.createSpan({ cls: 'ico-mn__icon' }), t);
        row.createSpan({ cls: 'ico-mn__t', text: this.title(t) });
        const tt = store.typeOf(t);
        row.createSpan({ cls: 'ico-mn__k', text: [...new Set(r.fields.map((k) => propLabel(store.schema, tt, k)))].join(', ') });
        this.clickable(row, (ev) => this.open(r.path, ev));
      }
      if (g.props.length > MAX_ROWS) this.moreRow(rows, f, key, all, g.props.length - MAX_ROWS, 'in properties', []);
    }

    return root;
  }

  /** The rest of a group as one row (1.17.0): "3 more in the text" with the hidden notes' titles at its right end;
   *  open, the rows show and it reads "Show less". */
  private moreRow(rows: HTMLElement, f: TFile, key: string, open: boolean, n: number, where: string, paths: string[]) {
    const more = rows.createDiv({ cls: 'ico-mn__group ico-mn__more-row' + (open ? '' : ' is-folded'), attr: { role: 'button', tabindex: '0', 'aria-expanded': String(open) } });
    setIcon(more.createSpan({ cls: 'ico-mn__caret', attr: { 'aria-hidden': 'true' } }), 'right-triangle');
    more.createSpan({ cls: 'ico-mn__glabel', text: open ? 'Show less' : `${n} more ${where}` });
    if (!open && paths.length) {
      const names = paths.map((p) => this.plugin.app.vault.getAbstractFileByPath(p)).filter((t): t is TFile => t instanceof TFile).map((t) => this.title(t));
      more.createSpan({ cls: 'ico-mn__hint', text: names.join(', ') });
    }
    const flip = (ev: Event) => { ev.preventDefault(); ev.stopPropagation(); if (open) this.opened.delete(key); else this.opened.add(key); this.redraw(f); };
    more.addEventListener('click', flip);
    more.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') flip(ev); });
  }

  /** Draws one note's blocks again (a "more" opened). */
  private redraw(f: TFile) {
    for (const v of this.views) {
      if (v.file !== f) continue;
      const h = this.hosts.get(v);
      if (h?.source) h.source.sig = '';
      if (h?.preview) h.preview.sig = '';
      void this.draw(v);
    }
  }

  /** Obsidian's search for the note's name and aliases, leaving out the note itself and the links to it. Through the
   *  search plugin's own call when it is there (not public API, guarded), else Obsidian's documented obsidian://search
   *  link. */
  private unlinked(f: TFile, isDay: boolean) {
    const { app } = this.plugin;
    const fm = app.metadataCache.getFileCache(f)?.frontmatter;
    const aliases = (Array.isArray(fm?.aliases) ? fm.aliases : typeof fm?.aliases === 'string' ? [fm.aliases] : []).filter((a: unknown): a is string => typeof a === 'string' && !!a.trim());
    const names = [...new Set([isDay ? f.basename : noteTitle(app, this.plugin.store, f), f.basename, ...aliases])].map((n) => `"${n.replace(/"/g, '')}"`);
    const query = `${names.length > 1 ? `(${names.join(' OR ')})` : names[0]} -path:"${f.path}"`;
    const search = (app as unknown as { internalPlugins?: { getPluginById?: (id: string) => { enabled?: boolean; instance?: { openGlobalSearch?: (q: string) => void } } | null } }).internalPlugins?.getPluginById?.('global-search');
    if (search?.enabled && typeof search.instance?.openGlobalSearch === 'function') { search.instance.openGlobalSearch(query); return; }
    window.open(`obsidian://search?vault=${encodeURIComponent(app.vault.getName())}&query=${encodeURIComponent(query)}`);
  }
}
