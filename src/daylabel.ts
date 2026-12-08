/* One way to write a day (INKLINERL notes audit, decision 5, 5 Dec 2026): "Fri 4 Dec", the year only when it is
 * not this year ("Thu 4 Dec 2025"). ISO dates stay in file names only. A task's day reads as a word when it is near:
 * "Today", "Tomorrow", "Yesterday", else the same "Fri 11 Dec". Pure: no Obsidian, so the tests run it as it is. */

const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "2026-12-04" (also "2026-12-04T09:30" or a Date) as a local date, or null. */
export function toDate(day: string | Date | null | undefined): Date | null {
  if (day instanceof Date) return isNaN(day.getTime()) ? null : new Date(day.getFullYear(), day.getMonth(), day.getDate());
  const m = typeof day === 'string' ? /^(\d{4})-(\d{2})-(\d{2})/.exec(day.trim()) : null;
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return d.getMonth() === Number(m[2]) - 1 ? d : null;
}

/** "Fri 4 Dec"; "Thu 4 Dec 2025" when the day is not in this year. "" when it is no day. */
export function dayLabel(day: string | Date | null | undefined, today: Date = new Date()): string {
  const d = toDate(day);
  if (!d) return '';
  const base = `${WD[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]}`;
  return d.getFullYear() === today.getFullYear() ? base : `${base} ${d.getFullYear()}`;
}

/** Days from `today` to `day` (negative before). */
export function daysFrom(day: string | Date, today: Date = new Date()): number | null {
  const d = toDate(day);
  if (!d) return null;
  const t = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((d.getTime() - t.getTime()) / 864e5);
}

/** A task's day: "Today", "Tomorrow", "Yesterday", else "Fri 11 Dec". "" when it is no day. */
export function relDay(day: string | Date | null | undefined, today: Date = new Date()): string {
  if (!day) return '';
  const n = daysFrom(day, today);
  if (n === null) return '';
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  if (n === -1) return 'Yesterday';
  return dayLabel(day, today);
}

/** Is a task's day past (before today) while it is not done? Its day word then reads in the danger red (1.18.0; caution text in 1.17.0,
 *  ICOR-75): "Yesterday" for a task planned yesterday and still open. False for no day, today, a later day, or done. */
export function isLate(day: string | Date | null | undefined, done = false, today: Date = new Date()): boolean {
  if (done || !day) return false;
  const n = daysFrom(day, today);
  return n !== null && n < 0;
}

const WD_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MON_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** A daily note's title on one line (1.17.0, ICOR-75, "Calm notes"): "Friday, 4 December 2026", the weekday and the
 *  date as one heading instead of a weekday line over a headline. Always with the year: a title names its day fully.
 *  "" when it is no day. */
export function dayTitle(day: string | Date | null | undefined): string {
  const d = toDate(day);
  if (!d) return '';
  return `${WD_LONG[d.getDay()]}, ${d.getDate()} ${MON_LONG[d.getMonth()]} ${d.getFullYear()}`;
}
