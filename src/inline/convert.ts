import { App, Editor, EditorPosition, Modal, Notice, TFile, editorInfoField, normalizePath, parseYaml } from "obsidian";
import { titleOf as titleOfFile } from "./portal";
import type { EditorView } from "@codemirror/view";
import { Transaction } from "@codemirror/state";
import { isolateHistory, undo, undoDepth } from "@codemirror/commands";
import { NestedEditor, type ConvertEditor } from "./nested";
import { short, toast } from "./toast";
import type InlineObjects from "./inline";
import { plannerApi } from "./planner";
import { plannerNewHabit } from "../suite";
import { taskLinkTarget } from "../task";
import { isA, type Schema } from "../core";
import {
	basename, linkGone, linkIn, pickUndone, dayWordsAfter, hasField, slugify, fieldsToAdd, journalKind, lineTitle, linkMentions, retitleLinks, trimSelection, dailyDate, extractBlock, fillTemplate, journalPath, linkFieldFor, mentions, objectBody,
	blockWithWords, fieldsChanged, lineStillSame, madeOpens, taskLine, titledTask, fromLink, nameFor, whenFromWords, objectPath, objectWords, pruneByNoteType, selectionParts, wordsChanged, setField, splitLine, splitNote, uniquePath, wikilinks,
} from "./logic";

export interface Conversion {
	sourcePath: string;
	notePath: string;
	title: string;
	kind: "object" | "task";
	typeId: string;
	original: string;
	replacement: string;
	baseline: string; // the note as it was made and as the strip saved it: anything else is the person's writing
	live: boolean;
	lastContent?: string;
	core?: string; // the object's own text, without the new line made after it
	deleted?: boolean; // a pill deleted with Backspace: undo brings its note back
}

export { plannerApi } from "./planner";

// "|Call the roofer" after a link to "Call the roofer" says nothing (ICOR Planner names a task's file by its title
// since 1.13.0): the link alone.
function bareAlias(link: string, shown: string): string {
	return shown === `|${link}` ? "" : shown;
}

function today(): string {
	const d = new Date();
	const p = (n: number) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

interface Made { path: string; link: string; shown: string; text: string; title: string; kind: "object" | "task"; words?: string }

export class Converter {
	conversions: Conversion[] = [];
	drafting: { notePath: string; original: string; sourcePath: string } | null = null; // the conversion being made

	constructor(private plugin: InlineObjects) {}

	private get app(): App {
		return this.plugin.app;
	}

	// Is there a note at this path, in any letter case? (Mac and Windows file systems treat "The" and "the" alike.)
	// 1.24.0 (ICOR-83): asked of the vault index's paths in small letters (kept by create, delete and rename), not by
	// walking every file: a convert asked this once per name it tried, 20,000 paths each time.
	private exists(path: string): boolean {
		if (this.app.vault.getAbstractFileByPath(path)) return true;
		return this.plugin.objects.index.hasPath(path);
	}

	// The line (and its indented lines) becomes an object. `triggerStart` is where the `#` would be.
	async convertLine(editor: ConvertEditor, file: TFile, lineNo: number, triggerStart: number, typeId: string): Promise<boolean> {
		const lines = editor.getValue().split("\n");
		const typed = lines[lineNo];
		lines[lineNo] = typed!.slice(0, triggerStart).replace(/[ \t]+$/, "");
		// a task is its own line only (its indented lines stay where they are); other objects take them along
		// the line and its indented lines: for every type, a task too (they become its notes)
		const block = extractBlock(lines, lineNo);
		const from = { line: block.from, ch: 0 };
		const to = { line: block.to, ch: (block.to === lineNo ? typed : lines[block.to])!.length };
		const original = editor.getRange(from, to);
		const parts = splitLine(block.head);
		const title = lineTitle(block.head); // as written, punctuation kept; the file name is made safe on its own
		if (!title) {
			new Notice("This line has no words to become a title yet.");
			return false;
		}
		const all = [block.head, ...block.children].join("\n");
		// the line is the object's title (it stays in the note as it is written); its indented lines are the body
		const words = block.children.join("\n");
		const made = typeId === "task" ? await this.makeTask(file, block.head, undefined, words) : await this.makeObject(file, typeId, title, words, all);
		if (!made) return false;
		// 2.1.0: the line is written only when it still says what was read before the wait (a name picked from the @ list
		// meanwhile, or a click, used to be cut: "Priya Raman]]")
		if (!lineStillSame(original, this.readRange(editor, from, to))) return this.changedMeanwhile(made);
		// Daily and meeting tasks keep the next line available for the conversation. Other objects still open for writing.
		const task = made.kind === "task";
		// an open object's link carries its title (a journal entry's file name is its date and a short slug)
		// a task made of a line with links keeps the line, links and all, and hangs from it as every object does
		// (ICOR-60; 2.2.0, decision 1: `words ![[task|title]]`, no "→ task" after the words)
		const titled = !task || titledTask(parts);
		const replacement = task ? taskLine(parts, made.link, made.shown) : parts.indent + parts.marker + `${parts.text.replace(/[ \t]+$/, "")} ![[${made.link}]]`;
		if (task) this.plugin.noteMade(file.path, made.path);
		// 2.2.0 (5.1): known as this type before the line is written, so it is drawn as the object from the first frame
		this.plugin.expect(made.path, task ? "planner-item" : typeId);
		this.drafting = { notePath: made.path, original, sourcePath: file.path }; // its tag is drawn before it is recorded
		const meeting = task && this.plugin.store.typeOf(file) === "meeting";
		const keepWriting = task && (meeting || (!(editor instanceof NestedEditor) && !!dailyDate(file.path, this.plugin.store.dailyFolder)));
		// Tagged task embeds open by default. Mark this new destination before the editor draws it.
		if (keepWriting && titled) this.plugin.setClosed(file.path, made.path, 0, true);
		const reuseBlank = block.to < editor.lastLine() && editor.getLine(block.to + 1) === "";
		const insert = keepWriting && !reuseBlank ? replacement + "\n" : replacement;
		const cursor = keepWriting ? { line: block.from + 1, ch: 0 } : { line: block.from, ch: replacement.length };
		const view = this.apply(editor, from, to, insert, cursor);
		this.record(file, made, typeId, original, replacement, replacement, view);
		if (keepWriting) this.plugin.releaseKeys(); // drain type-ahead into the next daily line now
		else this.plugin.enterNew(editor, made.path, !titled);
		return true;
	}

	// Exactly the selection becomes an object: part of a line becomes a link in the sentence, several lines an embed.
	async convertRange(editor: ConvertEditor, file: TFile, fromOff: number, toOff: number, typeId: string): Promise<boolean> {
		// only the words become the object: the spaces and punctuation around them stay in the sentence
		const trim = trimSelection(editor.getRange(editor.offsetToPos(fromOff), editor.offsetToPos(toOff)));
		if (trim.end > trim.start) [fromOff, toOff] = [fromOff + trim.start, fromOff + trim.end];
		const from = editor.offsetToPos(fromOff);
		const to = editor.offsetToPos(toOff);
		const selected = editor.getRange(from, to);
		const sp = selectionParts(selected);
		if (!sp.title) {
			new Notice("The selection has no words to become a title.");
			return false;
		}
		const pre = editor.getLine(from.line).slice(0, from.ch);
		const post = editor.getLine(to.line).slice(to.ch);
		// the whole lines of the selection, as read before the wait (2.1.0)
		const linesFrom = { line: from.line, ch: 0 };
		const linesTo = { line: to.line, ch: editor.getLine(to.line).length };
		const lines = editor.getRange(linesFrom, linesTo);
		const indent = splitLine(editor.getLine(from.line)).indent;
		const words = sp.body.join("\n");
		// "call the broker before Friday": the day words right after the selection give the task its day
		const made = typeId === "task" ? await this.makeTask(file, selected.split("\n")[0]!, dayWordsAfter(post) || undefined, words) : await this.makeObject(file, typeId, lineTitle(selected.split("\n")[0]!) || sp.title, words, selected);
		if (!made) return false;
		if (!lineStillSame(lines, this.readRange(editor, linesFrom, linesTo))) return this.changedMeanwhile(made);
		// part of a sentence: a pill in it (the sentence still reads) and the object opened under the line;
		// whole lines: the object opened in their place
		// a person or a company (or a kind of one) made from words is named in the sentence: a pill, also when the name
		// was the whole line, so writing on after it never shows the name twice (2.0.1, Tom 8 Dec)
		const schema = this.plugin.store.schema as unknown as Schema;
		const named = !sp.multi && (isA(schema, typeId, "person") || isA(schema, typeId, "company"));
		// 2.3.0 (review round): words inside a sentence open the peek, as a click on their pill does; whole lines open in place
		const opens = madeOpens({ multi: sp.multi, pre, post });
		const inSentence = named || opens === "peek";
		const shown = made.kind === "task" && inSentence ? `|${made.words || made.title}` : made.shown; // a pill in a sentence keeps the words
		// whole lines: the first stays as the title, with the object at its end; the rest is its body
		const firstWords = splitLine(selected.split("\n")[0]!).text.trim();
		const before = pre.trim() && !/^\s*([-*+]|\d+[.)])\s*$/.test(pre) ? "\n" + indent : "";
		const after = post.trim() ? "\n" + indent : "";
		const replacement = inSentence || made.kind === "task" ? `[[${made.link}${bareAlias(made.link, shown)}]]` : `${before}${firstWords} ![[${made.link}]]${after}`;
		// known as made here before the text changes, so the pill is drawn (and its object opened) at once
		this.plugin.noteMade(file.path, made.path);
		this.plugin.expect(made.path, made.kind === "task" ? "planner-item" : typeId); // 2.2.0 (5.1): never raw `![[…]]`
		// the rest of the sentence stays where it is: the cursor waits at the end of the line, never inside it
		const endLine = editor.offsetToPos(fromOff).line + replacement.split("\n").length - 1;
		const lastLine = replacement.includes("\n") ? replacement.slice(replacement.lastIndexOf("\n") + 1) + post : editor.getLine(from.line).slice(0, from.ch) + replacement + post;
		this.drafting = { notePath: made.path, original: selected, sourcePath: file.path };
		const view = this.apply(editor, from, to, replacement, { line: endLine, ch: lastLine.length });
		this.record(file, made, typeId, selected, replacement, replacement, view);
		if (opens === "peek") this.plugin.peekNew(editor, made.path, made.kind === "task" ? "planner-item" : typeId);
		else this.plugin.enterNew(editor, made.path, inSentence || made.kind === "task");
		return true;
	}

	// The text between two places now, or null when the note no longer reaches that far.
	private readRange(editor: ConvertEditor, from: EditorPosition, to: EditorPosition): string | null {
		if (to.line > editor.lastLine() || from.line > to.line) return null;
		if (to.ch > editor.getLine(to.line).length) return null;
		return editor.getRange(from, to);
	}

	// The line changed while the object was being made: it stays exactly as the person has it now, and the object made
	// for it goes to the trash again (nothing links to it yet). Said calmly; nothing is lost.
	private async changedMeanwhile(made: Made): Promise<boolean> {
		const f = this.app.vault.getAbstractFileByPath(made.path);
		if (f instanceof TFile) await this.app.fileManager.trashFile(f);
		new Notice("The line changed while it was being made an object, so it stays as you wrote it. Type # again to make it one.");
		return false;
	}

	// The text change of a conversion: one undo step of its own (never joined with the typing around it), so the
	// first ⌘Z after it undoes exactly the conversion.
	private apply(editor: ConvertEditor, from: EditorPosition, to: EditorPosition, text: string, cursor: EditorPosition): EditorView | null {
		const view = (editor as unknown) instanceof NestedEditor ? (editor as unknown as NestedEditor).view : this.plugin.viewOf(editor);
		if (!view) {
			editor.transaction({ changes: [{ from, to, text }], selection: { from: cursor } });
			return null;
		}
		const a = editor.posToOffset(from);
		const b = editor.posToOffset(to);
		const nextDoc = view.state.doc.replace(a, b, view.state.toText(text));
		const target = nextDoc.line(Math.min(nextDoc.lines, cursor.line + 1)).from + cursor.ch;
		view.dispatch({ changes: { from: a, to: b, insert: text }, selection: { anchor: Math.min(target, nextDoc.length) }, annotations: [isolateHistory.of("full"), Transaction.userEvent.of("iio.convert")] });
		return view;
	}

	// The conversions whose text change is still the last undo step where they were made (runtime only).
	private fresh = new Map<Conversion, { view: EditorView; depth: number }>();

	// 2.4.2: the editor a conversion was made in, while it is still on the page; else any editor of its note. Two text
	// cards of one canvas share the canvas's path: an undo stays in the card it was made in.
	private viewOf(c: Conversion): EditorView | null {
		const own = this.fresh.get(c)?.view;
		// still on the page and still showing that note (a tab keeps its editor when another note opens in it)
		if (own && own.dom.isConnected && this.plugin.sourceOf(own) === c.sourcePath) return own;
		return this.plugin.viewFor(c.sourcePath);
	}

	private record(file: TFile, made: Made, typeId: string, original: string, replacement: string, core = replacement, view: EditorView | null = null): void {
		this.conversions.push({
			sourcePath: file.path, notePath: made.path, title: made.title, kind: made.kind, typeId, original, replacement, core, baseline: made.text, live: true,
		});
		this.plugin.noteMade(file.path, made.path);
		void this.plugin.saveLog();
		this.plugin.refresh();
		const c = this.conversions[this.conversions.length - 1];
		if (view) this.fresh.set(c!, { view, depth: undoDepth(view.state) });
		// a way back by mouse: Undo in the message, for 10 seconds
		// Undo stays until the next conversion or 30 seconds (longer while the pointer rests on it)
		toast(`${made.kind === "task" ? (/^planned_day:\s*['"]?\d{4}-/m.test(made.text) ? "Saved in Planner" : "Saved in My tasks") : this.plugin.store.label(typeId) + " made"}: ${short(made.title)}`, { label: "Undo", run: () => void this.undoConversion(c!) }, 30_000);
	}

	// The live conversion that made this object, if it is still the last thing done where it was made.
	freshFor(notePath: string): Conversion | null {
		for (const [c, f] of this.fresh) {
			if (!c.live || c.notePath !== notePath) continue;
			if (undoDepth(f.view.state) === f.depth && f.view.dom.isConnected) return c;
		}
		return null;
	}

	// ⌘Z (or Undo in the message) right after a conversion: exactly what "Turn back into text" does. The text change
	// is undone as an undo step where it can be (so ⌘⇧Z redoes it), else the words are put back directly.
	async undoConversion(c: Conversion): Promise<void> {
		if (!c.live) return;
		const f = this.fresh.get(c);
		if (f && f.view.dom.isConnected && undoDepth(f.view.state) === f.depth) {
			undo(f.view);
			f.view.focus();
			// the note's own listener checks it too; an object's editor has none
			await this.check(c.sourcePath, f.view, "undo");
			return;
		}
		await this.undoRecord(c);
	}

	// Change an object's type: its `type`, the new type's fields it does not have yet (empty), and its place (the new
	// type's folder). No field is removed, so changing back loses nothing. Returns where it is now.
	async changeType(file: TFile, to: string, title: string): Promise<string | null> {
		const type = this.plugin.store.objectType(to);
		if (!type) return null;
		const from = this.plugin.store.typeOf(file) || "";
		const has = Object.keys(this.app.metadataCache.getFileCache(file)?.frontmatter || {});
		const add = fieldsToAdd(this.plugin.store.schema, to, has);
		await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
			fm.type = to;
			for (const k of add) fm[k] = this.plugin.store.schema.types[to]?.links?.[k]?.many !== false && this.plugin.store.schema.types[to]?.links?.[k] ? [] : null;
			if (to === "journal" && !fm.title && hasField(this.plugin.store.schema, "journal", "title")) fm.title = title;
			if (to === "journal" && !fm.date) fm.date = /^\d{4}-\d{2}-\d{2}/.exec(String(fm.created as string || ""))?.[0] || today();
		});
		const folder = normalizePath(type.folder);
		const date = String(this.app.metadataCache.getFileCache(file)?.frontmatter?.date || today()).slice(0, 10);
		const want = to === "journal" ? journalPath(folder, date, title) : objectPath(folder, nameFor(to, title));
		const path = uniquePath(normalizePath(want), (p) => p !== file.path && this.exists(p));
		const dir = path.replace(/\/[^/]*$/, "");
		if (!this.app.vault.getAbstractFileByPath(dir)) await this.app.vault.createFolder(dir);
		if (path !== file.path) await this.app.fileManager.renameFile(file, path);
		for (const c of this.conversions) if (c.notePath === file.path || c.notePath === path) c.typeId = to;
		toast(`Now a ${this.plugin.store.label(to).toLowerCase()}`, { label: "Undo", run: () => void this.changeType(file, from, title) });
		return path;
	}

	// What a conversion made, in a person's words: "journal entry", "project", "note".
	private what(c: Conversion): string {
		if (c.typeId === "journal") return "journal entry";
		return c.typeId ? this.plugin.store.label(c.typeId).toLowerCase() : "note";
	}

	// Undo of the undo: the object back from the trash, in place of its words.
	async restore(c: Conversion): Promise<void> {
		if (c.live) return;
		const view = this.viewOf(c);
		if (!view) return void new Notice("Open the note the object was made in to bring it back.");
		if (!this.app.vault.getAbstractFileByPath(c.notePath) && c.lastContent !== undefined) await this.app.vault.create(c.notePath, c.lastContent);
		const doc = view.state.doc.toString();
		const original = c.original.replace(/[ \t]+$/, "");
		const at = doc.lastIndexOf(original);
		const core = c.core || c.replacement;
		if (at !== -1) view.dispatch({ changes: { from: at, to: at + original.length, insert: core }, selection: { anchor: at + core.length } });
		c.live = true;
		await this.plugin.saveLog();
		this.plugin.refresh();
		toast(`Back: ${short(c.title)}`);
	}

	// Turn a conversion back into the words it came from (the Undo button, ⌘Z after the fact, the right-click menu).
	async undoRecord(c: Conversion): Promise<void> {
		if (!c.live) return;
		const view = this.viewOf(c);
		if (!view) return void new Notice("Open the note the object was made in to undo it.");
		const doc = view.state.doc.toString();
		let core = c.core || c.replacement;
		let at = doc.lastIndexOf(core);
		if (at === -1) {
			// a line that became an object, its title edited since: that line as it is now, without the object
			const name = basename(c.notePath).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
			const m = new RegExp(`^(.*\\S)[ \\t]+!\\[\\[${name}(?:\\|[^\\]]*)?\\]\\][ \\t]*$`, "m").exec(doc);
			if (m) {
				core = m[0];
				at = m.index;
				c.core = core;
				c.original = [m[1], ...c.original.split("\n").slice(1)].join("\n");
			}
		}
		if (at === -1) return void new Notice("The object is no longer where it was made; nothing was changed.");
		const original = c.original.replace(/[ \t]+$/, "");
		view.dispatch({ changes: { from: at, to: at + core.length, insert: original }, selection: { anchor: at + original.length } });
		c.live = false;
		await this.remove(c);
		await this.plugin.saveLog();
	}

	// "Turn back into text" on a pill or an object's head: the same as undoing its conversion.
	async turnBack(view: EditorView, path: string): Promise<void> {
		const source = this.plugin.sourceOf(view);
		let c = [...this.conversions].reverse().find((x) => !x.deleted && x.live && x.notePath === path && x.sourcePath === source);
		if (!c) {
			// no record (made before the plugin kept one): the object's line or pill becomes its title again
			const objs = this.plugin.objectsField?.read(view.state) || [];
			const o = objs.find((x) => x.path === path);
			const f = this.app.vault.getAbstractFileByPath(path);
			if (!o || !(f instanceof TFile)) return;
			const line = view.state.doc.lineAt(o.from);
			const marker = /^[ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+)?/.exec(line.text)?.[0] || "";
			const alias = /\|([^\]]*)\]\]$/.exec(o.text)?.[1];
			const title = alias || titleOfFile(this.plugin, f, "");
			const core = o.portal || o.closed ? line.text : view.state.doc.sliceString(o.from, o.to);
			const original = o.portal || o.closed ? marker + title : title;
			c = { sourcePath: source, notePath: path, title, kind: path.startsWith("07 Planner/") ? "task" : "object", typeId: "", original, replacement: core, core, baseline: "", live: true };
			this.conversions.push(c);
		}
		await this.undoRecord(c);
	}

	// Rename an object from its head: only its name changes (the file and the links follow); the words in it are
	// never touched. A task is renamed by ICOR Planner. Returns where the object is now.
	async renameObject(file: TFile, typeId: string, was: string, now: string): Promise<string> {
		const title = now.trim();
		if (!title || title === was) return file.path;
		try {
			if (typeId === "planner-item") {
				const api = plannerApi(this.app);
				if (!api?.setTask) {
					new Notice("ICOR Planner is not on, so the task keeps its title.");
					return file.path;
				}
				await api.setTask(file.path, { title });
			} else if (/^\d{4}-\d{2}-\d{2}_/.test(file.basename)) {
				// a journal entry: its title changes (its file keeps its date and first name); its words are never touched.
				// A journal without a `title` field (a schema from before inline objects): its file's slug follows instead
				if (hasField(this.plugin.store.schema, "journal", "title")) await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => (fm.title = title));
				else {
					const date = file.basename.slice(0, 10);
					const target = uniquePath(normalizePath(`${file.parent?.path ?? ""}/${date}_${slugify(title)}.md`), (p) => p.toLowerCase() !== file.path.toLowerCase() && this.exists(p));
					if (target !== file.path) await this.app.fileManager.renameFile(file, target);
				}
			} else {
				const name = nameFor(typeId, title);
				const target = uniquePath(normalizePath(`${file.parent?.path ?? ""}/${name}.md`), (p) => p.toLowerCase() !== file.path.toLowerCase() && this.exists(p));
				if (typeId === "person") await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => (fm.name = name));
				if (target !== file.path) await this.app.fileManager.renameFile(file, target);
			}
		} catch (e) {
			new Notice(`Not renamed: ${(e as Error).message}`);
			return file.path;
		}
		const oldPath = file.path;
		if (typeId === "planner-item") await new Promise((r) => window.setTimeout(r, 400)); // the Planner renames its file
		const path = typeId === "planner-item" ? this.taskPathAfterRename(file, title) : file.path;
		for (const c of this.conversions) if (c.notePath === oldPath) c.notePath = path;
		for (const m of this.plugin.data.made) if (m.target === oldPath) m.target = path;
		// links whose title the plugin wrote follow it; a pill that keeps the person's own words is offered the new one
		this.followTitle(path, was, title);
		this.plugin.offerTitle(path, was, title);
		return path; // one message only: Obsidian's own "Updated … links"
	}

	// Titles to follow after a rename, for a few seconds: Obsidian moves its links to the new file name a moment after
	// the rename (and writes them with the title they had), so the titles are set again whenever a note that links
	// to the object changes, until the time is up.
	private retitling = new Map<string, { was: string; now: string; until: number }>();

	private followTitle(path: string, was: string, now: string): void {
		this.retitling.set(path, { was, now, until: Date.now() + 10_000 });
		for (const ms of [0, 300, 1000, 2500, 5000, 9000]) window.setTimeout(() => void this.retitle(path), ms);
	}

	// A note changed (Obsidian's link update, an edit): titles still to follow are set in it.
	noteChanged(file: TFile): void {
		const links = this.app.metadataCache.resolvedLinks[file.path] || {};
		for (const path of this.retitling.keys()) if (links[path]) void this.retitle(path, file.path);
	}

	private async retitle(path: string, only?: string): Promise<void> {
		const r = this.retitling.get(path);
		if (!r) return;
		if (Date.now() > r.until) return void this.retitling.delete(path);
		// the notes that link to it (1.24.0: from the vault index), and the notes it was made in (the link index may not
		// have caught up yet)
		const sources = new Set(this.plugin.objects.index.backlinks(path));
		for (const c of this.conversions) if (c.notePath === path) sources.add(c.sourcePath);
		for (const m of this.plugin.data.made) if (m.target === path) sources.add(m.source);
		const dated = /^\d{4}-\d{2}-\d{2}_/.test(basename(path));
		for (const source of sources) {
			if (only && source !== only) continue;
			const f = this.app.vault.getAbstractFileByPath(source);
			if (!(f instanceof TFile)) continue;
			const ours = (target: string) => target === basename(path) || this.app.metadataCache.getFirstLinkpathDest(target, source)?.path === path;
			const follow = (data: string) => retitleLinks(data, r.was, r.now, ours, dated);
			const view = this.plugin.viewFor(source);
			if (!view || !view.state.field(editorInfoField, false)) {
				// 2.4.1: a canvas is JSON, never rewritten as text here (Obsidian moves a canvas's links itself)
				if (f.extension !== "md") continue;
				const data = await this.app.vault.read(f);
				if (follow(data) !== data) await this.app.vault.process(f, follow);
				continue;
			}
			// open in an editor: changed there (an edit of the file behind the editor's back would be overwritten)
			const doc = view.state.doc.toString();
			const next = follow(doc);
			if (next === doc) continue;
			let a = 0;
			while (a < doc.length && doc[a] === next[a]) a++;
			let b = 0;
			while (b < doc.length - a && doc[doc.length - 1 - b] === next[next.length - 1 - b]) b++;
			view.dispatch({ changes: { from: a, to: doc.length - b, insert: next.slice(a, next.length - b) }, annotations: Transaction.addToHistory.of(false) });
		}
	}

	private taskPathAfterRename(file: TFile, title: string): string {
		if (this.app.vault.getAbstractFileByPath(file.path)) return file.path;
		const api = plannerApi(this.app);
		return api?.searchTasks?.(title, {})?.[0]?.path || file.path;
	}

	// The newest conversion in this note that is still in its text (kept between restarts).
	lastIn(sourcePath: string, doc: string): Conversion | undefined {
		return [...this.conversions].reverse().find((c) => !c.deleted && c.live && c.sourcePath === sourcePath && !!(c.core || c.replacement) && doc.includes(c.core || c.replacement));
	}

	// "Undo the last conversion": the words come back in place of the object, and the object goes (asked first when
	// it was written in). Works after a restart, when Cmd+Z's history is gone.
	async undoLast(editor: Editor, c: Conversion): Promise<void> {
		const doc = editor.getValue();
		const core = c.core || c.replacement;
		const at = doc.lastIndexOf(core);
		if (at === -1) return;
		editor.transaction({ changes: [{ from: editor.offsetToPos(at), to: editor.offsetToPos(at + core.length), text: c.original }], selection: { from: editor.offsetToPos(at + c.original.length) } });
		c.live = false;
		await this.remove(c);
		await this.plugin.saveLog();
	}

	// The object's note, from its template, filled the way new-entity.py fills it. Links and @mentions in `linkText`
	// fill the fields that take their type; the date is the daily note's.
	private async makeObject(file: TFile, typeId: string, title: string, words: string, linkText: string): Promise<Made | null> {
		const type = this.plugin.store.objectType(typeId);
		const spec = this.plugin.store.schema.types[typeId];
		if (!type || !spec) return null;
		const date = dailyDate(file.path, this.plugin.store.dailyFolder) || today();
		const byField = new Map<string, string[]>();
		const add = (f: TFile | null) => {
			if (!f) return;
			const t = this.plugin.store.typeOf(f);
			if (!t) return;
			const field = linkFieldFor(this.plugin.store.schema, typeId, t);
			if (!field) return;
			const list = byField.get(field) || [];
			const link = `[[${f.basename}]]`;
			if (!list.includes(link)) list.push(link);
			byField.set(field, list);
		};
		for (const l of wikilinks(linkText)) add(this.plugin.store.resolve(l.target, file.path));
		// only words with an @ can name someone (1.24.0: the names are not read, nor sorted, for a line without one)
		const names = (): Map<string, TFile> => this.plugin.store.names();
		if (linkText.includes("@")) for (const n of mentions(linkText, [...names().keys()])) add(names().get(n) || null);

		// a habit is ICOR Planner's (its note, its log, its streak): made through its API when it offers one
		const newHabit = typeId === "habit" ? plannerNewHabit(this.app) : null;
		if (newHabit) {
			const links: Record<string, string[]> = {};
			for (const [field, list] of byField) links[field] = list.map((l) => l.replace(/^\[\[|\]\]$/g, ""));
			try {
				const note = await this.plugin.objects.habitViaPlanner(newHabit, nameFor(typeId, title), links);
				const link = this.app.metadataCache.fileToLinktext(note, file.path, true);
				if (words.trim()) await this.app.vault.process(note, (d) => d.replace(/\s*$/, "\n\n") + words.replace(/\s+$/, "") + "\n");
				return { path: note.path, link, shown: link !== title ? `|${title}` : "", text: await this.app.vault.read(note), title, kind: "object" };
			} catch (e) {
				new Notice(`The habit could not be made: ${(e as Error).message}`);
				return null;
			}
		}

		const now = new Date();
		const tpl = (await this.plugin.store.template(type.template)) ?? `---\ntype: ${typeId}\ncreated: {{date}}\n---\n`;
		// the object's name starts with a capital (people and companies on each word); the pill keeps the words as typed
		const name = typeId === "journal" ? title : nameFor(typeId, title);
		let text = fillTemplate(tpl, { title: name, date, time: `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}` });
		for (const [field, links] of byField) text = setField(text, field, spec.links?.[field]?.many !== false ? links : links[0]!);
		// the note it was made in (a daily note, or an object): its pill shows there. Written once the vault's schema has
		// the shared `from` field; before that Objects' own record of what it made says so (nothing undeclared is written)
		if (hasField(this.plugin.store.schema, typeId, "from")) text = setField(text, "from", fromLink(file.path));
		if (typeId === "journal") {
			text = setField(text, "journal_type", journalKind(linkText.split("\n")[0]!, !!byField.get("linked_people")?.length));
			// the line it was made from: its title (its date is the daily note's), once the journal has a `title` field
			if (hasField(this.plugin.store.schema, "journal", "title")) text = setField(text, "title", title);
			if (/^format:\s*$/m.test(text)) text = setField(text, "format", "text");
		}
		if (typeId === "project" && !byField.get("goal")) text = setField(text, "status", "draft"); // a draft may wait for its goal
		if (typeId === "note") {
			text = setField(text, "note_type", "idea");
			text = setField(text, "idea_status", "open");
			text = pruneByNoteType(text, "idea");
		}
		const { front, body } = splitNote(text);
		// "@Name" in the words becomes a link in the object, as one typed inside it does
		text = front + objectBody(body, linkMentions(words, words.includes("@") ? new Map([...names()].map(([n, f]) => [n, f.basename])) : new Map<string, string>()));

		const folder = normalizePath(type.folder);
		const want = typeId === "journal" ? journalPath(folder, date, title) : objectPath(folder, name);
		const path = uniquePath(normalizePath(want), (p) => this.exists(p));
		const dir = path.replace(/\/[^/]*$/, "");
		if (!this.app.vault.getAbstractFileByPath(dir)) await this.app.vault.createFolder(dir);
		const note = await this.app.vault.create(path, text);
		const link = this.app.metadataCache.fileToLinktext(note, file.path, true);
		const shown = typeId === "journal" || link !== title ? `|${title}` : "";
		return { path, link, shown, text, title, kind: "object" };
	}

	// Where a task made of these words is linked (its linkedNote): the first project the words link, else their goal or
	// Key Element, else the note they were written in; the task dialog's rule, so both paths link it alike (ICOR-60).
	private taskHome(file: TFile, words: string): string {
		const store = this.plugin.store;
		const found: { path: string; type: string | null }[] = [];
		for (const l of wikilinks(words)) {
			const f = store.resolve(l.target, file.path);
			if (f && f.extension === "md" && !found.some((x) => x.path === f.path)) found.push({ path: f.path, type: store.typeOf(f) });
		}
		return taskLinkTarget(found, (t, kind) => isA(store.schema as unknown as Schema, t, kind))?.path ?? file.path;
	}

	// `body`: the lines that were indented under it; they become the task's notes, in its own note
	private async makeTask(file: TFile, head: string, dayWords?: string, body = ""): Promise<Made | null> {
		const api = plannerApi(this.app);
		if (!api || !api.addTask) {
			new Notice("ICOR Planner is not turned on, so no task was made. The text stays as you wrote it.");
			return null;
		}
		const words = lineTitle(head);
		const taskTitle = words;
		let when: string | undefined;
		try {
			// the Planner reads the day from the words; the words themselves stay whole in the title
			const p = api.parse ? api.parse(words) : null;
			if (p && p.title) when = p.when || undefined;
		} catch {
			// the words stay the title
		}
		if (!when && dayWords) when = dayWords;
		let path: string;
		// a day word counts from the note's own day ("tomorrow" in the 15 Dec note is the 16th)
		const w = when ? whenFromWords(when, this.plugin.baseDateFor(file.path)) : null;
		try {
			path = (await api.addTask({ title: taskTitle, when: w ? undefined : when, linkedNote: this.taskHome(file, head), source: "objects" })).path;
		} catch (e) {
			new Notice(`ICOR Planner could not make the task: ${(e as Error).message}`);
			return null;
		}
		if (w?.half === "am") this.plugin.setHalfChosen(path, true); // "tomorrow morning": the morning was asked for
		// the day goes on once the Planner knows its new task (it reads the note a moment after making it)
		if (w && api.setTask) {
			const patch = w.half ? { plannedDay: w.day, plannedHalf: w.half } : { plannedDay: w.day };
			const plan = async (tries: number): Promise<void> => {
				try {
					await api.setTask!(path, patch);
				} catch {
					if (tries > 0) {
						await new Promise((r) => window.setTimeout(r, 250));
						return plan(tries - 1);
					}
					new Notice(`The task is made; give it its day in its properties (${w.day}).`);
				}
			};
			void plan(12);
		}
		const task = this.app.vault.getAbstractFileByPath(path);
		if (task instanceof TFile && body.trim()) {
			const words = body.replace(/\s+$/, "");
			await this.app.vault.process(task, (d) => {
				const { front, body: was } = splitNote(d);
				return front + (was.trim() ? was.replace(/\s*$/, "\n\n") : "") + words + "\n";
			});
		}
		const link = task instanceof TFile ? this.app.metadataCache.fileToLinktext(task, file.path, true) : basename(path);
		const text = task instanceof TFile ? await this.app.vault.read(task) : "";
		// the title as the Planner keeps it
		const kept = /^title:\s*"?(.*?)"?\s*$/m.exec(text)?.[1]?.trim() || taskTitle;
		return { path, link, shown: `|${kept}`, text, title: kept, kind: "task", words };
	}

	// A new object named from a property ("New person: Nadia Brooks"): its template, its folder, the name made safe
	// for a file the way new-entity.py does it. Returns the note's name, or null.
	async createNamed(typeId: string, name: string): Promise<string | null> {
		const type = this.plugin.store.objectType(typeId);
		const title = nameFor(typeId, name);
		if (!type || !title) {
			new Notice(`A ${this.plugin.store.label(typeId)} cannot be made from "${name}".`);
			return null;
		}
		const now = new Date();
		const date = today();
		const tpl = (await this.plugin.store.template(type.template)) ?? `---\ntype: ${typeId}\ncreated: {{date}}\n---\n`;
		let text = fillTemplate(tpl, { title, date, time: `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}` });
		if (typeId === "project") text = setField(text, "status", "draft");
		if (typeId === "note") text = pruneByNoteType(setField(text, "note_type", "idea"), "idea");
		const folder = normalizePath(type.folder);
		const path = uniquePath(normalizePath(objectPath(folder, title)), (p) => this.exists(p));
		if (!this.app.vault.getAbstractFileByPath(folder)) await this.app.vault.createFolder(folder);
		const note = await this.app.vault.create(path, text);
		new Notice(`New ${this.plugin.store.label(typeId)}: ${note.basename}`);
		return note.basename;
	}

	// An object's pill was deleted from the note (Backspace twice): an empty object goes with it, one with words in it
	// is kept unless the person says otherwise. Cmd+Z brings both back.
	async removed(sourcePath: string, notePath: string, linkText: string): Promise<void> {
		const f = this.app.vault.getAbstractFileByPath(notePath);
		if (!(f instanceof TFile)) return;
		const content = await this.app.vault.read(f);
		const body = splitNote(content).body.replace(/## (Original Text|AI Expansion)\s*/g, "").trim();
		const isTask = notePath.startsWith("07 Planner/");
		const fmTitle: unknown = this.app.metadataCache.getFileCache(f)?.frontmatter?.title;
		const slug = /^\d{4}-\d{2}-\d{2}_(.*)$/.exec(basename(notePath))?.[1];
		const title = typeof fmTitle === "string" && fmTitle ? fmTitle : slug ? slug.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase()) : basename(notePath);
		if (isTask || body) {
			const ok = await confirm(this.app, title, isTask ? "The link is gone from your note. The task itself stays in ICOR Planner unless you delete it too." : "It has words in it. The link is gone from your note either way.", isTask ? "Keep the task" : "Keep the note");
			if (!ok) return;
		}
		this.conversions.push({ sourcePath, notePath, title, kind: isTask ? "task" : "object", typeId: "", original: "", replacement: linkText, baseline: content, live: false, lastContent: content, deleted: true });
		await this.app.fileManager.trashFile(f);
		new Notice(`${title} is in Obsidian's trash. ⌘Z brings it back.`);
	}


	find(sourcePath: string, notePath: string): Conversion | undefined {
		return [...this.conversions].reverse().find((c) => c.sourcePath === sourcePath && c.notePath === notePath);
	}

	async rebaseline(notePath: string): Promise<void> {
		const f = this.app.vault.getAbstractFileByPath(notePath);
		if (!(f instanceof TFile)) return;
		const text = await this.app.vault.read(f);
		for (const c of this.conversions) if (c.notePath === notePath && c.live) c.baseline = text;
		await this.plugin.saveLog();
	}

	// After an undo or a redo in a note: a conversion whose text went away takes its note with it; one that came
	// back (redo) brings its note back.
	// After an undo or a redo in an editor (a note, or an object's own editor): the one conversion whose own undo step
	// was just undone (or redone) is the only one that reacts. Each conversion is one isolated step, and its place in
	// the editor's history says which: nothing else in the note is ever looked at or touched.
	// 1.21.3 (flow qualification F01-20, 3 of 15 runs): the place in the history alone is not enough. An editor that
	// stays open keeps conversions from long ago, and once steps were undone and new ones made, an old one's place can
	// come round again: ⌘Z then asked about that old object (written in, so "Undo and keep your words?") and left the
	// new one in place. Now the one conversion whose words the undo took out of the note is the one that goes.
	async check(sourcePath: string, view: EditorView, kind: "undo" | "redo"): Promise<void> {
		const depth = undoDepth(view.state);
		const doc = view.state.doc.toString();
		const undone = pickUndone([...this.fresh].filter(([c, f]) => f.view === view && c.sourcePath === sourcePath).map(([c, f]) => ({ c, depth: f.depth })), depth, doc, kind);
		for (const [c, f] of this.fresh) {
			if (f.view !== view || c.sourcePath !== sourcePath) continue;
			if (kind === "undo" && c === undone) {
				c.live = false;
				this.trimSpace(view, c);
				await this.remove(c);
			} else if (kind === "redo" && !c.live && depth === f.depth && linkIn(doc, c.notePath)) {
				if (!this.app.vault.getAbstractFileByPath(c.notePath) && c.lastContent !== undefined) {
					await this.app.vault.create(c.notePath, c.lastContent);
					toast(`Back: ${short(c.title)}`);
				}
				c.live = true;
			}
		}
		// a tag deleted with Backspace and brought back with ⌘Z: its object comes back from the trash
		if (kind === "undo") {
			for (const c of this.conversions) {
				if (!c.deleted || c.live || c.sourcePath !== sourcePath || !doc.includes(c.replacement) || this.app.vault.getAbstractFileByPath(c.notePath)) continue;
				await this.app.vault.create(c.notePath, c.lastContent || "");
				c.live = true;
				toast(`Back: ${short(c.title)}`);
			}
		}
		await this.plugin.saveLog();
	}

	// A change in an editor that was no undo or redo: a conversion of that editor whose link is gone from it (deleted by
	// hand) stops being live, so a later ⌘Z never takes it for undone (1.21.3).
	edited(view: EditorView): void {
		const mine = [...this.fresh].filter(([, f]) => f.view === view).map(([c]) => c);
		if (!mine.some((c) => c.live)) return;
		for (const c of linkGone(mine, view.state.doc.toString())) c.live = false;
	}

	// The space typed before `#` comes back with the undo; it goes again, off the record. Only on the line that is
	// exactly this conversion's own first line (never a part of another line).
	private trimSpace(view: EditorView, c: Conversion): void {
		const head = c.original.split("\n")[0];
		const trimmed = head!.replace(/[ \t]+$/, "");
		if (trimmed === head) return;
		const doc = view.state.doc;
		for (let n = doc.lines; n >= 1; n--) {
			const line = doc.line(n);
			if (line.text !== head) continue;
			window.setTimeout(() => view.dispatch({ changes: { from: line.from + trimmed.length, to: line.to }, annotations: Transaction.addToHistory.of(false) }), 0);
			return;
		}
	}

	// What changed in an object since it was made: its words, its field values.
	private async changes(f: TFile, made: string): Promise<{ now: string; words: boolean; fields: boolean }> {
		const now = await this.app.vault.read(f);
		const fm = (t: string): Record<string, unknown> => {
			try {
				return (parseYaml(splitNote(t).front.replace(/^---\r?\n|\r?\n---[ \t]*\r?\n?$/g, "")) as Record<string, unknown>) || {};
			} catch {
				return {};
			}
		};
		return { now, words: wordsChanged(splitNote(made).body, splitNote(now).body), fields: fieldsChanged(fm(made), fm(now)) };
	}

	// Undoing a conversion never loses words. Nothing written since: the object goes to Obsidian's trash. Words or
	// field values added: asked first; "Undo" puts every line written inside back under the original line and moves
	// the object to the trash, "Keep the object" puts the object back.
	private async remove(c: Conversion): Promise<void> {
		const f = this.app.vault.getAbstractFileByPath(c.notePath);
		if (!(f instanceof TFile)) return;
		const { now, words, fields } = await this.changes(f, c.baseline);
		if (c.kind === "task" || (!words && !fields)) {
			c.lastContent = now;
			await this.app.fileManager.trashFile(f);
			toast(c.kind === "task" ? "Back to text. The task is in the trash." : `Back to text. The ${this.what(c)} is in the trash.`, { label: "Undo", run: () => void this.restore(c) });
			return;
		}
		const view = this.viewOf(c);
		const ok = await choose(this.app, "Undo and keep your words in the note?", "The object's fields will be removed. Everything you wrote inside comes back under the line.", "Undo", "Keep the object");
		const doc = view?.state.doc.toString() ?? "";
		const original = c.original.replace(/[ \t]+$/, "");
		const at = doc.lastIndexOf(original);
		if (!ok) {
			// keep it: the object goes back in place of the line
			if (view && at !== -1) view.dispatch({ changes: { from: at, to: at + original.length, insert: c.core || c.replacement.replace(/\n[^\n]*$/, "") } });
			c.live = true;
			new Notice(`${c.title} stays.`);
			return;
		}
		if (words && view && at !== -1) {
			const block = blockWithWords(original, objectWords(splitNote(now).body, this.plugin.store.heads(c.typeId)));
			view.dispatch({ changes: { from: at, to: at + original.length, insert: block } });
		}
		c.lastContent = now;
		await this.app.fileManager.trashFile(f);
		toast(words ? "Back to text, with everything you wrote in it." : `Back to text. The ${this.what(c)} is in the trash.`);
	}

	// Backspace twice on an open object: the same rule. Nothing written in it: the line goes and the object goes to
	// the trash (⌘Z brings both back). Written in: asked first, and its words stay in the note in its place.
	async removeEmbed(view: EditorView, sourcePath: string, notePath: string, lineFrom: number): Promise<void> {
		const f = this.app.vault.getAbstractFileByPath(notePath);
		if (!(f instanceof TFile)) return;
		const line = view.state.doc.lineAt(lineFrom);
		const made = [...this.conversions].reverse().find((c) => c.notePath === notePath && !c.deleted);
		const { now, words, fields } = await this.changes(f, made?.baseline ?? "");
		const isTask = notePath.startsWith("07 Planner/");
		const changed = !made || words || fields;
		if (changed && !isTask) {
			const ok = await choose(this.app, "Remove the object and keep its words in the note?", "Its fields will be removed. Everything written inside stays in your note, in its place.", "Remove", "Keep the object");
			if (!ok) return;
			const parts = splitLine(line.text);
			const lines = objectWords(splitNote(now).body, this.plugin.store.heads(this.plugin.store.typeOf(f) || ""));
			const title = made ? made.original.split("\n")[0]!.replace(/[ \t]+$/, "") : parts.indent + parts.marker + f.basename;
			const block = made ? blockWithWords(title, lines) : [title, ...lines.map((l) => (l.trim() ? parts.indent + "\t" + l : ""))].join("\n");
			view.dispatch({ changes: { from: line.from, to: line.to, insert: block }, userEvent: "delete.object" });
		} else {
			if (isTask && !(await choose(this.app, `Delete ${basename(notePath)}?`, "The task leaves your note. It stays in ICOR Planner unless you delete it here too.", "Delete it", "Keep the task"))) return;
			view.dispatch({ changes: { from: line.from, to: Math.min(view.state.doc.length, line.to + 1) }, userEvent: "delete.object" });
			this.conversions.push({ sourcePath, notePath, title: basename(notePath), kind: isTask ? "task" : "object", typeId: "", original: "", replacement: line.text, baseline: now, live: false, lastContent: now, deleted: true });
		}
		if (made) made.live = false;
		await this.app.fileManager.trashFile(f);
		await this.plugin.saveLog();
		new Notice(changed && !isTask ? "Removed. Its words are in your note; the object is in Obsidian's trash." : `${basename(notePath)} is in Obsidian's trash. ⌘Z brings it back.`);
	}
}

function choose(app: App, title: string, why: string, yes: string, no: string): Promise<boolean> {
	return new Promise((resolve) => {
		const m = new Modal(app);
		let answer = false;
		m.titleEl.setText(title);
		m.contentEl.createEl("p", { text: why });
		const row = m.contentEl.createDiv({ cls: "modal-button-container" });
		row.createEl("button", { text: no }).addEventListener("click", () => m.close());
		const ok = row.createEl("button", { text: yes, cls: "mod-cta" });
		ok.addEventListener("click", () => {
			answer = true;
			m.close();
		});
		m.onClose = () => resolve(answer);
		m.open();
		ok.focus();
	});
}


export { nameFor } from "./logic";

function confirm(app: App, title: string, why: string, keep = "Keep the note"): Promise<boolean> {
	return choose(app, `Delete ${title}?`, why, "Delete it", keep);
}
