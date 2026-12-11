import type { Editor, EditorPosition } from "obsidian";
import type { EditorView } from "@codemirror/view";

// Everything the converter (convert.ts) asks of the editor a line is made an object in: the daily note's Obsidian
// editor has all of it, and an open object's own editor (NestedEditor) must too, which the compiler now checks (after
// 2.3.0): 2.1.0 started asking `lastLine()` (to read the line again after the wait) and the open object's editor,
// passed on as `as unknown as Editor`, had none, so `#type` inside an open object made the note and then stopped
// with a TypeError before writing its embed.
export type ConvertEditor = Pick<Editor, "getValue" | "getLine" | "lastLine" | "posToOffset" | "offsetToPos" | "getRange" | "transaction">;

// The few things the converter asks of an editor, answered by an open object's own editor, so `#type` works
// inside an object too (the new object is made from the object's note).
export class NestedEditor implements ConvertEditor {
	constructor(readonly view: EditorView) {}

	lastLine(): number {
		return this.view.state.doc.lines - 1;
	}

	getValue(): string {
		return this.view.state.doc.toString();
	}

	getLine(n: number): string {
		const doc = this.view.state.doc;
		return n + 1 <= doc.lines ? doc.line(n + 1).text : "";
	}

	posToOffset(p: EditorPosition): number {
		const doc = this.view.state.doc;
		const line = doc.line(Math.min(doc.lines, p.line + 1));
		return Math.min(line.to, line.from + p.ch);
	}

	offsetToPos(o: number): EditorPosition {
		const line = this.view.state.doc.lineAt(Math.max(0, Math.min(o, this.view.state.doc.length)));
		return { line: line.number - 1, ch: o - line.from };
	}

	getRange(from: EditorPosition, to: EditorPosition): string {
		return this.view.state.doc.sliceString(this.posToOffset(from), this.posToOffset(to));
	}

	transaction(t: { changes?: { from: EditorPosition; to?: EditorPosition; text: string }[]; selection?: { from: EditorPosition } }): void {
		const changes = (t.changes || []).map((c) => ({ from: this.posToOffset(c.from), to: c.to ? this.posToOffset(c.to) : this.posToOffset(c.from), insert: c.text }));
		this.view.dispatch({ changes });
		if (t.selection) this.view.dispatch({ selection: { anchor: this.posToOffset(t.selection.from) } });
	}

	setCursor(p: EditorPosition): void {
		this.view.dispatch({ selection: { anchor: this.posToOffset(p) } });
	}
}
