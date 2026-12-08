import { Keymap, TFile, TFolder, normalizePath, setIcon, setTooltip } from 'obsidian';
import type ObjectsPlugin from './main';
import { dailyPath, isDayName } from './core';
import { dayLabel, dayTitle } from './daylabel';
import { inkRoot } from './ui';

/* Days as objects (0.13.0, 2026-11-29).
 *
 * A day is its daily note, `<daily notes folder>/YYYY/MM/YYYY-MM-DD.md`, and a mention of a day anywhere is the link
 * `[[YYYY-MM-DD]]` that ICOR for Life has always written (link-dates-to-daily-notes.py). This module only shows them:
 *   - a day link reads as a pill, a calendar and "Sat 28 Nov" (the year only when not this year); a click opens the day
 *   - a daily note opens with its week above the title (a dot where a day has writing) and its day in words as one
 *     title line, "Friday, 4 December 2026" (1.17.0, ICOR-75)
 * Nothing is written to any note. A day that has no note yet gets an empty one, in its YYYY/MM folder, only when the
 * person clicks it (the way Obsidian's own daily notes do), never otherwise. */

const parse = (day: string) => { const [y, m, d] = day.split('-').map(Number); return new Date(y ?? 0, (m ?? 1) - 1, d ?? 1); };
const fmt = {
  weekday: new Intl.DateTimeFormat(undefined, { weekday: 'long' }),
  stripDay: new Intl.DateTimeFormat(undefined, { weekday: 'short' }),
};
const pad = (n: number) => String(n).padStart(2, '0');
const keyOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const plus = (day: string, n: number) => { const d = parse(day); d.setDate(d.getDate() + n); return keyOf(d); };
const todayKey = () => keyOf(new Date());

/** A day in words: "Saturday", "Sat 28 Nov" (short and date alike, the year only when not this year), and the title
 *  of its daily note on one line, "Friday, 4 December 2026" (1.17.0). */
export function dayWords(day: string) {
  const d = parse(day);
  // one way to write a day (1.11.0): "Fri 4 Dec", the year only when it is not this year
  return { weekday: fmt.weekday.format(d), short: dayLabel(day), date: dayLabel(day), title: dayTitle(day) };
}

/** The day a link target names ("2026-11-28", also "2026-11-28#Heading"), or null. */
export function linkDay(target: string): string | null {
  const t = (target.split(/[#^|]/)[0] ?? '').trim().split('/').pop() ?? '';
  return isDayName(t) ? t : null;
}

export class Days {
  constructor(private plugin: ObjectsPlugin) {}

  private get folder() { return this.plugin.dailyFolder; }

  /** The day a note is, when it is a daily note. */
  dayOf(file: TFile | null): string | null {
    return file && file.path.startsWith(this.folder + '/') && isDayName(file.basename) ? file.basename : null;
  }

  /** The daily note of a day, when it exists. */
  noteOf(day: string): TFile | null {
    const f = this.plugin.app.vault.getAbstractFileByPath(normalizePath(dailyPath(this.folder, parse(day))));
    if (f instanceof TFile) return f;
    const any = this.plugin.app.metadataCache.getFirstLinkpathDest(day, '');
    return any && this.dayOf(any) ? any : null;
  }

  /** Has the day anything written in it? */
  hasWriting(day: string): boolean {
    const f = this.noteOf(day);
    return !!f && f.stat.size > 0;
  }

  /** Opens a day; a click with Cmd/Ctrl opens it beside. A day with no note yet gets its empty note first. */
  async open(day: string, ev?: MouseEvent | KeyboardEvent) {
    const { app } = this.plugin;
    let f = this.noteOf(day);
    if (!f) {
      const path = normalizePath(dailyPath(this.folder, parse(day)));
      const dir = path.slice(0, path.lastIndexOf('/'));
      if (!(app.vault.getAbstractFileByPath(dir) instanceof TFolder)) await app.vault.createFolder(dir).catch(() => undefined);
      f = await app.vault.create(path, '');
    }
    const leaf = app.workspace.getLeaf(ev ? Keymap.isModEvent(ev) : false);
    await leaf.openFile(f);
  }

  /** A pill for a day: the calendar and the day in words. */
  pill(day: string, shown?: string): HTMLElement {
    const el = createSpan({ cls: 'ico-day-pill', attr: { 'data-ico-day': day, 'aria-label': `${dayWords(day).short}. Open the day`, role: 'link', tabindex: '0' } });
    if (day === todayKey()) el.addClass('is-today');
    if (!this.noteOf(day)) el.addClass('is-unwritten');
    setIcon(el.createSpan({ cls: 'ico-day-pill__icon' }), 'calendar');
    el.createSpan({ cls: 'ico-day-pill__text', text: shown ?? dayWords(day).short });
    const go = (ev: MouseEvent | KeyboardEvent) => { ev.preventDefault(); ev.stopPropagation(); void this.open(day, ev); };
    el.addEventListener('click', go);
    el.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') go(ev); });
    return el;
  }

  /** The head of a daily note (1.17.0, ICOR-75, "Calm notes"): the week as one quiet strip whose first day starts on
   *  the text column, "‹ Today ›" together at its right end, and under it the day as one title line, "Friday,
   *  4 December 2026". The title is drawn here, not typed into: Obsidian's inline title (the file name, which typing
   *  would rename) is hidden on a daily note by the stylesheet, and the file stays `2026-12-04`. A click on the title
   *  opens a month to pick any day from. Returns the title words. */
  drawHead(sizer: HTMLElement, title: HTMLElement | null, day: string): string {
    const words = dayWords(day);
    const today = todayKey();
    const monday = plus(day, -((parse(day).getDay() + 6) % 7));
    const week = Array.from({ length: 7 }, (_, i) => plus(monday, i));
    const sig = `2|${day}|${today}|${week.map((d) => (this.hasWriting(d) ? 1 : 0)).join('')}`;
    let head = sizer.querySelector<HTMLElement>(':scope > .ico-day-head, :scope > .mod-header > .ico-day-head');
    if (head?.getAttribute('data-ico-day-head') !== sig) {
      head?.remove();
      head = inkRoot(createDiv({ cls: 'ico-day-head', attr: { 'data-ico-day-head': sig } }));
      const strip = head.createDiv({ cls: 'ico-day-strip', attr: { role: 'group', 'aria-label': 'This week' } });
      // 1.21.2: the seven days in one row of their own, so a narrow column never splits them (the arrows and Today move
      // under them instead, below 640 px; below 440 px the days show their numbers only, each still named in full)
      const days = strip.createDiv({ cls: 'ico-day-strip__days' });
      for (const d of week) {
        const b = days.createEl('button', { cls: 'ico-day-strip__day', attr: { type: 'button', 'aria-label': dayWords(d).short } });
        b.toggleClass('is-current', d === day);
        b.toggleClass('is-sel', d === day);
        b.toggleClass('is-today', d === today);
        b.toggleClass('has-writing', this.hasWriting(d));
        if (d === day) b.setAttr('aria-current', 'date');
        b.createSpan({ cls: 'ico-day-strip__dot', attr: { 'aria-hidden': 'true' } });
        b.createSpan({ cls: 'ico-day-strip__wd', text: fmt.stripDay.format(parse(d)) });
        b.createSpan({ cls: 'ico-day-strip__n', text: String(parse(d).getDate()) });
        b.addEventListener('click', (ev) => { ev.preventDefault(); if (d !== day) void this.open(d, ev); });
      }
      // ‹ Today › at the right end: the week before, today, the week after; one chevron glyph, mirrored
      const group = strip.createDiv({ cls: 'ico-day-strip__group' });
      const nav = (dir: 'prev' | 'next', label: string, to: string) => {
        const b = group.createEl('button', { cls: `ik-icon-btn ico-day-strip__nav is-${dir}`, attr: { type: 'button', 'aria-label': label } });
        setIcon(b, 'chevron-right');
        b.addEventListener('click', (ev) => { ev.preventDefault(); void this.open(to, ev); });
        return b;
      };
      const prev = nav('prev', 'The week before', plus(day, -7));
      const t = group.createEl('button', { cls: 'ik-btn ik-btn--sm ik-btn--ghost ico-day-strip__today', text: 'Today', attr: { type: 'button', 'aria-label': 'Open today' } });
      t.toggleClass('is-here', day === today);
      t.addEventListener('click', (ev) => { ev.preventDefault(); if (day !== today) void this.open(today, ev); });
      const next = nav('next', 'The week after', plus(day, 7));
      // a click does not take the focus, so no ring is left on it; the keyboard still has one
      for (const b of [prev, t, next]) b.addEventListener('pointerdown', (ev) => ev.preventDefault());
      // the day as one title line; a click on it opens a month to pick any day from
      const h = head.createDiv({ cls: 'ico-day-head__title', attr: { role: 'heading', 'aria-level': '1' } });
      const pick = h.createEl('button', { cls: 'ico-day-head__pick', text: words.title, attr: { type: 'button', 'aria-label': `${words.title}. Pick a day`, 'aria-haspopup': 'dialog', 'aria-expanded': 'false' } });
      setTooltip(pick, 'Pick a day');
      // the month opens under the title but outside the heading, so a screen reader never reads it as part of it
      const cal = head.createDiv({ cls: 'ico-day-head__month' });
      pick.addEventListener('pointerdown', (ev) => ev.preventDefault());
      pick.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); this.toggleMonth(cal, day, pick); });
      if (title?.parentElement) title.parentElement.insertBefore(head, title);
      else sizer.prepend(head);
    }
    return words.title;
  }

  /** A month to pick a day from, under the day's title: Monday first, a dot where a day has writing, today ringed, the
   *  open day filled; ‹ › change the month. A click opens the day; Esc or a click outside closes it. */
  private toggleMonth(host: HTMLElement, day: string, pick: HTMLElement | null) {
    const open = host.querySelector('.ico-day-cal');
    if (open) { open.remove(); pick?.setAttr('aria-expanded', 'false'); return; }
    pick?.setAttr('aria-expanded', 'true');
    const cal = host.createDiv({ cls: 'ik-float ico-day-cal', attr: { role: 'dialog', 'aria-label': 'Pick a day' } });
    const shown = parse(day);
    let year = shown.getFullYear(), month = shown.getMonth();
    const monthName = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });
    const close = () => { cal.remove(); pick?.setAttr('aria-expanded', 'false'); document.removeEventListener('mousedown', outside, true); document.removeEventListener('keydown', esc, true); };
    const outside = (ev: MouseEvent) => { if (!host.contains(ev.target as Node) && !pick?.contains(ev.target as Node)) close(); };
    const esc = (ev: KeyboardEvent) => { if (ev.key === 'Escape') { ev.stopPropagation(); close(); } };
    document.addEventListener('mousedown', outside, true);
    document.addEventListener('keydown', esc, true);
    const draw = () => {
      cal.empty();
      const top = cal.createDiv({ cls: 'ico-day-cal__top' });
      top.createSpan({ cls: 'ico-day-cal__month', text: monthName.format(new Date(year, month, 1)) });
      const step = (icon: string, label: string, by: number) => {
        const b = top.createEl('button', { cls: 'ik-icon-btn ico-day-cal__nav', attr: { type: 'button', 'aria-label': label } });
        setIcon(b, icon);
        b.addEventListener('click', (ev) => { ev.preventDefault(); const d = new Date(year, month + by, 1); year = d.getFullYear(); month = d.getMonth(); draw(); });
      };
      step('chevron-left', 'The month before', -1);
      step('chevron-right', 'The month after', 1);
      const grid = cal.createDiv({ cls: 'ico-day-cal__grid' });
      const first = new Date(year, month, 1);
      const start = new Date(year, month, 1 - ((first.getDay() + 6) % 7));
      // two letters a weekday (Mo Tu We), and only the weeks the month needs (five or six, not always six)
      for (let i = 0; i < 7; i++) grid.createSpan({ cls: 'ico-day-cal__wd', text: fmt.stripDay.format(new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)).slice(0, 2) });
      const today = todayKey();
      const lead = (first.getDay() + 6) % 7, inMonth = new Date(year, month + 1, 0).getDate();
      const cells = Math.ceil((lead + inMonth) / 7) * 7;
      for (let i = 0; i < cells; i++) {
        const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
        const k = keyOf(d);
        const b = grid.createEl('button', { cls: 'ico-day-cal__day', attr: { type: 'button', 'aria-label': dayWords(k).short } });
        b.createSpan({ text: String(d.getDate()) });
        b.createSpan({ cls: 'ico-day-cal__dot' });
        b.toggleClass('is-other', d.getMonth() !== month);
        b.toggleClass('is-today', k === today);
        b.toggleClass('is-current', k === day);
        b.toggleClass('is-sel', k === day);
        b.toggleClass('has-writing', this.hasWriting(k));
        b.addEventListener('click', (ev) => { ev.preventDefault(); close(); if (k !== day) void this.open(k, ev); });
      }
    };
    draw();
  }
}
