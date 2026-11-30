import { MarkdownView, Menu, Notice, TFile, debounce, setIcon } from 'obsidian';
import type ObjectsPlugin from './main';
import { CARRIER_TYPES, CHANGE_TYPE_TITLE, CHOICE_ICON, badgeFor, cadenceWords, carriesGoal, goalFields, habitCheckIns, habitStreak, isA, streakWords, isOver, linkName, linkTarget, fieldIcon, pillText, readOnlyBadgeFor, datedDay, datedName, fieldLabel, journalBadges, linkedNames, pickerFields, readableTitle, taskBadges, taskTitle, typeEditVerdict, typeGuarded } from './core';
import type { BadgeAction, LinkBadge } from './core';

const fmtDay = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const sayDay = (day: string) => { const [y, m, d] = day.split('-').map(Number); return fmtDay.format(new Date(y ?? 0, (m ?? 1) - 1, d ?? 1)); };

/** The Monday of a day's week, as the Planner keys its weeks ("2026-06-08" → "2026-06-08"). */
const mondayOf = (day: string) => {
  const [y, m, d] = day.split('-').map(Number);
  const t = new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1));
  t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
  return t.toISOString().slice(0, 10);
};

/** The views a badge opens, by the plugin that draws them; each takes its day as view state. */
const VIEWS = {
  planner: { plugin: 'icor-for-life-planner', name: 'ICOR Planner', view: 'icor-for-life-planner-board' },
  journal: { plugin: 'icor-for-life-journal', name: 'ICOR Journal', view: 'icor-for-life-journal' },
} as const;
import { openNotePicker, propertiesFile, shownValue } from './pickers';
import { typeVars } from './typed-links';
import { inkRoot } from './ui';
import { ChangeTypeModal, targetFolder } from './retype';
import { EditTypeModal, TypeLookModal } from './edittype';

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
    const [y, m, dd] = day.split('-').map(Number);
    return { title: readableTitle(d.slug, this.textOf(file), linkedNames(fm)), day, label: fmtDay.format(new Date(y ?? 0, (m ?? 1) - 1, dd ?? 1)) };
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

  /** A habit's rhythm and, from its log in the Planner (a `habit-log` note whose `habit` links to it), its streak and
   *  the last day it was done. The log is read once per change. */
  private habitState(habit: TFile): { cadence: string | null; log: TFile | null; streak: number; unit: 'day' | 'time' | 'week' | 'month' | null; last: string | null; logged: number } {
    const { app } = this.plugin;
    const cadence = cadenceWords(app.metadataCache.getFileCache(habit)?.frontmatter);
    let log: TFile | null = null;
    for (const f of app.vault.getMarkdownFiles()) {
      const fm = app.metadataCache.getFileCache(f)?.frontmatter;
      if (fm?.type !== 'habit-log') continue;
      const t = linkTarget(fm.habit);
      if (t && app.metadataCache.getFirstLinkpathDest(t, f.path) === habit) { log = f; break; }
    }
    const rows = log ? habitCheckIns(this.textOf(log)) : [];
    const now = new Date(), today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const fm = app.metadataCache.getFileCache(habit)?.frontmatter;
    // an abandoned or paused habit has no streak to keep
    const s = /^(paused|abandoned)$/i.test(String(fm?.status ?? '')) ? { streak: 0, unit: null, last: habitStreak(rows, {}, today).last } : habitStreak(rows, fm, today);
    return { cadence, log, logged: rows.length, streak: s.streak, unit: s.unit, last: s.last };
  }

  /** The habit's badges, each a way on: its rhythm opens the Planner, its streak and last check-in open its log. */
  private drawHabit(row: HTMLElement, habit: TFile, h: { cadence: string | null; log: TFile | null; streak: number; unit: 'day' | 'time' | 'week' | 'month' | null; last: string | null }) {
    const badge = (icon: string, text: string, aria: string, go: () => void) => {
      const b = row.createEl('button', { cls: 'ik-chip ico-date-badge is-link ico-habit-badge', attr: { type: 'button', 'aria-label': aria } });
      setIcon(b.createSpan({ cls: 'ico-type-badge__icon' }), icon);
      b.createSpan({ text });
      b.addEventListener('click', (ev) => { ev.preventDefault(); go(); });
      return b;
    };
    if (h.cadence) badge('calendar-clock', h.cadence, `${h.cadence}. Open the Planner`, () => { void this.follow({ kind: 'planner', day: null }, habit); });
    const log = h.log;
    if (!log) return;
    const open = () => { void this.follow({ kind: 'note', target: log.path.replace(/\.md$/, '') }, habit); };
    if (h.streak > 1) { const w = streakWords(h.streak, h.unit); badge('flame', w, `${w}. Open its log`, open); }
    if (h.last) badge('check', `Last done ${sayDay(h.last)}`, `Last done ${sayDay(h.last)}. Open its log`, open);
    else badge('circle-dashed', 'No check-in yet', 'No check-in yet. Open its log', open);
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

  /** Where a badge leads: the task in its app, the Planner or the Journal at a day, a note. */
  private async follow(action: BadgeAction, from: TFile) {
    const { app } = this.plugin;
    if (action.kind === 'url') { window.open(action.url, '_external'); return; }
    if (action.kind === 'planner') return this.openView(VIEWS.planner, action.day ? { mode: 'day', day: action.day, weekStart: mondayOf(action.day) } : {});
    if (action.kind === 'journal') return this.openView(VIEWS.journal, { day: action.day });
    const file = action.kind === 'note' ? app.metadataCache.getFirstLinkpathDest(action.target, from.path) : this.taskNote(from, action.source, action.id);
    if (file) await app.workspace.getLeaf('tab').openFile(file);
    else new Notice(action.kind === 'note' ? `No note named ${action.target} in this vault.` : 'The task it is part of has no note here: it is done or not synced.');
  }

  /** A plugin's view, the open one if there is one, at the state given. */
  private async openView(v: { plugin: string; name: string; view: string }, state: Record<string, unknown>) {
    const { app } = this.plugin;
    const on = (app as unknown as { plugins?: { enabledPlugins?: Set<string> } }).plugins?.enabledPlugins?.has(v.plugin);
    if (!on) { new Notice(`${v.name} is not turned on.`); return; }
    const leaf = app.workspace.getLeavesOfType(v.view)[0] ?? app.workspace.getLeaf('tab');
    await leaf.setViewState({ type: v.view, active: true, state });
    await app.workspace.revealLeaf(leaf);
    app.workspace.setActiveLeaf(leaf, { focus: true });   // a tab beside the note: brought to the front, not only revealed
  }

  private draw(view: MarkdownView) {
    const file = view.file;
    const type = file ? this.plugin.store.typeOf(file) : null;
    const readOnly = file ? readOnlyBadgeFor(type, this.plugin.store.schema) : null;
    const badge = file ? (badgeFor(type, this.plugin.store.schema) ?? readOnly) : null;
    const fm = file ? this.plugin.app.metadataCache.getFileCache(file)?.frontmatter ?? {} : {};
    // editing and reading view each have their own title; each gets the badge right above it
    for (const sizer of Array.from(view.containerEl.querySelectorAll<HTMLElement>('.cm-sizer, .markdown-preview-sizer'))) {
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
      if (!badge || !file) { row?.remove(); continue; }
      const links = readOnly ? this.linkBadges(file, badge.type, badge.label, badge.icon, dated) : null;
      // a Goal: the Projects and Habits that carry it, after the ICOR method
      const carried = !readOnly && badge.known && isA(this.plugin.store.schema, badge.type, 'goal') ? this.carriers(file) : null;
      // a Habit: its rhythm, and from the Planner's log its streak and the last day it was done
      const habit = !readOnly && badge.known && isA(this.plugin.store.schema, badge.type, 'habit') ? this.habitState(file) : null;
      const sig = `${badge.type}|${badge.icon}|${badge.label}|${this.plugin.store.schema.types[badge.type]?.color ?? ''}|${dated?.day ?? ''}|${links ? JSON.stringify(links) : ''}|${carried ? carried.map((c) => `${c.file.path}:${c.type}:${c.over}`).join(',') : ''}|${habit ? JSON.stringify({ ...habit, log: habit.log?.path ?? null }) : ''}`;
      if (row?.getAttribute('data-ico-badge') === sig) continue;
      row?.remove();
      row = inkRoot(createDiv({ cls: 'ico-type-badge-row', attr: { 'data-ico-badge': sig } }));
      if (title?.parentElement) title.parentElement.insertBefore(row, title);
      else sizer.prepend(row);
      if (links) {
        // another plugin's note: every badge leads on, none changes the note
        for (const l of links) {
          const b = row.createEl('button', { cls: l.tone === 'type' ? 'ik-chip ik-chip--place ico-type-badge is-link' : 'ik-chip ico-date-badge is-link', attr: { type: 'button', 'aria-label': l.aria, 'data-ico-type': badge.type } });
          if (l.tone === 'type') b.setCssProps(typeVars(this.plugin.store, badge.type));
          setIcon(b.createSpan({ cls: 'ico-type-badge__icon' }), l.icon);
          b.createSpan({ text: l.label });
          if (l.external) setIcon(b.createSpan({ cls: 'ico-type-badge__icon ico-badge-out' }), 'arrow-up-right');
          b.addEventListener('click', (ev) => { ev.preventDefault(); void this.follow(l.action, file); });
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
        // the date as a badge, beside the type: the same pill, quiet; a click shows the day in the Journal
        const day = row.createEl('button', { cls: 'ik-chip ico-date-badge is-link', attr: { type: 'button', 'aria-label': `${dated.label}. Show the day in the Journal`, 'data-ico-day': dated.day } });
        setIcon(day.createSpan({ cls: 'ico-type-badge__icon' }), 'calendar');
        day.createSpan({ text: dated.label });
        day.addEventListener('click', (ev) => { ev.preventDefault(); void this.follow({ kind: 'journal', day: dated.day }, file); });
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
  private observers: MutationObserver[] = [];

  constructor(private plugin: ObjectsPlugin) {}

  start() {
    const again = debounce(() => this.markAll(), 80, true);
    this.plugin.registerEvent(this.plugin.app.workspace.on('layout-change', again));
    this.plugin.registerEvent(this.plugin.app.workspace.on('file-open', again));
    this.plugin.registerEvent(this.plugin.app.metadataCache.on('changed', again));
    this.plugin.register(() => {
      for (const o of this.observers) o.disconnect();
      for (const el of Array.from(document.querySelectorAll('.ico-prop-edit'))) el.remove();
      for (const el of Array.from(document.querySelectorAll('[data-ico-from]'))) el.removeAttribute('data-ico-from');
      for (const el of Array.from(document.querySelectorAll('.ico-prop-label, .ico-field-icon'))) el.remove();
      for (const el of Array.from(document.querySelectorAll('[data-ico-field]'))) el.removeAttribute('data-ico-field');
      for (const el of Array.from(document.querySelectorAll('.ico-has-label, .ico-has-edit'))) el.removeClass('ico-has-label', 'ico-has-edit');
      for (const el of Array.from(document.querySelectorAll('[data-ico-pill]'))) { el.removeAttribute('data-ico-pill'); el.removeAttribute('data-ico-type'); el.removeClass('ico-typed-pill', 'is-unresolved'); }
    });
    this.markAll();
  }

  markAll() {
    const { app } = this.plugin;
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
            if (!box.isConnected) { o.disconnect(); this.observers.remove(o); return; }
            const now = fileOf();
            if (now) this.mark(box, now);
          });
          o.observe(box, { childList: true, subtree: true });
          this.observers.push(o);
        }
      }
    });
  }

  /** Each property's name as words ("note_type" reads "Kind", "key_elements" "Key Elements"); the real name shows
   *  while it is being edited, so renaming a property still works. Nothing is written to the note. */
  private labelKeys(box: HTMLElement) {
    for (const row of Array.from(box.querySelectorAll<HTMLElement>('.metadata-property[data-property-key]'))) {
      const key = row.getAttribute('data-property-key') ?? '';
      const holder = row.querySelector<HTMLElement>(':scope > .metadata-property-key');
      const input = holder?.querySelector<HTMLInputElement>('.metadata-property-key-input');
      if (!holder || !input) continue;
      const words = key ? fieldLabel(key) : '';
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

  private mark(box: HTMLElement, file: TFile) {
    this.plugin.optionPickers?.mark(box, file);
    this.labelKeys(box);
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

/** Each link pill under `root` (a note's properties, a base's cells) reads as its object's pill: in its type's colour, by
 *  the note's name even when the link was written with its folder path (the full path on hover). */
export function dressLinkPills(plugin: ObjectsPlugin, root: HTMLElement, sourcePath: string) {
  const { app } = plugin;
  for (const content of Array.from(root.querySelectorAll<HTMLElement>('.multi-select-pill > .multi-select-pill-content.internal-link, .metadata-link-inner.internal-link'))) {
    const href = content.getAttribute('data-href') ?? content.textContent ?? '';
    const host = content.closest<HTMLElement>('.multi-select-pill') ?? content;
    // a link written with its folder path reads as its note's name, as Obsidian's own links do; the note keeps it
    const name = pillText(href, content.textContent ?? '');
    if (name) { content.setText(name); content.setAttr('title', href); }
    if (host.getAttribute('data-ico-pill') === href) continue;
    host.setAttribute('data-ico-pill', href);
    const f = app.metadataCache.getFirstLinkpathDest(href.split('#')[0] ?? href, sourcePath);
    const t = f ? plugin.store.typeOf(f) : null;
    host.removeAttribute('data-ico-type');
    host.toggleClass('ico-typed-pill', !!t);
    host.toggleClass('is-unresolved', !f);
    if (t) { host.setAttribute('data-ico-type', t); host.setCssProps(typeVars(plugin.store, t)); }
  }
}
