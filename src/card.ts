/* The typed hover card (1.8.0), its pure parts: which links get it, what its body says, and its footer's words. No
 * Obsidian here, so the tests run them in plain Node; src/hovercard.ts draws the card. */

/** What decides whether a hovered link gets the typed card instead of Obsidian's page preview. */
export interface CardAsk {
  /** the setting "Typed preview cards" */
  enabled: boolean;
  /** the link as written: "Project X", "Project X#Plan", "Project X#^ab12" */
  linktext: string;
  /** the extension of the file it resolves to, or null when it resolves to none */
  ext: string | null;
  /** the note's type, from its `type` property (null for none, and for templates) */
  type: string | null;
  /** whether the schema knows that type */
  known: boolean;
}

/** True when the hovered link gets the typed card: the setting is on, the link names a whole note (no heading `#`, no
 *  block `^`), the note is a markdown note and its type is in the schema. Every other link (an untyped note, a PDF, a
 *  picture, a heading or a block) keeps Obsidian's own preview. */
export function wantsCard(a: CardAsk): boolean {
  if (!a.enabled) return false;
  if (/[#^]/.test(a.linktext)) return false;
  if (a.ext !== 'md') return false;
  return !!a.type && a.known;
}

/** Whether a hover with ⌘ (Ctrl) held means "the full preview": only when Page preview does not already ask for the key
 *  to show a preview at all (then the key is how every preview starts, and the card's Full preview button is the way). */
export function modMeansFull(o: { mod: boolean; requiresMod: boolean }): boolean {
  return o.mod && !o.requiresMod;
}

/** A line of markdown as the words a person reads: links as their text, embeds and comments gone, no emphasis marks. */
export function plainLine(line: string): string {
  return line
    .replace(/%%[\s\S]*?%%/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/!\[\[[^\]]*\]\]/g, '')                                   // embeds of notes and files
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')                              // embedded pictures
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')                     // [[target|shown]]
    .replace(/\[\[([^\]]+)\]\]/g, (_, t: string) => {                  // [[target]], [[target#Heading]]
      const [file = '', sub = ''] = t.split('#');
      const name = file.split('/').pop() ?? file;
      return name || sub.replace(/^\^/, '');
    })
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')                           // [text](url)
    .replace(/<[^>]+>/g, '')                                           // inline html
    .replace(/(\*\*|__|==|~~)(.+?)\1/g, '$2')
    .replace(/(^|[^*\w])\*(?!\s)([^*]+?)\*(?!\w)/g, '$1$2')
    .replace(/(^|[^_\w])_(?!\s)([^_]+?)_(?!\w)/g, '$1$2')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/(^|\s)#([\w/-]+)/g, '$1$2')                              // #tags as words
    .replace(/\s+/g, ' ')
    .trim();
}

/** The body after the properties (the frontmatter block between --- lines at the very top). */
export function bodyOf(text: string): string {
  const m = /^---\r?\n[\s\S]*?\r?\n---[ \t]*(\r?\n|$)/.exec(text);
  return m ? text.slice(m[0].length) : text;
}

/** The note's first paragraph as words: the first run of lines that is not a heading, a rule, a code block, a table, a
 *  callout's head or an embed alone; list and quote marks dropped, links as their text. '' when there is none. */
export function firstParagraph(text: string): string {
  const lines = bodyOf(text).split(/\r?\n/);
  let inCode = false, inComment = false;
  let para: string[] = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (/^(```|~~~)/.test(line)) { inCode = !inCode; if (para.length) break; continue; }
    if (inCode) continue;
    if (inComment) { if (line.includes('%%')) inComment = false; continue; }
    if (/^%%/.test(line) && !/^%%[\s\S]*%%$/.test(line)) { inComment = true; if (para.length) break; continue; }
    const blank = !line || /^#{1,6}(\s|$)/.test(line) || /^([-*_])(\s*\1){2,}$/.test(line) || /^\|/.test(line) || /^>\s*\[![^\]]*\][-+]?\s*$/.test(line);
    if (blank) { if (para.length) break; continue; }
    const words = plainLine(line.replace(/^>\s?/, '').replace(/^>\s*\[![^\]]*\][-+]?\s*/, '').replace(/^([-*+]|\d+[.)])\s+(\[.\]\s+)?/, ''));
    if (!words) { if (para.length) break; continue; }
    para.push(words);
  }
  return para.join(' ').trim();
}

/** At most `max` characters, cut at a word, with an ellipsis when cut. */
export function clip(text: string, max = 280): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const at = cut.lastIndexOf(' ');
  return `${(at > max * 0.6 ? cut.slice(0, at) : cut).replace(/[\s,;:.–-]+$/, '')}…`;
}

/** The card's body: the note's `description` property when its type has one (and it is filled in), else its first
 *  paragraph after the properties. The card clamps it to three lines; this keeps it short enough to clamp. */
export function cardBody(text: string, fm: Record<string, unknown> | null | undefined, typeHasDescription: boolean): string {
  const d = fm?.description;
  if (typeHasDescription && typeof d === 'string' && plainLine(d)) return clip(plainLine(d));
  return clip(firstParagraph(text));
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** When a note last changed, as the card says it: "Today", "Yesterday", "2 Dec", or "2 Dec 2025" in another year.
 *  By the local calendar day, not by 24 hours. */
export function changedText(mtime: number, now: number): string {
  const t = new Date(mtime), n = new Date(now);
  if (dayKey(t) === dayKey(n)) return 'Today';
  const y = new Date(n.getFullYear(), n.getMonth(), n.getDate() - 1);
  if (dayKey(t) === dayKey(y)) return 'Yesterday';
  const s = `${t.getDate()} ${MONTHS[t.getMonth()]}`;
  return t.getFullYear() === n.getFullYear() ? s : `${s} ${t.getFullYear()}`;
}

/** The AI log of the day a time falls on: 09 AI/Log/YYYY/MM/YYYY-MM-DD AI log.md (written by _System/Tools/ai-log.py). */
export function aiLogPath(time: number, folder = '09 AI/Log'): string {
  const d = new Date(time), k = dayKey(d);
  return `${folder}/${k.slice(0, 4)}/${k.slice(5, 7)}/${k} AI log.md`;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The times (minutes since midnight) of the log's entries that name the note: a `## HH:MM · …` entry whose heading or
 *  lines link it ([[Name]], [[Name|…]], [[Name#…]], [[folder/Name]]) or give its path. */
export function logTimesNaming(log: string, note: { path: string; basename: string }): number[] {
  const noExt = note.path.replace(/\.md$/i, '');
  const link = new RegExp(`\\[\\[(?:${escapeRe(noExt)}|${escapeRe(note.basename)})(?:\\.md)?(?:[|#\\]])`, 'i');
  const out: number[] = [];
  for (const part of log.split(/\r?\n(?=## )/)) {
    const h = /^## (\d{1,2}):(\d{2})\b/.exec(part);
    if (!h) continue;
    if (link.test(part) || part.includes(note.path) || part.includes(`${noExt}]]`)) out.push(Number(h[1]) * 60 + Number(h[2]));
  }
  return out;
}

/** Who made the last change, as far as the AI log can tell: "AI" when the log of that day names the note in an entry
 *  written within 15 minutes after the change (or later: the AI logs after it works), "You" otherwise; null when it
 *  cannot be told (a note a plugin keeps, like a synced task: neither you nor the AI wrote it). */
export function whoChanged(o: { mtime: number; log: string | null; note: { path: string; basename: string }; pluginOwned: boolean }): 'AI' | 'You' | null {
  if (o.pluginOwned) return null;
  if (!o.log) return 'You';
  const d = new Date(o.mtime);
  const at = d.getHours() * 60 + d.getMinutes();
  // an entry that names the note and was written at or after the change, or at most 15 minutes before it (the log is
  // written to the minute, and the AI may touch the note again right after logging)
  return logTimesNaming(o.log, o.note).some((t) => at <= t + 15) ? 'AI' : 'You';
}

/** The footer's left side: "Today · You", "2 Dec · AI", or the day alone. */
export function footText(when: string, who: 'AI' | 'You' | null): string {
  return who ? `${when} · ${who}` : when;
}

/** One property row of the card (INKLINERL 1.10.0): its label, and its value as words or as the notes it links. */
export interface CardProp { field: string; label: string; text?: string; links?: string[] }

const NOT_ON_CARD = new Set(['type', 'created', 'modified', 'updated', 'tags', 'aliases', 'description', 'title', 'name', 'from', 'cssclasses']);

/** The card's two properties: the type's `quick` fields first (the ones New object asks for), then its other fields in
 *  the schema's order, links before words; only the filled ones; never the type, dates of making, tags or the title. */
export function cardProps(
  spec: { fields?: string[]; quick?: string[]; links?: Record<string, { to: string; many?: boolean }>; labels?: Record<string, Record<string, string>> } | undefined,
  fm: Record<string, unknown> | null | undefined,
  label: (field: string) => string,
  max = 2,
): CardProp[] {
  if (!spec || !fm) return [];
  const links = spec.links ?? {};
  const fields = [...new Set([...(spec.quick ?? []), ...Object.keys(links), ...(spec.fields ?? [])])].filter((f) => !NOT_ON_CARD.has(f));
  const out: CardProp[] = [];
  const names = (v: unknown): string[] => (Array.isArray(v) ? v : [v])
    .map((x) => (typeof x === 'string' ? /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/.exec(x)?.[1]?.trim() ?? x.trim() : ''))
    .filter(Boolean);
  for (const f of fields) {
    if (out.length >= max) break;
    const v = fm[f];
    if (v == null || v === '' || (Array.isArray(v) && !v.length)) continue;
    if (links[f]) { const n = names(v); if (n.length) out.push({ field: f, label: label(f), links: n }); continue; }
    if (typeof v === 'object' && !Array.isArray(v)) continue;
    const text = (Array.isArray(v) ? v : [v]).map((x) => spec.labels?.[f]?.[String(x)] ?? String(x)).filter((x) => x.trim()).join(', ');
    if (text) out.push({ field: f, label: label(f), text: clip(plainLine(text), 60) });
  }
  return out;
}

/** How many notes link to a note (Obsidian's resolved links: source → target → count), for the card's foot. */
export function backlinkCount(resolved: Record<string, Record<string, number>>, path: string): number {
  let n = 0;
  for (const src in resolved) if (src !== path && resolved[src]?.[path]) n++;
  return n;
}
