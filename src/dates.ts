/* Days in words: what you type after @ ("yesterday", "next thursday", "in 3 days", "3.12.", "gestern") as the days it can
 * mean, each a link to that day's daily note. Pure: no Obsidian, so the tests run it as it is.
 *
 * Weeks start on Monday. Where a phrase has two readings, both are offered, the likelier one first:
 *   thursday       the coming Thursday (today if it is Thursday), then the last one
 *   next thursday  Thursday of next week, then the coming one when that is a different day
 *   this thursday  Thursday of this week
 *   last thursday  the most recent Thursday before today
 *   next week      Monday of next week (last week, this week alike)
 * English and German. A word may be cut short once it is three letters long ("yest", "thu", "donn"). */

export interface DayChoice { day: string; hint: string }

const pad = (n: number) => String(n).padStart(2, '0');
const key = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const plus = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const between = (a: Date, b: Date) => Math.round((midnight(b).getTime() - midnight(a).getTime()) / 86400000);
/** 0 Monday … 6 Sunday */
const dow = (d: Date) => (d.getDay() + 6) % 7;

const WEEKDAYS: string[][] = [
  ['monday', 'mon', 'montag'],
  ['tuesday', 'tue', 'tues', 'dienstag'],
  ['wednesday', 'wed', 'mittwoch'],
  ['thursday', 'thu', 'thur', 'thurs', 'donnerstag'],
  ['friday', 'fri', 'freitag'],
  ['saturday', 'sat', 'samstag', 'sonnabend'],
  ['sunday', 'sun', 'sonntag'],
];
const WEEKDAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const MONTHS: string[][] = [
  ['january', 'januar', 'jänner'], ['february', 'februar'], ['march', 'märz', 'maerz'], ['april'], ['may', 'mai'], ['june', 'juni'],
  ['july', 'juli'], ['august'], ['september'], ['october', 'oktober'], ['november'], ['december', 'dezember'],
];
const NUMBERS: Record<string, number> = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  ein: 1, eine: 1, einem: 1, einer: 1, einen: 1, zwei: 2, drei: 3, vier: 4, fünf: 5, sechs: 6, sieben: 7, acht: 8, neun: 9, zehn: 10,
};

/** The word a typed word starts (three letters at least, or the word itself); -1 when none. Short forms count whole. */
function lookup(table: string[][], word: string): number {
  if (!word) return -1;
  for (let i = 0; i < table.length; i++) if (table[i]!.includes(word)) return i;
  if (word.length < 3) return -1;
  const hits = table.map((names, i) => (names.some((n) => n.length > 3 && n.startsWith(word)) ? i : -1)).filter((i) => i >= 0);
  return hits.length === 1 ? hits[0]! : -1;
}
/** One of `words` that `typed` is, or starts once three letters long. */
const isWord = (typed: string | undefined, ...words: string[]) => !!typed && words.some((w) => w === typed || (typed.length >= 3 && w.startsWith(typed)));

const NEXT = ['next', 'nächste', 'nächsten', 'nächster', 'nächstes', 'kommende', 'kommenden', 'kommender', 'naechste', 'naechsten'];
const LAST = ['last', 'previous', 'letzte', 'letzten', 'letzter', 'letztes', 'vergangene', 'vergangenen', 'vorige', 'vorigen'];
const THIS = ['this', 'diese', 'diesen', 'dieser', 'dieses'];
const WEEK = ['week', 'woche'];
const DAYS = ['day', 'days', 'tag', 'tage', 'tagen'];
const WEEKS = ['week', 'weeks', 'woche', 'wochen'];
const MONTHS_UNIT = ['month', 'months', 'monat', 'monate', 'monaten'];

/** How a day reads beside its date in the list: its weekday and how far it is from today. */
export function dayHint(day: Date, today: Date): string {
  const n = between(today, day);
  const rel = n === 0 ? 'today' : n === 1 ? 'tomorrow' : n === -1 ? 'yesterday' : n > 0 ? `in ${n} days` : `${-n} days ago`;
  return `${WEEKDAY_NAMES[dow(day)]}, ${rel}`;
}

function amount(word: string | undefined): number | null {
  if (!word) return null;
  if (/^\d{1,3}$/.test(word)) return Number(word);
  return NUMBERS[word] ?? null;
}

/** A calendar date written out: 2026-12-03, 3.12., 3.12.2026, 03/12/26, dec 3, 3 dec, 3. dezember 2026, december 3 2026. */
function written(q: string, today: Date): Date | null {
  const make = (y: number, m: number, d: number) => {
    const t = new Date(y, m - 1, d);
    return t.getFullYear() === y && t.getMonth() === m - 1 && t.getDate() === d ? t : null;
  };
  const year = (y: string | undefined) => (!y ? today.getFullYear() : y.length === 2 ? 2000 + Number(y) : Number(y));
  let m = q.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return make(Number(m[1]), Number(m[2]), Number(m[3]));
  m = q.match(/^(\d{1,2})[./](\d{1,2})[./]?(\d{2}|\d{4})?$/);
  if (m) return make(year(m[3]), Number(m[2]), Number(m[1]));
  m = q.match(/^(\d{1,2})\.?\s+([\p{L}]+)\.?(?:\s+(\d{4}))?$/u);
  if (m) { const mo = lookup(MONTHS, m[2]!); return mo < 0 ? null : make(year(m[3]), mo + 1, Number(m[1])); }
  m = q.match(/^([\p{L}]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?(?:\s+(\d{4}))?$/u);
  if (m) { const mo = lookup(MONTHS, m[1]!); return mo < 0 ? null : make(year(m[3]), mo + 1, Number(m[2])); }
  return null;
}

/** The days a typed phrase can mean, likelier first, at most three; [] when it is not a day. */
export function dayChoices(query: string, today: Date = new Date()): DayChoice[] {
  const q = query.toLowerCase().replace(/[,!?]+$/u, '').replace(/\s+/g, ' ').trim();
  if (!q) return [];
  const t0 = midnight(today);
  const out: Date[] = [];
  const add = (...ds: (Date | null)[]) => { for (const d of ds) if (d && !out.some((o) => key(o) === key(d))) out.push(d); };
  const w = q.split(' ');
  const monday = plus(t0, -dow(t0));

  // single words: today, tomorrow, yesterday and their German forms, the days around them
  if (w.length === 1) {
    const x = w[0]!;
    if (isWord(x, 'today', 'heute')) add(t0);
    if (isWord(x, 'tomorrow', 'morgen')) add(plus(t0, 1));
    if (isWord(x, 'yesterday', 'gestern')) add(plus(t0, -1));
    if (isWord(x, 'übermorgen', 'uebermorgen')) add(plus(t0, 2));
    if (isWord(x, 'vorgestern')) add(plus(t0, -2));
    const wd = lookup(WEEKDAYS, x);
    if (wd >= 0) {
      const ahead = (wd - dow(t0) + 7) % 7;
      add(plus(t0, ahead), plus(t0, ahead === 0 ? -7 : ahead - 7));
    }
  }
  // the day after tomorrow, the day before yesterday
  if (/^(the )?day after tomorrow$/.test(q)) add(plus(t0, 2));
  if (/^(the )?day before yesterday$/.test(q)) add(plus(t0, -2));

  // next / last / this + weekday or week
  if (w.length === 2) {
    const [a, b] = [w[0]!, w[1]!];
    const wd = lookup(WEEKDAYS, b);
    const week = isWord(b, ...WEEK);
    if (NEXT.includes(a) || isWord(a, 'next')) {
      if (wd >= 0) { const coming = (wd - dow(t0) + 7) % 7 || 7; add(plus(monday, 7 + wd), plus(t0, coming)); }
      else if (week) add(plus(monday, 7));
    }
    if (LAST.includes(a) || isWord(a, 'last')) {
      if (wd >= 0) add(plus(t0, -(((dow(t0) - wd + 7) % 7) || 7)));
      else if (week) add(plus(monday, -7));
    }
    if (THIS.includes(a)) {
      if (wd >= 0) add(plus(monday, wd));
      else if (week) add(monday);
    }
  }

  // in N days / weeks / months, N days ago, vor N Tagen
  let m = q.match(/^in (\S+) (\S+)$/);
  if (m) {
    const n = amount(m[1]);
    if (n !== null) {
      if (isWord(m[2], ...DAYS)) add(plus(t0, n));
      else if (isWord(m[2], ...WEEKS)) add(plus(t0, 7 * n));
      else if (isWord(m[2], ...MONTHS_UNIT)) add(new Date(t0.getFullYear(), t0.getMonth() + n, t0.getDate()));
    }
  }
  m = q.match(/^(\S+) (\S+) ago$/) ?? q.match(/^vor (\S+) (\S+)$/);
  if (m) {
    const n = amount(m[1]);
    if (n !== null) {
      if (isWord(m[2], ...DAYS)) add(plus(t0, -n));
      else if (isWord(m[2], ...WEEKS)) add(plus(t0, -7 * n));
      else if (isWord(m[2], ...MONTHS_UNIT)) add(new Date(t0.getFullYear(), t0.getMonth() - n, t0.getDate()));
    }
  }
  if (/^(a|one) week ago$|^vor einer woche$/.test(q)) add(plus(t0, -7));

  add(written(q, t0));
  return out.slice(0, 3).map((d) => ({ day: key(d), hint: dayHint(d, t0) }));
}

/** May an @ that is followed by this text still be a day being typed? Spaces and dots are allowed only here, so an @ in
 *  running prose ("@in the end") closes the menu again as soon as it cannot be a day. */
export function couldBeDay(query: string): boolean {
  const q = query.toLowerCase();
  if (!/[ ./]/.test(q)) return false;
  const first = q.split(/[ ./]/)[0] ?? '';
  if (/^\d{1,4}$/.test(first)) return true;
  const starts = ['next', 'last', 'this', 'in', 'the', 'day', 'previous', 'vor', ...NEXT, ...LAST, ...THIS,
    ...MONTHS.flat(), ...Object.keys(NUMBERS)];
  return starts.some((s) => s === first || (first.length >= 3 && s.startsWith(first)));
}
