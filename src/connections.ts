import { ItemView, TFile, setIcon, type App } from 'obsidian';
import type ObjectsPlugin from './main';
import { createdDay, isChoosingType, leftoverFields, dropHeadWord, fieldLabel, optionLabel, emptyVerb, isDayName, isFolderPage, linkLabel, linkTargets, pluralLabel, dayKey } from './core';
import { dayLabel, relDay } from './daylabel';
import { typeSummary } from './mentions-core';
import { choiceButton, choiceDefault } from './choice';
import { pictureRow } from './picture';
import { dayInput, foldRows, openEmpty, textInput, widgetOf } from './empties';
import { isBlank, kindOf } from './empties-core';
import { avatarShapeIn, type KitSchema } from './icor-kit';
import { nudgeFor, nudgeRow } from './instant';
import { openNotePicker } from './pickers';
import { badgeIn, button, empty, inkRoot } from './ui';
import { noteTitle } from './titles';

export const VIEW_TYPE = 'icor-for-life-connections';

/** The day a note belongs to, for its row's meta: a daily note's own day (its file name, never its `created`: a note
 *  for 3 Dec made on 1 Dec is 3 Dec), else its `date`, else its `created`, else the day its file was made. */
function dayOf(fm: Record<string, unknown> | undefined, f: TFile, day?: string | null): string {
  if (day) return day;
  for (const v of [fm?.date, fm?.created]) {
    const m = typeof v === 'string' ? /^\d{4}-\d{2}-\d{2}/.exec(v) : null;
    if (m) return m[0];
  }
  return dayKey(new Date(f.stat.ctime));
}

/** Connections (1.14.0: Objects' part of Context for every Markdown note, spec "design - Agenda and Context sidebar"):
 *  what the open note is, what it links to by field, and what links to it, grouped by type. On a daily note it is the
 *  day's page: every line, ready to become an object, and what the day made. It draws into the element Context hands
 *  it; nothing in it changed from the panel it was. */
export class ConnectionsBody {
  /** the Linked from groups folded by hand (by type), kept while Obsidian runs */
  private folded = new Set<string>();
  private readonly app: App;

  constructor(private plugin: ObjectsPlugin) { this.app = plugin.app; }

  /** 1.22.5: a note renamed or moved keeps its "+ N empty fields" open (a new meeting gets its name and folder right after
   *  it is made, often just as that row is clicked: the click opened the old path's fields and the redraw closed them). */
  renamed(oldPath: string, newPath: string) {
    if (this.openEmpty.delete(oldPath)) this.openEmpty.add(newPath);
  }

  /** Draws the note `f` into `root` (emptied first). */
  async draw(root: HTMLElement, f: TFile | null) {
    root.addClass('ico-panel', 'ico-panel--context');
    inkRoot(root);
    await this.render(root, f);
  }

  private openNote(f: TFile, ev?: MouseEvent) {
    void this.app.workspace.getLeaf(ev && (ev.metaKey || ev.ctrlKey) ? 'tab' : false).openFile(f);
  }

  /** The name a person reads: the words a line's link shows for it (a journal entry carried on from a line reads as
   *  what it is about), a synced task's own title (its file name carries the source id, "(manual-mw54f4lc-67f0aa)"),
   *  a dated note's title in words ("2026-12-02_the-quiet-morning" → "The quiet morning"), otherwise the file name. */
  private shownName(f: TFile, alias?: string): string {
    // a task joined to a line that keeps its links reads "task" in the line (ICOR-60): its own title here
    if (alias?.trim() && alias.trim() !== 'task') return alias.trim();
    // a journal entry by ICOR Journal's title, a PDF highlight by its quote (R3-31): noteTitle, as everywhere in Objects
    return noteTitle(this.app, this.plugin.store, f);
  }

  /** A note as the kit's row: its type's icon in its type's colour, its name, a note at the end. */
  private item(parent: HTMLElement, f: TFile, note?: string, alias?: string, head = '') {
    const store = this.plugin.store, t = store.typeOf(f);
    const row = parent.createDiv({ cls: 'ik-row ik-row--dense is-clickable ico-item', attr: { tabindex: '0' } });
    const icon = row.createSpan({ cls: 'ik-row__icon ico-item__icon' });
    // an object wears the kit's type badge (kit 1.2.0); any other note its plain icon
    if (t && store.schema.types[t]) badgeIn(icon, store, t, 20, f);
    else setIcon(icon, store.icon(t));
    const name = this.shownName(f, alias);
    row.createSpan({ cls: 'ik-row__main' }).createSpan({ cls: 'ik-row__title ico-item__name', text: head ? dropHeadWord(name, head) : name });
    if (note) row.createSpan({ cls: 'ik-row__meta ico-item__note', text: note });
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

  /** Empty fields fold like the calm property rows (1.18.0): the type's required and quick ones stay as invitations,
   *  the rest go behind one quiet row, "+ 4 empty fields", which shows them (and stays open while Context shows this
   *  note). */
  private openEmpty = openEmpty;   // 1.22.6: one open state per note, shared with the empty fields under the note
  private foldEmpty(out: HTMLElement, spec: { required: string[]; quick?: string[] }, key: string) {
    const keep = new Set([...spec.required, ...(spec.quick ?? [])]);
    const rows = Array.from(out.querySelectorAll<HTMLElement>('.ico-prop[data-empty="1"]')).filter((r) => !keep.has(r.dataset.field ?? ''));
    foldRows(out, rows, key);
  }

  /** The fields that are not links (1.18.0): a closed list as its one value with a menu (1.22.0: never a row of chips),
   *  free text as a field that writes on leaving it. Made by the plugin (type, created, tags) or a file: left out. A field
   *  the type no longer has (a journal entry's `format`, gone from the schema in ICOR for Life 3.0) still shows while the
   *  note has a value in it, after the type's own; it never joins "+ N empty fields". */
  private plainFields(out: HTMLElement, f: TFile, type: string, fm: Record<string, unknown>) {
    const spec = this.plugin.store.schema.types[type];
    if (!spec) return;
    const skip = new Set(['type', 'tags', 'created', 'date', 'name', 'title', 'source_file', 'ink_file', 'image']);
    // the note's own fields (its template keeps only those of its kind: an idea has no transcript), and the required and
    // quick ones even when the note lacks them
    const order = [...spec.required, ...(spec.quick ?? []), ...spec.fields].filter((x, i, a) => a.indexOf(x) === i && !spec.links[x] && !skip.has(x) && (x in fm || spec.required.includes(x) || (spec.quick ?? []).includes(x)));
    for (const field of [...order, ...leftoverFields(this.plugin.store.schema, type, fm)]) {
      const row = out.createDiv({ cls: 'ik-prop ico-prop ico-prop--plain', attr: { 'data-field': field } });
      row.createSpan({ cls: 'ik-prop__k', text: fieldLabel(field) });
      const vals = row.createDiv({ cls: 'ik-prop__vals' });
      const raw = fm[field];
      const cur = typeof raw === 'string' ? raw.trim() : typeof raw === 'number' || typeof raw === 'boolean' ? String(raw) : '';
      const set = (v: string) => { void this.app.fileManager.processFrontMatter(f, (x: Record<string, unknown>) => { x[field] = v; }); };
      // 1.22.6: empty as the note's own empty fields count it (a list of nothing, `['']`, is empty)
      if (isBlank(raw)) row.dataset.empty = '1';
      const options = spec.values[field];
      if (options) {
        const fallback = choiceDefault(type, field);
        // a default (a journal entry is a Note until you choose) is not an empty field to fold away
        if (fallback && !cur) delete row.dataset.empty;
        choiceButton(vals, { label: fieldLabel(field), value: cur, options, word: (v) => optionLabel(this.plugin.store.schema, type, field, v), fallback, empty: `Set ${fieldLabel(field).toLowerCase()}`, pick: set });
        continue;
      }
      const kind = kindOf(field, raw, spec, widgetOf(this.app));
      // a list with something in it reads as its words (a single word in a list field too); only an empty one invites
      if (!isBlank(raw) && (Array.isArray(raw) || kind === 'list')) { vals.createDiv({ cls: 'ik-prop__v', text: (Array.isArray(raw) ? raw : [raw]).map((x) => (x === null || x === undefined ? '' : String(x).trim())).filter(Boolean).join(', ') }); continue; }
      // 1.22.6: an empty list invites as under the note ("Add aliases"), never "—"
      if (kind === 'list') { textInput(vals, fieldLabel(field), true, (v) => { void this.app.fileManager.processFrontMatter(f, (x: Record<string, unknown>) => { x[field] = v; }); }); continue; }
      // 1.22.6: a day reads as the note's properties read it ("Wed 11 Nov", the year when not this year), never "2026-11-11"
      if (kind === 'date') { dayInput(vals, { label: fieldLabel(field), raw: cur, write: set }); continue; }
      const input = vals.createEl('input', { cls: 'ico-prop__input', attr: { type: 'text', placeholder: `Add ${fieldLabel(field).toLowerCase()}`, 'aria-label': fieldLabel(field) } });
      input.value = cur;
      input.addEventListener('change', () => { if (input.value.trim() !== cur) set(input.value.trim()); });
      input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') input.blur(); });
    }
  }

  private async render(root: HTMLElement, f: TFile | null) {
    root.empty();
    if (!f) {
      empty(root, 'waypoints', 'No note open', 'Open a note to see what it connects to.');
      return;
    }
    const store = this.plugin.store, s = store.schema;
    const type = store.typeOf(f);
    const isDay = f.path.startsWith(this.plugin.dailyFolder + '/') && isDayName(f.basename);

    // the head (INKLINERL): the type badge, the name, the type as a chip on the right; a click on the chip changes it
    const head = root.createDiv({ cls: 'ico-head' });
    const headIcon = head.createSpan({ cls: 'ico-head__icon' });
    if (type && !isDay && store.schema.types[type]) badgeIn(headIcon, store, type, 28, f);
    else {
      if (isDay) headIcon.addClass('is-day');
      setIcon(headIcon, isDay ? 'calendar-days' : store.icon(type));
    }
    head.createDiv({ cls: 'ico-head__name', text: isDay ? dayLabel(f.basename) : noteTitle(this.app, store, f) });
    const kind = head.createDiv({ cls: 'ik-chip ico-head__kind', text: isDay ? 'Daily note' : type ? store.label(type) : 'Note' });
    if (isDay) kind.addClass('is-day');
    // a note whose type is still to choose (New note, 1.22.0): "Choose a type"
    const choosing = !isDay && !type && isChoosingType(this.app.metadataCache.getFileCache(f)?.frontmatter);
    if (choosing) { kind.setText('Choose a type'); kind.addClass('is-choosing'); }
    if (!isDay && type !== 'journal') {
      kind.addClass('is-changeable');
      kind.setAttrs({ role: 'button', tabindex: '0', 'aria-label': type ? 'Change the type' : 'Make it an object' });
      const go = () => this.plugin.chooseType(f);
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
    act('file-plus', 'New note', () => { void this.plugin.newNote(); });
    // 2.4.0: the least used, last
    if (this.plugin.merger?.canMerge(f)) act('merge', 'Merge into…', () => this.plugin.merger.start(f));

    const shown = isDay ? this.plugin.mentionsBlock?.shownOn(f) ?? new Set<string>() : new Set<string>();
    if (isDay) this.renderDay(root, f, shown);

    // what it links to, field by field, as the properties column (INKLINERL): a 30 px row of label and value; an empty
    // field reads as the verb that fills it ("Set goal") in the quiet colour, never as an error; a click (or ↵) opens
    // the field's picker; ⌘-click on a value opens that note
    const fm = this.app.metadataCache.getFileCache(f)?.frontmatter ?? {};
    const spec = type ? s.types[type] : undefined;
    if (spec && (Object.keys(spec.links).length || spec.fields.length)) {
      // 1.18.0 (ICOR-77): every field of the type, the same values as under the title, editable here
      const out = this.section(root, 'Fields');
      // the nudge, only when the page shows no properties under the title (one screen never says it twice)
      const hidden = (this.app.vault as unknown as { getConfig(k: string): unknown }).getConfig('propertiesInDocument') === 'hidden';
      if (hidden) {
        const text = await this.app.vault.cachedRead(f);
        nudgeRow(this.plugin, out, f, nudgeFor(this.plugin, f, text), out.firstElementChild);
      }
      // a person's photo, a company's logo (1.22.0): first, a picture to pick, paste or drop
      if (type && spec.fields.includes('image') && avatarShapeIn(s as unknown as KitSchema, type)) pictureRow(this.plugin, out, f, type);
      this.plainFields(out, f, type ?? '', fm);
      for (const [field, link] of Object.entries(spec.links)) {
        const names = linkTargets(fm[field]);
        const row = out.createDiv({ cls: 'ik-prop is-clickable ico-prop', attr: { tabindex: '0', role: 'button', 'data-field': field } });
        // the field in words, as the New object dialog names it ("People", "Key Elements"), never "linked people → person"
        row.createSpan({ cls: 'ik-prop__k', text: linkLabel(field, link) });
        const vals = row.createDiv({ cls: 'ik-prop__vals' });
        if (!names.length) {
          const toLabel = s.types[link.to]?.label ?? link.to;
          vals.createDiv({ cls: 'ik-prop__v is-empty', text: emptyVerb(link.to, toLabel, link.many !== false) });
        }
        for (const n of names) {
          const target = this.app.metadataCache.getFirstLinkpathDest(n, f.path);
          const v = vals.createDiv({ cls: 'ik-prop__v' });
          if (!target) { v.addClass('is-empty'); v.createSpan({ text: `${n} (no such note yet)` }); continue; }
          const tt = store.typeOf(target);
          if (tt && store.schema.types[tt]) badgeIn(v.createSpan({ cls: 'ico-prop__badge' }), store, tt, 20, target);
          v.createSpan({ cls: 'ico-prop__name', text: this.shownName(target) });
          v.addEventListener('click', (ev) => { if (ev.metaKey || ev.ctrlKey) { ev.stopPropagation(); this.openNote(target, ev); } });
        }
        const pick = () => {
          row.addClass('is-open');
          const opened = openNotePicker(this.plugin, f, field, row.getBoundingClientRect(), () => { row.removeClass('is-open'); if (row.isConnected) row.focus(); });
          if (!opened) row.removeClass('is-open');
        };
        row.addEventListener('click', pick);
        row.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); pick(); } });
        if (!names.length) row.dataset.empty = '1';
      }
      this.foldEmpty(out, spec, f.path);
    }

    // what links to it, grouped by type: a quiet head per type (caret, name, count) that folds; rows of one line, the
    // day on the right; a row drops the word its head says ("Scout conversation" under Conversation). A daily note is
    // its own group, "Daily notes", by its day ("Thu 3 Dec"), never "Other notes" with its file name (1.11.0). While
    // Objects' mentions show under the note, this is one summary line by type instead (decision 4): the sentences are
    // there, not listed twice. On a daily note, what the page made is "Made on this page" above, not here again.
    const back = this.backlinks(f).filter((b) => !shown.has(b.path));
    if (isDay && !back.length) return;
    const days = this.plugin.days;
    const groupOf = (b: TFile) => (days.dayOf(b) ? '#day' : store.typeOf(b) ?? '');
    const labelOf = (k: string) => (k === '#day' ? 'Daily notes' : k ? store.label(k) : 'Other notes');
    const groups = new Map<string, TFile[]>();
    for (const b of back) groups.set(groupOf(b), [...(groups.get(groupOf(b)) ?? []), b]);
    const inSec = this.section(root, 'Linked from', back.length);
    if (!back.length) { inSec.createDiv({ cls: 'ico-field__none', text: 'Nothing links here yet.' }); return; }
    const order = ['#day', 'journal', ...s.my_life, 'note', 'document', 'source', 'person', 'company'];
    const keys = [...groups.keys()].sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99) || a.localeCompare(b));
    if (this.plugin.mentionsBlock?.shows(f)) {
      const sum = inSec.createDiv({ cls: 'ico-sum' });
      const counts = typeSummary(back.map((b) => ({ label: labelOf(groupOf(b)) })));
      // "Daily notes 3 · Conversations 2 · Journal 1": a group of several by its plural (a journal stays "Journal")
      const many = (k: string, n: number, label: string) => (n < 2 || k === 'journal' || !k ? label : k === '#day' ? 'Daily notes' : store.schema.types[k] ? pluralLabel(k, store.schema.types[k]) : label);
      for (const c of counts) {
        const k = keys.find((x) => labelOf(x) === c.label) ?? '';
        c.label = k === '#day' && c.count === 1 ? 'Daily note' : many(k, c.count, c.label);
        const item = sum.createSpan({ cls: 'ico-sum__item' });
        const ic = item.createSpan({ cls: 'ico-sum__icon' });
        if (k === '#day') { if (store.schema.types.scratchpad) badgeIn(ic, store, 'scratchpad', 20); setIcon(ic.querySelector('.ik-badge') ?? ic, 'calendar'); }
        else if (k && store.schema.types[k]) badgeIn(ic, store, k, 20);
        else setIcon(ic, store.icon(k || null));
        item.createSpan({ text: c.label });
        item.createSpan({ cls: 'ico-sum__count', text: String(c.count) });
      }
      inSec.createDiv({ cls: 'ico-sum__note', text: 'Shown with their sentences under the note ↓' });
      return;
    }
    for (const k of keys) {
      const files = (groups.get(k) ?? []).sort((a, b) => dayOf(this.app.metadataCache.getFileCache(b)?.frontmatter, b, days.dayOf(b)).localeCompare(dayOf(this.app.metadataCache.getFileCache(a)?.frontmatter, a, days.dayOf(a))) || b.stat.mtime - a.stat.mtime);
      const label = labelOf(k);
      const folded = this.folded.has(k);
      const gh = inSec.createDiv({ cls: 'ik-group ico-group' + (folded ? ' is-folded' : ''), attr: { role: 'button', tabindex: '0', 'aria-expanded': String(!folded) } });
      setIcon(gh.createSpan({ cls: 'ik-group__caret' }), 'chevron-down');
      gh.createSpan({ text: label });
      gh.createSpan({ cls: 'ik-group__count', text: String(files.length) });
      if (k === 'source') {
        const unread = files.filter((x) => this.app.metadataCache.getFileCache(x)?.frontmatter?.consumed !== true).length;
        if (unread) gh.createSpan({ cls: 'ico-group__note', text: `${unread} unread` });
      }
      const rows = inSec.createDiv({ cls: 'ik-group__rows ico-group__rows' });
      rows.hidden = folded;
      const fold = () => {
        const now = !this.folded.has(k);
        if (now) this.folded.add(k); else this.folded.delete(k);
        gh.toggleClass('is-folded', now);
        gh.setAttr('aria-expanded', String(!now));
        rows.hidden = now;
      };
      gh.addEventListener('click', fold);
      gh.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); fold(); } });
      for (const x of files.slice(0, 12)) {
        const d = days.dayOf(x);
        if (d) this.item(rows, x, undefined, dayLabel(d));
        else this.item(rows, x, dayLabel(dayOf(this.app.metadataCache.getFileCache(x)?.frontmatter, x)), undefined, k ? label : '');
      }
      if (files.length > 12) rows.createDiv({ cls: 'ico-more', text: `and ${files.length - 12} more` });
    }
  }

  /** 1.24.0 (ICOR-83): from the vault index (what links to a note is kept as Obsidian resolves each note's links). */
  private backlinks(f: TFile): TFile[] {
    const out: TFile[] = [];
    for (const src of this.plugin.index.backlinks(f.path).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
      const file = this.app.vault.getAbstractFileByPath(src);
      if (file instanceof TFile) out.push(file);
    }
    return out;
  }

  /** The notes made on a day (their `created`, else their file's day), and the Planner's open tasks planned on a day:
   *  two groupings the vault index keeps per note (1.24.0), so a daily note's Connections no longer reads every note's
   *  properties twice at each draw. */
  private madeOn = (day: string): TFile[] => {
    this.madeFacet ??= this.plugin.index.facet('made', (e, fm) => (e.type && !isFolderPage(e.file.basename, e.type) ? createdDay(fm?.created, e.file.stat.ctime) : null));
    return this.madeFacet(day).map((e) => e.file).sort((a, b) => (a.path < b.path ? -1 : 1));
  };
  private madeFacet: ((key: string) => { file: TFile }[]) | null = null;
  private plannedOn = (day: string): TFile[] => {
    this.plannedFacet ??= this.plugin.index.facet('planned', (_e, fm) => {
      if (fm?.type !== 'planner-item' || fm.status === 'done') return null;
      const d = typeof fm.planned_day === 'string' ? fm.planned_day : '';
      return /^\d{4}-\d{2}-\d{2}/.test(d) ? d.slice(0, 10) : null;
    });
    return this.plannedFacet(day).map((e) => e.file).sort((a, b) => (a.path < b.path ? -1 : 1));
  };
  private plannedFacet: ((key: string) => { file: TFile }[]) | null = null;

  /** A daily note's own part (1.11.0): "Made on this page", the one list of what the page shows and made (it links
   *  back to the day, by `from` or otherwise; a person only named on the page is not "made" there) (its title, its type,
   *  a task's day as a word), then "Made today elsewhere", folded: what the day made that the page does not show. The
   *  page's lines are not listed again (the page shows them; what it links to is Obsidian's Outgoing links), and no
   *  line carries a button of its own: a line becomes an object with ⌘⇧O or " #type" in the note. */
  private renderDay(root: HTMLElement, f: TFile, shown: Set<string>) {
    const store = this.plugin.store;
    const day = f.basename;
    const today = dayKey(new Date()) === day;
    const onPage = [...shown].map((p) => this.app.vault.getAbstractFileByPath(p)).filter((x): x is TFile => x instanceof TFile && x.extension === 'md' && !!store.typeOf(x) && !this.plugin.days.dayOf(x) && !!this.app.metadataCache.resolvedLinks[x.path]?.[f.path]);
    const pageSec = this.section(root, 'Made on this page', onPage.length);
    if (!onPage.length) pageSec.createDiv({ cls: 'ico-field__none', text: 'Write a line and type #, or press ⌘⇧O, to make it an object.' });
    for (const x of onPage) {
      const t = store.typeOf(x);
      const fm = this.app.metadataCache.getFileCache(x)?.frontmatter;
      const when = t === 'planner-item' ? relDay(typeof fm?.planned_day === 'string' ? fm.planned_day : typeof fm?.due === 'string' ? fm.due : '') : '';
      this.item(pageSec, x, when ? `${store.label(t)} · ${when}` : store.label(t));
    }
    // made that day by its own `created` (a vault copied in on day one is not "made today"), never a folder's page
    const made = this.madeOn(day).filter((x) => x !== f && !shown.has(x.path));
    if (made.length) {
      const k = '#made-elsewhere';
      const folded = !this.folded.has(k);
      const sec = root.createDiv({ cls: 'ico-sec' });
      const gh = sec.createDiv({ cls: 'ik-group ico-group ico-group--top' + (folded ? ' is-folded' : ''), attr: { role: 'button', tabindex: '0', 'aria-expanded': String(!folded) } });
      setIcon(gh.createSpan({ cls: 'ik-group__caret' }), 'chevron-down');
      gh.createSpan({ text: today ? 'Made today elsewhere' : 'Made that day elsewhere' });
      gh.createSpan({ cls: 'ik-group__count', text: String(made.length) });
      const rows = sec.createDiv({ cls: 'ik-group__rows ico-group__rows' });
      rows.hidden = folded;
      const fold = () => {
        const open = !this.folded.has(k);
        if (open) this.folded.add(k); else this.folded.delete(k);
        gh.toggleClass('is-folded', !open);
        gh.setAttr('aria-expanded', String(open));
        rows.hidden = !open;
      };
      gh.addEventListener('click', fold);
      gh.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); fold(); } });
      for (const x of made.slice(0, 20)) this.item(rows, x, store.label(store.typeOf(x)));
      if (made.length > 20) rows.createDiv({ cls: 'ico-more', text: `and ${made.length - 20} more` });
    }

    const planned = this.plannedOn(day).filter((x) => !shown.has(x.path));
    // 1.12.0: when the daily side draws the day's agenda, Connections leaves the plan to it (one fact in one place)
    if (planned.length && f.basename !== dayKey(new Date())) {
      const p = this.section(root, 'Planned', planned.length);
      for (const x of planned) this.item(p, x);
    }
  }
}

/** The view type Connections had as its own tab (1.13.0 and before). Kept registered for one version as an alias: a
 *  saved leaf of it turns itself into Context, so no "plugin no longer active" box is ever shown. */
export class ConnectionsAliasView extends ItemView {
  override getViewType() { return VIEW_TYPE; }
  override getDisplayText() { return 'Connections'; }
  override getIcon() { return 'scan-text'; }
  override async onOpen() {
    const others = this.app.workspace.getLeavesOfType('icor-context');
    if (others.length) { this.leaf.detach(); return; }
    await this.leaf.setViewState({ type: 'icor-context', active: false });
  }
}
