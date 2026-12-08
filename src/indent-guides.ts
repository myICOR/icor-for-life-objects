/* Indent guides for plain indented lines (1.18.0, 5 Dec 2026): "indents are not obvious enough and should get
 * vertical lines too, like it's with bullets ... we can unify bullets and normal indents with just the difference of
 * having bullets over indents". Each leading tab (or four spaces) of a line that is not a list line gets a mark; the
 * stylesheet draws Obsidian's own indentation guide on it (its colour and width), so plain indents and bullet lists
 * share one look. List lines and code blocks keep Obsidian's own drawing (never a second guide). Live Preview and an
 * object's body; reading view draws an indented paragraph under a list as part of that list already.
 *
 * 1.19.0: built once for the note, then kept: a change maps the marks and recomputes only the lines it touched. Only a
 * change that adds, removes or edits a code fence builds them all again (every line below a fence depends on it). */
import { RangeSetBuilder, type Text } from '@codemirror/state';
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view';
import { FENCE_LINE, indentGuides, indentUnits } from './inline/logic';

const mark = Decoration.mark({ class: "iio-indent-guide" });

function build(view: EditorView): DecorationSet {
  const b = new RangeSetBuilder<Decoration>();
  const doc = view.state.doc;
  // the whole note: a fence opened above the viewport still counts (notes are short; the lines are only read)
  const lines: string[] = [];
  for (let n = 1; n <= doc.lines; n++) lines.push(doc.line(n).text);
  for (const g of indentGuides(lines)) {
    const line = doc.line(g.line + 1);
    for (const [x, y] of g.units) b.add(line.from + x, line.from + y, mark);
  }
  return b.finish();
}

/** Inside a code block at line `n` (1-based)? Only fence lines are tested on the way down. */
function inFence(doc: Text, n: number): boolean {
  let open = false;
  for (let k = 1; k < n; k++) if (FENCE_LINE.test(doc.line(k).text)) open = !open;
  return open;
}

/** The changed lines' line numbers in the new document, and whether a fence line was touched (old or new text). */
function touched(u: ViewUpdate): { lines: Set<number>; fence: boolean } {
  const lines = new Set<number>();
  let fence = false;
  const before = u.startState.doc, after = u.state.doc;
  u.changes.iterChangedRanges((fromA, toA, fromB, toB) => {
    for (let n = before.lineAt(fromA).number, end = before.lineAt(toA).number; n <= end && !fence; n++) if (FENCE_LINE.test(before.line(n).text)) fence = true;
    for (let n = after.lineAt(fromB).number, end = after.lineAt(toB).number; n <= end; n++) {
      lines.add(n);
      if (FENCE_LINE.test(after.line(n).text)) fence = true;
    }
  });
  return { lines, fence };
}

export function indentGuideExtension() {
  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) { this.decorations = build(view); }
      update(u: ViewUpdate) {
        if (!u.docChanged) return;
        const t = touched(u);
        if (t.fence) { this.decorations = build(u.view); return; }
        const doc = u.state.doc;
        let decos = this.decorations.map(u.changes);
        for (const n of t.lines) {
          const line = doc.line(n);
          const add = inFence(doc, n) ? [] : indentUnits(line.text).map(([x, y]) => mark.range(line.from + x, line.from + y));
          decos = decos.update({ filterFrom: line.from, filterTo: line.to, filter: () => false, add });
        }
        this.decorations = decos;
      }
    },
    { decorations: (v) => v.decorations },
  );
}
