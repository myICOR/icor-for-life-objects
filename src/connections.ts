import { ItemView, TFile, WorkspaceLeaf, debounce, setIcon } from 'obsidian';
import type ObjectsPlugin from './main';
import { dayKey, dayLines, isDayName, lineTitle, linkTargets, pluralLabel } from './core';
import { typeVars } from './typed-links';
import { button, empty, inkRoot } from './ui';

export const VIEW_TYPE = 'icor-for-life-connections';

/** The Connections panel: what the open note is, what it links to by field, and what links to it, grouped by type.
 *  On a daily note it is the day's page: every line, ready to become an object, and what the day made. */
export class ConnectionsView extends ItemView {
  private file: TFile | null = null;

  constructor(leaf: WorkspaceLeaf, private plugin: ObjectsPlugin) { super(leaf); }
  override getViewType() { return VIEW_TYPE; }
  override getDisplayText() { return 'Connections'; }
  override getIcon() { return 'waypoints'; }

  override async onOpen() {
    this.contentEl.addClass('ico-panel');
    inkRoot(this.contentEl);
    this.registerEvent(this.app.workspace.on('active-leaf-change', () => this.follow()));
    this.registerEvent(this.app.metadataCache.on('changed', () => this.refresh()));
    this.registerEvent(this.app.metadataCache.on('resolved', () => this.refresh()));
    this.registerEvent(this.app.vault.on('delete', () => this.refresh()));
    this.registerEvent(this.app.vault.on('rename', () => this.refresh()));
    this.follow();
  }

  /** Follows the note in front; keeps the last one while the panel itself has focus. */
  private follow() {
    const f = this.app.workspace.getActiveFile();
    if (f && f.extension === 'md' && f !== this.file) { this.file = f; void this.render(); }
    else if (!this.file) void this.render();
  }

  readonly refresh = debounce(() => { void this.render(); }, 300, true);

  private openNote(f: TFile, ev?: MouseEvent) {
    void this.app.workspace.getLeaf(ev && (ev.metaKey || ev.ctrlKey) ? 'tab' : false).openFile(f);
  }

  /** The name a person reads: a synced task's own title (its file name carries the source id, "(manual-mw54f4lc-67f0aa)"),
   *  otherwise the file name. */
  private shownName(f: TFile): string {
    const title: unknown = this.app.metadataCache.getFileCache(f)?.frontmatter?.title;
    if (typeof title === 'string' && title.trim()) return title.trim();
    return f.basename.replace(/\s*\((?:manual|todoist|ticktick|things|reminders|google|outlook|gmail|imap|clickup|linear|asana)-[^()]+\)(?:-\d+)?\s*$/i, '') || f.basename;
  }

  /** A note as the kit's row: its type's icon in its stage's light, its name, a note at the end. */
  private item(parent: HTMLElement, f: TFile, note?: string) {
    const store = this.plugin.store, t = store.typeOf(f);
    const row = parent.createDiv({ cls: 'ik-row ik-row--dense is-clickable ico-item', attr: { tabindex: '0' } });
    const icon = row.createSpan({ cls: 'ik-row__icon ico-item__icon' });
    if (t) { icon.setAttr('data-ico-type', t); icon.setCssProps(typeVars(store, t)); }
    setIcon(icon, store.icon(t));
    row.createSpan({ cls: 'ik-row__main' }).createSpan({ cls: 'ik-row__title ico-item__name', text: this.shownName(f) });
    if (note) row.createSpan({ cls: 'ik-row__end ico-item__note', text: note });
    row.addEventListener('click', (ev) => this.openNote(f, ev));
    row.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') this.openNote(f); });
  }

  private section(parent: HTMLElement, title: string, count?: number) {
    // a section of the inspector, not a card (0.24.0): a hairline above, a quiet head, rows
    const sec = parent.createDiv({ cls: 'ico-sec' });
    const h = sec.createDiv({ cls: 'ik-section-head ico-sec__title' });
    h.createSpan({ text: title });
    if (count !== undefined) h.createSpan({ cls: 'ico-sec__count', text: String(count) });
    return sec;
  }

  private async render() {
    const root = this.contentEl;
    root.empty();
    const f = this.file;
    if (!f) {
      empty(root, 'waypoints', 'No note open', 'Open a note to see what it connects to.');
      return;
    }
    const store = this.plugin.store, s = store.schema;
    const type = store.typeOf(f);
    const isDay = f.path.startsWith(this.plugin.options.dailyFolder + '/') && isDayName(f.basename);

    const head = root.createDiv({ cls: 'ico-head' });
    const headIcon = head.createSpan({ cls: 'ico-head__icon' });
    if (type && !isDay) { headIcon.setAttr('data-ico-type', type); headIcon.setCssProps(typeVars(store, type)); }
    else if (isDay) headIcon.addClass('is-day');
    setIcon(headIcon, isDay ? 'calendar-days' : store.icon(type));
    const words = head.createDiv({ cls: 'ico-head__words' });
    words.createDiv({ cls: 'ico-head__name', text: f.basename });
    // its type as a place chip, in its stage's light (a day is Input); a click changes the type
    const kind = words.createDiv({ cls: 'ik-chip ik-chip--place ico-head__kind', text: isDay ? 'Daily note' : type ? store.label(type) : 'Note' });
    if (type) kind.setCssProps(typeVars(store, type));
    else if (isDay) kind.addClass('is-day');
    if (!isDay && type !== 'journal') {
      kind.addClass('is-changeable');
      kind.setAttrs({ role: 'button', tabindex: '0', 'aria-label': type ? 'Change the type' : 'Make it an object' });
      const go = () => this.plugin.retype(f);
      kind.addEventListener('click', go);
      kind.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); go(); } });
    }

    const actions = root.createDiv({ cls: 'ico-actions' });
    const act = (icon: string, label: string, run: () => void) => {
      button(actions, label, { small: true, kind: 'ghost', icon, cls: 'ico-act' }).addEventListener('click', run);
    };
    if (type && s.types[type] && Object.keys(s.types[type].links).length) act('link', 'Add a link', () => this.plugin.addTypedLink(f));
    if (type && s.types[type]?.folder && type !== 'journal') act('table', `All ${type === 'key-element' ? 'Key Elements' : pluralLabel(type, s.types[type]).toLowerCase()}`, () => { void this.plugin.openBase(type); });
    act('plus', 'New object', () => this.plugin.newObject());

    if (isDay) await this.renderDay(root, f);

    // what it links to, field by field (the schema says what each field means)
    const fm = this.app.metadataCache.getFileCache(f)?.frontmatter ?? {};
    const spec = type ? s.types[type] : undefined;
    if (spec) {
      const out = this.section(root, 'Links');
      let any = false;
      for (const [field, link] of Object.entries(spec.links)) {
        const names = linkTargets(fm[field]);
        const row = out.createDiv({ cls: 'ico-field' });
        row.createDiv({ cls: 'ico-field__name', text: `${field.replace(/_/g, ' ')} → ${store.label(link.to).toLowerCase()}` });
        if (!names.length) { row.createDiv({ cls: 'ico-field__none', text: spec.required.includes(field) ? 'Missing: this field is required' : 'None yet' }); row.toggleClass('is-missing', spec.required.includes(field)); continue; }
        any = true;
        for (const n of names) {
          const target = this.app.metadataCache.getFirstLinkpathDest(n, f.path);
          if (target) this.item(row, target);
          else row.createDiv({ cls: 'ico-item is-broken', text: `${n} (no such note yet)` });
        }
      }
      if (!any && !Object.keys(spec.links).length) out.remove();
    }

    // what links to it, grouped by type
    const back = this.backlinks(f);
    const groups = new Map<string, TFile[]>();
    for (const b of back) {
      const t = store.typeOf(b) ?? '';
      groups.set(t, [...(groups.get(t) ?? []), b]);
    }
    const inSec = this.section(root, 'Linked from', back.length);
    if (!back.length) inSec.createDiv({ cls: 'ico-field__none', text: isDay ? 'Nothing links to this day yet.' : 'Nothing links here yet.' });
    const order = ['journal', ...s.my_life, 'note', 'document', 'source', 'person', 'company'];
    const keys = [...groups.keys()].sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99) || a.localeCompare(b));
    for (const k of keys) {
      const files = (groups.get(k) ?? []).sort((a, b) => b.stat.mtime - a.stat.mtime);
      const g = inSec.createDiv({ cls: 'ico-group' });
      const gh = g.createDiv({ cls: 'ico-group__title' });
      setIcon(gh.createSpan({ cls: 'ico-group__icon' }), store.icon(k || null));
      gh.createSpan({ text: k ? store.label(k) : 'Other notes' });
      gh.createSpan({ cls: 'ico-sec__count', text: String(files.length) });
      if (k === 'source') {
        const unread = files.filter((x) => this.app.metadataCache.getFileCache(x)?.frontmatter?.consumed !== true).length;
        if (unread) gh.createSpan({ cls: 'ico-group__note', text: `${unread} unread` });
      }
      for (const x of files.slice(0, 12)) {
        const xfm = this.app.metadataCache.getFileCache(x)?.frontmatter;
        this.item(g, x, k === 'journal' && typeof xfm?.date === 'string' ? xfm.date : undefined);
      }
      if (files.length > 12) g.createDiv({ cls: 'ico-more', text: `and ${files.length - 12} more` });
    }
  }

  private backlinks(f: TFile): TFile[] {
    const out: TFile[] = [];
    const all = this.app.metadataCache.resolvedLinks;
    for (const src in all) {
      if (src === f.path || !all[src]?.[f.path]) continue;
      const file = this.app.vault.getAbstractFileByPath(src);
      if (file instanceof TFile) out.push(file);
    }
    return out;
  }

  /** The day's page: each line of writing, ready to become an object; what the day made; what is planned. */
  private async renderDay(root: HTMLElement, f: TFile) {
    const store = this.plugin.store;
    const day = f.basename;
    const lines = dayLines(await this.app.vault.cachedRead(f));
    const sec = this.section(root, 'Your day, line by line', lines.length);
    if (!lines.length) sec.createDiv({ cls: 'ico-field__none', text: 'Write into the daily note. Every line can become a journal entry, a project, a person or a note from here.' });
    for (const l of lines) {
      const row = sec.createDiv({ cls: 'ico-line' });
      row.toggleClass('is-done', l.linked.length > 0);
      row.createDiv({ cls: 'ico-line__text', text: lineTitle(l.text) || l.text.trim() });
      const side = row.createDiv({ cls: 'ico-line__side' });
      for (const n of l.linked.slice(0, 3)) {
        const t = this.app.metadataCache.getFirstLinkpathDest(n, f.path);
        const chip = side.createSpan({ cls: 'ik-chip ico-chip', text: n });
        if (t) {
          const tt = store.typeOf(t);
          const ic = createSpan({ cls: 'ico-chip__icon' });
          if (tt) { ic.setAttr('data-ico-type', tt); ic.setCssProps(typeVars(store, tt)); }
          setIcon(ic, store.icon(tt));
          chip.prepend(ic);
          chip.addClass('is-link');
          chip.addEventListener('click', (ev) => this.openNote(t, ev));
        }
      }
      const b = side.createEl('button', { cls: 'ik-icon-btn ico-line__make', attr: { type: 'button', 'aria-label': 'Make this line an object' } });
      setIcon(b, 'sparkles');
      b.addEventListener('click', () => this.plugin.lineToObject(f, l.line, l.text));
    }

    const today = dayKey(new Date()) === day;
    const made = this.app.vault.getMarkdownFiles().filter((x) => x !== f && dayKey(new Date(x.stat.ctime)) === day && store.typeOf(x));
    const madeSec = this.section(root, today ? 'Made today' : 'Made that day', made.length);
    if (!made.length) madeSec.createDiv({ cls: 'ico-field__none', text: 'Nothing yet.' });
    for (const x of made.slice(0, 20)) this.item(madeSec, x, store.label(store.typeOf(x)));

    const planned = this.app.vault.getMarkdownFiles().filter((x) => {
      const fm = this.app.metadataCache.getFileCache(x)?.frontmatter;
      return fm?.type === 'planner-item' && String(fm.planned_day ?? '').startsWith(day) && fm.status !== 'done';
    });
    if (planned.length) {
      const p = this.section(root, 'Planned', planned.length);
      for (const x of planned) this.item(p, x);
    }
  }
}
