/* Linked mentions under a note, the pure part (INKLINERL notes audit, ICOR-63): which notes link here and how, in the
 * groups a person reads, and each mention's sentence as words. Pure: no Obsidian, so the tests run it as it is.
 *
 *   In the text      a note that names this one in its words: its title, the sentence with the name in bold
 *                    ("2 more in this note" when it names it more than once)
 *   → became …       a sentence that became an object which links here in a property shows that object once, under
 *                    the line ("→ became 📔 another test about Paco if it works · links Paco in People"), never again
 *                    under In properties
 *   In properties    a note that links here only in a property: one line, its title and the field by its label
 *                    ("People", "Made in"), never by its key ("linked_people", "from")
 *   Made on this page  on a daily note: the notes the page itself shows (a line made into an object, a task inside
 *                    it), folded into one line, "shown above"
 */
import { fieldLabel, linkLabel, type Schema } from './core';

/** The label a person reads for a property `key` on a note of `type`: the schema's label for a link field, "Made in"
 *  for `from` (decision 6), else the field in words. A list key from the metadata cache ("linked_people.0") reads as
 *  its field. */
export function propLabel(s: Pick<Schema, 'types'> | null | undefined, type: string | null | undefined, key: string): string {
  const field = key.replace(/\.\d+$/, '');
  if (field === 'from') return 'Made in';
  const link = type ? s?.types?.[type]?.links?.[field] : undefined;
  return link ? linkLabel(field, link) : fieldLabel(field);
}

/** One piece of a sentence. */
export interface Seg { kind: 'text' | 'self' | 'link' | 'day'; text: string; target?: string; type?: string | null }

/** What a link in a sentence is: this note (`self`), another note (`link`, with its title and type), a day (`day`,
 *  with its words), something to leave out (`drop`: the object the line became, shown under it), or none (unresolved:
 *  its words). */
export type Look = (target: string, embed: boolean, alias: string | null) =>
  | { kind: 'self' | 'link' | 'day'; text: string; target?: string; type?: string | null }
  | { kind: 'drop' }
  | { kind: 'none'; text: string };

const LINK = /(!?)\[\[([^\]|#^\n]+)((?:[#^][^\]|\n]*)?)(?:\|([^\]\n]*))?\]\]/g;

/** Plain words of a line of Markdown: list markers, checkboxes, heading marks, block ids, emphasis and code marks and
 *  Markdown links ([words](url) → words) go; the words stay. */
function plain(s: string): string {
  return s
    .replace(/\[([^\]\n]+)\]\((?:[^)\s]+)\)/g, '$1')
    .replace(/(\*\*|__|~~|==)(.+?)\1/g, '$2')
    .replace(/(?<![*\w])\*([^*\n]+)\*(?!\*)/g, '$1')
    .replace(/(?<![_\w])_([^_\n]+)_(?![_\w])/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    // a mark left open by a link inside it ("**[[Paco]]**" is cut at the link)
    .replace(/\*\*|__|~~|==/g, '');
}

/** A line as the pieces of its sentence: links read as their words or titles, this note's name marked `self`, an
 *  embed as its title (never `![[…]]`), the object the line became left out. Leading list marks, a checkbox, a heading
 *  mark, a trailing block id, a trailing "→" and doubled spaces go. */
export function sentence(line: string, look: Look): Seg[] {
  const s = line.replace(/^\s*>+\s?/, '').replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[^\]]\]\s+)?/, '').replace(/^#{1,6}\s+/, '').replace(/\s\^[\w-]+\s*$/, '');
  const out: Seg[] = [];
  const push = (seg: Seg) => {
    const last = out[out.length - 1];
    if (seg.kind === 'text' && last?.kind === 'text') last.text += seg.text;
    else out.push(seg);
  };
  let at = 0;
  LINK.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = LINK.exec(s))) {
    if (m.index > at) push({ kind: 'text', text: plain(s.slice(at, m.index)) });
    const target = (m[2] ?? '').trim();
    const alias = m[4]?.trim() || null;
    const r = look(target, m[1] === '!', alias);
    if (r.kind === 'none') push({ kind: 'text', text: r.text });
    else if (r.kind !== 'drop') push({ kind: r.kind, text: r.text, target: r.target ?? target, type: r.type ?? null });
    at = m.index + m[0].length;
  }
  if (at < s.length) push({ kind: 'text', text: plain(s.slice(at)) });
  // tidy: one space between words, none at the ends, no "→" left hanging where a dropped object stood
  for (const x of out) if (x.kind === 'text') x.text = x.text.replace(/\s+/g, ' ');
  const last = out[out.length - 1];
  if (last?.kind === 'text') last.text = last.text.replace(/[\s→]+$/, '');
  const first = out[0];
  if (first?.kind === 'text') first.text = first.text.replace(/^\s+/, '');
  return out.filter((x) => x.kind !== 'text' || x.text);
}

/** A long sentence keeps the mention in view: when this note's name stands far in, the words before it are cut to the
 *  last few, after "…". */
export function aroundSelf(segs: Seg[], max = 140, lead = 48): Seg[] {
  const len = segs.reduce((n, x) => n + x.text.length, 0);
  const i = segs.findIndex((x) => x.kind === 'self');
  if (len <= max || i <= 0) return segs;
  const before = segs.slice(0, i).reduce((n, x) => n + x.text.length, 0);
  if (before <= lead) return segs;
  let keep = lead;
  const out: Seg[] = [];
  for (let k = i - 1; k >= 0 && keep > 0; k--) {
    const x = segs[k]!;
    if (x.text.length <= keep) { out.unshift(x); keep -= x.text.length; continue; }
    const cut = x.text.slice(x.text.length - keep);
    const word = cut.replace(/^\S*\s/, '');
    if (x.kind === 'text') out.unshift({ ...x, text: word });
    keep = 0;
  }
  return [{ kind: 'text', text: '…' }, ...out, ...segs.slice(i)];
}

/** A sentence no longer than `max` characters, cut at a whole word and never inside a link: the pieces past the limit
 *  go, a text piece is cut after its last whole word, and "…" says there is more. */
export function clip(segs: Seg[], max = 180): Seg[] {
  const out: Seg[] = [];
  let n = 0;
  for (const x of segs) {
    if (n + x.text.length <= max) { out.push(x); n += x.text.length; continue; }
    if (x.kind === 'text') {
      const room = x.text.slice(0, Math.max(0, max - n));
      const cut = room.replace(/\s+\S*$/, '').replace(/[\s,;:–-]+$/, '');
      if (cut) out.push({ ...x, text: cut });
    }
    const last = out[out.length - 1];
    if (last?.kind === 'text') last.text = last.text.replace(/\s+$/, '') + '…';
    else out.push({ kind: 'text', text: '…' });
    return out;
  }
  return out;
}

/** The words of a sentence, for a label or a test. */
export const segText = (segs: Seg[]) => segs.map((x) => x.text).join('');

/* ─── grouping ─────────────────────────────────────────────────────────────────────────────────────────────── */

/** A note that links here, as the metadata cache knows it. */
export interface Source {
  path: string;
  /** the lines whose words link here (0-based, in order) */
  lines: number[];
  /** the property keys that link here ("linked_people", "from") */
  fields: string[];
  /** per line that links here, the other notes it links or embeds (paths) */
  lineLinks?: Record<number, string[]>;
  /** to sort by: newest first (a day, else the note's own date, else when it changed) */
  sort: number;
  /** the note this one was made in (its `from`), when it says: only then did a line "become" it */
  madeIn?: string | null;
}

export interface TextRow { path: string; lines: number[]; became: { line: number; path: string; fields: string[] }[] }
export interface PropRow { path: string; fields: string[] }
export interface Groups {
  /** daily notes only: the notes the page itself shows */
  made: string[];
  text: TextRow[];
  props: PropRow[];
  /** every note that links here, counted once */
  notes: number;
}

/** The groups for one note. `shown` is, on a daily note, every note the page shows (what it links and embeds, and
 *  what those embed); empty elsewhere. */
export function groupMentions(sources: Source[], shown: ReadonlySet<string> = new Set()): Groups {
  // in the order the page shows them (`shown` is in page order)
  const order = [...shown];
  const madePaths = sources.filter((s) => shown.has(s.path)).map((s) => s.path).sort((a, b) => order.indexOf(a) - order.indexOf(b));
  const others = sources.filter((s) => !shown.has(s.path));
  const byPath = new Map(others.map((s) => [s.path, s]));
  const propOnly = new Set(others.filter((s) => !s.lines.length && s.fields.length).map((s) => s.path));
  const used = new Set<string>();
  const text: TextRow[] = [];
  for (const s of others.filter((x) => x.lines.length).sort((a, b) => b.sort - a.sort)) {
    const became: TextRow['became'] = [];
    for (const line of s.lines) {
      for (const p of s.lineLinks?.[line] ?? []) {
        // "→ became" only for an object made from this note (its `from` points here); another note a line merely
        // links stays under In properties
        if (!propOnly.has(p) || used.has(p) || byPath.get(p)?.madeIn !== s.path) continue;
        used.add(p);
        became.push({ line, path: p, fields: byPath.get(p)?.fields ?? [] });
      }
    }
    text.push({ path: s.path, lines: s.lines, became });
  }
  const props = others.filter((s) => propOnly.has(s.path) && !used.has(s.path)).sort((a, b) => b.sort - a.sort).map((s) => ({ path: s.path, fields: [...new Set(s.fields.map((f) => f.replace(/\.\d+$/, '')))] }));
  return { made: madePaths, text, props, notes: sources.length };
}

/** Connections' summary of what links here while the mentions show under the note: one small group per type with
 *  its count, biggest first, ties by name ("Daily notes 3 · Conversations 2 · Journal 1"). */
export function typeSummary(items: { label: string }[]): { label: string; count: number }[] {
  const m = new Map<string, number>();
  for (const x of items) m.set(x.label, (m.get(x.label) ?? 0) + 1);
  return [...m.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

/** A note's title without the type word its file name may end in ("Choose the new ERP (Project)" -> "Choose the new
 *  ERP"), for a place where its type already shows beside it as an icon or badge (1.11.1, rule 16: no doubles). A title
 *  that is only the word, or one whose brackets say something else, stays as it is. */
export function withoutTypeWord(title: string, typeLabel: string | null | undefined): string {
  if (!typeLabel) return title;
  const esc = typeLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return title.replace(new RegExp(`\\s*\\(${esc}\\)\\s*$`, 'i'), '').trim() || title;
}
