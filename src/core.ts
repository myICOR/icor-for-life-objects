import { couldBeDay } from './dates';
/* The schema and the text rules, without Obsidian, so the tests run them in plain Node. */

export interface LinkSpec { to: string; many: boolean }
export interface TypeSpec {
  label: string;
  description: string;
  folder: string | null;
  template: string | null;
  icon: string | null;
  owner: 'you' | 'plugin';
  required: string[];
  fields: string[];
  values: Record<string, string[]>;
  links: Record<string, LinkSpec>;
  path?: string;
  sections?: string[];
  /** a colour for links to this type; types someone adds get one from NEW_TYPE_COLOURS */
  color?: string;
  /** optional fields the New object form asks for (the fields someone gave a type they added) */
  ask?: string[];
  /** a kind of another type (a restaurant is a kind of company): it has that type's fields and links too, and counts as
   *  one wherever that type is asked for (a person's companies, @company/…) */
  extends?: string;
}
export interface Schema {
  schema: number;
  common: string[];
  /** the numbered folders, folder → what it holds (`rooms` in a schema from before the ICOR stages) */
  folders?: Record<string, string>;
  rooms?: Record<string, string>;
  /** the ICOR stages and their folders (Input, Control, Output; Refine has none) */
  stages?: Record<string, { label: string; color?: string; folders: string[]; about?: string }>;
  my_life: string[];
  worlds?: { inner: string; outer: string };
  /** which file goes in which folder of the files folder, by extension: folder → its extensions (2026-11-30) */
  files?: Record<string, { what?: string; extensions?: string[] } | string>;
  types: Record<string, TypeSpec>;
}

/** Types a person makes by hand, in the order a menu shows them: My Life first, then the rest. */
export function creatableTypes(s: Schema): string[] {
  const mine = Object.entries(s.types).filter(([t, v]) => v.owner === 'you' && v.folder && !['scratchpad', 'capture'].includes(t)).map(([t]) => t);
  const order = ['journal', ...s.my_life, 'person', 'company', 'note', 'document', 'source'];
  return [...order.filter((t) => mine.includes(t)), ...mine.filter((t) => !order.includes(t)).sort()];
}

/** The types a link field may point to, for a note of `type`. */
export const linkSpec = (s: Schema, type: string, field: string): LinkSpec | null => s.types[type]?.links[field] ?? null;

/** Notes, documents (and, gently, sources) should connect to the map: at least one of these. */
export const CONNECT_FIELDS = ['projects', 'key_elements', 'topics'];
export const mustConnect = (type: string) => type === 'note' || type === 'document';

const pad = (n: number) => String(n).padStart(2, '0');
export const dayKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const isDayName = (name: string) => /^\d{4}-\d{2}-\d{2}$/.test(name);

/** The daily note's path in the scratchpad's YYYY/MM nesting. */
export const dailyPath = (folder: string, d: Date) => `${folder}/${d.getFullYear()}/${pad(d.getMonth() + 1)}/${dayKey(d)}.md`;

/** A note name Obsidian can carry: no [ ] # ^ | \ / : * ? " < >, no leading or trailing dots or spaces. */
export function safeName(title: string): string {
  return title.replace(/[[\]#^|\\/:*?"<>]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^[.\s]+|[.\s]+$/g, '');
}

/** A journal slug: lower case, hyphenated, at most six words. */
export function slugify(title: string): string {
  return title.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
    .split(/\s+/).filter(Boolean).slice(0, 6).join('-');
}

/** Template text with the core Templates placeholders filled. */
export function fillTemplate(text: string, o: { date: string; title: string; time?: string }): string {
  return text.replace(/\{\{date\}\}/g, o.date).replace(/\{\{title\}\}/g, o.title).replace(/\{\{time\}\}/g, o.time ?? '');
}

/** Drops frontmatter lines a template marks `# <other kind> only` (note.md carries every note_type's fields). */
export function pruneForKind(text: string, kind: string | null): string {
  if (!text.startsWith('---')) return text;
  const end = text.indexOf('\n---', 3);
  if (end < 0) return text;
  const head = text.slice(0, end).split('\n').filter((line) => {
    const m = line.match(/#\s*([a-z][a-z ,/]*?)\s+only\b/);
    if (!m || !m[1]) return true;
    const kinds = m[1].split(/[\s,/]+/).filter(Boolean);
    return !!kind && kinds.includes(kind);
  }).map((line) => line.replace(/\s+#.*$/, (c) => (/\bonly\b/.test(c) ? '' : c)));
  return head.join('\n') + text.slice(end);
}

/** A minimal note for a type without a template: its required and link fields, empty. */
export function bareNote(s: Schema, type: string, date: string, _title?: string): string {   // the name is the file name, not a heading
  const spec = s.types[type];
  const lines = ['---', `type: ${type}`];
  for (const f of spec?.fields ?? []) {
    if (f === 'type' || f === 'tags') continue;
    if (f === 'created') { lines.push(`created: ${date}`); continue; }
    lines.push(spec?.links[f]?.many ? `${f}: []` : `${f}: `);
  }
  // no `# Title` and no blank first line: Obsidian shows the file name as the title
  lines.push('tags: []', '---', '');
  return lines.join('\n');
}

/** The user's words go under "## Original Text" (GL-1003). */
export function withOriginal(text: string, words: string): string {
  const i = text.indexOf('## Original Text');
  const head = text.trimEnd();
  if (i < 0) return `${head}${/(^|\n)---$/.test(head) ? '\n' : '\n\n'}## Original Text\n\n${words}\n`;
  const after = text.indexOf('\n', i) + 1;
  return `${text.slice(0, after)}\n${words}\n${text.slice(after).replace(/^\n+/, '\n')}`;
}

/** A line as a title: no list marker, task box, heading hashes or trailing links. */
export function lineTitle(line: string): string {
  return line.replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, '').replace(/^#+\s+/, '').replace(/\s*→\s*\[\[[^\]]+\]\]\s*$/, '')
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2').replace(/\[\[([^\]]+)\]\]/g, '$1').replace(/[*_~`=]/g, '').trim();
}

export interface DayLine { line: number; text: string; linked: string[] }
/** The writing of a daily note, line by line: no frontmatter, no blank lines, no headings. */
export function dayLines(md: string): DayLine[] {
  const lines = md.split('\n');
  let i = 0;
  if (lines[0] === '---') { i = lines.indexOf('---', 1) + 1; if (i <= 0) i = 0; }
  const out: DayLine[] = [];
  for (; i < lines.length; i++) {
    const raw = lines[i] ?? '';
    if (!raw.trim() || /^#{1,6}\s/.test(raw) || /^```/.test(raw)) continue;
    const linked = [...raw.matchAll(/\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g)].map((m) => (m[1] ?? '').trim());
    out.push({ line: i, text: raw, linked });
  }
  return out;
}

/** The value a link field takes: "[[Name]]" for one, appended to a list for many. */
export function addLink(current: unknown, name: string, many: boolean): unknown {
  const link = `[[${name}]]`;
  if (!many) return link;
  const raw: unknown[] = Array.isArray(current) ? (current as unknown[]) : current ? [current] : [];
  const list = raw.filter((x): x is string => typeof x === 'string' && x.trim() !== '');
  return list.some((x) => x.replace(/\|.*\]\]$/, ']]') === link) ? list : [...list, link];
}

/** "[[People/Anna|Anna]]" → "People/Anna"; "Anna" → "Anna". */
export function linkTarget(v: unknown): string | null {
  if (typeof v !== 'string' || !v.trim()) return null;
  const m = v.trim().match(/^\[\[([^\]|#]+)/);
  return (m?.[1] ?? v).trim();
}
export const linkTargets = (v: unknown): string[] => (Array.isArray(v) ? v : v == null ? [] : [v]).map(linkTarget).filter((x): x is string => !!x);

/** What a person calls one of a type: "journal entry", "Key Element", "project". */
export function noun(type: string, label: string): string {
  if (type === 'journal') return 'journal entry';
  if (type === 'key-element') return 'Key Element';
  return label.toLowerCase();
}

/** A field as people say it: linked_people → "People", key_element → "Key Element", journal_type → "Type". */
const FIELD_LABELS: Record<string, string> = {
  linked_people: 'People', linked_topics: 'Topics', linked_projects: 'Projects', key_element: 'Key Element',
  key_elements: 'Key Elements', journal_type: 'Type', note_type: 'Note type', source_type: 'Source type', doc_type: 'Document type',
  source_url: 'Link', ai_summary: 'AI summary', related_topics: 'Related topics', planner_habit: 'Planner habit', idea_status: 'Status',
};
export function fieldLabel(field: string): string {
  const known = FIELD_LABELS[field];
  if (known) return known;
  const n = field.replace(/_/g, ' ');
  return n.charAt(0).toUpperCase() + n.slice(1);
}

/* ─── @ mentions: create and link objects while you write ─────────────────────────────────────────────── */

export interface MentionTrigger { start: number; query: string }
/** "…in the call at @organization/my" → { start: index of @, query: "organization/my" }. An @ counts at the start of a
 *  line or after a space or bracket (never inside an e-mail address). Before a slash the query is one word; after it,
 *  a name may have spaces. */
export function mentionTrigger(before: string): MentionTrigger | null {
  // a day in words may have spaces and dots in it ("@next thursday", "@3.12."): only while it can still be a day
  const day = before.match(/(?:^|[\s([{"'])@([\p{L}\p{N}][\p{L}\p{N} ./-]{0,30})$/u);
  const m = day && couldBeDay(day[1] ?? '') ? day : before.match(/(?:^|[\s([{"'])@([\p{L}\p{N}_-]*(?:\/[^@[\]|#^\n]*)?)$/u);
  if (!m || m.index === undefined) return null;
  const at = before.length - (m[1]?.length ?? 0) - 1;
  return { start: at, query: m[1] ?? '' };
}

export interface MentionQuery { typeKey: string | null; q: string }
export function parseMention(query: string): MentionQuery {
  const i = query.indexOf('/');
  return i < 0 ? { typeKey: null, q: query } : { typeKey: query.slice(0, i).toLowerCase(), q: query.slice(i + 1).trimStart() };
}

export interface TypeAlias { type: string; preset?: Record<string, string>; label: string }
/** Every word that names a type: its id, label, noun and plural, plus everyday words (org → company, book → a source of
 *  kind book). Journal entries are not mentioned: they are written, not referred to. */
export function typeAliases(s: Schema): Map<string, TypeAlias> {
  const out = new Map<string, TypeAlias>();
  const put = (key: string, a: TypeAlias) => { const k = key.toLowerCase().replace(/\s+/g, '-'); if (k && !out.has(k)) out.set(k, a); };
  for (const t of creatableTypes(s)) {
    if (t === 'journal') continue;
    const spec = s.types[t];
    if (!spec) continue;
    const label = noun(t, spec.label);
    const a = { type: t, label };
    put(t, a); put(spec.label, a); put(label, a); put(label + 's', a); put(t.replace(/-/g, ''), a);
  }
  if (s.types.company) { const a = { type: 'company', label: 'company' }; put('organization', a); put('organisation', a); put('org', a); }
  if (s.types.person) put('people', { type: 'person', label: 'person' });
  if (s.types['key-element']) put('ke', { type: 'key-element', label: 'Key Element' });
  for (const kind of s.types.source?.values.source_type ?? []) {
    if (kind !== 'other') put(kind, { type: 'source', preset: { source_type: kind }, label: kind });
  }
  return out;
}

/* ─── new types, defined while you write ───────────────────────────────────────────────────────────────── */

/** "Tool" → "tools"-style folder names: Tool → Tools, Category → Categories, Box → Boxes. */
export function plural(word: string): string {
  const w = word.trim();
  if (!w) return w;
  if (/[^aeiou]y$/i.test(w)) return w.slice(0, -1) + (w.endsWith('Y') ? 'IES' : 'ies');
  if (/(s|x|z|ch|sh)$/i.test(w)) return w + 'es';
  return w + 's';
}

/** "Tools" → "Tool": a type is named for one of them. Leaves words like "Class" or "News" alone. */
export function singular(word: string): string {
  const w = word.trim();
  if (/[^aeiou]ies$/i.test(w)) return w.slice(0, -3) + 'y';
  if (/(ch|sh|x|z|ss)es$/i.test(w)) return w.slice(0, -2);
  if (/[^su]s$/i.test(w) && !/news$/i.test(w) && w.length > 3) return w.slice(0, -1);
  return w;
}

/** A type's id from its name: "Reading list" → "reading-list". */
export const typeIdOf = (name: string) => name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** A field name from what someone typed: "Price (EUR)" → "price_eur". */
export const fieldIdOf = (name: string) => name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

/** INKLINE's place lights (INKLINE 2.0: one light per place). A type wears its stage's light, so the icon carries the
 *  type and the colour says where it lives; a person can still pick another light, or a colour of their own. */
export const PLACES = { input: '#5271FC', control: '#52F49A', output: '#FD63FF', refine: '#F8A73E', teams: '#8863F3', gold: '#E6C77E', aynic: '#1FC2B2' } as const;
export type Place = keyof typeof PLACES;

/** The ICOR stage a folder belongs to, from the schema's stages: "05 Contacts/People" → control. */
export function stageOfFolder(s: Schema, folder: string | null | undefined): string | null {
  if (!folder) return null;
  for (const [k, st] of Object.entries(s.stages ?? {})) if (st.folders.some((f) => folder === f || folder.startsWith(`${f}/`))) return k;
  return null;
}

/** A type's light: one of INKLINE's places (its own colour when that is one, else its stage's), or a colour of the
 *  person's own; neither when the type lives outside the stages. */
export function typeLight(s: Schema, type: string): { place: Place | null; hex: string | null } {
  const spec = s.types[type];
  const own = spec?.color?.trim();
  const isPlace = (k: string): k is Place => k in PLACES;
  if (own && /^#[0-9a-f]{3,8}$/i.test(own)) {
    const lit = (Object.keys(PLACES) as Place[]).find((k) => PLACES[k].toLowerCase() === own.toLowerCase())
      ?? Object.entries(s.stages ?? {}).find(([k, st]) => isPlace(k) && st.color?.toLowerCase() === own.toLowerCase())?.[0];
    return lit && isPlace(lit) ? { place: lit, hex: null } : { place: null, hex: own };
  }
  const folder = spec?.folder ?? (spec?.extends ? s.types[spec.extends]?.folder : undefined);
  const st = stageOfFolder(s, folder);
  return { place: st && isPlace(st) ? st : null, hex: null };
}

/** The hex a type shows now: its own, else its stage's light (for the colour picker). */
export function typeHex(s: Schema, type: string): string | null {
  const l = typeLight(s, type);
  return l.hex ?? (l.place ? PLACES[l.place] : null);
}

export interface NewTypeInput { name: string; folderName: string; world: 'inner' | 'outer'; icon: string; fields: string[]; connect: boolean; kindOf?: string }

/** Is `type` the type `target`, or a kind of it (through any number of steps)? */
export function isA(s: Schema, type: string | null | undefined, target: string): boolean {
  for (let t = type ?? undefined, i = 0; t && i < 10; t = s.types[t]?.extends, i++) if (t === target) return true;
  return false;
}

/** The types that carry a Goal in the ICOR method: Projects and Habits ("there is no third shape"), and kinds of them. */
export const CARRIER_TYPES = ['project', 'habit'] as const;

/** The fields of a type, its own and those it has as a kind of another, that link to a Goal (`goal`, `goals`). */
export function goalFields(s: Schema, type: string): string[] {
  const out = new Set<string>();
  for (let t: string | undefined = type, i = 0; t && i < 10; t = s.types[t]?.extends, i++) {
    for (const [f, l] of Object.entries(s.types[t]?.links ?? {})) if (isA(s, l.to, 'goal')) out.add(f);
  }
  return [...out];
}

/** Does a note carry a Goal: one of its goal fields holds a link that `isGoal` says is that Goal. */
export function carriesGoal(fm: Record<string, unknown> | undefined, fields: string[], isGoal: (target: string) => boolean): boolean {
  if (!fm) return false;
  return fields.some((f) => {
    const v = fm[f];
    return (Array.isArray(v) ? (v as unknown[]) : [v]).some((x) => { const t = linkTarget(x); return !!t && isGoal(t); });
  });
}

/** A project or habit that is over (done, dropped, abandoned) still shows, quieter. */
export const isOver = (status: unknown) => typeof status === 'string' && ['done', 'dropped', 'abandoned', 'archived'].includes(status.trim().toLowerCase());

/** One check-in of a habit, as the Planner logs it: Y done, N not done, _ pending. */
export interface CheckIn { day: string; mark: 'Y' | 'N' | '_'; note: string }

/** The check-ins in a habit's log note (ICOR Planner 0.21.0: a table under `<!-- habit-log: schema=streak -->`,
 *  Date | Y/N | Note, newest on top). Rows that are not a day and a mark are skipped; the order is kept. */
export function habitCheckIns(text: string): CheckIn[] {
  const at = text.indexOf('<!-- habit-log');
  if (at < 0) return [];
  const out: CheckIn[] = [];
  for (const line of text.slice(at).split('\n').slice(1)) {
    const m = /^\|\s*(\d{4}-\d{2}-\d{2})\s*\|\s*([YN_])\s*\|(.*)\|\s*$/i.exec(line.trim());
    if (m && m[1] && m[2]) out.push({ day: m[1], mark: m[2].toUpperCase() as CheckIn['mark'], note: (m[3] ?? '').trim() });
    else if (out.length && !line.trim().startsWith('|')) break;
  }
  return out;
}

const DAY_WORDS: Record<string, string> = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };

/** How a habit stands, against its rhythm (the Planner logs the days done, so a missing day is a missed one): the
 *  times in a row it was done when it was due, counted back from `today` (today still open does not break it), and the
 *  last day it was done. Daily, weekdays and weekly on set days count due days; weekly without days counts weeks with
 *  a check-in, monthly months. No rhythm: no streak. */
export function habitStreak(rows: CheckIn[], fm: Record<string, unknown> | undefined, today: string): { streak: number; unit: 'day' | 'time' | 'week' | 'month' | null; last: string | null } {
  const done = new Set(rows.filter((r) => r.mark === 'Y').map((r) => r.day));
  const last = [...done].sort().pop() ?? null;
  const cadence = typeof fm?.cadence === 'string' ? fm.cadence.trim().toLowerCase() : '';
  const rawDays = fm?.cadence_days;
  const days = (Array.isArray(rawDays) ? rawDays : rawDays == null ? [] : [rawDays]).map((d) => Object.keys(DAY_WORDS).indexOf(String(d).trim().toLowerCase().slice(0, 3))).filter((i) => i >= 0);
  const start = typeof fm?.started_on === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(fm.started_on) ? fm.started_on : '0000-00-00';
  const ymd = (d: Date) => d.toISOString().slice(0, 10);
  const at = (day: string) => { const [y, m, dd] = day.split('-').map(Number); return new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, dd ?? 1)); };
  const monIdx = (d: Date) => (d.getUTCDay() + 6) % 7;   // Monday 0 … Sunday 6
  let streak = 0;
  if (cadence === 'daily' || cadence === 'weekdays' || (cadence === 'weekly' && days.length)) {
    const due = (d: Date) => cadence === 'daily' || (cadence === 'weekdays' ? monIdx(d) < 5 : days.includes(monIdx(d)));
    for (let d = at(today), i = 0; i < 1500 && ymd(d) >= start; d.setUTCDate(d.getUTCDate() - 1), i++) {
      if (!due(d)) continue;
      if (done.has(ymd(d))) streak++;
      else if (ymd(d) !== today) break;
    }
    return { streak, unit: cadence === 'daily' ? 'day' : 'time', last };
  }
  if (cadence === 'weekly' || cadence === 'monthly') {
    // a period counts when any day in it was done; the one we are in may still be open
    const key = (day: string) => {
      if (cadence === 'monthly') return day.slice(0, 7);
      const d = at(day); d.setUTCDate(d.getUTCDate() - monIdx(d)); return ymd(d);
    };
    const periods = new Set([...done].map(key));
    const step = (k: string) => { const d = at(cadence === 'monthly' ? `${k}-01` : k); if (cadence === 'monthly') d.setUTCMonth(d.getUTCMonth() - 1); else d.setUTCDate(d.getUTCDate() - 7); return key(ymd(d)); };
    const now = key(today);
    for (let k = now, i = 0; i < 500 && k >= key(start); k = step(k), i++) {
      if (periods.has(k)) streak++;
      else if (k !== now) break;
    }
    return { streak, unit: cadence === 'monthly' ? 'month' : 'week', last };
  }
  return { streak: 0, unit: null, last };
}

/** A streak in words: "12 days in a row", "5 weeks in a row", "8 in a row". */
export function streakWords(streak: number, unit: 'day' | 'time' | 'week' | 'month' | null): string {
  if (unit === 'day' || unit === 'week' || unit === 'month') return `${streak} ${unit}${streak === 1 ? '' : 's'} in a row`;
  return `${streak} in a row`;
}

const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

/** A habit's rhythm in words: "Daily", "Weekdays", "Tue · Thu · Sat", "Weekly", "Monthly, on the 3rd"; null when it has none. */
export function cadenceWords(fm: Record<string, unknown> | undefined): string | null {
  const c = typeof fm?.cadence === 'string' ? fm.cadence.trim().toLowerCase() : '';
  if (c === 'daily') return 'Daily';
  if (c === 'weekdays') return 'Weekdays';
  if (c === 'weekly') {
    const raw = fm?.cadence_days;
    const days = (Array.isArray(raw) ? raw : raw == null ? [] : [raw]).map((d) => String(d).trim().toLowerCase().slice(0, 3)).filter((d) => DAY_WORDS[d]);
    const order = Object.keys(DAY_WORDS);
    return days.length ? [...new Set(days)].sort((a, b) => order.indexOf(a) - order.indexOf(b)).map((d) => DAY_WORDS[d]).join(' · ') : 'Weekly';
  }
  if (c === 'monthly') {
    const n = Number(fm?.month_day);
    return Number.isInteger(n) && n >= 1 && n <= 31 ? `Monthly, on the ${ordinal(n)}` : 'Monthly';
  }
  return null;
}

/** The types that count as `target`: itself and every kind of it. */
export const kindsOf = (s: Schema, target: string) => Object.keys(s.types).filter((t) => isA(s, t, target));

/** The types a type can be a kind of: the ones a person makes, not journal entries, and never one of its own kinds. */
export const parentChoices = (s: Schema, type?: string) => creatableTypes(s).filter((t) => t !== 'journal' && t !== type && !(type && isA(s, t, type)));

/** A type made a kind of `parent` later: it gains the parent's fields and links it does not have; nothing is removed. */
export function withParent(s: Schema, spec: TypeSpec, parent: string | null): TypeSpec {
  const out: TypeSpec = { ...spec, fields: [...spec.fields], links: { ...spec.links } };
  if (!parent) { delete out.extends; return out; }
  const p = s.types[parent];
  if (!p) throw new Error(`there is no type ${parent}`);
  out.extends = parent;
  for (const f of p.fields) if (!out.fields.includes(f)) out.fields.push(f);
  for (const [f, l] of Object.entries(p.links)) if (!out.links[f]) out.links[f] = l;
  return out;
}

/** Changing a note's type: the fields the new type has that the note lacks (filled empty), and the ones the note keeps
 *  that the new type does not know (left as they are: nothing is deleted, so changing back loses nothing). */
export function typeChange(s: Schema, to: string, have: string[]): { add: { field: string; empty: string | string[] }[]; keep: string[] } {
  const spec = s.types[to];
  if (!spec) throw new Error(`there is no type ${to}`);
  const skip = new Set(['type', 'position']);
  const add = spec.fields.filter((f) => !have.includes(f) && !skip.has(f)).map((f) => ({ field: f, empty: spec.links[f]?.many || f === 'tags' || f === 'aliases' ? [] : '' }));
  const known = new Set([...spec.fields, ...s.common]);
  const keep = have.filter((f) => !known.has(f) && !skip.has(f));
  return { add, keep };
}

/** The schema entry and template for a type someone defines on the fly. */
export function buildType(s: Schema, input: NewTypeInput): { id: string; spec: TypeSpec; template: string } {
  const id = typeIdOf(input.name);
  if (!id) throw new Error('give the type a name');
  if (s.types[id]) throw new Error(`a type called ${input.name} exists already`);
  const parent = input.kindOf ? s.types[input.kindOf] : undefined;
  if (input.kindOf && !parent) throw new Error(`there is no type ${input.kindOf}`);
  const room = parent?.folder ?? (input.world === 'outer' ? (s.worlds?.outer ?? '06 Sources') : (s.worlds?.inner ?? '04 Notes'));
  const folder = `${room}/${safeName(input.folderName) || plural(safeName(input.name))}`;
  const extra = [...new Set(input.fields.map(fieldIdOf).filter((f) => f && !['type', 'created', 'tags'].includes(f)))];
  const links: Record<string, LinkSpec> = input.connect
    ? { projects: { to: 'project', many: true }, key_elements: { to: 'key-element', many: true }, topics: { to: 'topic', many: true } }
    : {};
  const spec: TypeSpec = {
    label: input.name.trim().charAt(0).toUpperCase() + input.name.trim().slice(1),
    description: `${input.name.trim()}, a type you added.`,
    folder, template: `${id}.md`, icon: input.icon || 'box', owner: 'you',
    required: [], fields: ['created', 'tags', ...extra, ...Object.keys(links)], values: {}, links,
    ask: extra,
    // its stage's light (it marks the type as one you added, too: only those can be removed)
    color: PLACES[(stageOfFolder(s, folder) ?? 'control') as Place] ?? PLACES.control,
  };
  if (!parent) {
    const template = ['---', `type: ${id}`, ...extra.map((f) => `${f}: `), 'created: {{date}}', ...Object.keys(links).map((f) => `${f}: []`), 'tags: []', '---', ''].join('\n');
    return { id, spec, template };
  }
  // a kind of another type: its fields and links first, then the new ones; the form asks the parent's plain fields too
  const kind = withParent(s, spec, input.kindOf ?? null);
  const meta = new Set(['created', 'tags', 'name', 'aliases']);
  kind.fields = [...new Set([...(parent?.fields ?? []), ...kind.fields])];
  kind.ask = [...new Set([...(parent?.fields ?? []).filter((f) => !meta.has(f) && !kind.links[f]), ...extra])];
  return { id, spec: kind, template: templateFor(id, kind) };
}

/** A plain template from a type's fields: the name and the date filled in, lists as lists, the rest empty. */
export function templateFor(id: string, spec: TypeSpec): string {
  const line = (f: string) => (f === 'created' ? 'created: {{date}}' : f === 'name' ? 'name: {{title}}'
    : spec.links[f]?.many || f === 'tags' || f === 'aliases' ? `${f}: []` : `${f}: `);
  return ['---', `type: ${id}`, ...spec.fields.filter((f) => f !== 'type').map(line), '---', ''].join('\n');
}

/* ─── bases: a table for every type, and one for all objects ───────────────────────────────────────────── */

/** Objects.base lives with the other tables, in 11 Databases. Before the Workbench layout that folder was 05 Databases
 *  (early 3.0) or 07 Databases (2.x), and the first 3.0 builds had it at the top of the vault: a vault that still has it
 *  there keeps working. */
export const OBJECTS_BASE = '11 Databases/Objects.base';
export const OBJECTS_BASE_BEFORE = ['05 Databases/Objects.base', '07 Databases/Objects.base', 'Objects.base'];

/** The folder of the daily notes: what the member saved, unless that is the old default and the folder was renamed. */
export function dailyFolderFor(saved: string, exists: (path: string) => boolean): string {
  if (saved === '00 Daily Scratchpad' && !exists(saved) && exists('00 Daily Notes')) return '00 Daily Notes';
  return saved;
}
/** The skills moved from _System/Skills into the AI's folder, 09 AI/Skills (2026-11-28): a saved old default follows
 *  once the vault has the new folder and no longer has the old one. A folder the member chose stays. */
export function skillsFolderFor(saved: string, exists: (path: string) => boolean): string {
  if (saved === '_System/Skills' && !exists(saved) && exists('09 AI/Skills')) return '09 AI/Skills';
  return saved;
}
const q = (s: string) => JSON.stringify(s);   // a YAML double-quoted string is a JSON string

/** "Projects", "People", "Key Elements", "Tools": what a view of many of one type is called. */
/** Several of a type in a sentence: "people", "companies", "Key Elements". */
export function nounPlural(type: string, label: string): string {
  if (type === 'person') return 'people';
  if (type === 'journal') return 'journal entries';
  if (type === 'key-element') return 'Key Elements';
  return plural(label).toLowerCase();
}

/** "a person", "an idea": one of a type in a sentence. */
export function aNoun(type: string, label: string): string {
  const n = noun(type, label);
  return `${/^[aeiou]/i.test(n) ? 'an' : 'a'} ${n}`;
}

export function pluralLabel(type: string, spec: TypeSpec): string {
  if (type === 'person') return 'People';
  return plural(spec.label);
}

/** The base in a type's folder, as the built-in types have: its name, its own fields, its links, when it was made. */
export function typeBase(type: string, spec: TypeSpec): string {
  const cols = ['file.name', ...(spec.ask ?? []).map((f) => `note.${f}`), ...Object.keys(spec.links).map((f) => `note.${f}`), 'note.created'];
  const label = (c: string) => (c === 'file.name' ? 'Name' : fieldLabel(c.slice(5)));
  return [
    `# Made by ICOR Objects for the type ${spec.label}; the columns are its fields in _System/schema.json.`,
    'filters:', '  and:',
    `    - file.inFolder(${q(spec.folder ?? '')})`, '    - file.ext == "md"', `    - note.type == ${q(type)}`,
    'properties:', ...cols.flatMap((c) => [`  ${c}:`, `    displayName: ${q(label(c))}`]),
    'views:', '  - type: table', `    name: ${q(pluralLabel(type, spec))}`, '    order:', ...cols.map((c) => `      - ${c}`),
    '    sort:', '      - property: file.name', '        direction: ASC', '',
  ].join('\n');
}

/** One view of Objects.base: every object of one type. */
export function objectsView(type: string, spec: TypeSpec): string {
  return [
    '  - type: table', `    name: ${q(pluralLabel(type, spec))}`,
    '    filters:', '      and:', `        - note.type == ${q(type)}`,
    '    order:', '      - file.name', '      - note.created', '      - note.tags',
    '    sort:', '      - property: file.name', '        direction: ASC', '',
  ].join('\n');
}

/** The types Objects.base shows: what a person makes, except journal entries (the Journal has its own view). */
export const baseTypes = (s: Schema) => creatableTypes(s).filter((t) => t !== 'journal');

/** Objects.base: every object in one table, then a view per type. */
export function objectsBase(s: Schema): string {
  // left out: the daily notes (raw writing) and the Output stage (the Planner's notes), read from the schema
  const out = [s.types.scratchpad?.folder ?? '00 Daily Notes', ...(s.stages?.output?.folders ?? ['07 Planner'])];
  return [
    '# Every object in one place: all of them, and one view per type. ICOR Objects adds a view for each',
    '# type you add. The bases in the type folders (Projects.base, People.base…) show each type with all its fields.',
    'filters:', '  and:', '    - file.ext == "md"', '    - file.hasProperty("type")', '    - not:',
    '        - file.inFolder("_System")', ...out.map((f) => `        - file.inFolder(${q(f)})`),
    'properties:', '  file.name:', '    displayName: "Name"', '  note.type:', '    displayName: "Type"',
    '  note.created:', '    displayName: "Created"', '  note.tags:', '    displayName: "Tags"',
    'views:', '  - type: table', '    name: "All objects"', '    filters:', '      and:',
    ...['journal', 'capture'].map((t) => `        - note.type != ${q(t)}`),
    '    order:', '      - file.name', '      - note.type', '      - note.created',
    '    sort:', '      - property: note.type', '        direction: ASC', '      - property: file.name', '        direction: ASC', '',
  ].join('\n') + baseTypes(s).map((t) => objectsView(t, s.types[t] as TypeSpec)).join('');
}

/** Objects.base with one more view, or null when the file does not end in its views (someone reshaped it). */
export function addObjectsView(text: string, type: string, spec: TypeSpec): string | null {
  const at = text.lastIndexOf('\nviews:\n');
  if (at < 0 || /\n[^\s#-]/.test(text.slice(at + 8))) return null;
  if (text.includes(`note.type == ${q(type)}`)) return text;
  return text.replace(/\n*$/, '\n') + objectsView(type, spec);
}

/** Objects.base without the view of one type. */
export function removeObjectsView(text: string, type: string): string {
  const lines = text.split('\n');
  const starts = lines.flatMap((l, i) => (l.startsWith('  - type: ') ? [i] : []));
  for (let k = 0; k < starts.length; k++) {
    const a = starts[k] as number, b = starts[k + 1] ?? lines.length;
    if (lines.slice(a, b).some((l) => l.trim() === `- note.type == ${q(type)}`)) { lines.splice(a, b - a); break; }
  }
  const out = lines.join('\n');
  return text.endsWith('\n') && !out.endsWith('\n') ? out + '\n' : out;
}

/* ─── the top folder stays clear: what lands there goes to its room ──────────────────────────────────────────────── */

/** Files that belong in the top folder: the folder's own pages. Dot files and folders stay too. */
export const TOP_KEEP = new Set(['readme.md', 'agents.md', 'aboutme.md', 'claude.md', 'license.md', 'security.md']);
/** The folders of the files folder and their extensions, when the schema has no `files` map (one from before videos had
 *  their own folder, 2026-11-30). */
export const DEFAULT_FILES: Record<string, string[]> = {
  Images: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'heic', 'heif', 'avif', 'svg', 'bmp', 'tif', 'tiff'],
  Videos: ['mp4', 'mov', 'm4v', 'webm', 'mkv', 'avi'],
  Audio: ['mp3', 'm4a', 'wav', 'aac', 'flac', 'ogg', 'opus', 'aif', 'aiff', 'caf'],
  Documents: ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'rtf', 'pages', 'numbers', 'key', 'epub', 'txt', 'csv'],
};

/** folder → extensions, from the schema's `files` map or the default. */
export function fileKinds(s: Pick<Schema, 'files'>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(s.files ?? {})) {
    if (v && typeof v === 'object' && Array.isArray(v.extensions)) out[k] = v.extensions.map((e) => e.toLowerCase());
  }
  return Object.keys(out).length ? out : DEFAULT_FILES;
}

/** The folder of the files folder a file name belongs in (Images, Videos, Audio, Documents), or null. */
export function kindOf(name: string, s: Pick<Schema, 'files'>): string | null {
  const ext = name.includes('.') ? (name.split('.').pop() ?? '').toLowerCase() : '';
  if (!ext) return null;
  for (const [k, exts] of Object.entries(fileKinds(s))) if (exts.includes(ext)) return k;
  return null;
}

/** The folders that take stray files, found in the schema by name: the Inbox and Files (Assets before the Workbench layout). */
export function strayRooms(s: Pick<Schema, 'folders' | 'rooms'>): { inbox: string | null; assets: string | null } {
  const names = Object.keys(s.folders ?? s.rooms ?? {});
  return { inbox: names.find((n) => /\binbox\b/i.test(n)) ?? null, assets: names.find((n) => /\b(files|assets)\b/i.test(n)) ?? null };
}

/** Where a file found in the top folder belongs: pictures in Files/Images, videos in Files/Videos, sound in Files/Audio,
 *  PDFs and office files in Files/Documents (the schema's `files` map says which extension goes where), everything
 *  else (notes too) in the Inbox. Null: it stays (the folder's own pages, dot files, or a vault without those rooms). */
export function homeFor(name: string, s: Pick<Schema, 'folders' | 'rooms' | 'files'>): string | null {
  if (!name || name.startsWith('.') || TOP_KEEP.has(name.toLowerCase())) return null;
  const { inbox, assets } = strayRooms(s);
  const kind = kindOf(name, s);
  if (assets && kind) return `${assets}/${kind}`;
  return inbox;
}

/** Where a file at `path` should be instead, or null when it is fine where it is: a file in the top folder goes to its
 *  room (homeFor); a file right inside one folder of the files folder that belongs in another (a video Obsidian put in
 *  Images, the attachment folder) goes to that one. Deeper folders (Images/Handwriting) are left alone. */
export function placeFor(path: string, s: Pick<Schema, 'folders' | 'rooms' | 'files'>): string | null {
  const parts = path.split('/');
  const name = parts[parts.length - 1] ?? '';
  if (parts.length === 1) return homeFor(name, s);
  const { assets } = strayRooms(s);
  if (!assets || parts.length !== 3 || parts[0] !== assets || name.startsWith('.')) return null;
  const kinds = fileKinds(s);
  if (!(parts[1] in kinds)) return null;
  const kind = kindOf(name, s);
  return kind && kind !== parts[1] ? `${assets}/${kind}` : null;
}

/** The type a view of a base is named after: its plural (People, Key Elements), its label or its id, any case. */
export function typeOfViewName(name: string, s: Schema): string | null {
  const n = name.trim().toLowerCase();
  for (const [id, spec] of Object.entries(s.types)) {
    if ([id, spec.label, pluralLabel(id, spec)].some((x) => x.toLowerCase() === n)) return id;
  }
  return null;
}

/** Every filter line of a view, however deep its and/or/not nest. */
function filterTexts(f: unknown): string[] {
  if (typeof f === 'string') return [f];
  if (Array.isArray(f)) return f.flatMap(filterTexts);
  if (f && typeof f === 'object') return Object.values(f).flatMap(filterTexts);
  return [];
}

const TYPE_IS = /(?:^|[^\w.])(?:note\.)?type\s*==\s*["']([^"']+)["']/g;

/** Which type each view of a base shows, by view name: the one type its filters ask for (note.type == "goal"), so a
 *  renamed view keeps its look; a view without such a filter goes by its name. Views of several types or none (All
 *  objects) have none. `views` is the parsed `views:` list of a .base file. */
export function viewTypes(views: unknown, s: Schema): Record<string, string> {
  const out: Record<string, string> = {};
  if (!Array.isArray(views)) return out;
  for (const v of views as { name?: unknown; filters?: unknown }[]) {
    if (!v || typeof v.name !== 'string') continue;
    const asked = new Set(filterTexts(v.filters).flatMap((f) => [...f.matchAll(TYPE_IS)].map((m) => m[1] as string)).filter((t) => s.types[t]));
    const t = asked.size === 1 ? [...asked][0] : asked.size ? null : typeOfViewName(v.name, s);
    if (t) out[v.name] = t;
  }
  return out;
}

/* ─── the type badge and the guard on `type` ───────────────────────────────────────────────────────────────────── */

/** The one title of the command that changes a note's type, in the palette and in the note's menu. */
export const CHANGE_TYPE_TITLE = 'Change object type…';

/** The types a person makes and changes here: not the Journal's entries, the daily notes or what a plugin writes (the
 *  Planner's items, PDF highlights). Types someone added count. */
const ours = (s: Schema) => new Set(creatableTypes(s).filter((t) => t !== 'journal'));

/** What the badge above an object's title shows: its type's icon and label, or that the value is no type at all. */
export function badgeFor(type: string | null, s: Schema): { type: string; label: string; icon: string; known: boolean } | null {
  if (!type) return null;
  const spec = s.types[type];
  if (spec && !ours(s).has(type)) return null;
  if (!spec) return { type, label: `Unknown type: ${type}`, icon: 'circle-help', known: false };
  return { type, label: spec.label, icon: spec.icon ?? 'shapes', known: true };
}

/** The badge a journal entry (0.11.0) or a task note (0.12.0) shows: its type's icon and label. Both belong to another
 *  plugin (ICOR Journal, ICOR Planner), so they are not ours to retype and the badge has no type menu: a click leads on
 *  (journalBadges, taskBadges). It still reads like every other object. */
export function readOnlyBadgeFor(type: string | null, s: Schema): { type: string; label: string; icon: string; known: true } | null {
  if (type === 'journal' && s.types.journal) return { type, label: s.types.journal.label, icon: s.types.journal.icon ?? 'book-heart', known: true };
  // a task note (0.12.0): ICOR Planner's, so not ours to retype; its badges lead to the task in its app and the Planner
  if (type === 'planner-item' && s.types['planner-item']) return { type, label: 'Task', icon: s.types['planner-item'].icon ?? 'square-check', known: true };
  return null;
}

/** Folders where a note's `type` is never guarded (0.26.0): the Workbench (work in progress; AGENTS.md says nothing in it
 *  is checked), the AI's own folder, and the Planner's synced tasks, which their plugin writes. */
export const UNGUARDED_FOLDERS = ['08 Workbench/', '09 AI/', '07 Planner/'];
export function typeGuarded(path: string): boolean {
  return !UNGUARDED_FOLDERS.some((f) => path.startsWith(f));
}

/** What a raw edit of `type` (typed by hand, or written by another app) should lead to. A known type goes through Change
 *  type, so the note moves and gains its fields; a typo, an empty value or a type that is not ours is put back. */
export function typeEditVerdict(was: string | null, now: string | null, s: Schema): { kind: 'none' } | { kind: 'retype' | 'restore'; to: string } {
  if (was === now) return { kind: 'none' };
  const mine = ours(s);
  if (was && s.types[was] && !mine.has(was)) return { kind: 'none' };
  const known = (t: string | null): t is string => !!t && mine.has(t);
  if (known(now)) return { kind: 'retype', to: now };
  if (known(was)) return { kind: 'restore', to: was };
  return { kind: 'none' };
}

/** The classes on <body> for the look: links coloured by type, and the raw `type` row hidden (the badge stands in). */
export function lookClasses(o: { typedLinks: boolean; showTypeProperty: boolean }): Record<string, boolean> {
  return { 'ico-typed-on': o.typedLinks, 'ico-hide-type': !o.showTypeProperty };
}

/* ─── editing a type: its name, icon, colour, folder and properties ────────────────────────────────────────────── */

/** The colours a type can take: INKLINE's place lights, none of them the orange marker, which stays for the one thing a
 *  view points at. */
export const TYPE_PALETTE: string[] = Object.values(PLACES);

/** What a property is: free text, one of a closed set, a link to one note of a type, or links to several. */
export type PropKind = 'text' | 'choice' | 'link' | 'links';
export interface PropDef { field: string; was: string | null; kind: PropKind; values?: string[]; to?: string }

/** The note's own fields, which every type has and nobody edits per type. */
const OWN_FIELDS = new Set(['created', 'tags']);

/** A type's properties in its order, each with its kind (`was` is its current name, for renames). */
export function typeProps(spec: TypeSpec): PropDef[] {
  return spec.fields.filter((f) => !OWN_FIELDS.has(f) && f !== 'type').map((f) => {
    const l = spec.links[f], v = spec.values[f];
    if (l) return { field: f, was: f, kind: l.many ? 'links' : 'link', to: l.to };
    if (v) return { field: f, was: f, kind: 'choice', values: [...v] };
    return { field: f, was: f, kind: 'text' };
  });
}

export interface TypeEdit { label: string; icon: string; color: string | null; folder: string; props: PropDef[] }

/** A whole edit of a type at once. Returns the new schema entry and what it means for the notes: the properties renamed
 *  (old → new), removed and added. Nothing here touches a note; the caller asks before it does. */
export function editType(spec: TypeSpec, e: TypeEdit): { spec: TypeSpec; renamed: [string, string][]; removed: string[]; added: string[] } {
  const label = e.label.trim();
  if (!label) throw new Error('give the type a name');
  if (e.color !== null && !/^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(e.color)) throw new Error(`${e.color} is not a colour`);
  const props = e.props.map((p) => ({ ...p, field: fieldIdOf(p.field) })).filter((p) => p.field && p.field !== 'type' && !OWN_FIELDS.has(p.field));
  const seen = new Set<string>();
  for (const p of props) { if (seen.has(p.field)) throw new Error(`${p.field.replace(/_/g, ' ')} is there twice`); seen.add(p.field); }
  const before = typeProps(spec).map((p) => p.field);
  const renamed = props.filter((p) => p.was && p.was !== p.field && before.includes(p.was)).map((p) => [p.was as string, p.field] as [string, string]);
  const kept = new Set(props.map((p) => p.was).filter((w): w is string => !!w));
  const removed = before.filter((f) => !kept.has(f));
  const added = props.filter((p) => !p.was || !before.includes(p.was)).map((p) => p.field);
  const rename = new Map(renamed);
  const links: Record<string, LinkSpec> = {}, values: Record<string, string[]> = {};
  for (const p of props) {
    if ((p.kind === 'link' || p.kind === 'links') && p.to) links[p.field] = { to: p.to, many: p.kind === 'links' };
    if (p.kind === 'choice') values[p.field] = [...new Set((p.values ?? []).map((v) => v.trim()).filter(Boolean))];
  }
  const map = (list: string[] | undefined) => (list ?? []).map((f) => rename.get(f) ?? f).filter((f) => !removed.includes(f));
  const own = spec.fields.filter((f) => OWN_FIELDS.has(f));
  const out: TypeSpec = {
    ...spec, label, icon: e.icon.trim() || spec.icon, folder: e.folder.trim().replace(/\/+$/, '') || spec.folder,
    fields: [...props.map((p) => p.field), ...own], links, values,
    required: map(spec.required),
    ask: [...new Set([...map(spec.ask), ...added.filter((f) => !links[f])])],
  };
  if (e.color) out.color = e.color; else delete out.color;
  if (!out.ask?.length && !spec.ask) delete out.ask;
  return { spec: out, renamed, removed, added };
}

/** A type's template after an edit: renamed keys renamed, removed ones gone (with their list items), new ones added
 *  empty at the end of the front matter. Line by line, so the template's own order and values stay. */
export function templateEdit(text: string, ch: { renamed: [string, string][]; removed: string[]; added: { field: string; kind: PropKind }[] }): string {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!m) return text;
  const rename = new Map(ch.renamed), drop = new Set(ch.removed);
  const out: string[] = [];
  let skipping = false;
  for (const line of (m[1] ?? '').split('\n')) {
    const key = /^([A-Za-z0-9_-]+):/.exec(line)?.[1];
    if (key) skipping = drop.has(key);
    else if (!/^\s/.test(line)) skipping = false;
    if (skipping) continue;
    out.push(key && rename.has(key) ? line.replace(`${key}:`, `${rename.get(key)}:`) : line);
  }
  const have = new Set(out.map((l) => /^([A-Za-z0-9_-]+):/.exec(l)?.[1]).filter(Boolean));
  for (const a of ch.added) if (!have.has(a.field)) out.push(a.kind === 'links' ? `${a.field}: []` : `${a.field}: `);
  return `---\n${out.join('\n')}\n---\n${text.slice(m[0].length)}`;
}

/** Objects.base with a type's view named anew (the view is found by its filter, so a renamed view is found too). */
export function renameObjectsView(text: string, type: string, name: string): string {
  const lines = text.split('\n');
  const starts = lines.flatMap((l, i) => (l.startsWith('  - type: ') ? [i] : []));
  for (let k = 0; k < starts.length; k++) {
    const a = starts[k] as number, b = starts[k + 1] ?? lines.length;
    if (!lines.slice(a, b).some((l) => l.includes(`note.type == ${q(type)}`))) continue;
    for (let i = a; i < b; i++) if (/^ {4}name: /.test(lines[i] as string)) lines[i] = `    name: ${q(name)}`;
  }
  return lines.join('\n');
}

/** The top of a new note, tidy: no blank lines right after the properties, and no first `# Heading` that is only the
 *  note's own name (Obsidian shows the file name as the title). An older vault's templates still carry both. The same
 *  rule as _System/Tools/tidy-markdown.py `tops`. */
export function tidyTop(text: string, title: string): string {
  const m = /^---\n[\s\S]*?\n---\n/.exec(text);
  const front = m ? m[0] : '';
  let body = m ? text.slice(front.length).replace(/^\n+/, '') : text;
  const norm = (s: string) => s.toLowerCase().replace(/[\W_]+/gu, '');
  const h = /^# (.+?)\s*(?:\n|$)/.exec(body);
  if (h && (norm(h[1] ?? '') === norm(title) || (h[1] ?? '').trim() === '{{title}}')) body = body.slice(h[0].length).replace(/^\n+/, '');
  return front + body;
}

/* ─── option pickers: a closed list or links to a type, picked in the note's properties ────────────────────────── */

/** What a field's picker offers: one of a closed list (from the type's `values`), or notes of a type (its `links`). */
export type Picker =
  | { kind: 'choice'; field: string; options: string[]; many: boolean; owner: string }
  | { kind: 'link'; field: string; to: string; many: boolean };

/** Fields no picker takes: `type` changes through Change object type; the rest are the note's own. */
const NO_PICKER = new Set(['type', 'created', 'tags', 'aliases']);

/** The type in a type's line (itself, then what it is a kind of) that holds `get`. */
function inLine<T>(s: Schema, type: string, get: (spec: TypeSpec) => T | undefined): { type: string; value: T } | null {
  for (let t: string | undefined = type, i = 0; t && i < 10; t = s.types[t]?.extends, i++) {
    const spec = s.types[t];
    const v = spec ? get(spec) : undefined;
    if (v !== undefined) return { type: t, value: v };
  }
  return null;
}

/** The picker a field of a note of `type` gets, or null (free text keeps Obsidian's own editor). Only the types a person
 *  makes: another plugin's types are its own. A list value (`format: [text, voice]`) takes checkmarks. */
export function pickerFor(s: Schema, type: string | null, field: string, current: unknown): Picker | null {
  const spec = type ? s.types[type] : undefined;
  if (!type || !spec || spec.owner !== 'you' || NO_PICKER.has(field)) return null;
  const link = inLine(s, type, (x) => x.links[field]);
  if (link) return { kind: 'link', field, to: link.value.to, many: link.value.many || Array.isArray(current) };
  const list = inLine(s, type, (x) => x.values[field]);
  if (list) return { kind: 'choice', field, options: [...list.value], many: Array.isArray(current), owner: list.type };
  return null;
}

/** The fields of a type that get a picker, in the type's order (its fields, then lists and links it has besides). */
export function pickerFields(s: Schema, type: string): string[] {
  const spec = s.types[type];
  if (!spec) return [];
  const all = [...new Set([...spec.fields, ...Object.keys(spec.values), ...Object.keys(spec.links)])];
  return all.filter((f) => pickerFor(s, type, f, null));
}

/** A property's value as a list of words: a list stays a list, one value is one, empty is none; numbers read as text. */
export function currentValues(v: unknown): string[] {
  const raw = Array.isArray(v) ? (v as unknown[]) : v == null ? [] : [v];
  return raw.filter((x) => x != null && (typeof x === 'string' || typeof x === 'number' || typeof x === 'boolean'))
    .map((x) => String(x).trim()).filter(Boolean);
}

/** For matching what someone types: any case, accents away, ß as ss. */
const fold = (t: string) => t.normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss').toLowerCase().trim();

/** Starts-with first, then contains; the list's own order inside each. */
function filtered<T>(items: T[], text: (x: T) => string, query: string): T[] {
  const q = fold(query);
  if (!q) return items;
  const starts = items.filter((x) => fold(text(x)).startsWith(q));
  return [...starts, ...items.filter((x) => !starts.includes(x) && fold(text(x)).includes(q))];
}

/** One row of a picker: an option (marked when it is the value), a value outside the list (`off`, with the option it is
 *  a case away from), adding what was typed as an option, or creating a note of that name. */
export interface PickRow { kind: 'option' | 'off' | 'add' | 'create'; value: string; on?: boolean; near?: string; hint?: string }

/** The rows of a closed list's picker. A value outside the list comes first, flagged and left as it is. */
export function optionRows(options: string[], current: unknown, query: string): PickRow[] {
  const have = currentValues(current);
  const off: PickRow[] = have.filter((v) => !options.includes(v)).map((v) => {
    const near = options.find((o) => fold(o) === fold(v));
    return near ? { kind: 'off', value: v, near } : { kind: 'off', value: v };
  });
  const rows: PickRow[] = [
    ...filtered(off, (r) => r.value, query),
    ...filtered(options, (o) => o, query).map((o): PickRow => ({ kind: 'option', value: o, on: have.includes(o) })),
  ];
  const q = query.trim();
  if (q && ![...options, ...have].some((o) => fold(o) === fold(q))) rows.push({ kind: 'add', value: q });
  return rows;
}

/** "[[People/Anna|Anna]]" → "Anna": the name of the note a link points to. */
export function linkName(v: unknown): string | null {
  const t = linkTarget(v);
  return t ? (t.split('/').pop() ?? t).replace(/\.md$/, '') : null;
}

/** What a link's pill shows: its note's name when the link was written with its folder path and no words of its own
 *  ("05 Contacts/Companies/Acme" reads "Acme", "Notes/Plan#Steps" reads "Plan#Steps"); null leaves the pill as it is. */
export function pillText(href: string, shown: string): string | null {
  const h = href.trim();
  if (!h || shown.trim() !== h) return null;
  const cut = h.search(/[#^]/);
  const path = cut < 0 ? h : h.slice(0, cut), rest = cut < 0 ? '' : h.slice(cut);
  if (!path.includes('/')) return null;
  const name = (path.split('/').pop() ?? '').replace(/\.md$/, '');
  return name ? name + rest : null;
}

/** The icon a property's name shows for what it holds: the type it links to, or a list to pick from; null keeps
 *  Obsidian's own (text, date, number…). */
export function fieldIcon(s: Schema, type: string | null, field: string): { kind: 'link'; to: string } | { kind: 'choice' } | null {
  const p = pickerFor(s, type, field, null);
  if (!p) return null;
  return p.kind === 'link' ? { kind: 'link', to: p.to } : { kind: 'choice' };
}

/** The icon of a property that is one of a list, wherever a property shows (its name, the type editor). */
export const CHOICE_ICON = 'list-checks';

/** The rows of a link field's picker: the notes of the type (the linked ones marked), a linked note that is not of the
 *  type flagged first, and a new note of that name when it can be made on the spot. */
export function linkRows(notes: { name: string; type?: string | null }[], current: unknown, query: string, canCreate: boolean): PickRow[] {
  const have = (Array.isArray(current) ? (current as unknown[]) : [current]).map(linkName).filter((x): x is string => !!x);
  const names = new Set(notes.map((n) => n.name));
  const off = have.filter((h) => !names.has(h)).map((h): PickRow => ({ kind: 'off', value: h }));
  const rows: PickRow[] = [
    ...filtered(off, (r) => r.value, query),
    ...filtered(notes, (n) => n.name, query).map((n): PickRow => (n.type ? { kind: 'option', value: n.name, on: have.includes(n.name), hint: n.type } : { kind: 'option', value: n.name, on: have.includes(n.name) })),
  ];
  const q = query.trim();
  if (canCreate && q && !notes.some((n) => fold(n.name) === fold(q))) rows.push({ kind: 'create', value: q });
  return rows;
}

/** One of several values picked again: off; a new one: on, at the end. */
export function toggleValue(current: unknown, value: string): string[] {
  const have = currentValues(current);
  return have.includes(value) ? have.filter((v) => v !== value) : [...have, value];
}

/** A note picked in a field of several links: unlinked when it was linked, else linked at the end. */
export function toggleLink(current: unknown, name: string): string[] {
  const list = (Array.isArray(current) ? (current as unknown[]) : current == null || current === '' ? [] : [current])
    .filter((x): x is string => typeof x === 'string' && x.trim() !== '');
  return list.some((x) => linkName(x) === name) ? list.filter((x) => linkName(x) !== name) : [...list, `[[${name}]]`];
}

/** A type's entry with one more option in a list: trimmed, at the end, once (in any case). Edit type and the pickers both
 *  add options this way. */
export function withOption(spec: TypeSpec, field: string, value: string): TypeSpec {
  const v = value.trim();
  if (!v) throw new Error('give the option a name');
  if (spec.links[field]) throw new Error(`${fieldLabel(field)} links to notes; it has no options`);
  const list = spec.values[field] ?? [];
  if (list.some((o) => fold(o) === fold(v))) return { ...spec, values: { ...spec.values } };
  return { ...spec, values: { ...spec.values, [field]: [...list, v] } };
}

/** Where an option added on the fly goes: the type that holds the list (a kind of a type adds to its parent's). */
export function addOption(s: Schema, type: string, field: string, value: string): { type: string; spec: TypeSpec } {
  const owner = inLine(s, type, (x) => x.values[field])?.type ?? type;
  const spec = s.types[owner];
  if (!spec) throw new Error(`there is no type ${type}`);
  return { type: owner, spec: withOption(spec, field, value) };
}

/* ─── dated objects: a readable title and the date as a badge (0.11.0, Tom 2026-11-28) ──────────────────────
 * A note named YYYY-MM-DD_<slug> (a journal entry, schema path YYYY/MM/YYYY-MM-DD_<slug>.md) shows its title as
 * words, "Lunch with Anna's team", and its date as a badge beside its type, instead of the raw file name
 * "2026-11-28_lunch-with-annas-team". The file keeps its name: only what Obsidian draws changes. */

const DATED_NAME = /^(\d{4})-(\d{2})-(\d{2})[ _-]+(.*\S.*)$/;

/** The day and the slug of a dated file name, or null. */
export function datedName(basename: string): { day: string; slug: string } | null {
  const m = DATED_NAME.exec(basename);
  if (!m) return null;
  const [, y, mo, d, slug] = m;
  return { day: `${y}-${mo}-${d}`, slug: slug as string };
}

/** The display names a note's links carry: "[[Anna Berger|Anna]]" gives both. */
export function linkedNames(fm: Record<string, unknown> | null | undefined): string[] {
  const out: string[] = [];
  const take = (v: unknown) => {
    if (typeof v !== 'string') return;
    for (const m of v.matchAll(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g)) {
      const target = (m[1] ?? '').split('/').pop()?.trim();
      if (target) out.push(target);
      if (m[2]) out.push(m[2].trim());
    }
  };
  for (const v of Object.values(fm ?? {})) Array.isArray(v) ? v.forEach(take) : take(v);
  return out;
}

/** Small words whose capital at the start of a sentence says nothing about them (English and German). */
const FUNCTION_WORDS = new Set(['the', 'a', 'an', 'and', 'or', 'but', 'to', 'of', 'in', 'on', 'at', 'for', 'with', 'from', 'by', 'as', 'is', 'it', 'my', 'your', 'our', 'this', 'that', 'what', 'why', 'how', 'when', 'der', 'die', 'das', 'und', 'oder', 'ein', 'eine', 'mit', 'im', 'am', 'zu', 'von', 'für', 'auf', 'ist', 'mein', 'meine']);

/** A file-name title as words (shared with ICOR Objects, so a card and its note agree). A word takes the capitals of a
 *  linked name ("annas" + Anna → "Anna's"), else the capitals the note's own words always give it
 *  ("alex" → "Alex"), counting a small word's capital at the start of a sentence for nothing ("The launch is on" keeps
 *  "the launch"); the first word starts upper case. */
export function readableTitle(slug: string, corpus: string, names: string[]): string {
  const nameWords = new Map<string, string>();
  for (const n of names) for (const w of n.split(/[\s-]+/)) if (/^\p{Lu}/u.test(w)) nameWords.set(w.toLowerCase(), w);
  const words = slug.replace(/[-_]+/g, ' ').trim().split(/\s+/).filter(Boolean);
  return words.map((w, i) => {
    let out = w;
    const low = w.toLowerCase();
    if (nameWords.has(low)) out = nameWords.get(low) as string;
    else if (low.endsWith('s') && nameWords.has(low.slice(0, -1))) out = `${nameWords.get(low.slice(0, -1))}'s`;
    else {
      const esc = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const seen = [...corpus.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${esc}(?![\\p{L}\\p{N}])`, 'giu'))]
        .filter((m) => !(FUNCTION_WORDS.has(low) && /(^|[.!?:]\s*|\n\s*)$/.test(corpus.slice(Math.max(0, (m.index ?? 0) - 4), m.index ?? 0))))
        .map((m) => m[0]);
      if (seen.length && seen.every((x) => x !== x.toLowerCase())) out = seen[0] as string;
    }
    return i === 0 ? out.charAt(0).toUpperCase() + out.slice(1) : out;
  }).join(' ');
}

/** The day a dated note is about: its `date` property when that is a day, else the day in its name. */
export function datedDay(fmDate: unknown, fromName: string): string {
  if (typeof fmDate === 'string' && /^\d{4}-\d{2}-\d{2}/.test(fmDate.trim())) return fmDate.trim().slice(0, 10);
  return fromName;
}

/* ─── badges that lead somewhere: a journal entry's and a task's (0.12.0) ──────────────────────────────────────── */

/** Where a badge leads when it is clicked. */
export type BadgeAction =
  | { kind: 'url'; url: string }                       // the task in its app (Todoist, ClickUp…)
  | { kind: 'planner'; day: string | null }            // the Planner board, at that day or as it is
  | { kind: 'journal'; day: string | null }            // the Journal, that day's entries or every day
  | { kind: 'note'; target: string }                   // a note a link names
  | { kind: 'task'; source: string; id: string };      // another task note: its parent

/** One badge in the row above a title: what it shows, what a screen reader says, where a click leads. `tone: 'type'`
 *  is the pill in the type's colour; 'quiet' is the plain one. */
export interface LinkBadge { icon: string; label: string; aria: string; tone: 'type' | 'quiet'; action: BadgeAction; external?: boolean }

/** The task sources the Planner syncs, by the `source` a task note carries, as the Planner names them. */
export const TASK_SOURCES: Record<string, string> = { todoist: 'Todoist', clickup: 'ClickUp', email: 'Email', outlook: 'Outlook', manual: 'Manual' };

const plainDay = (v: unknown): string | null => {
  const s = typeof v === 'string' ? v.trim() : v instanceof Date && !isNaN(v.getTime()) ? v.toISOString() : '';
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
};

/** A link value ("[[04 Notes/Launch plan|Launch]]", or a bare name) as what to open and what to call it. */
export function linkParts(v: unknown): { target: string; name: string } | null {
  if (typeof v !== 'string' || !v.trim()) return null;
  const m = /^\s*\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]\s*$/.exec(v);
  if (!m && v.includes('[[')) return null;
  const target = (m ? m[1] ?? '' : v).trim();
  if (!target) return null;
  return { target, name: (m?.[2] ?? target.split('/').pop() ?? target).trim() };
}

/** A task note's title as the Planner shows it: its `title`, else its file name without the "(todoist-…)" it ends with. */
export function taskTitle(fm: Record<string, unknown> | null | undefined, basename: string): string {
  const t = fm?.title;
  if (typeof t === 'string' && t.trim()) return t.trim();
  return basename.replace(/\s*\([a-z]+-[^()]+\)\s*$/, '').trim() || basename;
}

/** The badges of a task note (`type: planner-item`), each one a way on: the task in its app, its due and planned day
 *  on the Planner, its priority, the note it is for and the task it is part of. `fmtDay` says a day ("Fri, 4 Dec 2026"). */
export function taskBadges(fm: Record<string, unknown> | null | undefined, fmtDay: (day: string) => string): LinkBadge[] {
  const f = fm ?? {};
  const source = typeof f.source === 'string' ? f.source : '';
  const app = TASK_SOURCES[source] ?? (source ? source[0]!.toUpperCase() + source.slice(1) : '');
  const url = typeof f.url === 'string' && /^https?:\/\//i.test(f.url.trim()) ? f.url.trim() : null;
  const out: LinkBadge[] = [];
  const done = f.status === 'done' || f.done_local === true;
  // the task itself: in its app when it has a link there, else the Planner, where a task without one lives
  if (url) out.push({ icon: 'square-check', label: `${app} task`, aria: `Open in ${app}`, tone: 'type', external: true, action: { kind: 'url', url } });
  else out.push({ icon: 'square-check', label: source === 'manual' || !app ? 'Task' : `${app} task`, aria: 'Open the Planner', tone: 'type', action: { kind: 'planner', day: null } });
  const planned = plainDay(f.planned_day);
  if (done) out.push({ icon: 'circle-check', label: 'Done', aria: 'Done. Open the Planner', tone: 'quiet', action: { kind: 'planner', day: planned } });
  const due = plainDay(f.due);
  if (due) {
    const every = typeof f.due_string === 'string' && f.recurring === true && f.due_string.trim() ? ` · ${f.due_string.trim()}` : '';
    out.push({ icon: 'calendar-clock', label: `Due ${fmtDay(due)}${every}`, aria: `Due ${fmtDay(due)}${every}. Show the day in the Planner`, tone: 'quiet', action: { kind: 'planner', day: due } });
  }
  if (planned) {
    const half = f.planned_half === 'am' ? ' · morning' : f.planned_half === 'pm' ? ' · afternoon' : '';
    out.push({ icon: 'calendar-check', label: `Planned ${fmtDay(planned)}${half}`, aria: `Planned for ${fmtDay(planned)}${half}. Show the day in the Planner`, tone: 'quiet', action: { kind: 'planner', day: planned } });
  }
  // priority as the Planner's cards say it: P1 and P2 only (1 is the top; 5 is none)
  const p = Number(f.priority);
  if (f.priority != null && f.priority !== '' && (p === 1 || p === 2)) {
    out.push(url
      ? { icon: 'flag', label: `P${p}`, aria: `Priority ${p}. Open in ${app}`, tone: 'quiet', external: true, action: { kind: 'url', url } }
      : { icon: 'flag', label: `P${p}`, aria: `Priority ${p}. Open the Planner`, tone: 'quiet', action: { kind: 'planner', day: planned } });
  }
  if (f.weekly_goal === true) out.push({ icon: 'star', label: 'Pinned to the week', aria: 'Pinned to the week. Open the Planner', tone: 'quiet', action: { kind: 'planner', day: planned } });
  const linked = linkParts(f.linked_note);
  if (linked) out.push({ icon: 'file-symlink', label: linked.name, aria: `For ${linked.name}. Open it`, tone: 'quiet', action: { kind: 'note', target: linked.target } });
  const parentId = typeof f.parent_id === 'string' || typeof f.parent_id === 'number' ? String(f.parent_id).trim() : '';
  if (parentId && source) {
    out.push({ icon: 'corner-left-up', label: 'Part of a task', aria: 'Part of a task. Open it', tone: 'quiet', action: { kind: 'task', source, id: parentId } });
  }
  return out;
}

/** The badges of a journal entry: its type opens the Journal, its day shows that day's entries there. */
export function journalBadges(label: string, icon: string, day: string, dayLabel: string): LinkBadge[] {
  return [
    { icon, label, aria: `${label}. Open the Journal`, tone: 'type', action: { kind: 'journal', day: null } },
    { icon: 'calendar', label: dayLabel, aria: `${dayLabel}. Show the day in the Journal`, tone: 'quiet', action: { kind: 'journal', day } },
  ];
}
