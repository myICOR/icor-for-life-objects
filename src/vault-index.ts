/* The vault index (1.24.0, ICOR-83: the scale test at 20,000 notes).
 *
 * Objects asked the vault the same questions on every keystroke, draw and save, each time by walking every file: which
 * notes are of a type, what a note is called, what links to it, is there a file at this path in any letter case. In a
 * vault of 20,000 notes one such walk takes 10 to 100 ms. This index answers them from maps kept current by Obsidian's
 * own events, so an answer costs what it returns, not what the vault holds.
 *
 *   entries   every Markdown note: its type (as the schema store reads it), the names it answers to (file name, title,
 *             aliases), those names folded and split into words once
 *   by type   type → notes;   by name: file name (any case) → notes;   words: every word of every name → notes, with a
 *             sorted list for "does any name have a word that starts with …" (a binary search)
 *   links     what links to a note (the reverse of metadataCache.resolvedLinks), kept by `resolve` per file
 *   paths     every file's path in small letters ("is there a file here in any letter case?")
 *   facets    a consumer's own grouping of notes by a key it reads from the properties (the day a note was made, the
 *             day a task is planned), kept per note
 *
 * How it stays current (each path has its test in test/vault-index.test.mjs):
 *   vault create          the file's path; a note's entry (its type comes with `changed`, once Obsidian has read it)
 *   vault delete          the entry, its names, words, type, facets; the links are counted again
 *   vault rename          the entry under its new path and name; the links are counted again
 *   a folder              renamed or deleted: Obsidian sends each file in it its own rename or delete, which is all the
 *                         index needs (the folder's own event carries no note); the plugin asks for a comparison with
 *                         the vault right after, in idle time, should a file's event not have come
 *   metadataCache changed the note's type, title and aliases (a type or alias edited in the properties), its facets
 *   metadataCache resolve the note's own links (what it links to now), added to and taken from what links to each note
 *   metadataCache resolved  an index built while Obsidian was still reading the vault is built again
 *
 * The safety net (reconcile): events can be missed or come in another order than expected (a note made with no
 * `changed` after it, a rename before Obsidian has moved the note's metadata, a sync that writes many files at once).
 * So every few minutes, in idle time, the plugin has the index read from scratch beside the live one, a slice at a
 * time, and compared: when they differ the live one is replaced, silently, and the drift is counted (`drifts`,
 * `lastDrift`, for debugging). A note read before Obsidian had its metadata is also read again at the next `resolved`.
 *
 * `gen` moves only when an entry really changed (a note came, went, moved, or its type or names changed): typing in a
 * note moves nothing, so what is derived from the index (sorted lists, the names map) stays valid while you write.
 * Nothing here imports Obsidian at run time: the plugin hands in how to read the vault (IndexSource), the tests a
 * small vault of their own. */
import type { CachedMetadata, TFile } from 'obsidian';
import { foldName, mentionWords, typoMax, typoQuery, typoWord, typoWords } from './core';

export interface IndexEntry {
  file: TFile;
  path: string;
  type: string | null;
  /** What the note answers to: its file name, its title, its aliases (as the @ list reads them). */
  names: string[];
  /** Each name folded (any case, accents away), spaces single. */
  folded: string[];
  /** Each name's words, folded (mentionWords). */
  words: string[][];
  /** The letters and digits of the file name, as bits: a name that lacks a typed letter cannot match letter by letter. */
  mask: number;
  /** The letters and digits of every name. */
  maskAll: number;
  /** Every name's words as a typo is compared with them (typoWords), each once. */
  typo: string[];
}

/** How the index reads the vault. */
export interface IndexSource {
  /** Every file (not folders). */
  files(): TFile[];
  /** Is this file object still the vault's file at its path? */
  has(file: TFile): boolean;
  cache(file: TFile): CachedMetadata | null;
  typeOf(file: TFile): string | null;
  /** metadataCache.resolvedLinks */
  links(): Record<string, Record<string, number>>;
  /** Has Obsidian finished reading its metadata cache? (An index built before is built again at `resolved`.) */
  ready?(): boolean;
  now?(): number;
}

/** Every bit of a letterMask: "this name may have any letter". */
export const ANY_LETTER = (1 << 27) - 1;
/** The letters a–z and digits of a folded text, as bits (a–z: 0–25, a digit: 26). A NAME with a letter outside ASCII
 *  (ø, ł, ı, æ, another script: letters Obsidian's own search reads as ASCII ones, which folding here does not) gets
 *  every bit, so it is never ruled out; a QUERY (`query: true`) only asks for the ASCII letters it has. */
export function letterMask(folded: string, query = false): number {
  let m = 0;
  for (let i = 0; i < folded.length; i++) {
    const c = folded.charCodeAt(i);
    if (c >= 97 && c <= 122) m |= 1 << (c - 97);
    else if (c >= 48 && c <= 57) m |= 1 << 26;
    else if (c > 127 && !query) return ANY_LETTER;
  }
  return m;
}
export const bitCount = (n: number): number => { let c = 0; for (let x = n >>> 0; x; x &= x - 1) c++; return c; };

/** May a name match the typed words word by word, inside the name or letter by letter? → a test on a name's letterMask:
 *  every typed letter must be in the name. What fails it cannot match that way, so the costly comparison (folding,
 *  splitting into words) runs on the rest only; a typo is looked up apart (typoNotes). */
export function lettersHold(query: string): (mask: number) => boolean {
  const mask = letterMask(foldName(query), true);
  return (m) => !(mask & ~m);
}

/** The notes with a name a typo away from the typed words (typoWord), looked up among the vault's words, each once:
 *  only the words whose letters allow it are compared. Empty for under three letters. */
export function typoNotes(index: VaultIndex, query: string): IndexEntry[] {
  const tq = typoQuery(query);
  if (!tq) return [];
  const max = typoMax(tq), mask = letterMask(tq, true);
  const out = new Set<IndexEntry>();
  for (const [w, t] of index.typoWords()) {
    if (w.length < tq.length - 1 || bitCount(mask & ~t.mask) > max || !typoWord(tq, w)) continue;
    for (const e of t.notes) out.add(e);
  }
  return [...out];
}

/** The first `n` of `items` in `before`'s order, without sorting them all. */
export function firstN<T>(items: Iterable<T>, n: number, before: (a: T, b: T) => number): T[] {
  const out: T[] = [];
  for (const x of items) {
    if (out.length === n && before(x, out[n - 1] as T) >= 0) continue;
    let i = out.length;
    while (i > 0 && before(x, out[i - 1] as T) < 0) i--;
    out.splice(i, 0, x);
    if (out.length > n) out.pop();
  }
  return out;
}

/** What a note answers to: its file name, its title and its aliases (a list, or one line with commas). */
export function namesOf(basename: string, fm: Record<string, unknown> | undefined | null): string[] {
  const out = [basename];
  if (typeof fm?.title === 'string' && fm.title.trim()) out.push(fm.title.trim());
  const al: unknown = fm?.aliases ?? fm?.alias;
  for (const a of Array.isArray(al) ? al : typeof al === 'string' ? al.split(',') : []) if (typeof a === 'string' && a.trim()) out.push(a.trim());
  return out;
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const isFolder = (f: unknown): boolean => !!f && typeof f === 'object' && Array.isArray((f as { children?: unknown }).children);
/** A file of the vault (never a folder), as Obsidian's events hand it in. */
const isFile = (f: unknown): f is TFile => !!f && typeof f === 'object' && typeof (f as { path?: unknown }).path === 'string' && !isFolder(f);
const isNote = (f: { extension?: string }): boolean => f.extension === 'md';

export type FacetKey = (e: IndexEntry, fm: Record<string, unknown> | undefined) => string | null;
class Facet {
  readonly map = new Map<string, Set<IndexEntry>>();
  readonly of = new Map<IndexEntry, string>();
  filled = false;
  constructor(readonly keyOf: FacetKey) {}
  set(e: IndexEntry, key: string | null) {
    const was = this.of.get(e);
    if ((was ?? null) === key) return;
    if (was !== undefined) { const s = this.map.get(was); s?.delete(e); if (s && !s.size) this.map.delete(was); this.of.delete(e); }
    if (key !== null) { let s = this.map.get(key); if (!s) this.map.set(key, (s = new Set())); s.add(e); this.of.set(e, key); }
  }
  clear() { this.map.clear(); this.of.clear(); this.filled = false; }
}

/** How long after a rename or a delete the links are not trusted to be settled: Obsidian moves its own link tables
 *  right after the event (and rewrites the notes that linked there), not always with a `resolve` per note. They are
 *  counted again at the first question after the event, then at most every LINKS_RECOUNT_MS while a question comes
 *  (never once per question: a list asks for hundreds of notes), and once more after the time is up. */
export const LINKS_SETTLE_MS = 3000;
export const LINKS_RECOUNT_MS = 300;
/** How many notes without metadata are read again at `resolved`; more than that is a vault still being read. */
export const UNREAD_MAX = 500;
/** How many files one idle step of the first build reads. */
export const BUILD_STEP = 2500;

export class VaultIndex {
  /** Moves when a note came, went, moved, or changed its type or its names. */
  gen = 0;
  private entries = new Map<string, IndexEntry>();
  private byType = new Map<string, Set<IndexEntry>>();
  private byBase = new Map<string, Set<IndexEntry>>();
  private byWord = new Map<string, Set<IndexEntry>>();
  private sortedWords: string[] | null = null;
  /** the vault's words as a typo is compared with them, each with its letters and the notes that have it */
  private byTypo = new Map<string, { mask: number; notes: Set<IndexEntry> }>();
  private lower = new Map<string, number>();
  private paths = new Set<string>();
  private facets = new Map<string, Facet>();
  /** started: the paths are in and the notes are being read (queue); built: every note is read */
  private started = false;
  private built = false;
  private queue: TFile[] = [];
  private provisional = false;
  /** links */
  private incoming = new Map<string, Set<string>>();
  private outgoing = new Map<string, string[]>();
  private linksBuilt = false;
  private linksAgain = false;
  private linksUnsettledUntil = 0;
  private linksCountedAt = -Infinity;
  /** how often everything was read (for the tests and the live checks: a hot path must not move it) */
  builds = 0;
  linkBuilds = 0;
  /** every event handed in: a reconcile that an event overtook is not trusted */
  private events = 0;
  /** notes read while Obsidian had no metadata for them yet */
  private unread = new Set<TFile>();
  /** the safety net: how often the index was compared with the vault read from scratch, how often it differed (and was
   *  replaced), and what differed the last time (for debugging; nothing is logged) */
  reconciles = 0;
  drifts = 0;
  lastDrift: string[] = [];
  private fresh: { index: VaultIndex; at: number; phase: number; drift: string[]; sources: string[] | null; at2: number; linked: number } | null = null;

  constructor(private src: IndexSource) {}

  private now(): number { return this.src.now ? this.src.now() : Date.now(); }

  /* ── building ── */

  /** Everything again at the next use (the templates folder changed, a folder moved). */
  reset(): void {
    this.started = false; this.built = false; this.queue = [];
    this.entries.clear(); this.byType.clear(); this.byBase.clear(); this.byWord.clear(); this.byTypo.clear(); this.sortedWords = null; this.lower.clear(); this.paths.clear();
    for (const f of this.facets.values()) f.clear();
    this.incoming.clear(); this.outgoing.clear(); this.linksBuilt = false;
    this.unread.clear(); this.fresh = null;
    this.gen++;
  }

  private begin(): void {
    if (this.started) return;
    this.started = true;
    this.builds++;
    this.provisional = this.src.ready ? !this.src.ready() : false;
    const files = this.src.files();
    for (const f of files) this.lowerAdd(f.path);
    this.queue = files.filter(isNote);
  }

  /** Reads up to `max` notes of the first build; true when every note is read. Call from idle time (the plugin does),
   *  so the first question finds the index ready; a question that comes first finishes the build itself. */
  step(max = BUILD_STEP): boolean {
    this.begin();
    if (this.built) return true;
    for (let n = 0; n < max && this.queue.length; n++) {
      const f = this.queue.pop();
      // gone, moved or no note any more (renamed to another extension) since the build began: its event took care of it
      if (f && isNote(f) && this.src.has(f) && !this.entries.has(f.path)) this.put(f);
    }
    if (!this.queue.length) { this.built = true; for (const fc of this.facets.values()) this.fill(fc); }
    return this.built;
  }

  private ensure(): void { if (!this.built) this.step(Infinity); }
  get ready(): boolean { return this.built; }

  /** A path comes in once and goes out once, whatever events say twice (the exact paths are kept beside the folded ones),
   *  so a second delete never takes out the path of a file that differs only in letter case. */
  private lowerAdd(path: string) { if (this.paths.has(path)) return; this.paths.add(path); const k = path.toLowerCase(); this.lower.set(k, (this.lower.get(k) ?? 0) + 1); }
  private lowerDrop(path: string) { if (!this.paths.delete(path)) return; const k = path.toLowerCase(); const n = (this.lower.get(k) ?? 0) - 1; if (n > 0) this.lower.set(k, n); else this.lower.delete(k); }

  /** `carry`: the note's entry under its path before a rename. When Obsidian has not moved the note's metadata to the
   *  new path yet (no cache there), the note keeps the type, title and aliases it had; it is read again at `resolved`. */
  private make(file: TFile, carry?: IndexEntry): IndexEntry {
    const cache = this.src.cache(file);
    const kept = !cache && carry && carry.file === file ? carry : null;
    // a note with no metadata yet (just made, just moved): read again once Obsidian says every note is resolved
    if (cache) this.unread.delete(file); else this.unread.add(file);
    const names = kept ? [file.basename, ...kept.names.slice(1)] : namesOf(file.basename, cache?.frontmatter);
    const folded = names.map((n) => foldName(n).replace(/\s+/g, ' '));
    return {
      file, path: file.path, type: kept ? kept.type : this.src.typeOf(file), names, folded, words: names.map((n) => mentionWords(n)),
      mask: letterMask(folded[0] ?? ''), maskAll: folded.reduce((m, f) => m | letterMask(f), 0),
      typo: [...new Set(names.flatMap((n) => typoWords(n)))],
    };
  }

  private add(e: IndexEntry): void {
    this.entries.set(e.path, e);
    if (e.type) { let s = this.byType.get(e.type); if (!s) this.byType.set(e.type, (s = new Set())); s.add(e); }
    // filed under the name it has now (names[0]); `drop` takes it out under that same name, whatever the file is called then
    const b = (e.names[0] ?? '').toLowerCase();
    let bs = this.byBase.get(b); if (!bs) this.byBase.set(b, (bs = new Set())); bs.add(e);
    for (const ws of e.words) for (const w of ws) {
      let s = this.byWord.get(w);
      if (!s) { this.byWord.set(w, (s = new Set())); this.sortedWords = null; }
      s.add(e);
    }
    for (const w of e.typo) {
      let t = this.byTypo.get(w);
      if (!t) this.byTypo.set(w, (t = { mask: letterMask(w), notes: new Set() }));
      t.notes.add(e);
    }
  }

  private drop(e: IndexEntry): void {
    if (this.entries.get(e.path) === e) this.entries.delete(e.path);
    if (e.type) { const s = this.byType.get(e.type); s?.delete(e); if (s && !s.size) this.byType.delete(e.type); }
    const b = (e.names[0] ?? '').toLowerCase();
    const bs = this.byBase.get(b); bs?.delete(e); if (bs && !bs.size) this.byBase.delete(b);
    for (const ws of e.words) for (const w of ws) {
      const s = this.byWord.get(w);
      if (!s) continue;
      s.delete(e);
      if (!s.size) { this.byWord.delete(w); this.sortedWords = null; }
    }
    for (const w of e.typo) {
      const t = this.byTypo.get(w);
      if (!t) continue;
      t.notes.delete(e);
      if (!t.notes.size) this.byTypo.delete(w);
    }
    for (const f of this.facets.values()) f.set(e, null);
  }

  /** A note read (again): its entry is replaced only when its type or names differ; its facets always follow. */
  private put(file: TFile, carry?: IndexEntry): void {
    const old = this.entries.get(file.path);
    const now = this.make(file, carry);
    if (old && old.file === file && old.type === now.type && same(old.names, now.names)) { this.facetsOf(old); return; }
    if (old) this.drop(old);
    this.add(now);
    this.facetsOf(now);
    this.gen++;
  }

  private facetsOf(e: IndexEntry): void {
    let fm: Record<string, unknown> | undefined;
    let read = false;
    for (const f of this.facets.values()) {
      if (!f.filled) continue;
      if (!read) { fm = this.src.cache(e.file)?.frontmatter; read = true; }
      f.set(e, this.keyOf(f, e, fm));
    }
  }
  private keyOf(f: Facet, e: IndexEntry, fm: Record<string, unknown> | undefined): string | null {
    try { return f.keyOf(e, fm); } catch { return null; }
  }
  private fill(f: Facet): void {
    if (f.filled || !this.built) return;
    f.filled = true;
    for (const e of this.entries.values()) f.set(e, this.keyOf(f, e, this.src.cache(e.file)?.frontmatter));
  }

  /* ── Obsidian's events (the plugin registers them and hands them in) ── */

  created(f: unknown): void {
    this.events++;
    // only a file the vault really has at that path (an event for one that is gone already changes nothing)
    if (!this.started || !isFile(f) || !this.src.has(f)) return;
    this.lowerAdd(f.path);
    if (isNote(f)) this.put(f);
  }

  deleted(f: unknown): void {
    this.events++;
    this.linksUnsettle();
    // a folder: Obsidian sends a delete (or a rename) for every file in it; the folder's own event carries no note
    if (!this.started || !isFile(f)) return;
    const e = this.entries.get(f.path);
    if (e && e.file !== f) return;
    this.lowerDrop(f.path);
    if (e) { this.drop(e); this.gen++; }
  }

  renamed(f: unknown, oldPath: string): void {
    this.events++;
    this.linksUnsettle();
    if (!this.started || !isFile(f)) return;
    const e = this.entries.get(oldPath);
    if (e) { this.drop(e); this.gen++; }
    this.lowerDrop(oldPath);
    if (!this.src.has(f)) return;
    this.lowerAdd(f.path);
    if (isNote(f)) this.put(f, e);
  }

  /** metadataCache `changed`: the note was read again (its properties may say another type, title or alias). */
  changed(f: unknown): void {
    this.events++;
    if (!this.started || !isFile(f)) return;
    if (isNote(f) && this.src.has(f)) this.put(f);
  }

  /** metadataCache `resolve`: this note's links were resolved again. */
  resolve(f: unknown): void {
    this.events++;
    if (!this.linksBuilt) return;
    if (isFile(f)) this.relink(f.path);
  }

  /** metadataCache `resolved`: every note is resolved. An index built before Obsidian had read the vault is built again. */
  resolved(): void {
    if (this.provisional && (!this.src.ready || this.src.ready())) { this.provisional = false; this.reset(); return; }
    // notes read before Obsidian had their metadata (made a moment ago with no `changed` after, renamed before the
    // cache moved): read again now, and at every `resolved` until they have some. Never more than UNREAD_MAX at once:
    // a vault Obsidian is still reading (thousands without metadata) gets its `changed` events anyway.
    if (!this.started || !this.unread.size) return;
    let n = 0;
    for (const f of [...this.unread]) {
      if (++n > UNREAD_MAX) break;
      if (!this.src.has(f)) { this.unread.delete(f); continue; }
      if (this.entries.get(f.path)?.file !== f) { this.unread.delete(f); continue; }
      this.put(f, this.entries.get(f.path));
      // its metadata is there now: its links too (Obsidian may have resolved them with no `resolve` for this note)
      if (!this.unread.has(f) && this.linksBuilt) this.relink(f.path);
    }
  }

  /* ── notes ── */

  entry(path: string): IndexEntry | undefined { this.ensure(); return this.entries.get(path); }
  get size(): number { this.ensure(); return this.entries.size; }
  all(): IterableIterator<IndexEntry> { this.ensure(); return this.entries.values(); }

  /** The notes of exactly this type. */
  ofType(type: string): IndexEntry[] { this.ensure(); return [...(this.byType.get(type) ?? [])]; }
  /** The notes of any of these types. */
  ofTypes(types: Iterable<string>): IndexEntry[] {
    this.ensure();
    const out: IndexEntry[] = [];
    for (const t of new Set(types)) { const s = this.byType.get(t); if (s) for (const e of s) out.push(e); }
    return out;
  }
  /** The types that have notes. */
  types(): string[] { this.ensure(); return [...this.byType.keys()]; }
  countOf(type: string): number { this.ensure(); return this.byType.get(type)?.size ?? 0; }

  /** The notes with this file name, in any letter case. */
  named(basename: string): IndexEntry[] { this.ensure(); return [...(this.byBase.get(basename.toLowerCase()) ?? [])]; }

  /** Is there a file at this path, in any letter case? */
  hasPath(path: string): boolean {
    // the paths are in as soon as the build begins: this never waits for the notes to be read
    this.begin();
    return this.lower.has(path.toLowerCase());
  }

  /* ── words ── */

  private wordList(): string[] {
    if (!this.sortedWords) this.sortedWords = [...this.byWord.keys()].sort();
    return this.sortedWords;
  }
  /** The first word in the sorted list that is not before `prefix`. */
  private lowerBound(list: string[], prefix: string): number {
    let lo = 0, hi = list.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if ((list[mid] as string) < prefix) lo = mid + 1; else hi = mid; }
    return lo;
  }
  /** Does any name have a word that starts with this (folded) prefix? A binary search. */
  hasWord(prefix: string): boolean {
    this.ensure();
    if (!prefix) return this.byWord.size > 0;
    const list = this.wordList();
    const w = list[this.lowerBound(list, prefix)];
    return w !== undefined && w.startsWith(prefix);
  }
  /** The notes with a name that has a word starting with this (folded) prefix, each once. */
  withWord(prefix: string): Set<IndexEntry> {
    this.ensure();
    const out = new Set<IndexEntry>();
    if (!prefix) { for (const e of this.entries.values()) out.add(e); return out; }
    const list = this.wordList();
    for (let i = this.lowerBound(list, prefix); i < list.length && (list[i] as string).startsWith(prefix); i++) {
      for (const e of this.byWord.get(list[i] as string) ?? []) out.add(e);
    }
    return out;
  }

  /** The vault's words as a typo is compared with them (typoWords of every name), each with its letters (letterMask)
   *  and the notes that have it: a typo is looked up among the words, each once, not in every note's names. */
  typoWords(): ReadonlyMap<string, { mask: number; notes: ReadonlySet<IndexEntry> }> { this.ensure(); return this.byTypo; }

  /* ── facets ── */

  /** A grouping of notes by a key read from the note (null: not in it), kept per note. → the notes under a key. */
  facet(name: string, keyOf: FacetKey): (key: string) => IndexEntry[] {
    let f = this.facets.get(name);
    if (!f) this.facets.set(name, (f = new Facet(keyOf)));
    const facet = f;
    return (key: string) => { this.ensure(); this.fill(facet); return [...(facet.map.get(key) ?? [])]; };
  }

  /* ── links ── */

  private linksUnsettle(): void {
    this.linksUnsettledUntil = this.now() + LINKS_SETTLE_MS;
    if (this.linksBuilt) { this.linksAgain = true; this.linksCountedAt = -Infinity; }
  }

  private ensureLinks(): void {
    const now = this.now();
    const unsettled = now < this.linksUnsettledUntil;
    if (this.linksBuilt && !this.linksAgain) return;
    // inside the settling time: counted a moment ago is good enough (what changed since comes by `resolve`)
    if (this.linksBuilt && unsettled && now - this.linksCountedAt < LINKS_RECOUNT_MS) return;
    this.linksCountedAt = now;
    this.linkBuilds++;
    this.incoming = new Map();
    this.outgoing = new Map();
    const all = this.src.links();
    for (const src in all) {
      const dests = Object.keys(all[src] ?? {});
      if (!dests.length) continue;
      this.outgoing.set(src, dests);
      for (const d of dests) { let s = this.incoming.get(d); if (!s) this.incoming.set(d, (s = new Set())); s.add(src); }
    }
    this.linksBuilt = true;
    // while Obsidian may still be moving its tables: again in a moment, and once more after
    this.linksAgain = unsettled;
  }

  private relink(src: string): void {
    const now = Object.keys(this.src.links()[src] ?? {});
    const was = this.outgoing.get(src) ?? [];
    if (same(was, now)) return;
    const keep = new Set(now);
    for (const d of was) if (!keep.has(d)) { const s = this.incoming.get(d); s?.delete(src); if (s && !s.size) this.incoming.delete(d); }
    for (const d of now) { let s = this.incoming.get(d); if (!s) this.incoming.set(d, (s = new Set())); s.add(src); }
    if (now.length) this.outgoing.set(src, now); else this.outgoing.delete(src);
  }

  /** The paths of what links to this path (never the path itself). */
  backlinks(path: string): string[] {
    this.ensureLinks();
    const s = this.incoming.get(path);
    if (!s) return [];
    const out: string[] = [];
    for (const p of s) if (p !== path) out.push(p);
    return out;
  }
  /** How many notes and files link to this path. */
  backlinkCount(path: string): number {
    this.ensureLinks();
    const s = this.incoming.get(path);
    return s ? s.size - (s.has(path) ? 1 : 0) : 0;
  }
  /** Reads the links now (idle time), so the first question does not wait for it. */
  warmLinks(): void { this.ensureLinks(); }

  /* ── the safety net ── */

  private scratch(): VaultIndex {
    const src = this.src;
    return new VaultIndex({ files: () => src.files(), has: (f) => src.has(f), cache: (f) => src.cache(f), typeOf: (f) => src.typeOf(f), links: () => src.links(), ready: () => true, now: () => 0 });
  }

  /** What differs between this index's notes and paths and those of one read from scratch (at most `max` lines; empty:
   *  nothing). `deep` also compares every list derived from the notes (by type, name and word), note by note: the tests
   *  and the live check; the safety net compares the notes themselves and how many lists there are, in one short pass. */
  private diff(fresh: VaultIndex, max = 40, deep = true): string[] {
    const out: string[] = [];
    const say = (line: string) => { if (out.length < max) out.push(line); };
    for (const [p, e] of fresh.entries) {
      const mine = this.entries.get(p);
      if (!mine) { say(`missing: ${p}`); continue; }
      if (mine.file !== e.file) say(`another file object: ${p}`);
      if (mine.type !== e.type) say(`type of ${p}: ${String(mine.type)} ≠ ${String(e.type)}`);
      if (!same(mine.names, e.names)) say(`names of ${p}: ${mine.names.join('|')} ≠ ${e.names.join('|')}`);
    }
    if (this.entries.size !== fresh.entries.size) for (const p of this.entries.keys()) if (!fresh.entries.has(p)) say(`gone but kept: ${p}`);
    for (const [k, n] of fresh.lower) if (this.lower.get(k) !== n) say(`path ${k}: ${this.lower.get(k) ?? 0} ≠ ${n}`);
    if (this.lower.size !== fresh.lower.size) for (const k of this.lower.keys()) if (!fresh.lower.has(k)) say(`path ${k}: kept but gone`);
    // what is derived from the notes: as many lists, and (deep) each list holds the same notes
    const sets = (label: string, a: Map<string, Iterable<IndexEntry> & { size: number }>, b: Map<string, Iterable<IndexEntry> & { size: number }>) => {
      if (!deep) { if (a.size !== b.size) say(`${label}: ${a.size} lists ≠ ${b.size}`); return; }
      for (const [k, theirs] of b) {
        const mine = a.get(k);
        if (!mine || mine.size !== theirs.size) { say(`${label} ${k}: ${mine?.size ?? 0} ≠ ${theirs.size}`); continue; }
        const paths = new Set<string>();
        for (const e of mine) paths.add(e.path);
        for (const e of theirs) if (!paths.has(e.path)) { say(`${label} ${k}: ${e.path} is not in it`); break; }
      }
      if (a.size !== b.size) for (const k of a.keys()) if (!b.has(k)) say(`${label} ${k}: kept but gone`);
    };
    sets('type', this.byType, fresh.byType);
    sets('name', this.byBase, fresh.byBase);
    sets('word', this.byWord, fresh.byWord);
    if (deep) sets('typo word', new Map([...this.byTypo].map(([k, t]) => [k, t.notes])), new Map([...fresh.byTypo].map(([k, t]) => [k, t.notes])));
    else if (this.byTypo.size !== fresh.byTypo.size) say(`typo word: ${this.byTypo.size} lists ≠ ${fresh.byTypo.size}`);
    return out;
  }

  /** What differs between what links to each note here and in an index read from scratch. */
  private linkDiff(fresh: VaultIndex, max = 40): string[] {
    const out: string[] = [];
    const say = (line: string) => { if (out.length < max) out.push(line); };
    for (const [d, theirs] of fresh.incoming) {
      const mine = this.incoming.get(d);
      if (!mine || mine.size !== theirs.size) { say(`links to ${d}: ${mine?.size ?? 0} ≠ ${theirs.size}`); continue; }
      for (const x of theirs) if (!mine.has(x)) { say(`links to ${d}: ${x} is not in them`); break; }
    }
    if (this.incoming.size !== fresh.incoming.size) for (const d of this.incoming.keys()) if (!fresh.incoming.has(d)) say(`links to ${d}: kept but gone`);
    return out;
  }

  /** The facets read again for every note; → what differs from what is kept (and, with `repair`, kept is replaced). */
  private facetDrift(repair: boolean): string[] {
    const out: string[] = [];
    for (const [name, f] of this.facets) {
      if (!f.filled) continue;
      const again = new Facet(f.keyOf);
      for (const e of this.entries.values()) again.set(e, this.keyOf(again, e, this.src.cache(e.file)?.frontmatter));
      let differs = again.of.size !== f.of.size;
      if (!differs) for (const [e, k] of again.of) if (f.of.get(e) !== k) { differs = true; break; }
      if (!differs) continue;
      if (out.length < 40) out.push(`facet ${name}: ${f.of.size} notes kept, ${again.of.size} read`);
      if (repair) { f.map.clear(); f.of.clear(); for (const [e, k] of again.of) f.set(e, k); }
    }
    return out;
  }

  /** One slice of the safety net, each a few milliseconds: reads up to `max` notes of a second index beside the live
   *  one; when it is whole, compares the notes and paths (one slice), then the facets (one), then what each note links
   *  to, against Obsidian's own table (a few thousand notes a slice). Whatever differs is replaced by what was read. An event that comes between two
   *  slices makes the read worthless: it starts again later.
   *  → 'more': call again (idle time); 'same': the index was right; 'repaired': it was not, and is now; 'later': not
   *  now (the index is not read yet, Obsidian is still reading the vault, or an event overtook the read). */
  reconcileStep(max = BUILD_STEP): 'more' | 'same' | 'repaired' | 'later' {
    if (!this.built || this.provisional || (this.src.ready && !this.src.ready())) { this.fresh = null; return 'later'; }
    if (this.fresh && this.fresh.at !== this.events) { this.fresh = null; return 'later'; }
    if (!this.fresh) this.fresh = { index: this.scratch(), at: this.events, phase: 0, drift: [], sources: null, at2: 0, linked: 0 };
    const rec = this.fresh;
    const fresh = rec.index;
    if (rec.phase === 0) {
      if (fresh.step(max)) rec.phase = 1;
      return 'more';
    }
    if (rec.phase === 1) {
      const drift = this.diff(fresh, 40, false);
      if (drift.length) {
        this.entries = fresh.entries; this.byType = fresh.byType; this.byBase = fresh.byBase; this.byWord = fresh.byWord; this.byTypo = fresh.byTypo;
        this.sortedWords = null; this.lower = fresh.lower; this.paths = fresh.paths; this.unread.clear();
        // whatever the index missed about the notes, it may have missed about their links and facets: read again
        this.linksBuilt = false;
        for (const f of this.facets.values()) { const was = f.filled; f.clear(); if (was) this.fill(f); }
        this.gen++;
        return this.reconciled(drift);
      }
      rec.phase = 2;
      return 'more';
    }
    if (rec.phase === 2) {
      rec.drift.push(...this.facetDrift(true));
      // the links only when they are settled here (a rename a moment ago: Obsidian may still be moving its tables)
      if (!this.linksBuilt || this.linksAgain || this.now() < this.linksUnsettledUntil) return this.reconciled(rec.drift);
      rec.phase = 3;
      return 'more';
    }
    // what each note links to, as Obsidian has it now, against what is kept: a slice of notes at a time
    const all = this.src.links();
    rec.sources ??= Object.keys(all);
    const end = Math.min(rec.sources.length, rec.at2 + Math.max(1, max) * 4);
    let differs = false;
    for (; rec.at2 < end && !differs; rec.at2++) {
      const src = rec.sources[rec.at2] as string;
      const now = Object.keys(all[src] ?? {});
      if (now.length) rec.linked++;
      if (!same(this.outgoing.get(src) ?? [], now)) { differs = true; rec.drift.push(`links of ${src}: ${(this.outgoing.get(src) ?? []).length} kept, ${now.length} in the vault`); }
    }
    if (!differs && rec.at2 < rec.sources.length) return 'more';
    if (!differs && rec.linked !== this.outgoing.size) { differs = true; rec.drift.push(`links: ${this.outgoing.size} notes kept, ${rec.linked} in the vault`); }
    // counted again at the next question
    if (differs) this.linksBuilt = false;
    return this.reconciled(rec.drift);
  }
  private reconciled(drift: string[]): 'same' | 'repaired' {
    this.fresh = null;
    this.reconciles++;
    if (!drift.length) return 'same';
    this.drifts++;
    this.lastDrift = drift;
    return 'repaired';
  }
  /** The whole safety net at once (the tests; never on a hot path). */
  reconcile(): 'same' | 'repaired' | 'later' {
    // a read begun in slices before is not continued: this one is whole
    this.fresh = null;
    for (;;) { const r = this.reconcileStep(Infinity); if (r !== 'more') return r; }
  }

  /* ── the check ── */

  /** Compares the index with the vault read from scratch; → what differs (empty: the index is right). For the tests
   *  and the live checks, never on a hot path. */
  verify(): string[] {
    this.ensure();
    this.ensureLinks();
    const fresh = this.scratch();
    fresh.ensure();
    fresh.ensureLinks();
    const out = [...this.diff(fresh), ...this.linkDiff(fresh)];
    if (this.wordList().join('\n') !== fresh.wordList().join('\n')) out.push('the sorted words differ');
    out.push(...this.facetDrift(false));
    return out;
  }
}
