import { Platform, TFile } from "obsidian";
import { undo, undoDepth } from "@codemirror/commands";
import type { EditorView } from "@codemirror/view";
import type InlineObjects from "./inline";
import { PortalEditor, chainOf, detachedOuter, titleOf } from "./portal";
import { pickerOpen } from "./typemenu";
import { peekKey, peekPlace } from "./logic";
import { keyHints, typeBadge, type KitSchema } from "../icor-kit";
import { hostFile } from "./host";

// ---- the peek (2.3.0, daily page objects round 3, 7.3 / decision 2) ----
// A plain click on an object inside a line (a pill made from words, a [[mention]] of a typed note) shows the object over
// the daily note: its type and name, its properties and its words, all editable as in an open object; ⌘↵ (or Open)
// opens its note in a new tab, Esc closes it and the caret goes back where it was; a click elsewhere closes it too.
// Built with Obsidian's public API only: Obsidian's page preview hides as the pointer leaves it (and its hide() is not
// public), and a WorkspaceLeaf in a floating container is not public either, so the peek is a kit-styled floating
// panel that hosts the same editor an open object has in the note (PortalEditor: the note's properties and its body,
// saved to the note as you type).

// The object's editor in the peek: the same as in the note, but it never leaves into a note around it: ↑ ↓ past its
// edges stay in it, Esc closes the peek, ⌘↵ opens the note in a new tab.
class PeekEditor extends PortalEditor {
	peek: Peek | null = null;
	override exit(): void {
		// no note around it to step into: the caret stays in the peek
	}
	override exitBack(): void {
		this.peek?.close(true);
	}
	override fullPage(): void {
		this.peek?.openFull();
	}
	override foldMe(): void {
		this.peek?.close(true);
	}
	override undoKey(): void {
		if (this.view && undoDepth(this.view.state) > 0) undo(this.view);
	}
}

let current: Peek | null = null;

export class Peek {
	readonly host: HTMLElement;
	private editor: PeekEditor;
	private outer: EditorView;
	private done = false;
	private off: (() => void)[] = [];

	// its editor: what was typed while a new object was being made lands in it (InlineObjects.peekNew)
	get box(): PortalEditor {
		return this.editor;
	}

	// `at`: where the clicked object is on screen; `back`: the editor the caret goes back to
	constructor(private plugin: InlineObjects, readonly file: TFile, typeId: string, at: { left: number; top: number; bottom: number }, readonly back: EditorView) {
		const doc = back.dom.doc;
		const title = titleOf(plugin, file, "");
		const label = plugin.store.label(typeId) || (typeId === "planner-item" ? "Task" : "");
		this.host = doc.body.createDiv({ cls: "iio-peek", attr: { role: "dialog", "aria-label": `${title}, ${label}`, "data-ink-plugin": "icor-inline-objects" } });
		if (back.dom.closest(".modal-container")) this.host.addClass("is-over-modal");
		this.host.style.setProperty("--iio-type", plugin.store.color(typeId));
		this.host.style.setProperty("--iio-glyph", plugin.store.glyph(typeId));
		// the head: the type's badge, the name, Open with its key on it (⌘↵): the key is said once, on the button, never
		// again in a hint row (one fact in one place, review round)
		const head = this.host.createDiv({ cls: "iio-peek__head" });
		typeBadge(head, { type: typeId, size: 20, schema: plugin.store.schema as unknown as KitSchema, label: false });
		head.createSpan({ cls: "iio-peek__title", text: title });
		const openKey = Platform.isMacOS ? "⌘↵" : "Ctrl+↵";
		const open = head.createEl("button", { cls: "ik-btn ik-btn--sm iio-peek__open", text: "Open", attr: { type: "button", "aria-label": `Open in a new tab (${openKey})` } });
		if (!Platform.isMobile) open.createEl("kbd", { cls: "ik-key iio-peek__key", text: openKey, attr: { "aria-hidden": "true" } });
		open.addEventListener("mousedown", (e) => e.preventDefault());
		open.addEventListener("click", (e) => {
			e.preventDefault();
			this.openFull();
		});
		// the object, as an open object reads in the note: its properties, then its words
		const wrap = this.host.createDiv({ cls: "iio-portal is-unfolded is-bare iio-peek__box" });
		wrap.dataset.path = file.path;
		wrap.style.setProperty("--iio-type", plugin.store.color(typeId));
		wrap.style.setProperty("--iio-glyph", plugin.store.glyph(typeId));
		const props = wrap.createDiv({ cls: "iio-portal__props" });
		const body = wrap.createDiv({ cls: "iio-portal__body iio-peek__words" });
		// no note around it: a stand-in that knows only the notes the object is shown from, so it never opens in itself
		this.outer = detachedOuter(chainOf(back));
		this.editor = new PeekEditor(plugin, file, body, this.outer, wrap, typeId, true, "", true, false, "");
		this.editor.peek = this;
		this.editor.attachProps(props);
		this.editor.markProps();
		if (!Platform.isMobile) keyHints(this.host, { hints: [["esc", "close"]], cls: "iio-peek__hints" });
		// a click on the box's empty room puts the cursor in its words
		wrap.addEventListener("mousedown", (e) => {
			const t = e.target as HTMLElement;
			if (e.button !== 0 || t.closest(".iio-portal__body .cm-content") || t.closest(".iio-props")) return;
			e.preventDefault();
			this.editor.focusAt("writing");
		});
		// where it stands: under the object, inside the window
		const place = () => {
			const win = doc.win;
			const to = peekPlace(at, { width: this.host.offsetWidth, height: this.host.offsetHeight }, { width: win.innerWidth, height: win.innerHeight });
			this.host.style.left = `${to.left}px`;
			this.host.style.top = `${to.top}px`;
		};
		place();
		window.requestAnimationFrame(place);
		// its keys first: Esc and ⌘↵, before the editor or a property row sees them
		const keys = (e: KeyboardEvent) => {
			const t = e.target as HTMLElement;
			const v = this.editor.view;
			const listOpen = (!!v && v.hasFocus && pickerOpen(v)) || !!t.closest?.(".iio-props") && t.tagName === "INPUT";
			const act = peekKey(e, listOpen, Platform.isMacOS);
			if (!act) return;
			e.preventDefault();
			e.stopPropagation();
			if (act === "close") this.close(true);
			else this.openFull();
		};
		this.host.addEventListener("keydown", keys, true);
		// a press anywhere else closes it (a menu or a list it opened is part of it); that press does what it does
		const away = (e: MouseEvent) => {
			const t = e.target as HTMLElement | null;
			if (!t || this.host.contains(t) || t.closest?.(".menu, .suggestion-container, .cm-tooltip, .modal-container, .iio-menu, .tooltip")) return;
			this.close(false);
		};
		doc.addEventListener("mousedown", away, true);
		this.off.push(() => doc.removeEventListener("mousedown", away, true));
		const resize = () => place();
		doc.win.addEventListener("resize", resize);
		this.off.push(() => doc.win.removeEventListener("resize", resize));
		// the cursor goes into its words, at their end
		this.editor.focusAt("writing");
	}

	// The note in a new tab; the peek closes.
	openFull(): void {
		if (this.done) return;
		const from = sourceOf(this.back);
		this.close(false);
		void this.plugin.app.workspace.openLinkText(this.file.path, from, "tab");
	}

	// `restore`: the caret goes back where it was in the note (Esc); a click elsewhere puts it where it was clicked.
	close(restore: boolean): void {
		if (this.done) return;
		this.done = true;
		if (current === this) current = null;
		for (const f of this.off) f();
		this.editor.destroy(); // saves what was typed
		this.host.remove();
		this.outer.destroy();
		if (restore && this.back.dom.isConnected) this.back.focus();
	}
}

// The note an editor belongs to: the daily note itself, or the object a box shows.
function sourceOf(view: EditorView): string {
	const own = hostFile(view.state)?.path;
	if (own) return own;
	return view.dom.closest<HTMLElement>(".iio-portal[data-path]")?.dataset.path || "";
}

// Opens the peek for an object clicked in `view` (a note's editor or a box's); one at a time. `anchor`: the object on
// screen, or where it stands (an object just made, before its pill is drawn); `known`: its type, for a note the cache
// has not read yet.
export function openPeek(plugin: InlineObjects, view: EditorView, path: string, anchor: HTMLElement | { left: number; top: number; bottom: number }, known?: string): Peek | null {
	const f = plugin.app.vault.getAbstractFileByPath(path);
	if (!(f instanceof TFile)) return null;
	const typeId = plugin.store.typeOf(f) || known || plugin.pendingType(f) || (f.path.startsWith("07 Planner/") ? "planner-item" : "");
	if (!typeId) return null;
	const el = "getBoundingClientRect" in anchor ? anchor : null;
	const r: { left: number; top: number; bottom: number } = "getBoundingClientRect" in anchor ? anchor.getBoundingClientRect() : anchor;
	// an object clicked inside the peek takes its place; the caret still goes back to where the first peek came from
	const had = current;
	const back = had && el && had.host.contains(el) ? had.back : view;
	had?.close(false);
	current = new Peek(plugin, f, typeId, { left: r.left, top: r.top, bottom: r.bottom }, back);
	return current;
}

// The peek on screen, if any (Objects unloads: it closes).
export function closePeek(): void {
	current?.close(false);
}
