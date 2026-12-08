/* The @ list's search on the vault index (1.24.0, ICOR-83).
 *
 * Before, every key typed after @ walked every note twice (once to ask whether the words still name something, once
 * for the list), read each note's properties, and ran a typo check and a fuzzy match over all of them: 100 to 160 ms of
 * work per key in a vault of 8,000 objects. Now:
 *
 *   - the notes a query names come from the index's words (the notes with a word that starts with the first typed
 *     word), each checked against the names folded once when the note was read;
 *   - a query that only adds to the one before (the next letter, the next word; what the trigger asked a moment ago)
 *     is answered from that answer, not from the vault;
 *   - a typo and a letter-by-letter match are only looked for when the names leave room in the list, and then only
 *     among the words and names whose letters make a match possible.
 *
 * The order: a name that is exactly what was typed, then names that start with it, then word by word (mentionTier);
 * among equals the note more notes link to, then the one changed last, then the shorter name. So "@Oscar L" puts the
 * Oscar with 200 notes linking to him first. Then a typo away ("@Pcao" → Paco), then letter by letter. No Obsidian
 * here: its fuzzy search is handed in. */
import { foldName, mentionWords, type FuzzyPrepare } from './core';
import { letterMask, typoNotes, type IndexEntry, type VaultIndex } from './vault-index';

export interface MentionHit { e: IndexEntry; tier: number }

/** mentionTier on a note's names as the index keeps them: 0 a name starts with the query, 1 every typed word starts a
 *  word of a name in order from its first word, 2 the same from a later word; null when the words don't fit. */
export function entryTier(e: IndexEntry, q: string, qw: readonly string[]): number | null {
  let best: number | null = null;
  for (let i = 0; i < e.folded.length; i++) {
    if ((e.folded[i] as string).startsWith(q)) return 0;
    const w = e.words[i] as string[];
    let at = -1, first = -1;
    for (const word of qw) {
      let j = at + 1;
      while (j < w.length && !(w[j] as string).startsWith(word)) j++;
      if (j >= w.length) { at = -2; break; }
      if (first < 0) first = j;
      at = j;
    }
    if (at === -2) continue;
    const tier = first === 0 ? 1 : 2;
    if (best === null || tier < best) best = tier;
  }
  return best;
}

interface Answer { scope: string; gen: number; q: string; hits: MentionHit[] }

export class MentionSearch {
  private answers: Answer[] = [];
  /** how often a question was answered from the one before (for the tests) */
  reused = 0;

  constructor(private index: VaultIndex) {}

  /** Every note of `types` that the typed words name, with how well. `scope` names the set of types (the same scope:
   *  the same types), so an answer is only reused for the question it belongs to. */
  match(query: string, types: readonly string[], scope: string): MentionHit[] {
    const q = foldName(query).replace(/\s+/g, ' ');
    const qw = mentionWords(query);
    if (!q || !qw.length) return [];
    const gen = this.index.gen;
    if (this.answers.length && this.answers.some((a) => a.gen !== gen)) this.answers = this.answers.filter((a) => a.gen === gen);
    let from: Answer | null = null;
    for (const a of this.answers) {
      if (a.scope !== scope || !q.startsWith(a.q)) continue;
      if (a.q === q) { this.reused++; return a.hits; }
      if (!from || a.q.length > from.q.length) from = a;
    }
    const ok = new Set(types);
    const hits: MentionHit[] = [];
    // what a longer query names is among what its beginning named; else the notes with a word that starts with the first word
    if (from) this.reused++;
    for (const e of from ? from.hits.map((h) => h.e) : this.index.withWord(qw[0] as string)) {
      if (!e.type || !ok.has(e.type)) continue;
      const tier = entryTier(e, q, qw);
      if (tier !== null) hits.push({ e, tier });
    }
    this.answers.push({ scope, gen, q, hits });
    if (this.answers.length > 6) this.answers.shift();
    return hits;
  }

  /** Does anything of `types` answer to the typed words? */
  any(query: string, types: readonly string[], scope: string): boolean {
    const qw = mentionWords(query);
    // nothing in the vault has a word that starts so: no walk at all
    if (!qw.length || !this.index.hasWord(qw[0] as string)) return false;
    return this.match(query, types, scope).length > 0;
  }

  /** The first `n` notes for the typed words, in the list's order. */
  top(query: string, n: number, types: readonly string[], scope: string, prepare?: FuzzyPrepare): IndexEntry[] {
    const q = foldName(query).replace(/\s+/g, ' ');
    if (!q) return [];
    const index = this.index;
    const order = (a: { bl: number; e: IndexEntry }, b: { bl: number; e: IndexEntry }) =>
      b.bl - a.bl || b.e.file.stat.mtime - a.e.file.stat.mtime || (a.e.names[0] ?? '').length - (b.e.names[0] ?? '').length || (a.e.path < b.e.path ? -1 : a.e.path > b.e.path ? 1 : 0);
    const ranked = this.match(query, types, scope)
      .map((h) => ({ e: h.e, tier: h.tier, exact: h.e.folded.includes(q) ? 0 : 1, bl: index.backlinkCount(h.e.path) }))
      .sort((a, b) => a.exact - b.exact || a.tier - b.tier || order(a, b));
    const out = ranked.slice(0, n).map((r) => r.e);
    if (out.length >= n) return out;
    const taken = new Set(ranked.map((r) => r.e));
    const ok = new Set(types);
    const more = (list: IndexEntry[]) => { for (const e of list.map((x) => ({ e: x, bl: index.backlinkCount(x.path) })).sort(order)) { if (out.length < n) out.push(e.e); taken.add(e.e); } };

    // a typo away: among the vault's words, only those whose letters allow it
    const near = typoNotes(index, query).filter((e) => e.type && ok.has(e.type) && !taken.has(e));
    if (near.length) {
      more(near);
      if (out.length >= n) return out;
    }

    // letter by letter (Obsidian's fuzzy search on the file name), only among the names that have every typed letter
    const fq = foldName(query);
    const mask = letterMask(fq, true);
    const rest = index.ofTypes(types).filter((e) => !taken.has(e));
    if (prepare) {
      const match = prepare(fq);
      const found: Array<{ e: IndexEntry; score: number; bl: number }> = [];
      for (const e of rest) {
        if (mask & ~e.mask) continue;
        const r = match(foldName(e.names[0] ?? ''));
        if (r) found.push({ e, score: r.score, bl: index.backlinkCount(e.path) });
      }
      found.sort((a, b) => b.score - a.score || order(a, b));
      for (const f of found) { if (out.length >= n) break; out.push(f.e); }
    } else {
      more(rest.filter((e) => e.names.some((x) => foldName(x).includes(fq))));
    }
    return out;
  }
}
