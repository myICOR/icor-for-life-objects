import { Keymap, TFile, TFolder, debounce, normalizePath, setIcon } from 'obsidian';
import type ObjectsPlugin from './main';
import { dailyPath, isDayName } from './core';
import { typeVars } from './typed-links';
import { inkRoot } from './ui';

/* Days as objects (0.13.0, Tom 2026-11-29).
 *
 * A day is its daily note, `00 Daily Notes/YYYY/MM/YYYY-MM-DD.md`, and a mention of a day anywhere is the link
 * `[[YYYY-MM-DD]]` that ICOR for Life has always written (link-dates-to-daily-notes.py). This module only shows them:
 *   - a day link reads as a pill, a calendar and "Sat, 28 Nov 2026"; a click opens the day
 *   - a daily note opens with its week above the title (a dot where a day has writing), its weekday and the date
 *     in words as its title
 *   - in a note's backlinks, each mention is a card holding its block, links shown as they read, days as pills
 * Nothing is written to any note. A day that has no note yet gets an empty one, in its YYYY/MM folder, only when the
 * person clicks it (the way Obsidian's own daily notes do), never otherwise. */

const parse = (day: string) => { const [y, m, d] = day.split('-').map(Number); return new Date(y ?? 0, (m ?? 1) - 1, d ?? 1); };
const fmt = {
  weekday: new Intl.DateTimeFormat(undefined, { weekday: 'long' }),
  short: new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }),
  date: new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' }),
  title: new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'long', year: 'numeric' }),
  stripDay: new Intl.DateTimeFormat(undefined, { weekday: 'short' }),
};
const pad = (n: number) => String(n).padStart(2, '0');
const keyOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const plus = (day: string, n: number) => { const d = parse(day); d.setDate(d.getDate() + n); return keyOf(d); };
const todayKey = () => keyOf(new Date());

/** A day in words: "Saturday", "Sat, 28 Nov 2026", "28 Nov 2026", "28 November 2026". */
export function dayWords(day: string) {
  const d = parse(day);
  return { weekday: fmt.weekday.format(d), short: fmt.short.format(d), date: fmt.date.format(d), title: fmt.title.format(d) };
}

/** The day a link target names ("2026-11-28", also "2026-11-28#Heading"), or null. */
export function linkDay(target: string): string | null {
  const t = (target.split(/[#^|]/)[0] ?? '').trim().split('/').pop() ?? '';
  return isDayName(t) ? t : null;
}

const LINK = /\[\[([^\]|#^\n]+)(?:[#^][^\]|\n]*)?(?:\|([^\]\n]*))?\]\]/g;

export class Days {
  constructor(private plugin: ObjectsPlugin) {}

  private get folder() { return this.plugin.options.dailyFolder; }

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

  /** The head of a daily note, above its title: the week (‹ Mon … Sun › Today), then the weekday. Returns the
   *  readable title for the inline title. */
  drawHead(sizer: HTMLElement, title: HTMLElement | null, day: string): string {
    const words = dayWords(day);
    const today = todayKey();
    const monday = plus(day, -((parse(day).getDay() + 6) % 7));
    const week = Array.from({ length: 7 }, (_, i) => plus(monday, i));
    const sig = `${day}|${today}|${week.map((d) => (this.hasWriting(d) ? 1 : 0)).join('')}`;
    let head = sizer.querySelector<HTMLElement>(':scope > .ico-day-head, :scope > .mod-header > .ico-day-head');
    if (head?.getAttribute('data-ico-day-head') !== sig) {
      head?.remove();
      head = inkRoot(createDiv({ cls: 'ico-day-head', attr: { 'data-ico-day-head': sig } }));
      const strip = head.createDiv({ cls: 'ico-day-strip' });
      const nav = (icon: string, label: string, to: string) => {
        const b = strip.createEl('button', { cls: 'ico-day-strip__nav', attr: { type: 'button', 'aria-label': label } });
        setIcon(b, icon);
        b.addEventListener('click', (ev) => { ev.preventDefault(); void this.open(to, ev); });
      };
      nav('chevron-left', 'The week before', plus(day, -7));
      for (const d of week) {
        const b = strip.createEl('button', { cls: 'ico-day-strip__day', attr: { type: 'button', 'aria-label': dayWords(d).short } });
        b.toggleClass('is-current', d === day);
        b.toggleClass('is-sel', d === day);
        b.toggleClass('is-today', d === today);
        b.toggleClass('has-writing', this.hasWriting(d));
        b.createSpan({ cls: 'ico-day-strip__dot' });
        b.createSpan({ cls: 'ico-day-strip__wd', text: fmt.stripDay.format(parse(d)) });
        b.createSpan({ cls: 'ico-day-strip__n', text: String(parse(d).getDate()) });
        b.addEventListener('click', (ev) => { ev.preventDefault(); if (d !== day) void this.open(d, ev); });
      }
      nav('chevron-right', 'The week after', plus(day, 7));
      // Today, and beside it a month to pick any day from: a quiet split control, a ghost
      // Today and a chevron (0.25.0). A click does not take the focus, so no ring is left on it; the keyboard still has one.
      const group = strip.createDiv({ cls: 'ico-day-strip__group' });
      const t = group.createEl('button', { cls: 'ik-btn ik-btn--sm ik-btn--ghost ico-day-strip__today', text: 'Today', attr: { type: 'button', 'aria-label': 'Open today' } });
      t.toggleClass('is-here', day === today);
      t.addEventListener('click', (ev) => { ev.preventDefault(); if (day !== today) void this.open(today, ev); });
      const pick = group.createEl('button', { cls: 'ik-icon-btn ico-day-strip__pick', attr: { type: 'button', 'aria-label': 'Pick a day', 'aria-haspopup': 'dialog', 'aria-expanded': 'false' } });
      setIcon(pick, 'chevron-down');
      pick.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); this.toggleMonth(group, day); });
      for (const b of [t, pick]) b.addEventListener('pointerdown', (ev) => ev.preventDefault());
      head.createDiv({ cls: 'ico-day-head__weekday', text: words.weekday });
      if (title?.parentElement) title.parentElement.insertBefore(head, title);
      else sizer.prepend(head);
    }
    return words.title;
  }

  /** A month to pick a day from, under the Today button: Monday first, a dot where a day has writing, today in blue, the
   *  open day filled; ‹ › change the month. A click opens the day; Esc or a click outside closes it. */
  private toggleMonth(host: HTMLElement, day: string) {
    const open = host.querySelector('.ico-day-cal');
    const pick = host.querySelector<HTMLElement>('.ico-day-strip__pick');
    if (open) { open.remove(); pick?.setAttr('aria-expanded', 'false'); return; }
    pick?.setAttr('aria-expanded', 'true');
    const cal = host.createDiv({ cls: 'ik-float ico-day-cal', attr: { role: 'dialog', 'aria-label': 'Pick a day' } });
    const shown = parse(day);
    let year = shown.getFullYear(), month = shown.getMonth();
    const monthName = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' });
    const close = () => { cal.remove(); pick?.setAttr('aria-expanded', 'false'); document.removeEventListener('mousedown', outside, true); document.removeEventListener('keydown', esc, true); };
    const outside = (ev: MouseEvent) => { if (!host.contains(ev.target as Node)) close(); };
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

  /** Backlinks as cards: watches every backlinks list (in a note and in the side pane) and dresses what Obsidian draws.
   *  A source that is a daily note is titled with its day; each block's links read as they would in the note. */
  watchBacklinks() {
    const { app } = this.plugin;
    const dress = debounce(() => this.dressBacklinks(), 60, true);
    const mo = new MutationObserver((records) => {
      if (records.some((r) => (r.target as HTMLElement).closest?.('.backlink-pane, .embedded-backlinks'))) dress();
    });
    mo.observe(app.workspace.containerEl, { childList: true, subtree: true });
    this.plugin.register(() => mo.disconnect());
    this.plugin.registerEvent(app.workspace.on('layout-change', dress));
    this.plugin.register(() => {
      document.querySelectorAll('[data-ico-bl]').forEach((el) => el.removeAttribute('data-ico-bl'));
      document.querySelectorAll('.ico-bl-title').forEach((el) => { el.removeClass('ico-bl-title', 'is-day'); el.removeAttribute('data-ico-title'); });
    });
    dress();
  }

  private dressBacklinks() {
    const { app } = this.plugin;
    for (const pane of Array.from(document.querySelectorAll<HTMLElement>('.backlink-pane, .embedded-backlinks'))) {
      for (const inner of Array.from(pane.querySelectorAll<HTMLElement>('.search-result-file-title .tree-item-inner'))) {
        const name = inner.textContent ?? '';
        if (inner.getAttribute('data-ico-bl') === name) continue;
        inner.setAttribute('data-ico-bl', name);
        inner.addClass('ico-bl-title');
        inner.querySelector('.ico-bl-icon')?.remove();
        const icon = createSpan({ cls: 'ico-bl-icon', attr: { 'aria-hidden': 'true' } });
        if (isDayName(name)) {
          inner.addClass('is-day');
          inner.setAttr('data-ico-title', dayWords(name).short);
          setIcon(icon, 'calendar');
        } else {
          inner.removeClass('is-day');
          inner.removeAttribute('data-ico-title');
          const f = app.metadataCache.getFirstLinkpathDest(name, '');
          const t = f ? this.plugin.store.typeOf(f) : null;
          setIcon(icon, this.plugin.store.icon(t));
          if (t) { icon.setAttr('data-ico-type', t); icon.setCssProps(typeVars(this.plugin.store, t)); }
        }
        inner.prepend(icon);
      }
      for (const match of Array.from(pane.querySelectorAll<HTMLElement>('.search-result-file-match'))) {
        const sig = match.textContent ?? '';
        if (match.getAttribute('data-ico-bl') === String(sig.length) + sig.slice(0, 40)) continue;
        this.dressMatch(match);
        match.setAttribute('data-ico-bl', String((match.textContent ?? '').length) + (match.textContent ?? '').slice(0, 40));
      }
    }
  }

  /** One block of a backlink: each [[link]] in its text reads as it does in the note, a day as its pill. */
  private dressMatch(match: HTMLElement) {
    const spans = Array.from(match.querySelectorAll<HTMLElement>(':scope > span'));
    for (const span of spans) {
      const text = span.textContent ?? '';
      if (!/\[\[|\*\*|`/.test(text)) continue;
      const frag = document.createDocumentFragment();
      // plain text, with **bold** and `code` as they read in the note
      const plain = (s: string) => {
        for (const part of s.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/)) {
          if (!part) continue;
          if (/^\*\*[^*]+\*\*$/.test(part)) frag.append(createEl('strong', { text: part.slice(2, -2) }));
          else if (/^`[^`]+`$/.test(part)) frag.append(createEl('code', { text: part.slice(1, -1) }));
          else frag.append(part.replace(/\*\*/g, ''));
        }
      };
      let at = 0;
      LINK.lastIndex = 0;
      let m: RegExpExecArray | null;
      while ((m = LINK.exec(text))) {
        if (m.index > at) plain(text.slice(at, m.index));
        const target = m[1]?.trim() ?? '';
        const day = linkDay(target);
        if (day) frag.append(this.pill(day, m[2] ?? undefined));
        else {
          // a link reads as in the note: its shown text, in its type's colour
          const link = createSpan({ cls: 'ico-bl-link', text: m[2] ?? target.split('/').pop() ?? target });
          const f = this.plugin.app.metadataCache.getFirstLinkpathDest(target, '');
          const t = f ? this.plugin.store.typeOf(f) : null;
          if (t) { link.setAttr('data-ico-type', t); link.setCssProps(typeVars(this.plugin.store, t)); }
          if (!f) link.addClass('is-unresolved');
          frag.append(link);
        }
        at = m.index + m[0].length;
      }
      plain(text.slice(at));
      span.empty();
      span.append(frag);
    }
  }
}
