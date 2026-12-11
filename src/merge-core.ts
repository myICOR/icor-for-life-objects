/* Merge into… (2.4.0): one object merged into another, without Obsidian, so the tests run it in plain Node.
 *
 * What a merge does, rule by rule:
 * - every link to the source points to the target: `[[Old]]` becomes `[[New|Old]]`, `[[Old|x]]` becomes `[[New|x]]`,
 *   `[[Old#Part]]` becomes `[[New#Part|Old > Part]]`, path forms and Markdown links too; in properties a link names the
 *   target alone (`[[New]]`), as a property shows the note it points to;
 * - the source's body goes to the end of the target under "## Merged in: <name> (<date>)", word for word, its headings
 *   one level down, with its properties as they were noted there;
 * - list fields are combined, the target's own values win, an empty field of the target takes the source's value, and
 *   the source's name becomes one of the target's aliases. */
import { isA, type Schema } from './core';

/** How a link written somewhere is to change: `isSource` says whether a link path (as written, without `#…`) opens the
 *  source; `linkpath` gives the target's link path for the one written (the same form: a path stays a path). */
export interface Retarget {
  isSource: (linkpath: string) => boolean;
  linkpath: (old: string) => string;
  /** the source's name, as a link to it reads: what `[[Old]]` showed */
  name: string;
}

/** One link that changes: its line (1-based), the link before and after, and whether it sits in the properties. */
export interface LinkChange { line: number; before: string; after: string; inProperties: boolean }

const FENCE = /^\s{0,3}(`{3,}|~{3,})/;

/** The properties block at the top of a note: its length in characters (0 when there is none). */
export function frontmatterEnd(text: string): number {
  const m = /^---\r?\n([\s\S]*?\r?\n)?---[ \t]*(\r?\n|$)/.exec(text);
  return m ? m[0].length : 0;
}

/** The parts of a line that are code (`…`): their ranges, so links inside them are left alone. */
function codeSpans(line: string): [number, number][] {
  const out: [number, number][] = [];
  const re = /(`+)([\s\S]*?[^`])\1(?!`)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) out.push([m.index, m.index + m[0].length]);
  return out;
}
const inside = (spans: [number, number][], i: number) => spans.some(([a, b]) => i >= a && i < b);

/** A link's target split into its path and its part (`#Heading`, `#^block`). */
function splitTarget(t: string): { path: string; sub: string } {
  const i = t.indexOf('#');
  return i < 0 ? { path: t, sub: '' } : { path: t.slice(0, i), sub: t.slice(i) };
}

/** What a link to a part shows: "Old > Heading" for a heading, the name alone for a block. */
function shown(name: string, sub: string): string {
  if (!sub) return name;
  if (sub.startsWith('#^')) return name;
  return `${name} > ${sub.slice(1).split('#').filter(Boolean).join(' > ')}`;
}

/** A wikilink's new text, or null when it does not open the source. */
function wiki(embed: boolean, body: string, r: Retarget, inProps: boolean, inTable: boolean): string | null {
  // the separator: `|`, or `\|` inside a table
  const esc = body.indexOf('\\|'), bar = body.indexOf('|');
  const sepAt = esc >= 0 && (bar < 0 || esc < bar) ? esc : bar;
  const sep = sepAt < 0 ? '' : sepAt === esc ? '\\|' : '|';
  const target = sepAt < 0 ? body : body.slice(0, sepAt);
  const alias = sepAt < 0 ? null : body.slice(sepAt + sep.length);
  const { path, sub } = splitTarget(target);
  if (!path.trim() || !r.isSource(path.trim())) return null;
  const to = r.linkpath(path.trim());
  // an embed shows the target (an object embedded on its line is that object's box), a part the same part
  if (embed) return `![[${to}${sub}${alias != null ? sep + alias : ''}]]`;
  if (alias != null) return `[[${to}${sub}${sep}${alias}]]`;
  if (inProps) return `[[${to}${sub}]]`;
  return `[[${to}${sub}${sep || (inTable ? '\\|' : '|')}${shown(r.name, sub)}]]`;
}

/** A Markdown link's new address, or null when it does not open the source. */
function markdown(url: string, r: Retarget): string | null {
  const angled = url.startsWith('<') && url.endsWith('>');
  let raw = angled ? url.slice(1, -1) : url;
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return null;
  const title = /\s+"[^"]*"$/.exec(raw)?.[0] ?? '';
  raw = raw.slice(0, raw.length - title.length);
  let dec: string;
  try { dec = decodeURI(raw); } catch { dec = raw; }
  const { path, sub } = splitTarget(dec);
  if (!path.trim() || !r.isSource(path.trim())) return null;
  const to = r.linkpath(path.trim());
  if (angled) return `<${to}${sub}${title}>`;
  return `${encodeURI(to).replace(/#/g, '%23')}${encodeURI(sub).replace(/%23/g, '#')}${title}`;
}

/**
 * Every link to the source in `text`, pointed at the target. Links in code (fenced or inline) stay as they are; links in
 * the properties name the target alone. Returns the new text and each change, in order.
 */
export function retargetText(text: string, r: Retarget): { text: string; changes: LinkChange[] } {
  const fmEnd = frontmatterEnd(text);
  const changes: LinkChange[] = [];
  const lines = text.split('\n');
  let pos = 0, fence: string | null = null;
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n] ?? '';
    const inProps = pos < fmEnd;
    pos += line.length + 1;
    if (!inProps) {
      const f = FENCE.exec(line);
      const mark = f?.[1] ?? '';
      if (fence) { if (mark && mark[0] === fence[0] && mark.length >= fence.length && !line.trim().slice(mark.length).trim()) fence = null; continue; }
      if (mark) { fence = mark; continue; }
    }
    if (!line.includes('[[') && !line.includes('](')) continue;
    const spans = inProps ? [] : codeSpans(line);
    const inTable = !inProps && /^\s*\|/.test(line);
    let out = line.replace(/(!?)\[\[([^[\]\n]+?)\]\]/g, (all: string, bang: string, body: string, at: number) => {
      if (inside(spans, at)) return all;
      const next = wiki(bang === '!', body, r, inProps, inTable);
      if (next == null || next === all) return all;
      changes.push({ line: n + 1, before: all, after: next, inProperties: inProps });
      return next;
    });
    if (!inProps) {
      const spans2 = codeSpans(out);
      out = out.replace(/(!?\[[^\]\n]*\])\(((?:<[^>\n]+>)|(?:[^()\s]+(?:\s+"[^"]*")?))\)/g, (all: string, label: string, url: string, at: number) => {
        if (inside(spans2, at)) return all;
        const next = markdown(url, r);
        if (next == null) return all;
        const after = `${label}(${next})`;
        if (after !== all) changes.push({ line: n + 1, before: all, after, inProperties: false });
        return after;
      });
    }
    lines[n] = out;
  }
  return { text: lines.join('\n'), changes };
}

/** How a changed link reads to a person: the words it shows and what kind of link it is, never its Markdown. */
export function linkWords(c: LinkChange): { words: string; kind: 'link' | 'property' | 'embed' } {
  const w = /^(!?)\[\[([^\]]+)\]\]$/.exec(c.after);
  if (w) {
    const body = w[2] ?? '';
    const at = body.search(/\\?\|/);
    const target = at < 0 ? body : body.slice(0, at);
    const alias = at < 0 ? '' : body.slice(at).replace(/^\\?\|/, '');
    const name = target.replace(/#.*$/, '').replace(/\.md$/i, '').replace(/^.*\//, '');
    const part = /#\^?(.+)$/.exec(target)?.[1];
    return { words: alias || (part && !target.includes('#^') ? `${name} > ${part}` : name), kind: w[1] ? 'embed' : c.inProperties ? 'property' : 'link' };
  }
  const m = /^!?\[([^\]]*)\]/.exec(c.after);
  return { words: m?.[1] || c.after, kind: 'link' };
}

/** A property's value (as Obsidian read it) with its links to the source naming the target, as in a properties block. */
export function retargetProp(v: unknown, r: Retarget): unknown {
  if (Array.isArray(v)) return v.map((x) => retargetProp(x, r));
  if (typeof v !== 'string' || !v.includes('[[')) return v;
  return v.replace(/(!?)\[\[([^[\]\n]+?)\]\]/g, (all: string, bang: string, body: string) => wiki(bang === '!', body, r, true, false) ?? all);
}

/** The notes whose links a merge changes: every Markdown note that links to the source (daily notes too, since 2.4.3:
 *  a merge the person starts is their own change), except the source and the target, which the merge writes itself. */
export function linkingNotes(resolved: Record<string, Record<string, number>>, source: string, target: string): string[] {
  return Object.entries(resolved)
    .filter(([path, to]) => (to[source] ?? 0) > 0 && path !== source && path !== target && path.endsWith('.md'))
    .map(([path]) => path)
    .sort((a, b) => a.localeCompare(b));
}

/** A note's body: its text after the properties, without the blank lines at its start. */
export function bodyOf(text: string): string {
  return text.slice(frontmatterEnd(text)).replace(/^(\s*\n)+/, '');
}

/** Every heading one level down (a level-6 heading stays at 6, there is none below it); code is left as it is. */
export function demoteHeadings(body: string): string {
  let fence: string | null = null;
  return body.split('\n').map((line) => {
    const mark = FENCE.exec(line)?.[1] ?? '';
    if (fence) { if (mark && mark[0] === fence[0] && mark.length >= fence.length) fence = null; return line; }
    if (mark) { fence = mark; return line; }
    return /^#{1,5}[ \t]/.test(line) ? `#${line}` : line;
  }).join('\n');
}

/** The heading the merged part sits under. */
export const mergedHeading = (name: string, date: string) => `Merged in: ${name} (${date})`;

const show = (v: unknown): string => {
  if (Array.isArray(v)) return v.map(show).join(', ');
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return `${v}`;
  return JSON.stringify(v);
};

/** The words under the merged heading: what was merged, when, and the source's properties as they were (`props`). */
export function mergedIntro(o: { noun: string; link: string; date: string; props: [string, unknown][] }): string {
  const first = `${o.noun.charAt(0).toUpperCase()}${o.noun.slice(1)} ${o.link} was merged into this one on ${o.date}. Its note follows word for word, headings one level down.`;
  const kept = o.props.filter(([, v]) => show(v).trim() !== '');
  return kept.length ? `${first} Its properties before the merge: ${kept.map(([k, v]) => `${k} ${show(v)}`).join(', ')}.` : first;
}

/** The target's text with the source's body after it, under its own heading. */
export function appendMerged(targetText: string, sourceText: string, heading: string, intro: string): string {
  const body = demoteHeadings(bodyOf(sourceText)).replace(/\s+$/, '');
  const base = targetText.replace(/\s+$/, '');
  return `${base}\n\n## ${heading}\n\n${intro}\n${body ? `\n${body}\n` : ''}`;
}

/** The fields a type knows: its own, its parents', the links, and those any type may carry. */
export function knownFields(s: Schema, type: string): { known: Set<string>; many: Set<string> } {
  const known = new Set<string>([...(s.common ?? []), ...(s.shared ?? []), 'type', 'tags', 'aliases', 'created']);
  const many = new Set<string>(['tags', 'aliases', 'cssclasses']);
  for (let t: string | undefined = type, i = 0; t && i < 10; t = s.types[t]?.extends, i++) {
    const spec = s.types[t];
    if (!spec) break;
    for (const f of spec.fields) known.add(f);
    for (const [f, l] of Object.entries(spec.links)) { known.add(f); if (l.many) many.add(f); }
  }
  return { known, many };
}

/** Whether `source` may be merged into `target`: the same type, or one a kind of the other (`extends`). */
export function canMergeInto(s: Schema, source: string | null, target: string | null): boolean {
  if (!source || !target) return false;
  return source === target || isA(s, source, target) || isA(s, target, source);
}

const isEmpty = (v: unknown) => v == null || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && !v.length);
const asList = (v: unknown): unknown[] => Array.isArray(v) ? v : isEmpty(v) ? [] : [v];
const key = (v: unknown) => typeof v === 'string' ? v.trim().toLowerCase() : JSON.stringify(v);
/** the same link once, whatever its alias: `[[New|Old]]` and `[[New]]` are one */
const linkKey = (v: unknown) => {
  const m = typeof v === 'string' ? /^\s*\[\[([^|#\]]+)(?:#[^|\]]*)?(?:\|[^\]]*)?\]\]\s*$/.exec(v) : null;
  return m ? `link:${(m[1] ?? "").trim().toLowerCase()}` : key(v);
};
function union(a: unknown[], b: unknown[]): unknown[] {
  const seen = new Set(a.map(linkKey)), out = [...a];
  for (const v of b) if (!seen.has(linkKey(v))) { seen.add(linkKey(v)); out.push(v); }
  return out;
}

const SKIP = new Set(['type', 'position']);

/**
 * The target's properties after the merge, and the source's properties that are not carried over as they were (noted in
 * the merged part). Both property sets are read after their links were retargeted. `selfLinks`: the ways a link to the
 * target itself reads in a property (`[[New]]`), left out of the target's lists so it never links to itself.
 */
export function combineFields(
  target: Record<string, unknown>, source: Record<string, unknown>,
  o: { known: Set<string>; many: Set<string>; sourceName: string; targetName: string; isSelf?: (v: unknown) => boolean; sourceType?: string | null; targetType?: string | null },
): { fm: Record<string, unknown>; changed: string[]; noted: [string, unknown][] } {
  const fm: Record<string, unknown> = { ...target };
  const changed: string[] = [], noted: [string, unknown][] = [];
  const self = o.isSelf ?? (() => false);
  if (o.sourceType && o.targetType && o.sourceType !== o.targetType) noted.push(['type', o.sourceType]);
  for (const [k, v] of Object.entries(source)) {
    if (SKIP.has(k) || k === 'aliases') continue;
    const has = Object.prototype.hasOwnProperty.call(target, k);
    if (!has && !o.known.has(k)) { if (!isEmpty(v)) noted.push([k, v]); continue; }
    const t = target[k];
    if (o.many.has(k) || Array.isArray(t) || Array.isArray(v)) {
      const next = union(asList(t), asList(v).filter((x) => !self(x)));
      if (next.length !== asList(t).length) { fm[k] = next; changed.push(k); }
      else if (!has) fm[k] = next;
      continue;
    }
    if (isEmpty(t) && !isEmpty(v) && !self(v)) { fm[k] = v; changed.push(k); continue; }
    if (!isEmpty(v) && key(v) !== key(t)) noted.push([k, v]);
  }
  // the source's name, and the names it answered to, become the target's
  const names = [o.sourceName, ...asList(source.aliases).filter((a): a is string => typeof a === 'string')]
    .filter((n) => n.trim() && n.trim().toLowerCase() !== o.targetName.trim().toLowerCase());
  const aliases = union(asList(target.aliases), names);
  if (aliases.length !== asList(target.aliases).length) { fm.aliases = aliases; changed.push('aliases'); }
  // a list of the target's that names the target itself (it linked to the source) loses that link
  for (const [k, v] of Object.entries(fm)) {
    if (k === 'aliases' || !Array.isArray(v)) continue;
    const kept = v.filter((x) => !self(x));
    if (kept.length !== v.length) { fm[k] = kept; if (!changed.includes(k)) changed.push(k); }
  }
  return { fm, changed, noted };
}

/** A canvas's file cards that show the source, pointed at the target. Returns null when none does. */
export function retargetCanvas(json: string, from: string, to: string): { text: string; count: number } | null {
  let data: { nodes?: { type?: string; file?: string }[] };
  try { data = JSON.parse(json) as typeof data; } catch { return null; }
  let count = 0;
  for (const node of data.nodes ?? []) if (node.type === 'file' && node.file === from) { node.file = to; count++; }
  return count ? { text: JSON.stringify(data, null, '\t'), count } : null;
}

/** What a merge did, kept so one Undo puts it all back: every file's text before and after. */
export interface MergeRecord {
  at: string;
  source: { path: string; text: string };
  target: { path: string; before: string; after: string };
  files: { path: string; before: string; after: string }[];
}

/** What Undo does with each file: put it back when it is as the merge left it, else leave it (it changed since). */
export function undoPlan(rec: MergeRecord, now: (path: string) => string | null): { restore: { path: string; text: string }[]; skipped: string[]; recreate: boolean } {
  const restore: { path: string; text: string }[] = [], skipped: string[] = [];
  for (const f of [rec.target, ...rec.files]) {
    const cur = now(f.path);
    if (cur === f.after) restore.push({ path: f.path, text: f.before });
    else if (cur !== f.before) skipped.push(f.path);
  }
  return { restore, skipped, recreate: now(rec.source.path) == null };
}
