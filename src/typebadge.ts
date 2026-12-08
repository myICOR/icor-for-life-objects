import { freshRows } from './instant';
import { noteEmpties } from './empties';
import { pictureLabel } from './picture';
import { choiceDefault } from './choice';
import { MarkdownView, Menu, Notice, TFile, debounce, setIcon, setTooltip } from 'obsidian';
import type ObjectsPlugin from './main';
import { ownSizers } from './inline/reading-core';
import { isChoosingType, isEmptyValue, optionLabel, pickerFor, workStateOf } from './core';
import { kitStatus } from './icor-kit';
import { CARRIER_TYPES, CHANGE_TYPE_TITLE, CHOICE_ICON, badgeFor, cadenceWords, carriesGoal, goalFields, isA, streakUnit, streakWords, isOver, linkName, linkTarget, fieldIcon, isCut, objectName, pillText, pillTip, readOnlyBadgeFor, datedDay, datedName, fieldLabel, journalBadges, linkedNames, pickerFields, readableTitle, taskBadges, taskTitle, typeEditVerdict, typeGuarded } from './core';
import type { BadgeAction, LinkBadge } from './core';
import { dayLabel } from './daylabel';

/** One way to write a day (1.11.0): "Fri 4 Dec", the year only when it is not this year. */
const sayDay = (day: string) => dayLabel(day);

/** The Monday of a day's week, as the Planner keys its weeks ("2026-06-08" → "2026-06-08"). */
const mondayOf = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  const t = new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1));
  t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
  return t.toISOString().slice(0, 10);
};

/** The plugins whose views a badge opens: each through its own `api.open`, never by its view type. */
const OPENS = { planner: PLANNER_ID, journal: JOURNAL_ID } as const;
type HabitView = { cadence: string | null; log: TFile | null; streak: number; unit: 'day' | 'time' | 'week' | 'month' | null; last: string | null; known: boolean };
import { openNotePicker, propertiesFile, shownValue } from './pickers';
import { markSaid, originalText, restoreSaid } from './said';
import { typeVars } from './typed-links';
import { avatarSig, inkRoot } from './ui';
import { avatarShapeIn, type KitSchema } from './icor-kit';
import { ChangeTypeModal, targetFolder } from './retype';
import { EditTypeModal, TypeLookModal } from './edittype';
import { JOURNAL_ID, PLANNER_ID, habitState, openerOf, plannerHabit, type HabitState } from './suite';

/** The badge above an object's title: its type's icon in its colour and its label ("Person"). It stands in for the raw
 *  `type` property, which is what makes the note an object; a click changes the type the proper way (Change type moves
 *  the note and adds its fields). Drawn into each open note, in editing and reading view, and again when the note or
 *  the schema changes. Nothing is written to the note. */
export class TypeBadges {
  /** each dated note's text, for the capitals of its title; read once per change of the file */
  private texts = new Map<string, { mtime: number; text: string }>();

  constructor(private plugin: ObjectsPlugin) {}

  /** The note's text as read last; '' until it is read, and then the badges are drawn again. */
  private textOf(file: TFile): string {
    const have = this.texts.get(file.path);
    if (have && have.mtime === file.stat.mtime) return have.text;
    if (!have || have.mtime !== -file.stat.mtime) {
      this.texts.set(file.path, { mtime: -file.stat.mtime, text: have?.text ?? '' });   // reading: ask once
      void this.plugin.app.vault.cachedRead(file).then((text) => {
        this.texts.set(file.path, { mtime: file.stat.mtime, text });
        this.drawAll();
      }, () => undefined);
    }
    return have?.text ?? '';
  }

  /** A dated object's title as words and its day as text, or null for any other note. */
  private dated(file: TFile): { title: string; day: string; label: string } | null {
    const d = datedName(file.basename);
    if (!d) return null;
    const fm = this.plugin.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
    const day = datedDay(fm.date, d.day);
    return { title: readableTitle(d.slug, this.textOf(file), linkedNames(fm)), day, label: dayLabel(day) };
  }

  start() {
    const { app } = this.plugin;
    const redraw = debounce(() => this.drawAll(), 50, true);
    this.plugin.registerEvent(app.workspace.on('layout-change', redraw));
    this.plugin.registerEvent(app.workspace.on('file-open', redraw));
    this.plugin.registerEvent(app.metadataCache.on('changed', redraw));
    this.plugin.register(() => {
      for (const el of Array.from(document.querySelectorAll('.ico-type-badge-row, .ico-day-head'))) el.remove();
      for (const el of Array.from(document.querySelectorAll('.inline-title[data-ico-title]'))) el.removeAttribute('data-ico-title');
    });
    this.drawAll();
  }

  drawAll() {
    this.plugin.app.workspace.iterateAllLeaves((leaf) => {
      if (leaf.view instanceof MarkdownView) this.draw(leaf.view);
    });
  }

  /** The badges of a note another plugin owns (a journal entry, a task), each a way on; null for any other note. */
  private linkBadges(file: TFile, type: string, label: string, icon: string, dated: { day: string; label: string } | null): LinkBadge[] | null {
    const fm = this.plugin.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
    if (type === 'planner-item') {
      const out = taskBadges(fm, sayDay);
      // the task it is part of, by its title (a sibling note in the same source folder)
      const part = out.find((b) => b.action.kind === 'task');
      if (part && part.action.kind === 'task') {
        const parent = this.taskNote(file, part.action.source, part.action.id);
        if (parent) { const t = taskTitle(this.plugin.app.metadataCache.getFileCache(parent)?.frontmatter, parent.basename); part.label = `Part of ${t}`; part.aria = `Part of ${t}. Open it`; }
      }
      return out;
    }
    if (type === 'journal' && dated) return journalBadges(label, icon, dated.day, dated.label);
    return null;
  }

  /** The Projects and Habits whose goal fields link to this Goal: projects first, then habits, each by name. */
  private carriers(goal: TFile): { file: TFile; type: string; over: boolean }[] {
    const { app } = this.plugin, store = this.plugin.store;
    const out: { file: TFile; type: string; over: boolean }[] = [];
    for (const kind of CARRIER_TYPES) {
      for (const f of store.notesOfKind(kind)) {
        const type = store.typeOf(f);
        if (!type) continue;
        const fm = app.metadataCache.getFileCache(f)?.frontmatter;
        const isGoal = (target: string) => app.metadataCache.getFirstLinkpathDest(target.split('#')[0] ?? target, f.path) === goal;
        if (carriesGoal(fm, goalFields(store.schema, type), isGoal)) out.push({ file: f, type, over: isOver(fm?.status) });
      }
    }
    return out;
  }

  /** How each habit stands, as ICOR Planner last said (api.habit); asked again on every draw, drawn again when it changed. */
  private habits = new Map<string, HabitState | null>();
  private asking = new Set<string>();

  /** The Planner's word on a habit: what it said last, and asks again in the background. Undefined without the API. */
  private plannerOn(habit: TFile): HabitState | null | undefined {
    const ask = plannerHabit(this.plugin.app);
    if (!ask) { this.habits.delete(habit.path); return undefined; }
    if (!this.asking.has(habit.path)) {
      this.asking.add(habit.path);
      void Promise.resolve().then(() => ask(habit.path)).then((v) => habitState(v), () => null).then((now) => {
        this.asking.delete(habit.path);
        const was = this.habits.get(habit.path);
        this.habits.set(habit.path, now);
        if (JSON.stringify(was ?? null) !== JSON.stringify(now) || was === undefined) this.drawAll();
      });
    }
    return this.habits.get(habit.path) ?? null;
  }

  /** A habit's rhythm and, from ICOR Planner (api.habit, the Planner owns habits and counts their streaks), its streak
   *  and the last day it was done; its log note (a `habit-log` that links it) is where those badges lead. Without the
   *  Planner's API there is no streak to show. */
  private habitState(habit: TFile): HabitView {
    const { app } = this.plugin;
    const fm = app.metadataCache.getFileCache(habit)?.frontmatter;
    const cadence = cadenceWords(fm);
    const said = this.plannerOn(habit);
    if (said === undefined) return { cadence, log: null, streak: 0, unit: null, last: null, known: false };
    let log: TFile | null = null;
    // 1.24.0 (ICOR-83): the habit logs come from the vault index (the badge walked every note at each draw)
    for (const e of this.plugin.index.ofType('habit-log').sort((a, b) => (a.path < b.path ? -1 : 1))) {
      const f = e.file;
      const lf = app.metadataCache.getFileCache(f)?.frontmatter;
      if (lf?.type !== 'habit-log') continue;
      const t = linkTarget(lf.habit);
      if (t && app.metadataCache.getFirstLinkpathDest(t, f.path) === habit) { log = f; break; }
    }
    // an abandoned or paused habit has no streak to keep
    const resting = /^(paused|abandoned)$/i.test(String(fm?.status ?? ''));
    return { cadence, log, streak: resting ? 0 : said?.streak ?? 0, unit: streakUnit(fm), last: said?.last ?? null, known: true };
  }

  /** The habit's badges, each a way on: its rhythm opens the Planner, its streak and last check-in open its log (else
   *  the Planner). A badge whose way on is not there is quiet, not a button. */
  private drawHabit(row: HTMLElement, habit: TFile, h: HabitView) {
    const badge = (icon: string, text: string, aria: string, go: (() => void) | null) => {
      const b = go ? row.createEl('button', { cls: 'ik-chip ico-date-badge is-link ico-habit-badge', attr: { type: 'button', 'aria-label': aria } })
        : row.createSpan({ cls: 'ik-chip ico-date-badge ico-habit-badge', attr: { 'aria-label': text } });
      setIcon(b.createSpan({ cls: 'ico-type-badge__icon' }), icon);
      b.createSpan({ text });
      if (go) b.addEventListener('click', (ev) => { ev.preventDefault(); go(); });
      return b;
    };
    const planner = this.canFollow({ kind: 'planner', day: null }) ? () => { void this.follow({ kind: 'planner', day: null }, habit); } : null;
    if (h.cadence) badge('calendar-clock', h.cadence, `${h.cadence}. Open the Planner`, planner);
    if (!h.known) return;
    const log = h.log;
    const open = log ? () => { void this.follow({ kind: 'note', target: log.path.replace(/\.md$/, '') }, habit); } : planner;
    const where = log ? 'Open its log' : 'Open the Planner';
    if (h.streak > 1) { const w = streakWords(h.streak, h.unit); badge('flame', w, `${w}. ${where}`, open); }
    if (h.last) badge('check', `Last done ${sayDay(h.last)}`, `Last done ${sayDay(h.last)}. ${where}`, open);
    else badge('circle-dashed', 'No check-in yet', `No check-in yet. ${where}`, open);
  }

  /** "Carried by" and a pill for each Project and Habit, in its type's colour, each opening its note; with none yet, a
   *  quiet word and a way to start one already linked to this Goal. */
  private drawCarried(row: HTMLElement, goal: TFile, carried: { file: TFile; type: string; over: boolean }[]) {
    const store = this.plugin.store;
    const wrap = row.createSpan({ cls: 'ico-carried' });
    wrap.createSpan({ cls: 'ico-carried__label', text: carried.length ? 'Carried by' : 'Nothing carries it yet' });
    for (const c of carried) {
      const b = wrap.createEl('button', { cls: 'ik-chip ik-chip--place ico-type-badge is-link ico-carried__item', attr: { type: 'button', 'data-ico-type': c.type, 'aria-label': `${store.label(c.type)} ${c.file.basename}. Open it` } });
      b.toggleClass('is-over', c.over);
      b.setCssProps(typeVars(store, c.type));
      setIcon(b.createSpan({ cls: 'ico-type-badge__icon' }), store.icon(c.type));
      b.createSpan({ text: c.file.basename });
      b.addEventListener('click', (ev) => { ev.preventDefault(); void this.plugin.app.workspace.getLeaf(ev.metaKey || ev.ctrlKey ? 'tab' : false).openFile(c.file); });
    }
    if (carried.length) return;
    // nothing yet: start a project or a habit that carries it, in the Goal's Key Elements
    const gfm = this.plugin.app.metadataCache.getFileCache(goal)?.frontmatter;
    const areas = (Array.isArray(gfm?.key_elements) ? (gfm.key_elements as unknown[]) : [gfm?.key_elements]).map(linkName).filter((x): x is string => !!x);
    for (const kind of CARRIER_TYPES) {
      const field = goalFields(store.schema, kind)[0];
      if (!store.schema.types[kind] || !field) continue;
      const b = wrap.createEl('button', { cls: 'ik-chip ico-date-badge is-link ico-carried__new', attr: { type: 'button', 'aria-label': `New ${store.label(kind).toLowerCase()} that carries ${goal.basename}` } });
      setIcon(b.createSpan({ cls: 'ico-type-badge__icon' }), 'plus');
      b.createSpan({ text: store.label(kind) });
      const preset: Record<string, string[]> = { [field]: [goal.basename] };
      if (areas.length && store.schema.types[kind]?.links.key_elements) preset.key_elements = areas;
      b.addEventListener('click', (ev) => { ev.preventDefault(); this.plugin.newObject(kind, '', null, undefined, preset); });
    }
  }

  /** The task note of a source and id, looked for beside the task that names it. */
  private taskNote(near: TFile, source: string, id: string): TFile | null {
    const { app } = this.plugin;
    for (const f of near.parent?.children ?? []) {
      if (!(f instanceof TFile) || f.extension !== 'md') continue;
      const fm = app.metadataCache.getFileCache(f)?.frontmatter;
      if (fm?.type === 'planner-item' && fm.source === source && String(fm.external_id) === id) return f;
    }
    return null;
  }

  /** Whether a badge has a way on: the Planner and the Journal only while they offer to open themselves (api.open). */
  private canFollow(action: BadgeAction): boolean {
    if (action.kind === 'planner' || action.kind === 'journal') return !!openerOf(this.plugin.app, OPENS[action.kind]);
    return true;
  }

  /** Where a badge leads: the task in its app, the Planner or the Journal at a day (through their own api.open), a note. */
  private async follow(action: BadgeAction, from: TFile) {
    const { app } = this.plugin;
    if (action.kind === 'url') { window.open(action.url, '_external'); return; }
    if (action.kind === 'planner' || action.kind === 'journal') {
      const open = openerOf(app, OPENS[action.kind]);
      if (!open) { new Notice(`${action.kind === 'planner' ? 'ICOR Planner' : 'ICOR Journal'} is not turned on.`); return; }
      const state = action.kind === 'planner'
        ? (action.day ? { view: 'day', day: action.day, weekStart: mondayOf(action.day) } : { view: 'week' })
        : { day: action.day };
      try { await open(state); } catch (e) { new Notice(`It could not be opened: ${(e as Error).message}`); }
      return;
    }
    const file = action.kind === 'note' ? app.metadataCache.getFirstLinkpathDest(action.target, from.path) : this.taskNote(from, action.source, action.id);
    if (file) await app.workspace.getLeaf('tab').openFile(file);
    else new Notice(action.kind === 'note' ? `No note named ${action.target} in this vault.` : 'The task it is part of has no note here: it is done or not synced.');
  }

  private draw(view: MarkdownView) {
    const file = view.file;
    const type = file ? this.plugin.store.typeOf(file) : null;
    const readOnly = file ? readOnlyBadgeFor(type, this.plugin.store.schema) : null;
    const badge = file ? (badgeFor(type, this.plugin.store.schema) ?? readOnly) : null;
    const fm = file ? this.plugin.app.metadataCache.getFileCache(file)?.frontmatter ?? {} : {};
    // editing and reading view each have their own title; each gets the badge right above it
    // only the note's own two sizers: an embedded note (a journal entry shown on the daily note, Obsidian's preview of
    // an embed) has a sizer of its own inside, and the day's week and weekday never belong there (1.11.1)
    for (const sizer of ownSizers(view.containerEl)) {
      let row = sizer.querySelector<HTMLElement>(':scope > .ico-type-badge-row, :scope > .mod-header > .ico-type-badge-row');
      const title = sizer.querySelector<HTMLElement>('.inline-title');
      // a daily note: its week above the title, its weekday, the date in words as its title (days.ts)
      const day = this.plugin.days.dayOf(file ?? null);
      if (day) {
        row?.remove();
        const words = this.plugin.days.drawHead(sizer, title, day);
        title?.setAttr('data-ico-title', words);
        continue;
      }
      sizer.querySelector(':scope > .ico-day-head, :scope > .mod-header > .ico-day-head')?.remove();
      const dated = badge && file ? this.dated(file) : null;
      // a dated object's title reads as words, a task's as its title; focused (to rename), the real file name shows again
      const shown = !file || !badge ? null : type === 'planner-item' ? taskTitle(fm, file.basename) : dated?.title ?? null;
      if (title) {
        if (shown && shown !== file?.basename) title.setAttr('data-ico-title', shown);
        else title.removeAttribute('data-ico-title');
      }
      // a New note (1.22.0): its type is still to choose; the row says so and the picker applies it where it is
      if (!badge && file && isChoosingType(fm)) {
        if (row?.getAttribute('data-ico-badge') === '#choose' && (!title?.parentElement || row.nextElementSibling === title)) continue;
        row?.remove();
        row = inkRoot(createDiv({ cls: 'ico-type-badge-row', attr: { 'data-ico-badge': '#choose' } }));
        if (title?.parentElement) title.parentElement.insertBefore(row, title);
        else sizer.prepend(row);
        const c = row.createEl('button', { cls: 'ik-chip ico-type-badge ico-type-choose', attr: { type: 'button', 'aria-label': 'Type: none yet. Choose a type' } });
        setIcon(c.createSpan({ cls: 'ico-type-badge__icon' }), 'shapes');
        c.createSpan({ cls: 'ico-type-choose__k', text: 'Type' });
        c.createSpan({ cls: 'ico-type-choose__sep', text: '·', attr: { 'aria-hidden': 'true' } });
        c.createSpan({ cls: 'ico-type-choose__v', text: 'Choose…' });
        c.addEventListener('click', (ev) => { ev.preventDefault(); this.plugin.chooseType(file); });
        continue;
      }
      if (!badge || !file) { row?.remove(); continue; }
      const links = readOnly ? this.linkBadges(file, badge.type, badge.label, badge.icon, dated) : null;
      // a Goal: the Projects and Habits that carry it, after the ICOR method
      const carried = !readOnly && badge.known && isA(this.plugin.store.schema, badge.type, 'goal') ? this.carriers(file) : null;
      // a Habit: its rhythm, and from the Planner's log its streak and the last day it was done
      const habit = !readOnly && badge.known && isA(this.plugin.store.schema, badge.type, 'habit') ? this.habitState(file) : null;
      const ways = `${this.canFollow({ kind: 'planner', day: null }) ? 'P' : ''}${this.canFollow({ kind: 'journal', day: null }) ? 'J' : ''}`;
      const sig = `${ways}|${badge.type}|${badge.icon}|${badge.label}|${this.plugin.store.schema.types[badge.type]?.color ?? ''}|${dated?.day ?? ''}|${links ? JSON.stringify(links) : ''}|${carried ? carried.map((c) => `${c.file.path}:${c.type}:${c.over}`).join(',') : ''}|${habit ? JSON.stringify({ ...habit, log: habit.log?.path ?? null }) : ''}`;
      // drawn and still right above the title (a switch between reading and editing can put Obsidian's title back in
      // front of it, 1.21.0): nothing to do
      if (row?.getAttribute('data-ico-badge') === sig && (!title?.parentElement || row.nextElementSibling === title)) continue;
      row?.remove();
      row = inkRoot(createDiv({ cls: 'ico-type-badge-row', attr: { 'data-ico-badge': sig } }));
      if (title?.parentElement) title.parentElement.insertBefore(row, title);
      else sizer.prepend(row);
      if (links) {
        // another plugin's note: every badge leads on, none changes the note
        for (const l of links) {
          // a way on that is not there (the Planner or the Journal off, or one that does not open itself): a quiet pill
          const go = this.canFollow(l.action);
          const b = go
            ? row.createEl('button', { cls: l.tone === 'type' ? 'ik-chip ik-chip--place ico-type-badge is-link' : 'ik-chip ico-date-badge is-link', attr: { type: 'button', 'aria-label': l.aria, 'data-ico-type': badge.type } })
            : row.createSpan({ cls: l.tone === 'type' ? 'ik-chip ik-chip--place ico-type-badge' : 'ik-chip ico-date-badge', attr: { 'aria-label': l.label, 'data-ico-type': badge.type } });
          if (l.tone === 'type') b.setCssProps(typeVars(this.plugin.store, badge.type));
          setIcon(b.createSpan({ cls: 'ico-type-badge__icon' }), l.icon);
          b.createSpan({ text: l.label });
          if (l.external) setIcon(b.createSpan({ cls: 'ico-type-badge__icon ico-badge-out' }), 'arrow-up-right');
          if (go) b.addEventListener('click', (ev) => { ev.preventDefault(); void this.follow(l.action, file); });
        }
        continue;
      }
      const b = row.createEl('button', { cls: 'ik-chip ik-chip--place ico-type-badge', attr: { type: 'button', 'aria-label': `${badge.label}. ${CHANGE_TYPE_TITLE}`, 'data-ico-type': badge.type } });
      b.toggleClass('is-unknown', !badge.known);
      if (badge.known) b.setCssProps(typeVars(this.plugin.store, badge.type));
      setIcon(b.createSpan({ cls: 'ico-type-badge__icon' }), badge.icon);
      b.createSpan({ text: badge.label });
      b.addEventListener('click', (ev) => this.plugin.typeMenu(ev, file, badge.known ? badge.type : null));
      if (carried) this.drawCarried(row, file, carried);
      if (habit) this.drawHabit(row, file, habit);
      if (dated) {
        // the date as a badge, beside the type: the same pill, quiet; a click shows the day in the Journal, when it opens itself
        const toDay: BadgeAction = { kind: 'journal', day: dated.day };
        const go = this.canFollow(toDay);
        const day = go
          ? row.createEl('button', { cls: 'ik-chip ico-date-badge is-link', attr: { type: 'button', 'aria-label': `${dated.label}. Show the day in the Journal`, 'data-ico-day': dated.day } })
          : row.createSpan({ cls: 'ik-chip ico-date-badge', attr: { 'aria-label': dated.label, 'data-ico-day': dated.day } });
        setIcon(day.createSpan({ cls: 'ico-type-badge__icon' }), 'calendar');
        day.createSpan({ text: dated.label });
        if (go) day.addEventListener('click', (ev) => { ev.preventDefault(); void this.follow(toDay, file); });
      }
    }
  }
}

/** Guards `type` against raw edits the person makes here, in the note they have open. A known type goes through Change
 *  type, so the note moves to its folder and gains its fields (Esc puts the old type back); anything else is put back,
 *  with one calm notice. Waits until the person stops typing in the note's properties, and ignores what this plugin
 *  writes itself.
 *
 *  0.26.0: only an edit in the open, active note counts. A change that arrives any other way (Obsidian Sync, the index
 *  being built on a phone's first start, another app or an AI writing the file) is taken as it is: no dialog, and
 *  nothing written back, which on a phone stacked one dialog per synced note and could fight the sync. The Workbench,
 *  09 AI and the Planner's tasks are never guarded, and only one dialog opens at a time. */
export class TypeGuard {
  private seen = new Map<string, string | null>();
  private expected = new Map<string, string | null>();
  private timers = new Map<string, number>();
  private asking = false;

  constructor(private plugin: ObjectsPlugin) {}

  start() {
    const { app } = this.plugin;
    for (const f of app.vault.getMarkdownFiles()) this.seen.set(f.path, this.plugin.store.typeOf(f));
    this.plugin.registerEvent(app.metadataCache.on('changed', (f) => this.changed(f)));
    this.plugin.registerEvent(app.vault.on('rename', (f, old) => {
      for (const m of [this.seen, this.expected]) if (m.has(old)) { m.set(f.path, m.get(old) ?? null); m.delete(old); }
    }));
    this.plugin.registerEvent(app.vault.on('delete', (f) => { this.seen.delete(f.path); this.expected.delete(f.path); }));
    this.plugin.register(() => { for (const t of this.timers.values()) window.clearTimeout(t); });
  }

  /** This plugin is about to write `type` itself (Change type, or putting a value back): not a raw edit. */
  expect(path: string, type: string | null) { this.expected.set(path, type); }

  private changed(file: TFile) {
    const now = this.plugin.store.typeOf(file);
    if (this.expected.has(file.path) && this.expected.get(file.path) === now) {
      this.expected.delete(file.path);
      this.seen.set(file.path, now);
      return;
    }
    if (!this.seen.has(file.path)) { this.seen.set(file.path, now); return; }   // a new note: made with its type, not edited
    if (this.seen.get(file.path) === now) return;
    // not an edit the person is making here: take it as it is (sync, the index, another app)
    if (!typeGuarded(file.path) || !this.editingHere(file)) { this.seen.set(file.path, now); return; }
    const t = this.timers.get(file.path);
    if (t) window.clearTimeout(t);
    this.timers.set(file.path, window.setTimeout(() => this.settle(file), 1200));
  }

  /** The person is working in this note, here: it is the active note and this window has the focus. */
  private editingHere(file: TFile): boolean {
    if (!document.hasFocus()) return false;
    return this.plugin.app.workspace.getActiveViewOfType(MarkdownView)?.file === file;
  }

  /** True while the person is still typing in the note's properties or its frontmatter. */
  private typing(file: TFile): boolean {
    const active = document.activeElement;
    if (active?.closest('.metadata-container')) return true;
    const view = this.plugin.app.workspace.getActiveViewOfType(MarkdownView);
    if (view?.file !== file || view.getMode() !== 'source') return false;
    const end = this.plugin.app.metadataCache.getFileCache(file)?.frontmatterPosition?.end.line ?? -1;
    return view.editor.getCursor().line <= end;
  }

  private settle(file: TFile) {
    this.timers.delete(file.path);
    if (!this.plugin.app.vault.getAbstractFileByPath(file.path)) return;
    if (this.typing(file)) { this.timers.set(file.path, window.setTimeout(() => this.settle(file), 1200)); return; }
    const was = this.seen.get(file.path) ?? null, now = this.plugin.store.typeOf(file);
    const v = typeEditVerdict(was, now, this.plugin.store.schema);
    if (v.kind === 'none') { this.seen.set(file.path, now); return; }
    if (v.kind === 'restore') {
      const said = now ? `“${now}” is no type here` : 'Its type was removed';
      void this.putBack(file, v.to).then(() => new Notice(`${said}, so ${file.basename} stays ${this.plugin.store.label(v.to).toLowerCase()}. To change it, use ${CHANGE_TYPE_TITLE}`, 7000));
      return;
    }
    // a note that got its type already in that type's folder (a template filled in after the note was made) is fine
    if (!was && !targetFolder(this.plugin, file, v.to)) { this.seen.set(file.path, now); return; }
    // a known type: the proper change, or the old one back. One dialog at a time: a second waits for the first to close.
    if (this.asking) { this.timers.set(file.path, window.setTimeout(() => this.settle(file), 1200)); return; }
    this.asking = true;
    const modal = new ChangeTypeModal(this.plugin.app, this.plugin, file, v.to, () => { this.seen.set(file.path, v.to); this.plugin.refreshTypedLinks(); },
      () => { void this.putBack(file, was); });
    const closed = modal.onClose.bind(modal);
    modal.onClose = () => { closed(); this.asking = false; };
    modal.open();
  }

  /** The type as it was (none: the note was not an object, and is not one again). */
  private async putBack(file: TFile, type: string | null) {
    this.expect(file.path, type);
    await this.plugin.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => { if (type) fm.type = type; else delete fm.type; });
    this.seen.set(file.path, type);
  }
}

/** The menu a type badge or a base view opens: change this note's type, or edit the type itself. */
export function showTypeMenu(plugin: ObjectsPlugin, ev: MouseEvent, file: TFile | null, type: string | null) {
  const menu = new Menu();
  if (file) menu.addItem((i) => i.setSection('change').setTitle(CHANGE_TYPE_TITLE).setIcon('shapes').onClick(() => plugin.retype(file)));
  // this note's lists and links, each with its value: the same picker as in Properties, under the badge
  if (file && type && plugin.options.optionPickers) {
    const t = ev.target as Node | null;
    const target = t?.instanceOf?.(Element) ? t.closest('.ico-type-badge') ?? t : null;
    const at = target ? target.getBoundingClientRect() : new DOMRect(ev.clientX, ev.clientY, 0, 0);
    const fm = plugin.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
    for (const f of pickerFields(plugin.store.schema, type)) {
      const link = !!plugin.store.schema.types[type]?.links[f];
      menu.addItem((i) => i.setSection('pickers').setTitle(`${fieldLabel(f)}: ${shownValue(fm[f])}`).setIcon(link ? 'link' : 'list')
        .onClick(() => { openNotePicker(plugin, file, f, at); }));
    }
  }
  if (type) {
    const label = plugin.store.label(type);
    menu.addItem((i) => i.setSection('type').setTitle('Colour and icon…').setIcon('palette').onClick(() => new TypeLookModal(plugin, type).open()));
    menu.addItem((i) => i.setSection('type').setTitle(`Edit the ${label} type…`).setIcon('pencil').onClick(() => new EditTypeModal(plugin, type).open()));
  }
  menu.showAtMouseEvent(ev);
}

/** In an object's properties, each property its type defines says so, with a way to edit it there. Watches only the
 *  properties of open notes, and draws nothing in a plain note. */
export class PropertyMarks {
  private watched = new WeakSet<HTMLElement>();
  /** 1.24.1: each watcher with the properties box it watches; a box that left the page (its tab closed) lets its
   *  watcher go, and with it the note's view, which its `fileOf` holds (before, every note opened and closed stayed) */
  private observers = new Map<MutationObserver, HTMLElement>();

  constructor(private plugin: ObjectsPlugin) {}

  start() {
    const again = debounce(() => this.markAll(), 80, true);
    this.plugin.registerEvent(this.plugin.app.workspace.on('layout-change', again));
    this.plugin.registerEvent(this.plugin.app.workspace.on('file-open', again));
    this.plugin.registerEvent(this.plugin.app.metadataCache.on('changed', again));
    this.plugin.register(() => {
      for (const o of this.observers.keys()) o.disconnect();
      this.observers.clear();
      for (const el of Array.from(document.querySelectorAll('.ico-prop-edit'))) el.remove();
      for (const el of Array.from(document.querySelectorAll('[data-ico-from]'))) el.removeAttribute('data-ico-from');
      for (const el of Array.from(document.querySelectorAll('.ico-prop-label, .ico-field-icon'))) el.remove();
      for (const el of Array.from(document.querySelectorAll('[data-ico-field]'))) el.removeAttribute('data-ico-field');
      for (const el of Array.from(document.querySelectorAll('.ico-has-label, .ico-has-edit, .ico-prop-empty, .ico-has-words'))) el.removeClass('ico-has-label', 'ico-has-edit', 'ico-prop-empty', 'ico-has-words');
      for (const el of Array.from(document.querySelectorAll('.ico-prop-words, .ico-fresh-words, .ico-fresh-invite'))) el.remove();
      for (const el of Array.from(document.querySelectorAll('.ico-prop-quick, .ico-prop-rest, .ico-has-quiet'))) el.removeClass('ico-prop-quick', 'ico-prop-rest', 'ico-has-quiet');
      for (const el of Array.from(document.querySelectorAll('.ico-empties'))) el.remove();
      for (const el of Array.from(document.querySelectorAll('.ico-prop-invited'))) el.removeClass('ico-prop-invited');
      for (const el of Array.from(document.querySelectorAll('[data-ico-pill]'))) { el.removeAttribute('data-ico-pill'); el.removeAttribute('data-ico-type'); el.removeAttribute('data-ico-avatar'); el.removeClass('ico-typed-pill', 'is-unresolved', 'has-ico-avatar', 'is-square-avatar'); (el as HTMLElement).style.removeProperty('--ico-avatar'); }
      restoreSaid(document);   // a chip's own words back ("Company (Key Element)")
    });
    this.markAll();
  }

  /** Every watcher whose box left the page is let go (1.24.1). */
  prune() {
    for (const [o, box] of this.observers) if (!box.isConnected) { o.disconnect(); this.observers.delete(o); this.watched.delete(box); }
  }

  /** How many watchers are held (for the tests and the leak check). */
  watching(): number { return this.observers.size; }

  markAll() {
    const { app } = this.plugin;
    this.prune();
    app.workspace.iterateAllLeaves((leaf) => {
      // the properties in a note, and those of the open note in the side pane (File properties)
      const fileOf = propertiesFile(this.plugin, leaf.view);
      const file = fileOf?.();
      if (!fileOf || !file) return;
      for (const box of Array.from(leaf.view.containerEl.querySelectorAll<HTMLElement>('.metadata-container'))) {
        this.plugin.optionPickers?.ensure(box, fileOf);
        this.mark(box, file);
        if (!this.watched.has(box)) {
          this.watched.add(box);
          // the side pane shows whichever note is open: ask again each time
          const o = new MutationObserver(() => {
            if (!box.isConnected) { o.disconnect(); this.observers.delete(o); this.watched.delete(box); return; }
            const now = fileOf();
            if (now) this.mark(box, now);
          });
          o.observe(box, { childList: true, subtree: true });
          this.observers.set(o, box);
        }
      }
    });
  }

  /** Each property's name as words ("note_type" reads "Kind", "key_elements" "Key Elements"); the real name shows
   *  while it is being edited, so renaming a property still works. Nothing is written to the note. */
  private labelKeys(box: HTMLElement, file: TFile) {
    const type = this.plugin.store.typeOf(file);
    // 1.22.6: a person's picture is its Photo, a company's its Logo, as Context and the empty fields call it
    const picture = type && avatarShapeIn(this.plugin.store.schema as unknown as KitSchema, type) ? pictureLabel(this.plugin.store.schema, type) : null;
    for (const row of Array.from(box.querySelectorAll<HTMLElement>('.metadata-property[data-property-key]'))) {
      const key = row.getAttribute('data-property-key') ?? '';
      const holder = row.querySelector<HTMLElement>(':scope > .metadata-property-key');
      const input = holder?.querySelector<HTMLInputElement>('.metadata-property-key-input');
      if (!holder || !input) continue;
      const words = key === 'image' && picture ? picture : key ? fieldLabel(key) : '';
      let label = holder.querySelector<HTMLElement>(':scope > .ico-prop-label');
      if (!words || words === key) { label?.remove(); holder.removeClass('ico-has-label'); continue; }
      if (label?.textContent === words) continue;
      label?.remove();
      label = createSpan({ cls: 'ico-prop-label', text: words, attr: { 'aria-hidden': 'true' } });
      holder.insertBefore(label, input);
      holder.addClass('ico-has-label');
      input.setAttr('title', key);
    }
  }

  /** The icon before a property's name says what it holds: a link, its type's icon in its colour; one of a list, a
   *  list to pick from. Obsidian's own icon stays underneath, hidden: a click on it still opens Obsidian's property
   *  type menu. Any other property keeps Obsidian's icon. */
  private fieldIcons(box: HTMLElement, file: TFile) {
    const store = this.plugin.store, type = store.typeOf(file);
    for (const row of Array.from(box.querySelectorAll<HTMLElement>('.metadata-property[data-property-key]'))) {
      const key = row.getAttribute('data-property-key') ?? '';
      const holder = row.querySelector<HTMLElement>(':scope > .metadata-property-key > .metadata-property-icon');
      if (!holder) continue;
      const what = key ? fieldIcon(store.schema, type, key) : null;
      const icon = !what ? null : what.kind === 'link' ? store.icon(what.to) : CHOICE_ICON;
      const sig = !what || !icon ? '' : what.kind === 'link' ? `link|${what.to}|${icon}|${store.schema.types[what.to]?.color ?? ''}` : `choice|${icon}`;
      const have = holder.querySelector<HTMLElement>(':scope > .ico-field-icon');
      if (!sig) { have?.remove(); holder.removeAttribute('data-ico-field'); continue; }
      if (have && holder.getAttribute('data-ico-field') === sig) continue;
      have?.remove();
      holder.setAttribute('data-ico-field', sig);
      const el = holder.createSpan({ cls: 'ico-field-icon', attr: { 'aria-hidden': 'true' } });
      if (what?.kind === 'link') { el.setAttribute('data-ico-type', what.to); el.setCssProps(typeVars(store, what.to)); }
      setIcon(el, icon ?? 'list');
    }
  }

  /** A link in a property reads as the pill of its object: in its type's colour, as links do in the note. */
  private typePills(box: HTMLElement, file: TFile) { dressLinkPills(this.plugin, box, file.path); }

  /** An empty property says so (1.17.0, ICOR-75): `ico-prop-empty` on its row, read from the note's frontmatter (an
   *  empty text, an empty list, no value), since Obsidian's own DOM has no stable mark for an empty date or list. The
   *  theme folds those rows until the properties have the focus. */
  private emptyMarks(box: HTMLElement, file: TFile) {
    const fm = (this.plugin.app.metadataCache.getFileCache(file)?.frontmatter ?? {}) as Record<string, unknown>;
    for (const row of Array.from(box.querySelectorAll<HTMLElement>('.metadata-property[data-property-key]'))) {
      const key = row.getAttribute('data-property-key') ?? '';
      row.toggleClass('ico-prop-empty', !!key && isEmptyValue(fm[key]));
    }
  }

  /** A property's value reads as words over Obsidian's field (1.17.0, ICOR-75), as a base's cells do (1.15.0): a day
   *  as "Mon 16 Mar" (the year only when not this year), an option as its label, a status with its work state's glyph
   *  ("◐ Active"). Obsidian's field stays underneath for editing; the words go while it has the focus. */
  private valueWords(box: HTMLElement, file: TFile) {
    const store = this.plugin.store, type = store.typeOf(file);
    const fm = (this.plugin.app.metadataCache.getFileCache(file)?.frontmatter ?? {}) as Record<string, unknown>;
    for (const row of Array.from(box.querySelectorAll<HTMLElement>('.metadata-property[data-property-key]'))) {
      const key = row.getAttribute('data-property-key') ?? '';
      const holder = row.querySelector<HTMLElement>(':scope > .metadata-property-value');
      if (!holder) continue;
      let label = '', state: ReturnType<typeof workStateOf> = null, quiet = false;
      const date = holder.querySelector<HTMLInputElement>(':scope > input.mod-date');
      const raw = typeof fm[key] === 'string' ? fm[key].trim() : '';
      if (date) label = dayLabel(date.value);
      else if (type && raw && holder.querySelector(':scope > .metadata-input-longtext')) {
        const choice = pickerFor(store.schema, type, key, raw);
        if (choice?.kind === 'choice' && choice.options.includes(raw)) { label = optionLabel(store.schema, type, key, raw); state = workStateOf(store.schema, type, key, raw); }
      } else if (type && !raw && fm[key] !== undefined && holder.querySelector(':scope > .metadata-input-longtext')) {
        // 1.22.0: an empty field with a default reads as it, quietly (a journal entry is a Note until you choose); nothing written
        const d = choiceDefault(type, key);
        if (d) { label = optionLabel(store.schema, type, key, d); quiet = true; }
      }
      let have = holder.querySelector<HTMLElement>(':scope > .ico-prop-words');
      const field = holder.querySelector<HTMLElement>(':scope > .metadata-input-longtext, :scope > input.mod-date');
      if (!label) { have?.remove(); holder.removeClass('ico-has-words'); if (field?.hasAttribute('data-ico-said')) { field.removeAttribute('aria-label'); field.removeAttribute('data-ico-said'); } continue; }
      // 1.20.0: Obsidian's field stays for editing; it is named with the words, so a screen reader hears "Status: Open",
      // not only the stored key ("not-achieved")
      if (field) { field.setAttribute('aria-label', `${row.querySelector('.ico-prop-label')?.textContent?.trim() || key}: ${label}`); field.setAttribute('data-ico-said', ''); }
      const sig = `${state ?? ''}|${label}|${quiet ? 'q' : ''}`;
      if (have?.getAttribute('data-ico-sig') === sig) continue;
      have?.remove();
      have = holder.createSpan({ cls: `ico-prop-words${quiet ? ' is-default' : ''}`, attr: { 'data-ico-sig': sig, 'aria-hidden': 'true' } });
      if (state) kitStatus(have, state);
      have.createSpan({ cls: 'ico-prop-words__t', text: label });
      holder.addClass('ico-has-words');
    }
  }

  private mark(box: HTMLElement, file: TFile) {
    this.plugin.optionPickers?.mark(box, file);
    this.emptyMarks(box, file);
    // 1.18.0 (ICOR-77): a fresh note's rows (required and quick fields, quiet words, invitations)
    freshRows(this.plugin, box, file);
    // 1.22.6: the type's empty fields the note does not show, as Context lists them (nothing written until one is filled)
    noteEmpties(this.plugin, box, file, () => this.markAll());
    // the labels first: the value words name Obsidian's field with them ("Status: Open")
    this.labelKeys(box, file);
    this.valueWords(box, file);
    this.fieldIcons(box, file);
    this.typePills(box, file);
    const type = this.plugin.store.typeOf(file);
    const badge = badgeFor(type, this.plugin.store.schema);
    const spec = badge?.known && type ? this.plugin.store.schema.types[type] : undefined;
    for (const row of Array.from(box.querySelectorAll<HTMLElement>('.metadata-property[data-property-key]'))) {
      const key = row.getAttribute('data-property-key') ?? '';
      const ours = !!spec && !!type && spec.fields.includes(key) && key !== 'created' && key !== 'tags';
      // the edit button sits on the property's name, where a field's settings belong
      const keyCell = row.querySelector<HTMLElement>(':scope > .metadata-property-key');
      const btn = row.querySelector<HTMLElement>('.ico-prop-edit');
      if (!ours || !keyCell) { btn?.remove(); keyCell?.removeClass('ico-has-edit'); row.removeAttribute('data-ico-from'); continue; }
      if (btn && btn.parentElement === keyCell && row.getAttribute('data-ico-from') === type) continue;
      btn?.remove();
      row.setAttribute('data-ico-from', type);
      keyCell.addClass('ico-has-edit');
      const b = keyCell.createEl('button', { cls: 'clickable-icon ico-prop-edit', attr: { type: 'button', 'aria-label': `Edit in the ${spec.label} type` } });
      setIcon(b, 'settings-2');
      b.addEventListener('click', (ev) => { ev.stopPropagation(); new EditTypeModal(this.plugin, type, key).open(); });
    }
  }
}

/** Each link pill under `root` (a note's properties, a base's cells) reads as its object's chip: in its type's colour, by
 *  the note's name even when the link was written with its folder path (the full path on hover), on one line, a name too
 *  long for it cut with "…" and shown whole on hover (1.6.6). */
export function dressLinkPills(plugin: ObjectsPlugin, root: HTMLElement, sourcePath: string) {
  const { app } = plugin;
  for (const content of Array.from(root.querySelectorAll<HTMLElement>('.multi-select-pill > .multi-select-pill-content.internal-link, .metadata-link-inner.internal-link'))) {
    const href = content.getAttribute('data-href') ?? content.textContent ?? '';
    const host = content.closest<HTMLElement>('.multi-select-pill') ?? content;
    const f = app.metadataCache.getFirstLinkpathDest(href.split('#')[0] ?? href, sourcePath);
    const t = f ? plugin.store.typeOf(f) : null;
    // a link written with its folder path reads as its note's name, as Obsidian's own links do; the note keeps it.
    // 1.15.0: an object's chip says its name ("Company", not "Company (Key Element)"), unless the link has words of its own
    const shown = originalText(content);
    const plain = pillText(href, shown) ?? (shown.trim() === href.trim() ? shown : null);
    const name = plain !== null && f && t && !href.includes('#') ? objectName(app.metadataCache.getFileCache(f)?.frontmatter, f.basename, plugin.store.schema) : plain;
    if (name && name !== content.textContent) {
      markSaid(content, name, shown);
      content.setText(name);
    }
    tipWhenCut(content, href);
    const avNow = avatarSig(plugin.store, f, t);
    if (host.getAttribute('data-ico-pill') === href && (host.getAttribute('data-ico-avatar') ?? '') === avNow) continue;
    host.setAttribute('data-ico-pill', href);
    host.removeAttribute('data-ico-type');
    host.toggleClass('ico-typed-pill', !!t);
    host.toggleClass('is-unresolved', !f);
    if (t) { host.setAttribute('data-ico-type', t); host.setCssProps(typeVars(plugin.store, t)); }
    // 1.22.0: a person's or a company's picture in the chip's glyph place
    const av = avNow;
    host.setAttribute('data-ico-avatar', av);
    host.toggleClass('has-ico-avatar', !!av);
    host.toggleClass('is-square-avatar', !!av && avatarShapeIn(plugin.store.schema as unknown as KitSchema, t) === 'square');
    if (av) host.style.setProperty('--ico-avatar', `url("${av.replace(/["\\]/g, '\\$&')}")`); else host.style.removeProperty('--ico-avatar');
  }
}

const tipped = new WeakSet<HTMLElement>();
/** A link chip's tooltip (Obsidian's, as every control's): set as the pointer comes over it, before Obsidian looks for one,
 *  so it says the whole name only when the chip cut it, and a link's folder path always (pillTip). */
function tipWhenCut(el: HTMLElement, href: string) {
  el.removeAttribute('title');
  el.setAttribute('data-ico-href', href);
  if (tipped.has(el)) return;
  tipped.add(el);
  el.addEventListener('pointerover', () => {
    const tip = pillTip(el.getAttribute('data-ico-href') ?? '', el.textContent ?? '', isCut(el.scrollWidth, el.clientWidth));
    if (tip) { setTooltip(el, tip, { placement: 'top' }); el.setAttribute('data-ico-tip', ''); }
    else if (el.hasAttribute('data-ico-tip')) { el.removeAttribute('aria-label'); el.removeAttribute('data-ico-tip'); }
  });
}
