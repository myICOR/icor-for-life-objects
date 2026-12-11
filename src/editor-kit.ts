import { EditorState, Extension, RangeSetBuilder } from "@codemirror/state";
import { syntaxTree } from "@codemirror/language";
import { Decoration, DecorationSet, EditorView, ViewPlugin, ViewUpdate } from "@codemirror/view";

/* ---- Objects' editor kit (2.4.1) -------------------------------------------------------------------------------
 * Tom, 11 Dec 2026: "I cannot create objects inside Task descriptions. this and if also the case in other object
 * content, needs to become possible!" An editor another ICOR plugin puts in its own page (ICOR Planner's task
 * description) is made from Obsidian's own markdown editor, so it already carries everything Objects registers: `@` to
 * link or create, `#` and "Make this an object…", typed links, hover cards and open objects. What such a field still
 * needs comes from here, through `api.editorExtensions()`: the other plugin adds it to its editor after checking the
 * plugin id and `api.version`, and works the same without Objects. Today: quiet block ids.
 * ------------------------------------------------------------------------------------------------------------- */

/** What a caller says about its editor. `description`: an object's body shown as a field in another plugin's page. */
export interface EditorKitRequest {
	kind?: "description";
}

/** Where a block id at a line's end starts, the spaces before it included ("Ask about it. ^mgneu9" → 13), or -1. */
export function blockIdAt(line: string): number {
	const m = /[ \t]+\^[A-Za-z0-9-]+[ \t]*$/.exec(line);
	return m ? m.index : -1;
}

/** The lines a selection touches, by number: where block ids stay visible, so they can be edited. */
export function touchedLines(ranges: readonly { from: number; to: number }[], lineAt: (pos: number) => number): Set<number> {
	const out = new Set<number>();
	for (const r of ranges) for (let n = lineAt(r.from); n <= lineAt(r.to); n++) out.add(n);
	return out;
}

const hidden = Decoration.replace({});

function inCode(state: EditorState, pos: number): boolean {
	try {
		return /code|math|comment/i.test(syntaxTree(state).resolveInner(pos, 1).name);
	} catch {
		return false;
	}
}

function quietDecorations(view: EditorView): DecorationSet {
	const b = new RangeSetBuilder<Decoration>();
	const doc = view.state.doc;
	const shown = view.hasFocus ? touchedLines(view.state.selection.ranges, (p) => doc.lineAt(p).number) : new Set<number>();
	for (const { from, to } of view.visibleRanges) {
		for (let pos = from; pos <= to; ) {
			const line = doc.lineAt(pos);
			if (!shown.has(line.number)) {
				const at = blockIdAt(line.text);
				if (at >= 0 && !inCode(view.state, line.from + at + line.text.slice(at).indexOf("^"))) b.add(line.from + at, line.to, hidden);
			}
			pos = line.to + 1;
		}
	}
	return b.finish();
}

/** Block ids (`^mgneu9`) out of sight, except on the line the cursor is on: a description reads as words, as a note
 *  does in reading view, and an id stays there to edit where you write. */
export function quietBlockIds(): Extension {
	return ViewPlugin.fromClass(
		class {
			decorations: DecorationSet;
			constructor(view: EditorView) {
				this.decorations = quietDecorations(view);
			}
			update(u: ViewUpdate) {
				if (u.docChanged || u.viewportChanged || u.selectionSet || u.focusChanged) this.decorations = quietDecorations(u.view);
			}
		},
		{ decorations: (v) => v.decorations },
	);
}

/** `api.editorExtensions()`: the extensions for an editor another plugin builds. */
export function editorKit(o: EditorKitRequest = {}): Extension[] {
	void o.kind; // one kind so far: a description
	return [quietBlockIds()];
}
