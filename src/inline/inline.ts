import { Component, Editor, MarkdownView, Menu, Notice, TFile, WorkspaceLeaf, editorInfoField } from "obsidian";
import { hideToast } from "./toast";
import { EditorState, Extension, Prec, Transaction } from "@codemirror/state";
import { EditorView, ViewPlugin, ViewUpdate, keymap } from "@codemirror/view";
import type ObjectsPlugin from "../main";
import { Store } from "./store";
import { Converter } from "./convert";
import { LineMover } from "./move";
import { openTypeMenu, typeMenuExtension } from "./typemenu";
import { NestedEditor, type ConvertEditor } from "./nested";
import { ObjectRange, PortalEditor, TITLED_LINE, fold, mountAtLine, mountPending, foldAt, objectAt, objectsExtension, refreshPortals, unfold, unfoldAt } from "./portal";
import { PendingTypes, bodyFoldDecision, followRename, closedKey, inlineScope, madeNamed, titleFollowsLine, titledTouched, foldTarget, mentionAt, nearestMention, dailyDate, hasField, keepLast, lineTitle, linkTarget, nameFor, sameWords, setIn, slugify, wikilinks } from "./logic";
import { today } from "./props";
import { indentGuideExtension } from "../indent-guides";
import type { Conversion } from "./convert";
import { closePeek, openPeek } from "./peek";
import { hostFile } from "./host";

// What inline objects keep between restarts, in Objects' own data (`inlineState`):
// made: what was made from which note; log: the last conversions (for "Turn back into text" after a restart);
// propsOpen: objects whose properties are unfolded; closed: objects folded to their line in a note ("note::object",
// "note::object#2" for its second mention there, 1.9.5);
// halfChosen: tasks whose morning was asked for (ICOR Planner keeps every planned day as a morning otherwise);
// aixOpen: journal entries whose AI expansion the person opened inside their box (1.19.0, ICOR-78; folded by default)
export interface InlineData { made: { source: string; target: string }[]; log: Conversion[]; propsOpen: string[]; closed: string[]; halfChosen: string[]; aixOpen: string[] }

export function inlineData(saved: Partial<InlineData> | null | undefined): InlineData {
	return { made: saved?.made || [], log: saved?.log || [], propsOpen: saved?.propsOpen || [], closed: saved?.closed || [], halfChosen: saved?.halfChosen || [], aixOpen: saved?.aixOpen || [] };
}

// Inline objects (Objects 1.9.0, from the prototype "ICOR Inline Objects" 0.14.2): on a daily note, ` #type` at the
// end of a line, ⌘⇧O or "Make this an object…" turns the line (and its indented lines) into an object, shown open in
// place. A part of Objects that can be turned off in its settings: then nothing of it runs, and the embeds and links
// it wrote read as Obsidian's own.
export default class InlineObjects extends Component {
	store: Store;
	converter: Converter;
	mover: LineMover;
	portals: PortalEditor[] = [];
	objectsField: { read: (s: EditorState) => ObjectRange[]; isOpen: (s: EditorState, o: { from: number }) => boolean } | null = null;
	private views = new Set<EditorView>();
	renamedTo = new Map<string, string>(); // old path -> new path, for a while after a rename
	private pendingPortal: { view: EditorView; path: string; head: number } | null = null;
	data: InlineData;

	constructor(readonly objects: ObjectsPlugin, private extensions: Extension[]) {
		super();
		this.store = new Store(objects);
		this.converter = new Converter(this);
		this.mover = new LineMover(this);
		this.data = inlineData(objects.options.inlineState);
		this.converter.conversions = [...this.data.log];
	}

	get app() {
		return this.objects.app;
	}

	private saveData(data: InlineData): Promise<void> {
		this.objects.options.inlineState = data;
		return this.objects.save();
	}

	override onload(): void {
		// reading views open before inline objects started draw again, now with the boxes (1.11.1)
		void this.store.load().then(() => {
			this.refresh();
			this.objects.redrawReading();
		});
		const views = this.views;
		this.extensions.push(
			typeMenuExtension(this),
			objectsExtension(this),
			ViewPlugin.fromClass(
				class {
					constructor(readonly view: EditorView) {
						views.add(view);
					}
					destroy() {
						views.delete(this.view);
					}
				},
			),
			EditorView.updateListener.of((u) => {
				// a change by hand (no undo or redo, no conversion of Objects' own): conversions whose link it took out stop
				// being live (1.21.3)
				if (u.docChanged && u.transactions.some((t) => t.docChanged && !t.isUserEvent("undo") && !t.isUserEvent("redo") && !t.isUserEvent("iio.convert"))) this.converter.edited(u.view);
				for (const tr of u.transactions) {
					const kind = tr.isUserEvent("undo") ? "undo" : tr.isUserEvent("redo") ? "redo" : null;
					if (!kind) continue;
					const file = hostFile(u.state);
					if (file) void this.converter.check(file.path, u.view, kind);
					// a line moved into an object with Tab follows its own undo step (2.2.0)
					if (file) void this.mover.check(u.view, kind);
				}
				if (u.docChanged) this.markEditedTitles(u);
				if (u.selectionSet || u.focusChanged || u.docChanged) this.scheduleTitles(u.view);
				if (this.pendingPortal && this.pendingPortal.view === u.view && (u.docChanged || (u.selectionSet && u.state.selection.main.head !== this.pendingPortal.head)))
					this.pendingPortal = null;
			}),
		);
		// ⌘. (1.9.1): close or open the object on the cursor's line, around the cursor or right before it, as a key of the
		// daily note's editor (no default hotkey: the command stays for Settings → Hotkeys). Anywhere else the key passes
		// on untouched. Inside an open object its own keys close it (portal.ts). ⌘. is no key of Obsidian's or of the
		// ICOR plugins; ⌘↵ stays Obsidian's (open the link in a new tab).
		this.extensions.push(Prec.high(keymap.of([{ key: "Mod-.", run: (view) => this.toggleInView(view) }])));
		// plain indented lines get the same vertical guides as bullet lists, in every note (1.18.0)
		this.extensions.push(indentGuideExtension());
		this.app.workspace.updateOptions();

		// a portal follows its file; a new or changed object redraws the pills and portals that point at it
		this.registerEvent(
			this.app.vault.on("modify", (f) => {
				if (f instanceof TFile) for (const p of this.portals) if (p.file.path === f.path) void p.external();
			}),
		);
		// the key hints show only to someone using the keys: a moving key (arrows, esc, F2…) or a ⌘ shortcut turns
		// them on, a mouse click off
		const moving = /^(Arrow(Up|Down|Left|Right)|Escape|Tab|F2|Home|End|PageUp|PageDown)$/;
		// 2.4.1: in every window, a pop-out's (ICOR Scratchpad's) too
		const watchKeys = (doc: Document) => {
			this.registerDomEvent(doc, "keydown", (e: KeyboardEvent) => {
				if (moving.test(e.key) || ((e.metaKey || e.ctrlKey) && e.key.length === 1)) doc.body.addClass("iio-keys");
			}, { capture: true });
			this.registerDomEvent(doc, "mousedown", () => doc.body.removeClass("iio-keys"), { capture: true });
		};
		watchKeys(document);
		this.registerEvent(this.app.workspace.on("window-open", (win) => watchKeys(win.doc)));
		// renamed objects: what was open under its old name stays open under the new one
		this.registerEvent(
			this.app.vault.on("rename", (f, oldPath) => {
				this.renamedTo.set(oldPath, f.path);
				this.announced.delete(oldPath);
				this.refresh();
				window.setTimeout(() => this.renamedTo.get(oldPath) === f.path && this.renamedTo.delete(oldPath), 30_000);
			}),
		);
		// a note made again under the old name is that name's own (1.21.3, F01-28): the old name no longer leads to the
		// renamed note
		this.registerEvent(this.app.vault.on("create", (f) => {
			this.renamedTo.delete(f.path);
			this.announced.delete(f.path);
		}));
		this.registerEvent(this.app.workspace.on("active-leaf-change", () => this.comeBack()));
		this.registerEvent(this.app.workspace.on("file-open", () => window.setTimeout(() => this.comeBack(), 120)));
		this.registerEvent(
			this.app.metadataCache.on("changed", (f) => {
				// an object's properties changed (here, in its own tab, or by the Planner): its block shows them
				for (const p of this.portals) if (p.file.path === f.path) void p.props?.refresh();
				this.converter.noteChanged(f);
				this.refresh();
			}),
		);
		this.registerEvent(this.app.metadataCache.on("resolved", () => this.refresh()));
	}

	override onunload(): void {
		hideToast();
		closePeek();
		for (const p of [...this.portals]) p.wrap.ownerDocument.body.removeClass("iio-keys");
		document.body.removeClass("iio-keys");
		for (const p of [...this.portals]) p.destroy();
		this.extensions.length = 0;
		this.app.workspace.updateOptions();
		this.views.clear();
		this.objectsField = null;
		// and without them once inline objects are off (the setting, or Objects turned off)
		window.setTimeout(() => this.objects.redrawReading(), 0);
	}

	// The schema changed: the type list and every object drawn again.
	schemaChanged(): void {
		void this.store.load().then(() => this.refresh());
	}

	// Does the type menu (and the open objects) work in this editor? In a daily note while inline objects are on.
	handles(editor: Editor, file: TFile | null): boolean {
		return !!file && this.inScope(file.path) && !!this.viewOf(editor);
	}

	// "Make this an object…" in a daily note: the type list for the selection, or for the cursor's line.
	makeObject(editor: Editor): boolean {
		const view = this.viewOf(editor);
		return !!view && openTypeMenu(view);
	}

	// A line of a daily note straight into an object of one type (the per-type commands, "Make this line a task").
	convertLineTo(editor: Editor, file: TFile, type: string): void {
		const view = this.viewOf(editor);
		if (!view) return;
		const line = view.state.doc.lineAt(view.state.selection.main.head);
		if (!line.text.trim()) return;
		this.holdKeys(view);
		void this.converter.convertLine(editor, file, line.number - 1, line.text.replace(/[ \t]+$/, "").length, type).then(
			(ok) => !ok && this.releaseKeys(),
			() => this.releaseKeys(),
		);
	}

	// "Close or open the object here" (the command): inside an object it closes; on a line with one it opens.
	toggleHere(editor: Editor, file: TFile | null, checking: boolean): boolean {
		const inPortal = this.focusedPortal();
		if (inPortal) {
			if (!checking && inPortal.view) this.toggleInBody(inPortal, inPortal.view);
			return true;
		}
		const view = this.viewOf(editor);
		if (!view || !file || !this.inScope(file.path)) return false;
		if (checking) return !!(objectAt(this, view) || this.firstObjectOnLine(view, file) || foldTarget(this.objectsField?.read(view.state) || [], view.state.doc.lineAt(view.state.selection.main.head), view.state.selection.main, () => false));
		return this.toggleInView(view);
	}

	// ⌘. in a daily note's editor: true when there was an object to close or open (the key is used), else false.
	// 1.18.0 (5 Dec): the object whose header line the cursor is on (foldTarget): an open line that became an
	// object closes (it used to move the cursor into its body, next to a nested task), an open pill closes again.
	// Only ever the fold: a task's state is never changed here.
	toggleInView(view: EditorView): boolean {
		const file = hostFile(view.state) ?? null;
		if (!file || !this.inScope(file.path)) return false;
		const objs = this.objectsField ? this.objectsField.read(view.state) : [];
		const sel = view.state.selection.main;
		const line = view.state.doc.lineAt(sel.head);
		const t = foldTarget(objs, line, sel, (o) => !!this.objectsField?.isOpen(view.state, o));
		if (t) {
			const o = t.o;
			if (t.action === "close") {
				if (o.portal || o.titled) this.closePortal(view, o.path, o.from);
				else view.dispatch({ effects: foldAt.of({ path: o.path, pos: o.from }) });
			} else if (o.closed) this.openClosed(view, o);
			else this.openPill(view, o, "writing");
			return true;
		}
		// no object on the line: an open body right above (the cursor just below it), or a link outside the daily notes
		const o = objectAt(this, view) || this.firstObjectOnLine(view, file);
		if (!o) return false;
		if (o.portal) this.closePortal(view, o.path, o.from);
		else if (o.closed) this.openClosed(view, o);
		else this.openPill(view, o, "writing");
		return true;
	}

	// ⌘. inside an object's body (its own editor): a task alone on the cursor's line folds or unfolds under it;
	// anywhere else the body's own object closes, never a pill next to the cursor (1.18.0). Never a task's state.
	// 1.21.0: the nested object's header line is the target at any depth (a line that became an object, an embed or a
	// link alone on its line), and the mention the cursor is on: the same object twice in a body opens on its own line.
	toggleInBody(portal: PortalEditor, v: EditorView): boolean {
		const line = v.state.doc.lineAt(v.state.selection.main.head);
		const resolve = (link: string) => portal.resolveLink(link);
		const lines = v.state.doc.toString().split("\n");
		const d = bodyFoldDecision(lines, line.number - 1, resolve, portal.openKeys());
		if (d.action === "fold") {
			v.dispatch({ effects: fold.of(d.key) });
			return true;
		}
		if (d.action === "open") {
			portal.openInside(d.key, line.from);
			return true;
		}
		this.closePortal(portal.outer, portal.file.path, portal.at());
		return true;
	}

	// "Undo the last conversion in this note" (works after a restart, when ⌘Z's history is gone).
	undoLastHere(editor: Editor, file: TFile | null, checking: boolean): boolean {
		if (!file) return false;
		const c = this.converter.lastIn(file.path, editor.getValue());
		if (!c) return false;
		if (!checking) void this.converter.undoLast(editor, c);
		return true;
	}

	// "Show objects made in this note (earlier versions)": only on a daily note, only when asked.
	markMadeHereCommand(checking: boolean): boolean {
		const f = this.app.workspace.getActiveFile();
		if (!f || !dailyDate(f.path, this.store.dailyFolder)) return false;
		if (!checking) void this.markMadeHere(f).then((n) => new Notice(n ? `${n} object${n === 1 ? "" : "s"} marked as made here.` : "Nothing to mark here."));
		return true;
	}

	async saveLog(): Promise<void> {
		this.data.log = keepLast(this.converter.conversions.filter((c) => !c.deleted), 50);
		this.converter.conversions = [...this.data.log, ...this.converter.conversions.filter((c) => c.deleted)];
		this.data.made = keepLast(this.data.made, 500);
		await this.saveData(this.data);
	}

	// Was a note of this name made by a conversion here (it may be gone now)? Only such a line reads "not found" once its
	// note is missing; any other embed of a note not there yet stays Obsidian's ("click to create"), 1.21.0
	wasMade(link: string): boolean {
		return madeNamed(link, this.data.made.map((m) => m.target), this.converter.conversions.map((c) => c.notePath));
	}

	// Is an object about to be entered (a conversion just made it, or the cursor is coming back to it)? Its box gets its
	// editor at once instead of waiting to come into view. 2.2.0 (5.4): a just-made object's box is live from the first
	// frame (its properties, its look), never the static copy first.
	wantsMount(path: string): boolean {
		return this.returnTo?.path === path || this.pendingPortal?.path === path || this.pending.has(path, Date.now());
	}

	// 2.2.0 (5.1): what a conversion is about to write, by path, until Obsidian has read the new note: a line is drawn
	// as that object from the first frame, never as the raw `![[…]]` for a moment.
	private pending = new PendingTypes();
	expect(path: string, typeId: string): void {
		this.pending.add(path, typeId, Date.now());
	}

	pendingType(f: TFile): string | null {
		return this.pending.get(f.path, !!this.app.metadataCache.getFileCache(f)?.frontmatter, Date.now());
	}

	// Where a note renamed a moment ago is now, for what was open under its old name (1.21.3, F01-28): only while no note
	// has the old name (a new note with it wins). Pure: read from the editors' fields, which may not change anything.
	renamedPath(old: string): string | undefined {
		return followRename(this.renamedTo, old, (p) => !!this.app.vault.getAbstractFileByPath(p)).to ?? undefined;
	}
	// rename entries every editor has followed (one refresh round after the rename): let go at the next refresh
	private announced = new Set<string>();

	noteMade(source: string, target: string): void {
		this.data.made.push({ source, target });
	}

	// Was this object made from the note at `sourcePath`? Its `from` says so; a task's linked note, or this plugin's
	// own list of what it made, say so too.
	madeFrom(file: TFile, sourcePath: string): boolean {
		if (this.data.made.some((m) => m.source === sourcePath && m.target === file.path)) return true;
		const fm = this.app.metadataCache.getFileCache(file)?.frontmatter;
		if (!fm) return false;
		for (const key of ["from", "linked_note"]) {
			const t = linkTarget(fm[key]);
			if (t && this.store.resolve(t, file.path)?.path === sourcePath) return true;
		}
		return false;
	}

	// For objects made by earlier versions: those linked from this daily note and created on its day get `from`.
	// Only this note, and only when asked (a demo vault's daily notes link many notes made that day by hand).
	async markMadeHere(daily: TFile): Promise<number> {
		const date = dailyDate(daily.path, this.store.dailyFolder);
		if (!date) return 0;
		const cache = this.app.metadataCache.getFileCache(daily);
		let n = 0;
		for (const l of [...(cache?.links || []), ...(cache?.embeds || [])]) {
			const f = this.store.resolve(l.link.split("#")[0]!, daily.path);
			const t = f ? this.store.typeOf(f) : null;
			if (!f || !t || this.store.schema.types[t]?.owner !== "you") continue;
			const fm = this.app.metadataCache.getFileCache(f)?.frontmatter;
			if (!fm || fm.from || String(fm.created || fm.date || "").slice(0, 10) !== date) continue;
			// the shared `from` field once the vault's schema has it; else Objects' own record of what it made
			if (hasField(this.store.schema, t, "from")) {
				await this.app.fileManager.processFrontMatter(f, (x: Record<string, unknown>) => {
					x.from = `[[${daily.basename}]]`;
				});
			} else this.noteMade(daily.path, f.path);
			n++;
		}
		this.refresh();
		return n;
	}

	// ---- a line that became an object is its title: editing the line renames the object ----
	private titleTimer: number | null = null;
	private renaming = new Set<string>();
	// the titled lines the person edited in each editor since their objects last followed them (1.21.0: only an edited
	// line renames its object; opening or clicking in a note never does, whatever its lines say)
	private editedTitles = new WeakMap<EditorView, Set<string>>();

	private markEditedTitles(u: ViewUpdate): void {
		if (!this.objectsField || u.transactions.every((t) => !t.isUserEvent("input") && !t.isUserEvent("delete") && !t.isUserEvent("move") && !t.isUserEvent("undo") && !t.isUserEvent("redo"))) return;
		const ranges: [number, number][] = [];
		u.changes.iterChangedRanges((_fa, _ta, fb, tb) => ranges.push([fb, tb]));
		const titled = this.objectsField.read(u.state).filter((o) => o.titled).map((o) => {
			const line = u.state.doc.lineAt(o.from);
			return { path: o.path, from: line.from, to: line.to };
		});
		const touched = titledTouched(ranges, titled);
		if (!touched.length) return;
		let set = this.editedTitles.get(u.view);
		if (!set) this.editedTitles.set(u.view, (set = new Set()));
		for (const path of touched) set.add(path);
	}

	private scheduleTitles(view: EditorView): void {
		if (this.titleTimer !== null) window.clearTimeout(this.titleTimer);
		this.titleTimer = window.setTimeout(() => {
			this.titleTimer = null;
			void this.syncTitles(view);
		}, 400);
	}

	// Once the cursor has left a title line (or the note), the object takes the line's words as its title: a journal
	// entry's `title`, another object's name (its file follows, and Obsidian moves the links).
	// 1.21.0: in a note that is not a daily note, only an object made from that note follows its line (a line someone
	// wrote around an embed in a project page, "See the plan ![[Roof plan]]", never renames "Roof plan").
	private async syncTitles(view: EditorView): Promise<void> {
		const source = hostFile(view.state);
		if (!source || !this.objectsField) return;
		const daily = !!dailyDate(source.path, this.store.dailyFolder);
		const cursorLine = view.hasFocus ? view.state.doc.lineAt(view.state.selection.main.head).number : -1;
		const edited = this.editedTitles.get(view);
		if (!edited?.size) return;
		for (const o of this.objectsField.read(view.state)) {
			if (!o.titled || this.renaming.has(o.path) || !edited.has(o.path)) continue;
			const line = view.state.doc.lineAt(o.from);
			if (line.number === cursorLine) continue;
			edited.delete(o.path);
			const words = TITLED_LINE.exec(line.text)?.[2];
			const f = this.app.vault.getAbstractFileByPath(o.path);
			if (!words || !(f instanceof TFile)) continue;
			if (!titleFollowsLine(daily, this.madeFrom(f, source.path))) continue;
			const now = lineTitle(words);
			const fmTitle: unknown = this.app.metadataCache.getFileCache(f)?.frontmatter?.title;
			// a journal entry's title is its `title` field; in a vault whose journal has none, its file's slug
			const titled = o.typeId !== "journal" || hasField(this.store.schema, "journal", "title");
			const slug = f.basename.replace(/^\d{4}-\d{2}-\d{2}_/, "").replace(/ \d+$/, "");
			// a task (2.2.0, a line with links made a task): its title is the Planner's `title`, never its file name
			const task = o.typeId === "planner-item";
			const was = o.typeId === "journal" ? (titled ? (typeof fmTitle === "string" ? fmTitle : "") : slug) : task ? (typeof fmTitle === "string" ? fmTitle : "") : f.basename;
			const changed = o.typeId === "journal" ? (titled ? !!now && now !== was : !!now && slugify(now) !== slug) : task ? !!now && !!was && now !== was : !!now && !sameWords(nameFor(o.typeId, now), was.replace(/ \d+$/, ""));
			if (!changed || (o.typeId === "journal" && titled && !fmTitle)) continue; // a journal entry just made: its title is written already
			this.renaming.add(o.path);
			try {
				await this.converter.renameObject(f, o.typeId, was, now);
			} finally {
				window.setTimeout(() => this.renaming.delete(o.path), 1500);
			}
		}
	}

	// Pills and open objects are drawn, and lines become objects, in every Markdown note (1.21.0, 5 Dec: "No
	// matter where I am I expect to be able to create object conversions like on daily notes"); not in the system and
	// templates folders or the Planner's own task files (inlineScope).
	inScope(path: string): boolean {
		return inlineScope(path, this.store.excluded);
	}

	private refreshTimer: number | null = null;
	refresh(): void {
		if (this.refreshTimer !== null) return;
		this.refreshTimer = window.setTimeout(() => {
			this.refreshTimer = null;
			for (const v of this.views) v.dispatch({ effects: refreshPortals.of(null) });
			// objects open inside objects draw their tags again too (a task's day, a new name)
			for (const p of this.portals) p.view?.dispatch({ effects: refreshPortals.of(null) });
			// a rename every editor has now followed (they remap on refreshPortals) is let go at the next round; one
			// whose old name is taken again goes now (1.21.3)
			for (const old of [...this.renamedTo.keys()]) {
				if (this.app.vault.getAbstractFileByPath(old) || this.announced.has(old)) {
					this.renamedTo.delete(old);
					this.announced.delete(old);
				} else this.announced.add(old);
			}
		}, 150);
	}

	viewFor(path: string): EditorView | null {
		for (const v of this.views) if (hostFile(v.state)?.path === path) return v;
		for (const p of this.portals) if (p.file.path === path && p.view) return p.view;
		return null;
	}

	// The open object the focus is in; inside an object opened within another, the inner one.
	focusedPortal(): PortalEditor | null {
		const a = activeDocument.activeElement;
		const holding = this.portals.filter((p) => a && p.wrap.contains(a));
		return holding.find((p) => !holding.some((q) => q !== p && p.wrap.contains(q.wrap))) || null;
	}

	halfChosen(path: string): boolean {
		return this.data.halfChosen.includes(path);
	}

	setHalfChosen(path: string, on: boolean): void {
		if (this.halfChosen(path) === on) return;
		this.data.halfChosen = keepLast(setIn(this.data.halfChosen, path, on), 500);
		void this.saveData(this.data);
	}

	viewOf(editor: ConvertEditor): EditorView | null {
		for (const v of this.views) {
			const info = v.state.field(editorInfoField, false) as MarkdownView | undefined;
			if (info && info.editor === editor) return v;
		}
		return null;
	}

	private firstObjectOnLine(view: EditorView, file: TFile): ObjectRange | null {
		const objs = this.objectsField ? this.objectsField.read(view.state) : [];
		const line = view.state.doc.lineAt(view.state.selection.main.head);
		const onLine = objs.find((o) => o.from >= line.from && o.to <= line.to);
		if (onLine) return onLine;
		// outside the daily notes: the first link to an object on the line
		const link = wikilinks(line.text)[0];
		const target = link ? this.store.resolve(link.target, file.path) : null;
		const t = target ? this.store.typeOf(target) ?? (target.path.startsWith("07 Planner/") ? "planner-item" : null) : null;
		if (!target || !t) return null;
		return { from: line.from, to: line.to, path: target.path, typeId: t, portal: line.text.includes("![["), text: line.text };
	}

	sourceOf(view: EditorView): string {
		const own = hostFile(view.state)?.path;
		if (own) return own;
		return this.portals.find((p) => p.view === view)?.file.path || "";
	}

	// The day relative words count from, for a note: a daily note's date, an object's own date, else today.
	baseDateFor(path: string): string {
		const d = dailyDate(path, this.store.dailyFolder);
		if (d) return d;
		const f = this.app.vault.getAbstractFileByPath(path);
		const fm = f instanceof TFile ? this.app.metadataCache.getFileCache(f)?.frontmatter : null;
		const own = fm && /^\d{4}-\d{2}-\d{2}/.test(String(fm.date || "")) ? String(fm.date).slice(0, 10) : null;
		return own || today();
	}

	// The day relative words count from: a daily note's own date, else today.
	baseDate(view: EditorView): string {
		const path = hostFile(view.state)?.path || "";
		const d = dailyDate(path, this.store.dailyFolder);
		if (d) return d;
		const owner = this.portals.find((p) => p.view === view);
		return owner ? this.baseDate(owner.outer) : today();
	}

	// Coming back from an object's full page (⌘W): the cursor goes back where it was inside the object.
	// `from`: the tab the note was in; `page`: the tab the full page opened in (ICOR Planner opens a task in its own)
	private returnTo: { source: string; path: string; pos: number; from?: WorkspaceLeaf; page?: WorkspaceLeaf } | null = null;

	rememberReturn(view: EditorView, path: string, pos: number): void {
		// an object opened inside another: come back into the outer one, in the note
		for (let i = 0; i < 5; i++) {
			const owner = this.portals.find((p) => p.view === view);
			if (!owner) break;
			path = owner.file.path;
			pos = owner.view?.state.selection.main.head ?? 0;
			view = owner.outer;
		}
		const source = hostFile(view.state)?.path;
		if (source) this.returnTo = { source, path, pos, from: this.app.workspace.getMostRecentLeaf() || undefined };
	}

	// The full page of an object: in the note's own tab, so back returns (a new tab only when asked for).
	async openFullPage(view: EditorView, path: string, pos: number, where: "tab" | "split" | false): Promise<void> {
		this.rememberReturn(view, path, pos);
		const r = this.returnTo;
		await this.app.workspace.openLinkText(path, "", where);
		if (r) r.page = this.app.workspace.getMostRecentLeaf() || undefined;
	}

	private comeBack(): void {
		const r = this.returnTo;
		if (!r) return;
		const view = this.viewFor(r.source);
		if (!view || this.app.workspace.getActiveFile()?.path !== r.source) return;
		this.returnTo = null;
		window.setTimeout(() => {
			// a pill's object (a task in a sentence) opens under its line again; a closed one opens (the mention the
			// cursor was at, when the same object is written twice)
			const o = nearestMention(this.objectsField?.read(view.state) || [], r.path, view.state.selection.main.head);
			if (o?.closed) {
				this.data.closed = setIn(this.data.closed, this.closedKey(r.source, r.path, o.nth), false);
				view.dispatch({ effects: refreshPortals.of(null) });
			} else if (o && !o.portal && !this.objectsField?.isOpen(view.state, o)) view.dispatch({ effects: unfoldAt.of(o.from) });
			this.enterPortal(view, r.path, "writing", 0, r.pos, o?.from);
		}, 80);
	}

	// ⌘[ on an object's full page: back to the note it was opened from, the cursor where it was.
	backToNote(checking: boolean): boolean {
		const r = this.returnTo;
		// only on a page that is not a note's editor (ICOR Planner's task page): in an editor ⌘[ stays Obsidian's
		if (!r || this.app.workspace.getActiveFile()?.path === r.source || this.app.workspace.getActiveViewOfType(MarkdownView)) return false;
		if (checking) return true;
		const here = this.app.workspace.getMostRecentLeaf();
		if (r.from && r.page && r.page !== r.from && here === r.page) {
			// the page opened in a tab of its own (the Planner's task page): that tab closes, the note's tab comes back
			r.page.detach();
			this.app.workspace.setActiveLeaf(r.from, { focus: true });
			window.setTimeout(() => this.comeBack(), 120);
		} else {
			// the page took the note's own tab: the note comes back in that same tab (never a second one)
			const f = this.app.vault.getAbstractFileByPath(r.source);
			const leaf = here || r.from;
			if (f instanceof TFile && leaf) void leaf.openFile(f, { active: true }).then(() => window.setTimeout(() => this.comeBack(), 120));
			else void this.app.workspace.openLinkText(r.source, "", false);
		}
		return true;
	}

	// Right-click on a pill or an object's head.
	lastMenu: string[] = []; // what the last right-click menu offered (it may be the system's own menu)

	// A click on an object's type: the types to change it to (nothing is lost; Undo in the message changes it back).
	typeMenu(e: MouseEvent, view: EditorView, path: string): void {
		const f = this.app.vault.getAbstractFileByPath(path);
		if (!(f instanceof TFile)) return;
		const now = this.store.typeOf(f);
		const menu = new Menu();
		this.lastMenu = [];
		for (const t of this.store.objectTypes()) {
			this.lastMenu.push(t.label);
			menu.addItem((i) =>
				i
					.setTitle(t.label)
					.setChecked(t.id === now)
					.onClick(() => {
						if (t.id === now) return;
						const line = (this.objectsField?.read(view.state) || []).find((o) => o.path === path);
						const words = line ? TITLED_LINE.exec(view.state.doc.lineAt(line.from).text)?.[2] : null;
						void this.converter.changeType(f, t.id, lineTitle(words || f.basename)).then(() => this.refresh());
					}),
			);
		}
		menu.showAtMouseEvent(e);
	}

	// `pos`: where it was clicked, so the menu acts on that mention when the same object is written twice
	objectMenu(e: MouseEvent, view: EditorView, path: string, open: boolean, pos?: number): void {
		const menu = new Menu();
		this.lastMenu = [];
		const item = (title: string, icon: string, run: () => void) => {
			this.lastMenu.push(title);
			menu.addItem((i) => i.setTitle(title).setIcon(icon).onClick(run));
		};
		const source = hostFile(view.state)?.path || "";
		const f = this.app.vault.getAbstractFileByPath(path);
		const offer = this.titleOffers.get(path);
		if (offer && !open) item(`Use the new title “${offer.now}”`, "pencil", () => this.useNewTitle(view, path));
		if (f instanceof TFile && this.madeFrom(f, source)) item("Turn back into text", "undo-2", () => void this.converter.turnBack(view, path));
		item("Open in a new tab", "file-text", () => void this.openFullPage(view, path, 0, "tab"));
		if (path.startsWith("07 Planner/") === false) item("Change type…", "shapes", () => this.typeMenu(e, view, path));
		item(open ? "Close" : "Open", open ? "chevrons-down-up" : "chevrons-up-down", () => {
			if (open) this.closePortal(view, path, pos);
			else {
				const o = this.mentionAt(view, path, pos);
				if (o?.closed) this.openClosed(view, o);
				else if (o && !o.portal) this.openPill(view, o, "writing");
			}
		});
		menu.showAtMouseEvent(e);
	}

	// After a rename, a pill that keeps the person's old words offers the new title once.
	titleOffers = new Map<string, { was: string; now: string }>();

	offerTitle(path: string, was: string, now: string): void {
		this.titleOffers.set(path, { was, now });
		window.setTimeout(() => this.titleOffers.get(path)?.now === now && this.titleOffers.delete(path) && this.refresh(), 60_000);
		this.refresh();
	}

	useNewTitle(view: EditorView, path: string): void {
		const offer = this.titleOffers.get(path);
		if (!offer) return;
		this.titleOffers.delete(path);
		const o = (this.objectsField?.read(view.state) || []).find((x) => x.path === path && !x.portal);
		if (!o) return;
		const text = view.state.doc.sliceString(o.from, o.to).replace(/\|[^\]]*\]\]$/, `|${offer.now}]]`);
		view.dispatch({ changes: { from: o.from, to: o.to, insert: text.includes("|") ? text : text.replace(/\]\]$/, `|${offer.now}]]`) } });
		this.refresh();
	}

	// ---- folding: an object to a pill in its note, its properties to one line (remembered in the plugin's data) ----

	private closedKey(source: string, path: string, nth = 0): string {
		return closedKey(source, path, nth);
	}

	// Closed in this note: each mention of an object on its own (`nth`: 0 the first, 1 the second…), 1.9.5
	isClosed(source: string, path: string, nth = 0): boolean {
		return this.data.closed.includes(this.closedKey(source, path, nth));
	}

	// Fold or open one mention from reading view (1.17.0): remembered as editing view remembers it, and editing views of
	// the note draw it again.
	setClosed(source: string, path: string, nth: number, closed: boolean): void {
		this.data.closed = setIn(this.data.closed, this.closedKey(source, path, nth), closed);
		void this.saveData(this.data);
		this.refresh();
	}

	// The mention of an object at a place in the note (a click, an open body under its line); no place: the one
	// closest to the cursor.
	mentionAt(view: EditorView, path: string, pos?: number): ObjectRange | null {
		const objs = this.objectsField?.read(view.state) || [];
		const doc = view.state.doc;
		if (pos === undefined) return nearestMention(objs, path, view.state.selection.main.head);
		return mentionAt(objs, path, Math.min(pos, doc.length), (x) => doc.lineAt(x));
	}

	// The open body of an object in a view: the one under the line of `near` when the same object is open twice.
	private portalOf(view: EditorView, path: string, near?: number): PortalEditor | undefined {
		const all = this.portals.filter((x) => x.outer === view && x.file.path === path);
		if (near === undefined || all.length < 2) return all[0];
		const line = view.state.doc.lineAt(Math.min(near, view.state.doc.length)).number;
		return all.find((x) => {
			const at = x.at();
			return at !== undefined && view.state.doc.lineAt(at).number === line;
		}) ?? all[0];
	}

	// Fold an open object to its pill; the cursor waits right after the pill. `pos`: a place on its mention's line, so
	// only that mention folds when the same object is written twice (1.9.5).
	closePortal(view: EditorView, path: string, pos?: number): void {
		const source = hostFile(view.state)?.path;
		const p = this.portalOf(view, path, pos);
		void p?.flush();
		if ((p?.unfolded && !p.titled) || !source) {
			if (!p) return;
			// a pill's object opened under its line: just fold it away
			p.foldMe(pos ?? p.at());
			view.focus();
			return;
		}
		const o = this.mentionAt(view, path, pos ?? p?.at());
		const nth = o?.nth ?? 0;
		this.data.closed = setIn(this.data.closed, this.closedKey(source, path, nth), true);
		void this.saveData(this.data);
		view.dispatch({ effects: refreshPortals.of(null) });
		window.setTimeout(() => {
			const c = (this.objectsField?.read(view.state) || []).find((x) => x.closed && x.path === path && (x.nth ?? 0) === nth);
			if (c) view.dispatch({ selection: { anchor: c.to } });
			view.focus();
		}, 30);
	}

	// Open a folded mention again, with the cursor inside it.
	openClosed(view: EditorView, o: ObjectRange): void {
		const source = hostFile(view.state)?.path;
		if (!source) return;
		this.data.closed = setIn(this.data.closed, this.closedKey(source, o.path, o.nth), false);
		void this.saveData(this.data);
		view.dispatch({ effects: refreshPortals.of(null) });
		this.enterPortal(view, o.path, "writing", 0, undefined, o.from);
	}

	// Open a folded mention again without entering it (the caller enters it where it wants), 2.2.0.
	reopen(view: EditorView, o: ObjectRange): void {
		const source = hostFile(view.state)?.path;
		if (!source) return;
		this.data.closed = setIn(this.data.closed, this.closedKey(source, o.path, o.nth), false);
		void this.saveData(this.data);
		view.dispatch({ effects: refreshPortals.of(null) });
	}

	unfoldPill(view: EditorView, from: number): void {
		view.dispatch({ effects: unfoldAt.of(from) });
	}

	// The AI expansion of an entry, open inside its box (1.19.0, ICOR-78): folded until the person opens it, then
	// remembered by the entry's path
	aixIsOpen(path: string): boolean {
		return !!path && this.data.aixOpen.includes(path);
	}

	setAixOpen(path: string, open: boolean): void {
		if (!path || this.aixIsOpen(path) === open) return;
		this.data.aixOpen = setIn(this.data.aixOpen, path, open);
		void this.saveData(this.data);
	}

	propsOpen(path: string): boolean {
		return this.data.propsOpen.includes(path);
	}

	setPropsOpen(path: string, open: boolean): void {
		this.data.propsOpen = setIn(this.data.propsOpen, path, open);
		void this.saveData(this.data);
	}

	// The properties of an object: inside it, at its top.
	openProps(view: EditorView, o: ObjectRange): void {
		if (o.portal) this.enterPortal(view, o.path, "props", 0, undefined, o.from);
		else this.openPill(view, o, "props");
	}

	// An object inside a line, clicked (2.3.0, 7.3): a peek over the note, its properties and words editable; Esc
	// closes it and the caret goes back where it was, ⌘↵ opens the note in a new tab.
	peek(view: EditorView, path: string, anchor: HTMLElement): void {
		openPeek(this, view, path, anchor);
	}

	// A pill's object opens under its line, with the cursor inside it.
	openPill(view: EditorView, o: ObjectRange, where: "writing" | "props" | "start"): void {
		// this mention only: the same object written on another line stays as it is (1.9.5)
		if (!this.objectsField?.isOpen(view.state, o)) view.dispatch({ effects: unfoldAt.of(o.from) });
		this.enterPortal(view, o.path, where, 0, undefined, o.from);
	}

	// Keys pressed between converting and the object opening are kept and typed into the object, never into the
	// daily note (where they would land in the middle of a sentence or on the embed's line).
	entering: { view: EditorView; path: string; buffer: string; until: number; since?: number } | null = null;

	// Right after converting: into the new object, on a fresh line under its words (a pill's object opens under its line).
	enterNew(editor: ConvertEditor, path: string, pill: boolean): void {
		if ((editor as unknown) instanceof NestedEditor) {
			// made inside an open object: stay there, on a line under the new object, and type what was held
			const v = (editor as unknown as NestedEditor).view;
			const line = v.state.doc.lineAt(v.state.selection.main.head);
			// a fresh line right under the new object (the lines below may be the template's hidden heading)
			if (!pill) {
				v.dispatch({ changes: { from: line.to, insert: "\n" }, selection: { anchor: line.to + 1 }, annotations: Transaction.addToHistory.of(false) });
				v.focus();
				this.releaseKeys();
				return;
			}
			// a task (or words in a sentence): opened under its line, inside this object
			const owner = this.portals.find((p) => p.view === v);
			if (owner) {
				if (this.entering) this.entering.path = path;
				v.dispatch({ effects: unfold.of(path) });
				this.enterPortal(v, path, "newline");
			} else {
				v.focus();
				this.releaseKeys();
			}
			return;
		}
		const view = this.viewOf(editor);
		if (!view) return;
		const kept = this.entering && this.entering.view === view ? this.entering.buffer : "";
		this.entering = { view, path, buffer: kept, until: Date.now() + 2500, since: this.entering?.since };
		// the new pill is where the cursor is: that mention opens (unfold by path picks the one closest to the cursor)
		if (pill) view.dispatch({ effects: unfold.of(path) });
		this.refresh();
		this.enterPortal(view, path, "newline", 0, undefined, view.state.selection.main.head);
	}

	// 2.3.0 (review round): an object made from words inside a sentence opens the peek over the note, as a plain click on
	// its pill does, never its box under the line: the caret goes into its words, and the keys typed meanwhile land
	// there. Esc closes it and the caret is back at the end of the sentence's line.
	peekNew(editor: ConvertEditor, path: string, typeId: string, tries = 0): void {
		const view = (editor as unknown) instanceof NestedEditor ? (editor as unknown as NestedEditor).view : this.viewOf(editor);
		if (!view || !view.dom.isConnected) return void this.releaseKeys();
		if (this.entering && this.entering.view === view) this.entering = { ...this.entering, path, until: Date.now() + 2500 };
		// the new pill, drawn a frame later: the one of this object nearest the caret, in this editor (not a box inside it)
		const head = view.state.selection.main.head;
		let anchor: HTMLElement | null = null;
		let best = Infinity;
		for (const el of Array.from(view.contentDOM.querySelectorAll<HTMLElement>(".iio-pill[data-path]"))) {
			if (el.dataset.path !== path || el.closest(".cm-editor") !== view.dom) continue;
			let d = Infinity;
			try {
				d = Math.abs(view.posAtDOM(el) - head);
			} catch {
				// not in this view's text
			}
			if (d < best) [best, anchor] = [d, el];
		}
		if (!anchor && tries < 10) return void window.setTimeout(() => this.peekNew(editor, path, typeId, tries + 1), 30);
		const caret = view.coordsAtPos(head);
		const at = anchor ?? (caret ? { left: caret.left, top: caret.top, bottom: caret.bottom } : null);
		const peek = at ? openPeek(this, view, path, at, typeId) : null;
		if (peek) this.landEntering(peek.box);
		else this.releaseKeys();
	}

	// A conversion starts: hold the keys from now on (the object's name is not known yet).
	holdKeys(view: EditorView): void {
		this.entering = { view, path: "", buffer: "", until: Date.now() + 4000, since: Date.now() };
	}

	// The object did not open (or the conversion stopped): what was held goes into the note, so nothing is lost.
	releaseKeys(): void {
		const e = this.entering;
		this.entering = null;
		if (!e || !e.buffer) return;
		const at = e.view.state.selection.main.head;
		e.view.dispatch({ changes: { from: at, insert: e.buffer }, selection: { anchor: at + e.buffer.length } });
	}

	// The object is open: what was typed meanwhile goes in now.
	private landEntering(p: PortalEditor): void {
		const e = this.entering;
		if (!e || e.path !== p.file.path) return;
		this.entering = null;
		if (!e.buffer) return;
		const put = () => {
			const v = p.view;
			if (!v) return void window.setTimeout(put, 50);
			const at = v.state.selection.main.head;
			v.dispatch({ changes: { from: at, insert: e.buffer }, selection: { anchor: at + e.buffer.length } });
		};
		window.setTimeout(put, 40);
	}

	takePendingPortal(view: EditorView): boolean {
		const p = this.pendingPortal;
		if (!p || p.view !== view || view.state.selection.main.head !== p.head) return false;
		this.pendingPortal = null;
		this.enterPortal(view, p.path, "writing", 0, undefined, p.head);
		return true;
	}

	portalAtLine(view: EditorView, n: number): PortalEditor | null {
		for (const p of this.portals) {
			if (p.outer !== view) continue;
			try {
				if (view.state.doc.lineAt(view.posAtDOM(p.wrap)).number === n) return p;
			} catch {
				// not in this view any more
			}
		}
		// a box still waiting for its editor (off screen until now): made now, so the arrow goes in (1.21.0)
		return mountAtLine(view, n);
	}

	// `near`: a place on the line of the mention whose body to enter (the same object may be open twice)
	enterPortal(view: EditorView, notePath: string, where: "top" | "start" | "end" | "writing" | "props" | "newline", tries = 0, pos?: number, near?: number): void {
		let p = this.portalOf(view, notePath, near);
		// a box still waiting for its editor (off screen until now): made now, so the cursor can go in (1.21.0)
		if (!p && mountPending(view, notePath)) p = this.portalOf(view, notePath, near);
		if (p) {
			p.focusAt(where);
			if (pos !== undefined) p.focusPos(pos);
			this.landEntering(p);
			return;
		}
		if (tries < 20) {
			if (tries === 0) this.refresh();
			window.setTimeout(() => this.enterPortal(view, notePath, where, tries + 1, pos, near), 100);
		} else if (this.entering?.path === notePath) this.releaseKeys();
	}
}
