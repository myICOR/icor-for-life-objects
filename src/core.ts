import { couldBeDay } from './dates';
import { DAILY_TYPE, dailyFolderIn, defaultSchema, folderIn, folderVariants, paletteIn, stageIn, typeColorIn, type KitSchema } from './icor-kit';
/* The schema and the text rules, without Obsidian, so the tests run them in plain Node. */

export interface LinkSpec { to: string; many: boolean; /** what a person reads for the field, when the schema gives one */ label?: string }
export interface TypeSpec {
  label: string;
  /** the fields a fresh note shows under its title, after the required ones (1.18.0) */
  quick?: string[];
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
  /** the type's colour: a key of the schema's `palette` ("teams", "input"…), or a hex of the person's own; without it the
   *  type wears its folder's stage colour */
  color?: string;
  /** optional fields the New object form asks for (the fields someone gave a type they added) */
  ask?: string[];
  /** a kind of another type (a restaurant is a kind of company): it has that type's fields and links too, and counts as
   *  one wherever that type is asked for (a person's companies, @company/…) */
  extends?: string;
  /** the words an option is shown with, by field and value (`labels.status.active: "Started"`); the value stays as written */
  labels?: Record<string, Record<string, string>>;
  /** where a note of this type is made first (scaffold 9 Dec 2026: the artifact, `08 Workbench`): in a work folder of its
   *  own, `<made_in>/<YYYY-MM-DD> <Title>/<Title>.md`; its `folder` is where it lasts, filed there by the person's AI
   *  (file-artifact.py), never by Objects */
  made_in?: string;
}
export interface Schema {
  schema: number;
  common: string[];
  /** the fields any type may carry without listing them: `from`, the note an object was made in (scaffold 4 Dec 2026) */
  shared?: string[];
  /** the numbered folders, folder → what it holds (`rooms` in a schema from before the ICOR stages) */
  folders?: Record<string, string>;
  rooms?: Record<string, string>;
  /** the ICOR stages and their folders (Input, Control, Output; Refine has none) */
  stages?: Record<string, { label: string; color?: string; folders: string[]; about?: string }>;
  /** the colours a type can wear, key → hex: the four stages and `teams` (goals and projects) (2026-12-02) */
  palette?: Record<string, string>;
  my_life: string[];
  worlds?: { inner: string; outer: string };
  /** which file goes in which folder of the files folder, by extension: folder → its extensions (2026-11-30) */
  files?: Record<string, FileKind | string>;
  types: Record<string, TypeSpec>;
}

/** A folder of the files folder: the extensions that go there; `notes`: it may hold notes too; `any_file`: it takes any
 *  file inside it without claiming an extension (Artifacts, scaffold 9 Dec 2026: an artifact's note, its page and what
 *  the page uses). */
export interface FileKind { what?: string; extensions?: string[]; notes?: boolean; any_file?: boolean }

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

/** Words a file name never ends on: a slug cut after "about the" reads as cut mid-phrase (English and German). */
const DANGLING = new Set([
  'a', 'an', 'the', 'and', 'or', 'but', 'nor', 'so', 'to', 'of', 'in', 'on', 'at', 'for', 'with', 'about', 'from', 'by', 'as', 'into', 'onto',
  'over', 'under', 'after', 'before', 'between', 'through', 'without', 'than', 'via', 'per', 'my', 'your', 'our', 'his', 'her', 'their', 'its',
  'this', 'that', 'these', 'those', 'is', 'are', 'was', 'be',
  'der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einen', 'einem', 'einer', 'und', 'oder', 'mit', 'im', 'am', 'zu', 'zum', 'zur', 'von',
  'vom', 'für', 'fur', 'auf', 'über', 'uber', 'nach', 'bei', 'mein', 'meine',
]);
const SLUG_WORDS = 8, SLUG_CHARS = 60;

/** A journal slug: lower case, hyphenated, at most eight words and 60 characters, cut between words and never ending on
 *  a small word ("coffee-with-alex-rivera-about-the" ends "…-rivera", or runs on to the words after it). */
export function slugify(title: string): string {
  const all = title.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
    .split(/\s+/).filter(Boolean);
  const words: string[] = [];
  for (const w of all) {
    if (!words.length && w.length > SLUG_CHARS) { words.push(w.slice(0, SLUG_CHARS)); break; }
    if (words.length >= SLUG_WORDS || (words.length && [...words, w].join('-').length > SLUG_CHARS)) break;
    words.push(w);
  }
  while (words.length > 1 && DANGLING.has(words[words.length - 1] as string)) words.pop();
  return words.join('-');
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

/** A line as a title: no list marker, task box, heading hashes, trailing links or embeds. An embed (`![[Nadia Brooks]]`,
 *  an object shown in the line) is the object, not words, so it is left out: a line of only an embed has no title. */
export function lineTitle(line: string): string {
  // a line of only embeds is the object(s) it shows: no words; an embed among words reads as its name
  // ("Coffee with ![[Alex Rivera]] about the launch" is "Coffee with Alex Rivera about the launch"); one carried on at
  // the end ("… → ![[x]]") is left out like a carried-on link
  if (!line.replace(EMBED_ANY, ' ').replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, '').replace(/[\s→]+/g, '')) return '';
  return line.replace(/(?:\s*→\s*!\[\[[^\]]*\]\])+\s*$/, '').replace(EMBED_NAMED, (_m, t: string, shown?: string) => ` ${shown?.trim() || t.trim().split('/').pop()} `).replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, '').replace(/^#+\s+/, '').replace(CARRIED_ON, '')
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2').replace(/\[\[([^\]]+)\]\]/g, '$1').replace(/[*_~`=]/g, '').replace(/(?:\s*→)+\s*$/, '').replace(/\s+/g, ' ').trim();
}

/** Any embed in a line, `![[…]]`, to leave out of its words. */
const EMBED_ANY = /!\[\[[^\]]*\]\]/g;
/** An embed with its note and shown words: `![[People/Alex Rivera#Notes|Alex]]` gives "People/Alex Rivera", "Alex". */
const EMBED_NAMED = /!\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/g;
/** The notes a line embeds, in order, without heading or display text: `![[People/Nadia Brooks#Notes|Nadia]]` is
 *  "People/Nadia Brooks". */
export function lineEmbeds(line: string): string[] {
  const out: string[] = [];
  for (const m of line.matchAll(/!\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g)) {
    const t = (m[1] ?? '').trim();
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

/** One line of a daily note: where it is, its text, the notes it links, and the words a link shows for its note
 *  ("→ [[2026-12-02_coffee-with-alex|Coffee with Alex]]" gives "Coffee with Alex" for that entry). */
export interface DayLine { line: number; text: string; linked: string[]; shown: Record<string, string>; embeds: string[] }
/** The writing of a daily note, line by line: no frontmatter, no blank lines, no headings. */
export function dayLines(md: string): DayLine[] {
  const lines = md.split('\n');
  let i = 0;
  if (lines[0] === '---') { i = lines.indexOf('---', 1) + 1; if (i <= 0) i = 0; }
  const out: DayLine[] = [];
  for (; i < lines.length; i++) {
    const raw = lines[i] ?? '';
    if (!raw.trim() || /^#{1,6}\s/.test(raw) || /^```/.test(raw)) continue;
    const linked: string[] = [], shown: Record<string, string> = {};
    for (const m of raw.matchAll(/\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|([^\]]*))?\]\]/g)) {
      const t = (m[1] ?? '').trim();
      linked.push(t);
      if (m[2]?.trim() && !shown[t]) shown[t] = m[2].trim();
    }
    out.push({ line: i, text: raw, linked, shown, embeds: lineEmbeds(raw) });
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
  // a link field reads as what it holds: linked_people → People, not "linked people"
  const n = field.replace(/^linked_/, '').replace(/_/g, ' ').trim();
  return n.charAt(0).toUpperCase() + n.slice(1);
}

/* ─── @ mentions: create and link objects while you write ─────────────────────────────────────────────── */

export interface MentionTrigger { start: number; query: string }
/** "…in the call at @organization/my" → { start: index of @, query: "organization/my" }. An @ counts at the start of a
 *  line or after a space or bracket (never inside an e-mail address). One word always opens the list. A name may have
 *  spaces ("@Nadia Br", "@cedar valley med") while the words typed so far still name something: `matches` says whether
 *  any object, type or day does (the suggester hands in its vault). 1.24.3: a name that names nothing yet stays open too
 *  while it still looks like a name being written (letters, spaces, hyphens and apostrophes, up to five words): "@Sara
 *  Kim" offers "New person “Sara Kim”". It closes on a newline, a second @, a link, a double space, a digit or a sixth
 *  word, and on . , ; ! ? : at the end when nothing matches; Esc closes it for that @ (the suggester remembers it).
 *  After `type/` the name may have spaces as before: it is what a new object is called (2026-12-04). */
export function mentionTrigger(before: string, matches: (query: string) => boolean = () => false): MentionTrigger | null {
  const m = before.match(/(?:^|[\s([{"'])@([^@\n]{0,80})$/u);
  if (!m) return null;
  const query = m[1] ?? '';
  const hit = { start: before.length - query.length - 1, query };
  if (/[[\]|#^]/.test(query)) return null;
  // one word, as it always was
  if (/^[\p{L}\p{N}_-]*$/u.test(query)) return hit;
  // a day in words may have spaces and dots in it ("@next thursday", "@3.12."): only while it can still be a day
  if (/^[\p{L}\p{N}][\p{L}\p{N} ./-]{0,30}$/u.test(query) && couldBeDay(query)) return hit;
  // @type/… : the name of a new one may have spaces; it stops at punctuation no title has, when nothing matches
  if (/^[\p{L}\p{N}_-]+\//u.test(query)) return /[,;!?:]$/.test(query) && !matches(query) ? null : hit;
  if (!/^[\p{L}\p{N}_]/u.test(query) || /\s\s/.test(query)) return null;
  if (/[.,;!?:]$/.test(query) && !matches(query)) return null;
  // 1.24.3: a name being written stays open, whether or not it names anything yet ("@Sara Kim" → New person “Sara Kim”)
  if (nameBeingWritten(query)) return hit;
  // the words before the last space must still name something; the word being typed may not yet
  const cut = query.lastIndexOf(' ');
  if (cut < 0) return hit;
  return matches(query.slice(0, cut)) ? hit : null;
}

/** Whether the words after @ still look like a name being written (1.24.3): letters, hyphens and apostrophes, single
 *  spaces between, up to five words, a space after the last one allowed ("Sara Kim", "Mary-Jane O'Neil ", "Ludwig van
 *  Beethoven"). A digit, any other mark, or a sixth word is no name. */
export function nameBeingWritten(query: string): boolean {
  if (!/^\p{L}[\p{L}\p{M}'\u2019-]*(?: [\p{L}\p{M}'\u2019-]+)* ?$/u.test(query)) return false;
  return query.trim().split(' ').length <= 5;
}

/** A name's words for matching: folded (any case, accents away), split at spaces, dashes, slashes, brackets, quotes and
 *  dots; a comma or ! stays on its word, so "mike," is no start of "Mike". */
export const mentionWords = (t: string): string[] => fold(t).split(/[\s\-\u2013\u2014_/()[\]{}"'\u2018\u2019\u201c\u201d.&+]+/u).filter(Boolean);

/** How well a typed query names one of `names` (a title and its aliases): 0 the name starts with it, 1 every typed word
 *  starts a word of the name in order from its first word ("nadia br" → Nadia Brooks), 2 the same from a later word
 *  ("cedar med" → Cedar Valley Medical Center, "brooks" → Nadia Brooks); null when the words don't fit. */
export function mentionTier(names: readonly string[], query: string): number | null {
  const q = fold(query).replace(/\s+/g, ' ');
  const qw = mentionWords(query);
  if (!q || !qw.length) return null;
  let best: number | null = null;
  for (const name of names) {
    if (!name) continue;
    if (fold(name).replace(/\s+/g, ' ').startsWith(q)) return 0;
    const w = mentionWords(name);
    let at = -1, first = -1;
    for (const word of qw) {
      let i = at + 1;
      while (i < w.length && !(w[i] as string).startsWith(word)) i++;
      if (i >= w.length) { at = -2; break; }
      if (first < 0) first = i;
      at = i;
    }
    if (at === -2) continue;
    const tier = first === 0 ? 1 : 2;
    if (best === null || tier < best) best = tier;
  }
  return best;
}
export const mentionMatches = (names: readonly string[], query: string) => mentionTier(names, query) !== null;

/** The @ list's order: names that start with what was typed, then word by word (mentionTier), shorter names first among
 *  equals; then Obsidian's fuzzy match (fuzzyFilter) for what the words miss, best score first. */
/** A typo away (1.21.0, flow qualification: "@Pcao" found nothing): the query, three letters or more, is one edit from the
 *  start of a word of the name (a letter swapped with the next, one missing, one extra or one wrong), two edits from six
 *  letters on. Damerau–Levenshtein on the folded words, so "Pcao" finds Paco and "Mren" finds Maren. */
export function typoNear(names: readonly string[], query: string): boolean {
  const q = typoQuery(query);
  if (!q) return false;
  for (const name of names) for (const w of typoWords(name)) if (typoWord(q, w)) return true;
  return false;
}
/** The typed words as typoNear compares them (folded, no spaces); '' when too short for a typo (under three letters). */
export const typoQuery = (query: string): string => { const q = fold(query).replace(/\s+/g, ''); return q.length < 3 ? '' : q; };
/** How many edits a typo may be: one, two from six letters on. */
export const typoMax = (q: string): number => (q.length >= 6 ? 2 : 1);
/** A name's words as typoNear compares them (1.24.0: the vault index keeps them per note, so a typo is looked up among
 *  the vault's words, each once, not in every note's name). */
export const typoWords = (name: string): string[] => fold(name).split(/[\s\-_(),.]+/).filter(Boolean);
/** Is the folded query `q` (typoQuery) a typo away from the start of the folded word `w`? */
export function typoWord(q: string, w: string): boolean {
  const max = typoMax(q);
  for (const len of [q.length - 1, q.length, q.length + 1]) {
    if (len < 2 || len > w.length) continue;
    if (editDistance(q, w.slice(0, len)) <= max) return true;
  }
  return false;
}

function editDistance(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    const cost = a[i - 1] === b[j - 1] ? 0 : 1;
    let v = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, d[i - 2]![j - 2]! + 1);
    d[i]![j] = v;
  }
  return d[a.length]![b.length]!;
}

export function mentionRank<T>(items: T[], names: (x: T) => readonly string[], query: string, prepare?: FuzzyPrepare): T[] {
  if (!fold(query)) return items;
  const ranked = items.map((x, i) => ({ x, i, t: mentionTier(names(x), query), n: (names(x)[0] ?? '').length }))
    .filter((e) => e.t !== null).sort((a, b) => (a.t ?? 0) - (b.t ?? 0) || a.n - b.n || a.i - b.i).map((e) => e.x);
  const taken = new Set(ranked);
  const rest = items.filter((x) => !taken.has(x));
  const fuzzy = prepare
    ? fuzzyFilter(rest, (x) => names(x)[0] ?? '', query, prepare)
    : rest.filter((x) => names(x).some((n) => fold(n).includes(fold(query))));
  // a name a typo away comes before loose letter-by-letter matches ("@Pcao": Paco before "A podcast about…")
  const typos = items.filter((x) => !taken.has(x) && typoNear(names(x), query));
  const t = new Set(typos);
  return [...ranked, ...typos, ...fuzzy.filter((x) => !t.has(x))];
}

/** The name a new object made from an @ takes: its spaces and capitals as typed, ends trimmed; a person or company typed
 *  all in small letters gets a capital on each word ("nadia brooks" → "Nadia Brooks"), while "Ludwig van Beethoven"
 *  stays as it was typed. */
export function mentionName(type: string, typed: string): string {
  const name = typed.trim();
  if ((type !== 'person' && type !== 'company') || name !== name.toLowerCase()) return name;
  return name.split(' ').map((w) => (w ? w.charAt(0).toUpperCase() + w.slice(1) : w)).join(' ');
}

/** Words that never belong to a name, however they are written: the glue of a sentence (`@Mike said hi`). */
const NOT_NAME_WORDS = new Set(('a an and or but nor so yet if then than that this these those there here is are was were be been am ' +
  'do does did has have had would can could should shall might must not no yes to of in on at by for from with ' +
  'without about into onto over under after before since until up down out off again said says say told tells asked asks ' +
  'thinks thought wants wanted likes liked loves loved knows knew met meets called calls sent sends hi hello hey thanks ' +
  'thank please ok okay i me my mine we us our you your he him his she her it its they them their who what when where why how ' +
  'just also too very really today tomorrow yesterday now later soon').split(' '));
/** The small words inside a name (`Ludwig van Beethoven`, `Maria de la Cruz`): lower case, never first or last. */
const NAME_PARTICLES = new Set(['van', 'von', 'der', 'den', 'de', 'del', 'della', 'di', 'da', 'dos', 'das', 'du', 'la', 'le', 'ten', 'ter', 'bin', 'bint', 'al', 'ibn', 'y', 'zu']);
/** Objects 1.24.4: whether the words after @ look like a person's name, so Enter may make that person at once: one to
 *  three words, each starting with a capital letter (`Sara Kim`, `Mary-Jane O'Neil`, `Zoë`), a name's small words
 *  inside it (`Ludwig van Beethoven`), and no word that is the glue of a sentence (`Mike said hi`, `Mike Said Hi`). */
export function looksLikeName(typed: string): boolean {
  const words = typed.trim().split(/\s+/).filter(Boolean);
  if (!words.length || words.length > 3) return false;
  return words.every((w, i) => {
    const lower = w.toLowerCase();
    if (NAME_PARTICLES.has(w) && i > 0 && i < words.length - 1) return true;
    if (NOT_NAME_WORDS.has(lower)) return false;
    return /^\p{Lu}[\p{L}\p{M}'’-]*$/u.test(w);
  });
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

/** The ICOR stage a folder belongs to, from the schema's stages (the ICOR kit): "05 Contacts/People" → control; a
 *  folder under the name it had before the folder order of 2 Dec 2026 counts as the folder. */
export const stageOfFolder = (s: Schema, folder: string | null | undefined): string | null => stageIn(s as unknown as KitSchema, folder);

const HEX = /^#[0-9a-f]{3,8}$/i;
const isPlace = (k: string): k is Place => Object.prototype.hasOwnProperty.call(PLACES, k);

/** The schema's palette, key → hex: `palette` (2026-12-02), over the stages' own colours (a schema from before). */
export const paletteOf = (s: Schema): Record<string, string> => paletteIn(s as unknown as KitSchema);

export interface Light { place: Place | null; hex: string | null }

/** A palette key's light: INKLINE's place (its tokens: the light, and a text shade for ink and for paper) while the
 *  schema keeps INKLINE's colour for it, else the schema's own hex; null for a key the schema does not know. */
export function keyLight(s: Schema, key: string): Light | null {
  const hex = paletteOf(s)[key];
  if (isPlace(key) && (!hex || hex.toLowerCase() === PLACES[key].toLowerCase())) return { place: key, hex: null };
  return hex ? { place: null, hex } : null;
}

/** A type's light, from the ICOR kit's typeColor (its own `color`, a palette key or a hex of the person's own; else its
 *  parent's for a kind of a type, else its folder's stage), shown as INKLINE's place while it is INKLINE's colour for
 *  that key; neither when it lives outside the stages. */
export function typeLight(s: Schema, type: string): Light {
  const c = typeColorIn(s as unknown as KitSchema, type, PLACES);
  if (!c) return { place: null, hex: null };
  if (c.key && isPlace(c.key) && c.hex.toLowerCase() === PLACES[c.key].toLowerCase()) return { place: c.key, hex: null };
  return { place: null, hex: c.hex };
}

/** The hex a type shows now: its own, else its stage's light (for the colour picker, and for other plugins). */
export function typeHex(s: Schema, type: string): string | null {
  return typeColorIn(s as unknown as KitSchema, type, PLACES)?.hex ?? null;
}

/** What to write for a picked colour: the palette's key when it is one of the palette's colours, else the hex. */
export function colourKey(s: Schema, hex: string): string {
  const h = hex.trim().toLowerCase();
  return Object.entries(paletteOf(s)).find(([, v]) => v.toLowerCase() === h)?.[0]
    ?? (Object.keys(PLACES) as Place[]).find((k) => PLACES[k].toLowerCase() === h)
    ?? hex.trim();
}

/** The swatches a type can take: the schema's palette first, then INKLINE's other place lights; never the marker. */
export function typeSwatches(s: Schema): string[] {
  const seen = new Set<string>(), out: string[] = [];
  for (const h of [...Object.values(paletteOf(s)), ...Object.values(PLACES)]) if (!seen.has(h.toLowerCase())) { seen.add(h.toLowerCase()); out.push(h); }
  return out;
}

/** A type the person added here (New type writes "…, a type you added."); only those can be removed. Older ones carry
 *  a hex of their own as well; a palette key is never the mark, since every shipped type has one now. */
export function isAddedType(s: Schema, type: string, shipped?: Schema): boolean {
  const spec = s.types[type];
  if (!spec) return false;
  if (/a type you added\.\s*$/.test(spec.description ?? '')) return true;
  return !!spec.color && HEX.test(spec.color.trim()) && !!shipped && !shipped.types[type];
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

const DAY_WORDS: Record<string, string> = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };

/** What a habit's streak counts, by its rhythm (the Planner counts the times in a row it was done when due): days for a
 *  daily habit, weeks for a weekly one without set days, months for a monthly one, otherwise times. */
export function streakUnit(fm: Record<string, unknown> | undefined): 'day' | 'time' | 'week' | 'month' | null {
  const cadence = typeof fm?.cadence === 'string' ? fm.cadence.trim().toLowerCase() : '';
  const raw = fm?.cadence_days;
  const days = (Array.isArray(raw) ? raw : raw == null ? [] : [raw]).filter((d) => DAY_WORDS[String(d).trim().toLowerCase().slice(0, 3)]);
  if (cadence === 'daily') return 'day';
  if (cadence === 'weekly' && !days.length) return 'week';
  if (cadence === 'monthly') return 'month';
  return cadence ? 'time' : null;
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
  const known = new Set([...spec.fields, ...s.common, ...(s.shared ?? [])]);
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
    // its stage's colour, as a palette key (the description marks it as one you added: only those can be removed)
    color: stageOfFolder(s, folder) ?? 'control',
  };
  if (!parent) {
    const template = ['---', `type: ${id}`, ...extra.map((f) => `${f}: `), 'created: {{date}}', ...Object.keys(links).map((f) => `${f}: []`), 'tags: []', '---', ''].join('\n');
    return { id, spec, template };
  }
  // a kind of another type: its fields and links first, then the new ones; the form asks the parent's plain fields too
  const kind = withParent(s, spec, input.kindOf ?? null);
  // it wears its parent's colour (a kind of goal is purple like goals)
  if (parent?.color) kind.color = parent.color;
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

/** The folder of the daily notes. A folder the member typed in Objects' settings stays. Otherwise (empty, or one of the
 *  folder's earlier names) it follows the vault through the ICOR kit: Obsidian's Daily notes setting, then the schema's
 *  daily-note type, then an old default the member saved, then the names the folder had, the first that exists; with
 *  none there, the setting's or the schema's. No folder name is written here: the kit holds them. */
/** The daily notes folder of the schema Objects was built with. Read once (1.24.0): defaultSchema() hands out a fresh
 *  deep copy of the whole schema, and this was asked on every keystroke and for every row of a list (the scale test:
 *  180 ms of 440 ms of Objects' work while typing went into those copies). */
let shippedHome: string | null = null;
const shippedDailyHome = (): string => (shippedHome ??= folderIn(defaultSchema(), DAILY_TYPE) ?? '');
export function dailyFolderFor(saved: string, exists: (path: string) => boolean, from: { core?: string | null; schema?: string | null } = {}): string {
  const own = (saved ?? '').trim().replace(/\/+$/, '');
  const home = shippedDailyHome();
  if (own && !folderVariants(home).includes(own)) return own;
  return dailyFolderIn({ core: from.core ?? null, schema: from.schema ?? null, also: own || null, exists });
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
  const out = [folderIn(s as unknown as KitSchema, DAILY_TYPE) ?? shippedDailyHome(), ...(s.stages?.output?.folders ?? ['07 Planner'])].filter(Boolean);
  return [
    '# Every object in one place: the hundred changed last first, then all of them, and one view per type. ICOR Objects',
    '# adds a view for each type you add. The bases in the type folders (Projects.base, People.base…) show each type',
    '# with all its fields.',
    // 1.24.3: a folder's own page (README, type folder-readme) is no object, in any view
    'filters:', '  and:', '    - file.ext == "md"', '    - file.hasProperty("type")', '    - note.type != "folder-readme"', '    - not:',
    '        - file.inFolder("_System")', ...out.map((f) => `        - file.inFolder(${q(f)})`),
    'properties:', '  file.name:', '    displayName: "Name"', '  note.type:', '    displayName: "Type"',
    '  note.created:', '    displayName: "Created"', '  note.tags:', '    displayName: "Tags"',
    '  file.mtime:', '    displayName: "Changed"',
    // 1.24.0 (ICOR-83): the first view is a narrow one, the hundred objects changed last; "All objects" is the next.
    // (At 20,000 notes it draws fewer rows but opens only a little faster: Bases reads every file whatever the limit.)
    'views:', '  - type: table', '    name: "Recently changed"', '    filters:', '      and:',
    ...['journal', 'capture'].map((t) => `        - note.type != ${q(t)}`),
    '    order:', '      - file.name', '      - note.type', '      - file.mtime',
    '    sort:', '      - property: file.mtime', '        direction: DESC', '    limit: 100',
    '  - type: table', '    name: "All objects"', '    filters:', '      and:',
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

/** The folders of the files folder that take any file inside them (`any_file`: Artifacts), so nothing in them is moved
 *  by its extension; they claim no extension, so nothing is ever sent there either. */
export function anyFileKinds(s: Pick<Schema, 'files'>): Set<string> {
  return new Set(Object.entries(s.files ?? {}).filter(([, v]) => !!v && typeof v === 'object' && v.any_file === true).map(([k]) => k));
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
  if (!((parts[1] ?? '') in kinds) || anyFileKinds(s).has(parts[1] ?? '')) return null;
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
export function viewTypes(views: unknown, s: Schema, baseFilters?: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!Array.isArray(views)) return out;
  // a type a filter rules out (under `not`) is no type the view shows
  const kept = (f: unknown): unknown => (Array.isArray(f) ? f.map(kept) : f && typeof f === 'object' ? Object.fromEntries(Object.entries(f).filter(([k]) => k !== 'not').map(([k, v]) => [k, kept(v)])) : f);
  const typesIn = (f: unknown) => new Set(filterTexts(kept(f)).flatMap((x) => [...x.matchAll(TYPE_IS)].map((m) => m[1] as string)).filter((t) => s.types[t]));
  // the base's own filters hold for every view (1.15.0: the shipped bases filter by type once, for all their views)
  const base = typesIn(baseFilters);
  for (const v of views as { name?: unknown; filters?: unknown }[]) {
    if (!v || typeof v.name !== 'string') continue;
    const own = typesIn(v.filters);
    const asked = own.size ? own : base;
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
export function lookClasses(o: { typedLinks: boolean; showTypeProperty: boolean; hideDailyProperties?: boolean }): Record<string, boolean> {
  return { 'ico-typed-on': o.typedLinks, 'ico-hide-type': !o.showTypeProperty, 'ico-hide-daily-props': o.hideDailyProperties !== false };
}

/* ─── editing a type: its name, icon, colour, folder and properties ────────────────────────────────────────────── */

/** The colours a type can take without a schema: INKLINE's place lights, none of them the orange marker, which stays for
 *  the one thing a view points at (typeSwatches adds the schema's palette). */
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
  if (e.color !== null && !/^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(e.color) && !/^[a-z][a-z0-9_-]*$/.test(e.color)) throw new Error(`${e.color} is not a colour`);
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

/* ─── a base's values in words (1.15.0, ICOR-69: "Bases in the INKLINERL look") ─────────────────────────────────── */

/** Words for options the schema gives no label (5 Dec 2026: a goal is Open or Achieved, a habit Active, Paused or
 *  Stopped). The schema's own `labels` always win. */
const OPTION_WORDS: Record<string, string> = { 'not-achieved': 'Open', achieved: 'Achieved', abandoned: 'Stopped' };

/** How an option reads: the schema's label for it (its type's, else the type it extends), else Objects' word, else the value
 *  as words ("service-provider" → "Service provider"). "" for no value. */
export function optionLabel(s: Schema, type: string | null, field: string, value: string): string {
  const v = value.trim();
  if (!v) return '';
  const own = type ? inLine(s, type, (x) => { const l = x.labels?.[field]?.[v]; return typeof l === 'string' && l.trim() ? l.trim() : undefined; }) : null;
  if (own) return own.value;
  if (OPTION_WORDS[v]) return OPTION_WORDS[v];
  const w = v.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
  return w.charAt(0).toUpperCase() + w.slice(1);
}

/** The work states INKLINERL draws by shape (the kit's WorkState). */
export type BaseWorkState = 'captured' | 'open' | 'started' | 'paused' | 'done' | 'dropped';
const STATE_OF: Record<string, BaseWorkState> = {
  inbox: 'captured', captured: 'captured', new: 'captured',
  draft: 'open', open: 'open', todo: 'open', planned: 'open', 'not-started': 'open', 'not-achieved': 'open', idea: 'open', someday: 'open',
  active: 'started', started: 'started', doing: 'started', 'in-progress': 'started', ongoing: 'started',
  paused: 'paused', waiting: 'paused', 'on-hold': 'paused', blocked: 'paused',
  done: 'done', achieved: 'done', finished: 'done', complete: 'done', completed: 'done',
  dropped: 'dropped', abandoned: 'dropped', cancelled: 'dropped', canceled: 'dropped', stopped: 'dropped',
};

/** The shape a status value is drawn with, or null: only a `status` field that is a list of options in the schema, and only
 *  a value of that list. Done is the one state with a colour (green); the rest are greys. */
export function workStateOf(s: Schema, type: string | null, field: string, value: string): BaseWorkState | null {
  if (field !== 'status' || !type) return null;
  const list = inLine(s, type, (x) => x.values[field]);
  const v = value.trim();
  if (!list || !list.value.includes(v)) return null;
  return STATE_OF[v.toLowerCase()] ?? null;
}

/** A file name without the type it carries only to stay unique ("Company (Key Element)" → "Company"): only a type's own
 *  label in brackets at the end goes, so "QuoteForge 2 (AI pricing)" stays whole. */
export function bareName(name: string, s: Schema): string {
  const m = /^(.*\S)\s*\(([^()]+)\)$/.exec(name.trim());
  if (!m) return name;
  const said = (m[2] as string).trim().toLowerCase();
  const isType = Object.entries(s.types).some(([id, spec]) => [id, spec.label].some((x) => typeof x === 'string' && x.toLowerCase() === said));
  return isType ? (m[1] as string) : name;
}

/** The name a person reads for an object in a base or a chip: its `name` or `title` property when it has one, else its file
 *  name without a type suffix. */
export function objectName(fm: Record<string, unknown> | null | undefined, basename: string, s: Schema): string {
  for (const k of ['name', 'title']) {
    const v = fm?.[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return bareName(basename, s);
}

/** A base's result count in the words of its type ("13 results" → "13 goals", "1 result" → "1 person"): only the number
 *  Obsidian counted, nothing more. Null when there is no number or no single type (Obsidian's words stay). */
export function countWords(text: string, type: string | null, s: Schema): string | null {
  const spec = type ? s.types[type] : undefined;
  const m = /(\d[\d.,\u00a0\u202f\s]*)/.exec(text);
  // one number only: "20 of 130" is Obsidian's sentence, not a count to reword
  if (!spec || !type || !m || /\d/.test(text.slice((m.index ?? 0) + (m[1] as string).length))) return null;
  const shown = (m[1] as string).trim();
  const n = Number(shown.replace(/[^\d]/g, ''));
  if (!Number.isFinite(n)) return null;
  return `${shown} ${n === 1 ? noun(type, spec.label) : nounPlural(type, spec.label)}`;
}

/** Each view's group field by its name ("By status" → "status"), from a base's `views`; a formula or file property is kept
 *  with its prefix, a note property without. */
export function viewGroups(views: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!Array.isArray(views)) return out;
  for (const v of views as { name?: unknown; groupBy?: unknown }[]) {
    const g = v?.groupBy as { property?: unknown } | undefined;
    if (!v || typeof v.name !== 'string' || typeof g?.property !== 'string' || !g.property.trim()) continue;
    out[v.name] = g.property.trim().replace(/^note\./, '');
  }
  return out;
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
// (small letters first, then ß as ss: a capital ẞ becomes ß, then ss too)
const fold = (t: string) => t.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/ß/g, 'ss').trim();
/** A name folded for matching (any case, accents away, ß as ss, ends trimmed): what the vault index keeps per note. */
export const foldName = fold;

/** Obsidian's fuzzy search (prepareFuzzySearch), handed in so this file runs without Obsidian. */
export type FuzzyPrepare = (query: string) => (text: string) => { score: number } | null;

/** Objects' search, as Obsidian's own pickers search (1.6.4): Obsidian's fuzzy match, best score first (the list's own
 *  order between equals), on words folded first (any case, accents away, ß as ss), so "cafe" finds "Café" on every
 *  Obsidian Objects runs on, not only on 1.15.1, which folds accents itself. An empty query keeps every item. */
export function fuzzyFilter<T>(items: T[], text: (x: T) => string, query: string, prepare: FuzzyPrepare): T[] {
  const q = fold(query);
  if (!q) return items;
  const match = prepare(q);
  return items.map((x, i) => ({ x, i, r: match(fold(text(x))) })).filter((e) => e.r)
    .sort((a, b) => (b.r?.score ?? 0) - (a.r?.score ?? 0) || a.i - b.i).map((e) => e.x);
}

/** With Obsidian's fuzzy search when it is handed in (fuzzyFilter); else starts-with first, then contains, the list's
 *  own order inside each (plain Node, the tests). */
function filtered<T>(items: T[], text: (x: T) => string, query: string, prepare?: FuzzyPrepare): T[] {
  if (prepare) return fuzzyFilter(items, text, query, prepare);
  const q = fold(query);
  if (!q) return items;
  const starts = items.filter((x) => fold(text(x)).startsWith(q));
  return [...starts, ...items.filter((x) => !starts.includes(x) && fold(text(x)).includes(q))];
}

/** One row of a picker: an option (marked when it is the value), a value outside the list (`off`, with the option it is
 *  a case away from), adding what was typed as an option, or creating a note of that name. */
/** `none`: "No goal", the empty value of a one-link field (INKLINERL 1.10.0); `create` with no value: "New goal…". */
export interface PickRow { kind: 'option' | 'off' | 'add' | 'create' | 'none'; value: string; on?: boolean; near?: string; hint?: string }

/** The rows of a closed list's picker. A value outside the list comes first, flagged and left as it is. */
export function optionRows(options: string[], current: unknown, query: string, prepare?: FuzzyPrepare): PickRow[] {
  const have = currentValues(current);
  const off: PickRow[] = have.filter((v) => !options.includes(v)).map((v) => {
    const near = options.find((o) => fold(o) === fold(v));
    return near ? { kind: 'off', value: v, near } : { kind: 'off', value: v };
  });
  const rows: PickRow[] = [
    ...filtered(off, (r) => r.value, query, prepare),
    ...filtered(options, (o) => o, query, prepare).map((o): PickRow => ({ kind: 'option', value: o, on: have.includes(o) })),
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

/** What a link chip's tooltip says (1.6.6): a link written with its folder path, that path, always (the chip shows only
 *  the name); any other chip, its whole name, and only when the chip cut it with "…"; null when there is nothing to add. */
export function pillTip(href: string, shown: string, cut: boolean): string | null {
  const h = href.trim(), name = shown.trim();
  if (h && h !== name && pillText(h, h) === name) return h;
  return cut && name ? name : null;
}

/** Whether a one-line box cut its text ("…"): its text is wider than the box, past rounding. */
export function isCut(scrollWidth: number, clientWidth: number): boolean {
  return scrollWidth - clientWidth > 1;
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
export function linkRows(notes: { name: string; type?: string | null }[], current: unknown, query: string, canCreate: boolean, prepare?: FuzzyPrepare): PickRow[] {
  const have = (Array.isArray(current) ? (current as unknown[]) : [current]).map(linkName).filter((x): x is string => !!x);
  const names = new Set(notes.map((n) => n.name));
  const off = have.filter((h) => !names.has(h)).map((h): PickRow => ({ kind: 'off', value: h }));
  const rows: PickRow[] = [
    ...filtered(off, (r) => r.value, query, prepare),
    ...filtered(notes, (n) => n.name, query, prepare).map((n): PickRow => (n.type ? { kind: 'option', value: n.name, on: have.includes(n.name), hint: n.type } : { kind: 'option', value: n.name, on: have.includes(n.name) })),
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

/* ─── dated objects: a readable title and the date as a badge (0.11.0, 2026-11-28) ──────────────────────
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
  const words = rejoinContractions(slug.replace(/[-_]+/g, ' ').trim().split(/\s+/).filter(Boolean), corpus);
  return words.map((w, i) => {
    let out = w;
    const low = w.toLowerCase();
    const own = low.match(new RegExp(`^(.+)([${APOSTROPHES}])s$`, 'u'));
    if (nameWords.has(low)) out = nameWords.get(low) as string;
    else if (own && nameWords.has(own[1] as string)) out = `${nameWords.get(own[1] as string)}${own[2]}s`;
    else if (low.endsWith('s') && nameWords.has(low.slice(0, -1))) out = `${nameWords.get(low.slice(0, -1))}'s`;
    else {
      const capitals = (word: string, lowWord: string) => {
        const esc = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const seen = [...corpus.matchAll(new RegExp(`(?<![\\p{L}\\p{N}])${esc}(?![\\p{L}\\p{N}])`, 'giu'))]
          .filter((m) => !(FUNCTION_WORDS.has(lowWord) && /(^|[.!?:]\s*|\n\s*)$/.test(corpus.slice(Math.max(0, (m.index ?? 0) - 4), m.index ?? 0))))
          .map((m) => m[0]);
        return seen.length && seen.every((x) => x !== x.toLowerCase()) ? (seen[0] as string) : null;
      };
      // "sam's": as the note writes it, else its name as the note writes that ("Sam turns six" → "Sam's")
      const base = own ? capitals(w.slice(0, (own[1] as string).length), own[1] as string) : null;
      out = capitals(w, low) ?? (base && own ? `${base}${own[2]}s` : w);
    }
    return i === 0 ? out.charAt(0).toUpperCase() + out.slice(1) : out;
  }).join(' ');
}

/* ICOR Journal 1.4.3's title restore (R3-29, ported for R3-31): a slug has no apostrophes (GL-1003: lower case letters,
   digits and hyphens), so "Ella's" is "ella-s"; the title puts the apostrophe back. Keep in step with ICOR Journal's
   src/text.ts. */
/** The apostrophes a member types: straight, curly (right and left) and the modifier letter. */
const APOSTROPHES = "'\u2019\u2018\u02bc";

/** The ends of contractions a slug splits off ("ella-s", "don-t", "we-re", "i-ll", "i-ve", "she-d", "i-m"), with
 *  the words each may follow (null: any word of letters, for a possessive). So "vitamin d" or "plan b" stay as they are. */
const PRONOUNS = ['i', 'you', 'we', 'they', 'he', 'she', 'it', 'who', 'that', 'there', 'what'];
const CONTRACTION_ENDS = new Map<string, Set<string> | null>([
  ['s', null],
  ['t', new Set(['don', 'doesn', 'didn', 'can', 'won', 'isn', 'aren', 'wasn', 'weren', 'haven', 'hasn', 'hadn', 'couldn', 'wouldn', 'shouldn', 'mustn', 'ain'])],
  ['re', new Set(PRONOUNS)], ['ll', new Set(PRONOUNS)], ['ve', new Set(PRONOUNS)], ['d', new Set(PRONOUNS)], ['m', new Set(['i'])],
]);

/** Joins a contraction a slug split ("ella s" → "ella's", "don t" → "don't"), with the apostrophe the note's own
 *  words use for it (’ or '), else the straight one. Only after a word of letters, so "plan b" or "5 m" stay. */
function rejoinContractions(words: string[], corpus: string): string[] {
  const out: string[] = [];
  for (const w of words) {
    const prev = out[out.length - 1];
    const after = CONTRACTION_ENDS.get(w.toLowerCase());
    if (prev && after !== undefined && /^\p{L}+$/u.test(prev) && (after === null || after.has(prev.toLowerCase()))) {
      const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const typed = corpus.match(new RegExp(`(?<![\\p{L}\\p{N}])${esc(prev)}([${APOSTROPHES}])${esc(w)}(?![\\p{L}\\p{N}])`, 'iu'));
      out[out.length - 1] = `${prev}${typed?.[1] ?? "'"}${w}`;
    } else out.push(w);
  }
  return out;
}

/** A dated note's title as words from its file name ("2026-12-02_coffee-with-alex-rivera" → "Coffee with Alex Rivera"),
 *  names taking the capitals its links give them; null for a name with no date in front. */
export function datedTitle(basename: string, fm: Record<string, unknown> | null | undefined): string | null {
  const d = datedName(basename);
  return d ? readableTitle(d.slug, '', linkedNames(fm)) : null;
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
 *  on the Planner, its priority, the note it is for and the task it is part of. `fmtDay` says a day ("Fri 4 Dec"). */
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

/* ─── a line carried on: what it already links, the journal's four, the day's own notes (3.0 qualification) ─── */

/** The "→ [[what it became]]" marks at the end of a line that was carried on, one per time. */
const CARRIED_ON = /(?:\s*→\s*\[\[[^\]]+\]\])+\s*$/;

/** The words of a line without the marks it got when it was carried on. */
export const withoutCarried = (line: string) => line.replace(CARRIED_ON, '');

/** The notes a line links to, in order, once each: "[[People/Alex Rivera|Alex]]" gives "People/Alex Rivera". What the
 *  line already became (its "→ [[…]]" marks) is not something it is about. */
export function lineLinks(line: string): string[] {
  const out: string[] = [];
  for (const m of withoutCarried(line).matchAll(/!?\[\[([^\]|#^]+)(?:[#^][^\]|]*)?(?:\|[^\]]*)?\]\]/g)) {
    if (m[0].startsWith('!')) continue;   // an embedded picture is not a link to an object
    const t = (m[1] ?? '').trim();
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

/** What a new object of `type` should link to, from the notes a line links (each with its type): every link field of
 *  the type takes the notes of the kind it points to; a field for one keeps the first. */
export function prefillLinks(s: Schema, type: string, found: { name: string; type: string | null }[]): Record<string, string[]> {
  const spec = s.types[type];
  const out: Record<string, string[]> = {};
  if (!spec) return out;
  for (const [field, link] of Object.entries(spec.links)) {
    const names = found.filter((f) => f.type && isA(s, f.type, link.to)).map((f) => f.name);
    if (names.length) out[field] = link.many ? [...new Set(names)] : names.slice(0, 1);
  }
  return out;
}

/** The type a new journal entry starts with, as ICOR Journal 1.14.4 starts its own (entryKind): Interaction when a person
 *  is linked, else Note (1.22.1, 6 Dec 2026: an entry is a Note until you choose; it was Thought). */
export const defaultJournalType = (links: Record<string, string[]>) => (links.linked_people?.length ? 'interaction' : 'note');

/** The type a note gets when it becomes a journal entry through "Choose its type later" (applyType, 1.22.2): the same
 *  rule as a new entry's, from the notes it already links (each with its type): Interaction when one is a person (or a
 *  kind of person), else Note. It always wrote Note. */
export const journalTypeFromLinks = (s: Schema, found: { name: string; type: string | null }[]) => defaultJournalType(prefillLinks(s, 'journal', found));

/** The note a link value names, as written: `[[Ann Lee|Ann]]`, `"[[People/Ann Lee.md#x]]"` → `People/Ann Lee` (no
 *  brackets, alias, heading, block or `.md`). */
export const linkNote = (v: unknown): string => String(v).trim().replace(/^\[\[|\]\]$/g, '').split(/[|#^]/)[0]!.replace(/\.md$/i, '').trim();

/** A list of links with `add` put in, only adding (1.22.3, as People from what you write): a link whose note is already
 *  there is not added twice; nothing is removed or reordered. `same` says which note a link is (applyTypeTo gives the
 *  resolved file, so a path-form link and an alias of the same note count as one); without it, the written name. A
 *  single value becomes the list's first item; an empty one an empty list. */
export function addLinksTo(current: unknown, add: string[], same: (link: string) => string = (l) => linkNote(l).toLowerCase()): unknown[] {
  const list: unknown[] = Array.isArray(current) ? (current as unknown[]).slice() : current == null || current === '' ? [] : [current];
  const have = new Set(list.map((v) => same(String(v))));
  for (const l of add) { const k = same(l); if (k && !have.has(k)) { have.add(k); list.push(l); } }
  return list;
}

/** A path not taken: `p` itself, else `<stem>-2.<ext>`, `-3`… (1.22.3: a second journal entry the same day with the same
 *  slug gets `…_untitled-2.md`). */
export function freePath(p: string, taken: (path: string) => boolean): string {
  if (!taken(p)) return p;
  const dot = p.lastIndexOf('.'), stem = dot > p.lastIndexOf('/') ? p.slice(0, dot) : p, ext = dot > p.lastIndexOf('/') ? p.slice(dot) : '';
  for (let n = 2; ; n++) if (!taken(`${stem}-${n}${ext}`)) return `${stem}-${n}${ext}`;
}

/** The words a dated entry's slug comes from when a note becomes one: its title, else its first line of words (no
 *  properties, heading marks, list marks or link brackets), else "untitled". */
export function journalSlugTitle(basename: string, titled: boolean, text: string): string {
  if (titled) return basename;
  const body = text.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '');
  let fence: string | null = null;
  for (const raw of body.split(/\r?\n/)) {
    // a code block is no words (1.22.3 review): its lines, fences included, are skipped
    const f = /^\s*(`{3,}|~{3,})/.exec(raw)?.[1];
    if (fence) { if (f && f[0] === fence[0] && f.length >= fence.length) fence = null; continue; }
    if (f) { fence = f; continue; }
    const line = raw.replace(/^\s*(?:>\s*)+/, '').replace(/^\[![^\]]*\][+-]?\s*/, '')
      .replace(/^\s*(?:#+\s+|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)/, '').replace(/!\[\[[^\]]*\]\]/g, '')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/<?\b[a-z][a-z0-9+.-]*:\/\/[^\s>]+>?/gi, '')
      .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2').replace(/\[\[([^\]]+)\]\]/g, '$1').replace(/`[^`]*`/g, '').trim();
    if (slugify(line)) return line;
  }
  return 'untitled';
}

/** The command id of "New note (choose its type later)" (1.22.2). It was `new-note`, which the per-type "New note" (type
 *  note) registers too: Obsidian keeps the last one, so that id made a typed note in 04 Notes. The per-type ids stay as
 *  they are (hotkeys people set on them keep working). */
export const UNTYPED_NOTE_COMMAND = 'new-untyped-note';
/** Objects' own command ids that start with `new-`: a type's "New <type>" never takes one of them (a type named
 *  "untyped-note", "object" or "type" gets no New command rather than replacing Objects' own). */
export const OWN_NEW_COMMANDS: ReadonlySet<string> = new Set(['new-object', 'new-type', UNTYPED_NOTE_COMMAND]);
/** Objects' own command ids that start with `line-to-`: a type's "Make this line a <type>" never takes one of them. */
export const OWN_LINE_COMMANDS: ReadonlySet<string> = new Set(['line-to-object', 'line-to-task']);
/** The id of a type's "New <type>" command, or null when that id is one of Objects' own. */
export const newTypeCommandId = (type: string): string | null => (OWN_NEW_COMMANDS.has(`new-${type}`) ? null : `new-${type}`);

/** A note's file from its type's `path` in the schema ("YYYY/MM/YYYY-MM-DD_<slug>.md" for a journal entry), inside its
 *  folder: the day's parts, the title as a slug or as a name. Null for a type without one (its file is "<title>.md"). */
export function pathFromPattern(pattern: string | undefined, day: string, title: string): string | null {
  if (!pattern || !/YYYY|<slug>|<Title>|<Name>/i.test(pattern)) return null;
  const [y = '', m = '', d = ''] = day.split('-');
  const name = safeName(title);
  return pattern.replace(/YYYY-MM-DD/g, day).replace(/YYYY/g, y).replace(/MM/g, m).replace(/DD/g, d)
    .replace(/<slug>/g, slugify(title) || 'entry').replace(/<(Title|Name|title|name)>/g, name);
}

/** Where a note of a type made in a work folder first (`made_in`, the artifact) is made: its own dated folder in
 *  `made_in`, `<made_in>/<YYYY-MM-DD> <Title>`, and in it `<Title>.md` (as new-entity.py makes it). Null for any other
 *  type, or a title with no name in it. */
export function madeInPath(spec: Pick<TypeSpec, 'made_in'> | undefined, day: string, title: string): { folder: string; file: string } | null {
  const bench = typeof spec?.made_in === 'string' ? spec.made_in.trim().replace(/^\/+|\/+$/g, '') : '';
  const name = safeName(title);
  if (!bench || !name) return null;
  return { folder: `${bench}/${day} ${name}`, file: `${name}.md` };
}

/** A made-in note renamed in its own work folder (its title typed into the inline title): the folder its work folder
 *  should be renamed to, `<made_in>/<YYYY-MM-DD> <new title>`, or null when the rename is anything else (another
 *  folder, the same name, a work folder not named after the old title). */
export function madeInFolderAfter(made_in: string | undefined, oldPath: string, newPath: string): string | null {
  const bench = typeof made_in === 'string' ? made_in.trim().replace(/^\/+|\/+$/g, '') : '';
  if (!bench) return null;
  const parse = (p: string) => {
    const m = /^(.*)\/(\d{4}-\d{2}-\d{2}) ([^/]+)\/([^/]+)\.md$/.exec(p);
    return m && m[1] === bench ? { day: m[2] ?? '', folderTitle: m[3] ?? '', name: m[4] ?? '' } : null;
  };
  const a = parse(oldPath), b = parse(newPath);
  if (!a || !b || a.day !== b.day || a.folderTitle !== b.folderTitle || a.folderTitle !== a.name || a.name === b.name) return null;
  return `${bench}/${b.day} ${b.name}`;
}

/** The day a note was made: its `created` property when that is a day, else the file's creation time. */
export function createdDay(created: unknown, ctime: number): string {
  if (typeof created === 'string' && /^\d{4}-\d{2}-\d{2}/.test(created.trim())) return created.trim().slice(0, 10);
  if (created instanceof Date && !isNaN(created.getTime())) return dayKey(created);
  return dayKey(new Date(ctime));
}

/** A folder's own page (README, a folder-readme note) is not something a day made. */
export const isFolderPage = (basename: string, type: string | null | undefined) => /^readme$/i.test(basename.trim()) || type === 'folder-readme';

/** Whether a path is in the daily notes folder (where a note's Properties box stays hidden). */
export const inDailyFolder = (path: string, folder: string) => {
  const f = folder.replace(/^\/+|\/+$/g, '');
  return !!f && path.startsWith(`${f}/`);
};

/** A link field as a person reads it: the schema's own label when it has one, else the field in words. */
export const linkLabel = (field: string, link?: { label?: string } | null) => link?.label?.trim() || fieldLabel(field);

/** Whether the vault needs a Connections panel placed: only when it has none (never a second copy). */
export const needsConnectionsPanel = (open: number) => open === 0;

/** A journal entry's title in words: what it is about as it was typed when the file name still says so, else the words
 *  of its file name, with the capitals the line and its links give them. */
export function entryTitle(basename: string, typed: string, words: string | null, names: string[]): string {
  const d = datedName(basename);
  if (!d) return basename;
  if (typed.trim() && slugify(typed) === d.slug) return typed.trim();
  return readableTitle(d.slug, `${typed}\n${words ?? ''}`, names.map((n) => n.split('/').pop() ?? n));
}

/** Where a dropdown under a field goes (run 3, #3): below it, unless it would cover the dialog's foot (its keys and
 *  buttons) or run out of the window; then above it when it fits there; else on the side with more room, cut to fit
 *  (`max`, a list that scrolls). `foot`: the top of the dialog's foot, null outside a dialog. All in window pixels. */
export function dropPlace(o: { top: number; bottom: number; height: number; foot: number | null; viewH: number; gap?: number; pad?: number }): { side: 'below' | 'above'; max: number | null } {
  const gap = o.gap ?? 4, pad = o.pad ?? 8;
  const floor = Math.min(o.foot === null ? Infinity : o.foot - gap, o.viewH - pad);
  if (o.bottom + gap + o.height <= floor) return { side: 'below', max: null };
  const above = o.top - gap - pad;
  if (o.height <= above) return { side: 'above', max: null };
  const below = floor - o.bottom - gap;
  return below >= above ? { side: 'below', max: Math.max(0, below) } : { side: 'above', max: Math.max(0, above) };
}

/** One key cap per chord (run 3, #12): ['⌘', '↵'] is one cap, "⌘↵"; ['↑', '↓'] is "↑↓", as the @ menu draws it. */
export const chordText = (keys: string[]) => keys.join('');

/** The key footer every picker of Objects shows (run 3, #11), as the @ menu: ↑↓ choose · ↵ what Enter does · esc close. */
export const pickerKeys = (enter = 'pick', esc = 'close') => [
  { command: '↑↓', purpose: 'choose' },
  { command: '↵', purpose: enter },
  { command: 'esc', purpose: esc },
];

/** The names a link field links already (R3-21): `[[Family]]`, `"[[03 My Life/Key Elements/Family|Family]]"` → Family. */
export function linkedInField(cur: unknown): Set<string> {
  return new Set(currentValues(cur).map((v) => (linkName(v) ?? v).toLowerCase()));
}

/** What the Add a link picker asks (R3-21): "Link a Key Element", and the field's own name when it says more than the
 *  type ("Link a person (Mentor)"); never "Find a Key Element for Key Elements". */
export function linkPrompt(type: string, typeLabel: string, fieldLabel: string): string {
  const f = fieldLabel.trim().toLowerCase();
  const same = !f || f === noun(type, typeLabel).toLowerCase() || f === nounPlural(type, typeLabel).toLowerCase() || f === typeLabel.toLowerCase();
  return `Link ${aNoun(type, typeLabel)}${same ? '' : ` (${fieldLabel.trim()})`}`;
}

/** A line command's name (R3-19): one verb for every one, "Make this line a goal", as "Make this line a task" and
 *  "Make this line an object". */
export const lineCommandName = (what: string) => `Make this line ${/^[aeiou]/i.test(what) ? 'an' : 'a'} ${what}`;

/** A dropdown stays under its field in a dialog (run 3 round 2, N3): how much room the dialog's body must gain above its
 *  foot so a list of `height` fits between the field's `bottom` and the foot's top. 0: it fits already. */
export const roomNeeded = (bottom: number, height: number, foot: number, gap = 5) => Math.max(0, Math.ceil(bottom + gap + height - (foot - gap)));

/** When the dialog cannot grow (it is as tall as the window lets it be), how far its body scrolls up to make that room:
 *  never so far that the field's own label leaves the top of the dialog (`labelTop` and `viewTop` in window pixels). */
export const scrollFor = (overlap: number, labelTop: number, viewTop: number, pad = 8) => Math.max(0, Math.min(overlap, Math.floor(labelTop - viewTop - pad)));

/** The start of a highlight's quote, on one line: whole words up to `max` characters, then "…" (R3-31, as ICOR Focus). */
export function quoteStart(text: string, max = 60): string {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max + 1);
  const at = cut.lastIndexOf(' ');
  return `${(at > max * 0.5 ? cut.slice(0, at) : t.slice(0, max)).replace(/[\s,.;:–-]+$/, '')}…`;
}

/** A PDF highlight's name (R3-31): the start of its quote, else "Area on p. 1 of Why your notes need a home" for an area
 *  highlight, never its file name ("2026-12-02-164813-p1-ymu9") unless it has nothing else. */
export function highlightName(fm: Record<string, unknown> | null | undefined, basename: string): string {
  const quote = fm?.quote;
  if (typeof quote === 'string' && quote.trim()) return quoteStart(quote);
  // the document's note, else the PDF itself, without its extension
  const doc = linkName(fm?.document) ?? linkName(fm?.source_file)?.replace(/\.[a-z0-9]{2,5}$/i, '') ?? null;
  const n = Number(fm?.page);
  const page = Number.isFinite(n) && n > 0 ? n : null;
  if (doc && page) return `Area on p. ${page} of ${doc}`;
  if (doc) return `Area of ${doc}`;
  if (page) return `Area on p. ${page}`;
  return basename;
}

/** A type's label as people read it (R3-31, as ICOR Focus): its short words in capitals, "Pdf highlight" → "PDF highlight". */
const ACRONYMS: Record<string, string> = { pdf: 'PDF', ai: 'AI', icor: 'ICOR', url: 'URL', sqlite: 'SQLite' };
export const shownLabel = (label: string) => label.replace(/\b[A-Za-z]+\b/g, (w) => ACRONYMS[w.toLowerCase()] ?? w);

/* ─── INKLINERL (1.10.0): the properties column, grouped lists, the New object picker ─────────────────────────── */

/** An empty link field as the quiet verb that fills it (INKLINERL: an empty value is an invitation, never an error):
 *  one value "Set goal", several "Add Key Element". `to` is the type the field links to, `label` its label. */
export function emptyVerb(to: string, label: string, many: boolean): string {
  return `${many ? 'Add' : 'Set'} ${noun(to, label)}`;
}

/** A row under a group head drops the word its head already says (INKLINERL: "Scout conversation" under Conversation
 *  reads "Scout"), so its date fits. The name stays whole when that would leave nothing, or only a dash. */
export function dropHeadWord(name: string, head: string): string {
  const h = head.trim();
  if (!h) return name;
  const esc = h.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const out = name.replace(new RegExp(`^${esc}\\s*[·:–-]?\\s+|\\s+[·:–-]?\\s*${esc}$`, 'i'), '').trim();
  return out && /[\p{L}\p{N}]/u.test(out) ? out : name;
}

/** The New object picker's groups, in order (INKLINERL, 4 Dec 2026: Journal entry first): what you capture (the
 *  input stage: a journal entry, handwriting), your My Life map, your knowledge, the people you know, then any other
 *  type. A type that `extends` another goes where its parent goes. Empty groups are left out. */
export function typeGroups(s: Schema, types: string[]): { name: string; types: string[] }[] {
  const root = (t: string): string => {
    let cur = t;
    for (let i = 0; i < 8; i++) { const up = (s.types[cur] as { extends?: string } | undefined)?.extends; if (!up || !s.types[up]) break; cur = up; }
    return cur;
  };
  const groupOf = (t: string): string => {
    const r = root(t), spec = s.types[r] as { color?: string } | undefined;
    if (t === 'journal' || r === 'journal' || spec?.color === 'input') return 'Captures';
    if (s.my_life.includes(r)) return 'My Life';
    if (r === 'person' || r === 'company') return 'People';
    if (['note', 'document', 'source', 'video', 'meeting', 'artifact'].includes(r) || spec?.color === 'control') return 'Knowledge';
    return 'More';
  };
  const order = ['Captures', 'My Life', 'Knowledge', 'People', 'More'];
  const out = order.map((name) => ({ name, types: types.filter((t) => groupOf(t) === name) }));
  // journal first inside Captures
  const cap = out[0]!;
  cap.types.sort((a, b) => (a === 'journal' ? -1 : b === 'journal' ? 1 : 0));
  return out.filter((g) => g.types.length);
}

/** A property's value with nothing in it: no value, an empty text, an empty list (1.17.0, ICOR-75). */
export const isEmptyValue = (v: unknown): boolean => v === null || v === undefined || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && v.every((x) => x === null || x === undefined || (typeof x === 'string' && !x.trim())));

/* ─── fields a type no longer has (1.22.0) ─────────────────────────────────────────────────────────────────────────── */

/** Keys that are never a leftover field: Obsidian's own and the plugin's. */
const NOT_LEFTOVER = new Set(['type', 'tags', 'created', 'aliases', 'alias', 'cssclasses', 'cssclass', 'publish', 'position', 'from']);

/** The fields a note has filled that its type does not have (any more): a journal entry's `format`, gone from the schema in
 *  ICOR for Life 3.0 (6 Dec 2026). Shown where the note's fields are, after the type's own, so nothing the person
 *  wrote disappears from view; an empty one is left out (it is no field to fill), and never offered in "+ N empty
 *  fields". Only for the types a person makes (`owner: you`); a value that is not words, a number or a list of words is
 *  left to Obsidian's Properties. Pure. */
export function leftoverFields(s: Schema, type: string, fm: Record<string, unknown>): string[] {
  const spec = s.types[type];
  if (!spec || spec.owner !== 'you') return [];
  const known = new Set<string>([...(s.common ?? []), ...(s.shared ?? [])]);
  for (let t: string | undefined = type, depth = 0; t && depth < 10; depth++) {
    const x: TypeSpec | undefined = s.types[t];
    if (!x) break;
    for (const f of x.fields) known.add(f);
    for (const f of Object.keys(x.links ?? {})) known.add(f);
    t = x.extends;
  }
  const filled = (v: unknown): boolean => (typeof v === 'string' ? !!v.trim() : typeof v === 'number' ? true : Array.isArray(v) ? v.some((x) => typeof x === 'string' && !!x.trim()) && v.every((x) => typeof x === 'string' || x === null) : false);
  return Object.keys(fm).filter((k) => !known.has(k) && !NOT_LEFTOVER.has(k) && !k.startsWith('_') && filled(fm[k]));
}

/** The Inbox: the schema's folder for what is not sorted yet (its first numbered folder named Inbox), else the built-in
 *  schema's. Pure. */
export function inboxFolder(s: Pick<Schema, 'folders' | 'rooms'>): string {
  const pick = (keys: string[]) => keys.find((k) => /^\d+\s/.test(k) && /inbox/i.test(k));
  const own = pick(Object.keys(s.folders ?? s.rooms ?? {}));
  const built = defaultSchema() as unknown as Pick<Schema, 'folders'>;
  return own ?? pick(Object.keys(built.folders ?? {})) ?? 'Inbox';
}

/** Whether a note's type is still to be chosen: it has a `type` property with no value (a New note, 1.22.0), unlike a
 *  plain note that never had one. Pure. */
export function isChoosingType(fm: Record<string, unknown> | null | undefined): boolean {
  if (!fm || !('type' in fm)) return false;
  const v = fm.type;
  return v === null || v === undefined || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && !v.length);
}

/* ─── people from the words, a person's picture, a closed list's default (1.22.0) ─────────────────────────────────── */

/** The field of a type that holds its people: a link field to `person` (or a kind of person) that takes several, the
 *  `linked_people` or `people` one first. Null for a type without one. Pure. */
export function peopleField(s: Schema, type: string | null): string | null {
  const isPerson = (t: string): boolean => {
    for (let x: string | undefined = t, d = 0; x && d < 10; d++) { if (x === 'person') return true; x = s.types[x]?.extends; }
    return false;
  };
  const fields: string[] = [];
  for (let t: string | undefined = type ?? undefined, d = 0; t && d < 10; d++) {
    const spec = s.types[t];
    if (!spec) break;
    for (const [f, l] of Object.entries(spec.links ?? {})) if (l.many !== false && isPerson(l.to) && !fields.includes(f)) fields.push(f);
    t = spec.extends;
  }
  if (!type || isPerson(type)) return null;
  return fields.find((f) => f === 'linked_people') ?? fields.find((f) => f === 'people') ?? fields[0] ?? null;
}

/** The link targets written in a note's words (wikilinks and embeds, not the properties), as written ("Beth Collins",
 *  "People/Beth Collins"), without heading, block or alias. Pure. */
export function bodyLinkTargets(text: string): string[] {
  const body = text.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '');
  // what Obsidian does not count as a link either: code (fenced and inline) and %% comments %%
  const words = body.replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, '').replace(/`[^`\n]*`/g, '').replace(/%%[\s\S]*?%%/g, '');
  const out: string[] = [];
  const re = /!?\[\[([^\]|#^\n]+)(?:[#^][^\]|\n]*)?(?:\|[^\]\n]*)?\]\]/g;
  for (let m = re.exec(words); m; m = re.exec(words)) {
    const t = m[1]!.trim();
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

/** The frontmatter text with `links` added to the list field `key` (written as Obsidian writes a list: one `- "[[x]]"`
 *  per line), or null when the note has no frontmatter. The rest of the text is left as it is, byte for byte. Pure. */
export function addToListField(text: string, key: string, links: string[]): { from: number; to: number; insert: string } | null {
  const fm = /^---\r?\n([\s\S]*?\r?\n)?---(?:\r?\n|$)/.exec(text);
  if (!fm || !links.length) return null;
  const nl = text.includes('\r\n') ? '\r\n' : '\n';
  const start = text.indexOf('\n') + 1;               // first line of the properties
  const end = start + (fm[1]?.length ?? 0);            // where the closing --- starts
  const lines = text.slice(start, end).split(/\r?\n/);
  if (lines[lines.length - 1] === '') lines.pop();
  const item = (l: string) => `  - "${l.replace(/"/g, '\\"')}"`;
  const k = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const at = lines.findIndex((l) => new RegExp(`^(?:${k}|"${k}"|'${k}')\\s*:`).test(l));
  if (at < 0) {
    const insert = [`${key}:`, ...links.map(item)].join(nl) + nl;
    return { from: end, to: end, insert };
  }
  const head = lines[at]!;
  const rest = head.replace(/^("[^"]*"|'[^']*'|[^:]*):\s*/, '').replace(/\s+#.*$/, '').replace(/^#.*$/, '');
  // a block scalar (`key: |`) or an anchor/alias is no list to add to: left as it is
  if (/^[|>&*!]/.test(rest)) return null;
  // the line offset of line `i` in the text
  const offsetOf = (i: number) => start + lines.slice(0, i).reduce((n, l) => n + l.length + nl.length, 0);
  if (!rest || rest === '[]' || rest === 'null' || rest === '~' || rest === '""' || rest === "''") {
    // `key:` with an indented list under it, or empty: append after the list's last item
    let last = at;
    for (let i = at + 1; i < lines.length && /^\s*-\s/.test(lines[i]!); i++) last = i;
    if (last === at) {
      const from = offsetOf(at), to = from + head.length;
      return { from, to, insert: [`${key}:`, ...links.map(item)].join(nl) };
    }
    const pos = offsetOf(last) + lines[last]!.length;
    return { from: pos, to: pos, insert: nl + links.map(item).join(nl) };
  }
  const flow = /^\[(.*)\]\s*$/.exec(rest);
  if (flow) {
    const from = offsetOf(at), to = from + head.length;
    const had = flow[1]!.trim();
    return { from, to, insert: `${key}: [${had ? `${had}, ` : ''}${links.map((l) => `"${l.replace(/"/g, '\\"')}"`).join(', ')}]` };
  }
  // one value written on the line (`key: "[[A]]"`): a list of it and the new ones
  const from = offsetOf(at), to = from + head.length;
  return { from, to, insert: [`${key}:`, `  - ${rest}`, ...links.map(item)].join(nl) };
}

/** The picture extensions an avatar shows (the kit's AVATAR_EXTENSIONS). */
const PICTURE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg', 'bmp'];

/** Where pictures live: the files folder's Images ("10 Files/Images"), from the schema. Pure. */
export function imagesFolder(s: Pick<Schema, 'folders' | 'rooms'>): string {
  const files = Object.keys(s.folders ?? s.rooms ?? {}).find((k) => /^10\b/.test(k)) ?? '10 Files';
  return `${files}/Images`;
}

/** A picture's file name from the note's name: "Beth Collins.png", "Hollis & Vance LLP.jpg". Pure. */
export function pictureName(noteName: string, ext: string): string {
  const base = safeName(noteName).replace(/^Untitled\b.*/i, '') || 'picture';
  return `${base}.${ext.toLowerCase().replace(/^\./, '') || 'png'}`;
}

/** The extension of a picture's MIME type ("image/png" → "png"), or null for one an avatar cannot show. Pure. */
export function extOfMime(mime: string): string | null {
  const m = /^image\/([a-z0-9.+-]+)$/i.exec(mime.trim());
  if (!m) return null;
  const e = m[1]!.toLowerCase().replace('svg+xml', 'svg').replace('jpeg', 'jpg');
  return PICTURE_EXTENSIONS.includes(e) ? e : null;
}

/** The default a field reads as while empty: a journal entry's type is a Note (ICOR: a note is the plain kind). */
export function choiceDefault(type: string | null, field: string): string | undefined {
  return type === 'journal' && field === 'journal_type' ? 'note' : undefined;
}
