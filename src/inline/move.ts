import { Notice, TFile, editorInfoField } from "obsidian";
import type { EditorView } from "@codemirror/view";
import { Transaction } from "@codemirror/state";
import { isolateHistory, undo, undoDepth } from "@codemirror/commands";
import type InlineObjects from "./inline";
import type { ObjectRange, PortalEditor } from "./portal";
import { insertIntoBody, removeFromBody, splitNote, withBody, type TabMove } from "./logic";

// A line moved into an object with Tab (2.2.0, daily page objects 6.4): what ⌘Z needs to take it back out again.
// `at`: where its text starts in the object's body; `depth`: the note's undo depth right after the move; `boxDepth`:
// the box's own undo depth then (a box that was not made yet starts at 0).
interface Moved { view: EditorView; notePath: string; text: string; original: string; at: number; depth: number; boxDepth: number; live: boolean }

// Tab on a note's line right under an object's line moves the line into the object (Tana's "Tab makes it the last
// child"): the object's note is written first, and only once it holds the words does the note let go of the line.
// ⌘Z (in the note, or in the box right after) takes it back: the line is in the note again first, then the object lets
// go of it. ⇧Tab at the start of a line in the box moves it out again (PortalEditor.moveOut).
export class LineMover {
	private moves: Moved[] = [];

	constructor(private plugin: InlineObjects) {}

	private get app() {
		return this.plugin.app;
	}

	private async syncBoxes(path: string): Promise<void> {
		for (const p of this.plugin.portals) if (p.file.path === path && p.view) await p.external();
	}

	// The line (and its indented lines) `plan` into the object `o` on the line above it.
	async into(view: EditorView, o: ObjectRange, plan: TabMove): Promise<void> {
		const f = this.app.vault.getAbstractFileByPath(o.path);
		if (!(f instanceof TFile) || !view.state.field(editorInfoField, false)?.file) return;
		const read = (): string | null => {
			const doc = view.state.doc;
			if (plan.to + 1 > doc.lines) return null;
			return doc.sliceString(doc.line(plan.from + 1).from, doc.line(plan.to + 1).to);
		};
		const original = read();
		if (original === null) return;
		let at = -1;
		if (!plan.blank) {
			// the object first: its file holds the words before the note lets go of them
			for (const p of this.plugin.portals) if (p.file.path === o.path && p.view) await p.flush();
			const put = { at: -1 };
			try {
				await this.app.vault.process(f, (data) => {
					const r = insertIntoBody(splitNote(data).body, plan.text);
					put.at = r.at;
					return withBody(data, r.body);
				});
			} catch (e) {
				new Notice(`The line stays where it is: ${(e as Error).message}`);
				return;
			}
			const now = splitNote(await this.app.vault.read(f)).body;
			if (put.at < 0 || now.slice(put.at, put.at + plan.text.length) !== plan.text) {
				new Notice("The line stays where it is: the object could not take it.");
				return;
			}
			at = put.at;
			await this.syncBoxes(o.path);
		}
		// the note lets go of the line only while it still reads as it did; else it stays, and the object lets go of
		// its copy again (nothing is ever in neither place)
		if (read() !== original) {
			if (at >= 0) await this.takeOut(o.path, at, plan.text);
			new Notice("The line changed while it was being moved, so it stays where you wrote it.");
			return;
		}
		const doc = view.state.doc;
		const a = doc.line(plan.from + 1).from;
		const b = doc.line(plan.to + 1).to;
		// the line break before it goes with it; the object's line stays as it is. One undo step of its own.
		view.dispatch({ changes: { from: a - 1, to: b }, selection: { anchor: a - 1 }, annotations: [isolateHistory.of("full"), Transaction.userEvent.of("iio.move")] });
		if (at >= 0) {
			const box = this.plugin.portals.find((p) => p.file.path === o.path && p.outer === view && p.view);
			this.moves.push({ view, notePath: o.path, text: plan.text, original, at, depth: undoDepth(view.state), boxDepth: box?.view ? undoDepth(box.view.state) : 0, live: true });
			if (this.moves.length > 50) this.moves.shift();
		}
		// the box opens, and the caret goes to the line in it
		const firstLen = plan.text.split("\n")[0]!.length;
		this.open(view, o, plan.blank ? undefined : at + Math.min(plan.col, firstLen));
	}

	// The object's box opens (folded: unfolded; a pill's: opened under its line) and the caret goes in: at `pos` in its
	// words, or on a fresh line under them.
	open(view: EditorView, o: ObjectRange, pos?: number): void {
		const obj = this.plugin.mentionAt(view, o.path, o.from) ?? o;
		if (obj.closed) this.plugin.reopen(view, obj);
		else if (!obj.portal && !obj.titled && !this.plugin.objectsField?.isOpen(view.state, obj)) this.plugin.unfoldPill(view, obj.from);
		if (pos === undefined) this.plugin.enterPortal(view, o.path, "newline", 0, undefined, obj.from);
		else this.plugin.enterPortal(view, o.path, "end", 0, pos, obj.from);
	}

	// The object lets go of a moved text again (only where it was put, or its one copy, while it reads the same).
	private async takeOut(path: string, at: number, text: string): Promise<boolean> {
		const f = this.app.vault.getAbstractFileByPath(path);
		if (!(f instanceof TFile)) return false;
		for (const p of this.plugin.portals) if (p.file.path === path && p.view) await p.flush();
		let gone = false;
		await this.app.vault.process(f, (data) => {
			const body = splitNote(data).body;
			const once = body.indexOf(text) !== -1 && body.indexOf(text) === body.lastIndexOf(text) ? body.indexOf(text) : -1;
			const next = removeFromBody(body, at, text) ?? removeFromBody(body, once, text);
			if (next === null) return data;
			gone = true;
			return withBody(data, next);
		});
		await this.syncBoxes(path);
		return gone;
	}

	// A move right after it was made, from inside its box: ⌘Z there takes it back (nothing else was done since).
	freshInto(p: PortalEditor): boolean {
		const m = this.moves[this.moves.length - 1];
		if (!m || !m.live || m.notePath !== p.file.path || m.view !== p.outer) return false;
		if (undoDepth(m.view.state) !== m.depth) return false;
		return !p.view || undoDepth(p.view.state) === m.boxDepth;
	}

	// ⌘Z or ⌘⇧Z in a note: a move whose own step it was follows. Undone: the note has the line again, so the object lets
	// go of it. Redone: the note let go of it again, so the object takes it again (if it cannot, the redo is undone).
	async check(view: EditorView, kind: "undo" | "redo"): Promise<void> {
		const depth = undoDepth(view.state);
		const doc = view.state.doc.toString();
		for (const m of [...this.moves].reverse()) {
			if (m.view !== view) continue;
			if (kind === "undo" && m.live && depth === m.depth - 1 && doc.includes(m.original)) {
				m.live = false;
				if (!(await this.takeOut(m.notePath, m.at, m.text))) new Notice("The line is back in your note. The object keeps its copy too, because it was changed there.");
				return;
			}
			if (kind === "redo" && !m.live && depth === m.depth) {
				const f = this.app.vault.getAbstractFileByPath(m.notePath);
				const put = { at: -1 };
				if (f instanceof TFile) {
					await this.app.vault.process(f, (data) => {
						const r = insertIntoBody(splitNote(data).body, m.text);
						put.at = r.at;
						return withBody(data, r.body);
					});
				}
				if (put.at < 0) {
					undo(view); // the words go back to the note
					return;
				}
				m.at = put.at;
				m.live = true;
				await this.syncBoxes(m.notePath);
				return;
			}
		}
	}
}
