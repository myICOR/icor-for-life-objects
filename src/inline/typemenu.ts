import { App, MarkdownView, Scope, TFile, getAllTags, prepareFuzzySearch } from "obsidian";
import { editorInfoField } from "obsidian";
import { Compartment, EditorState, Extension, Prec, StateEffect, StateField } from "@codemirror/state";
import { closeCompletion, completionStatus } from "@codemirror/autocomplete";
import { Decoration, EditorView, Tooltip, TooltipView, ViewPlugin, ViewUpdate, WidgetType, keymap, showTooltip, tooltips } from "@codemirror/view";
import type InlineObjects from "./inline";
import { dailyDate, inCodeBlock, listOwnsKeys, placeBelowOrAbove, roomInFrame, triggerAt } from "./logic";
import { badgeIn } from "../ui";
import { keyHints } from "../icor-kit";
import { plannerApi } from "./planner";
import { menuFieldsOf, typeMenuOpen } from "./menu-state";
import type { ConvertEditor } from "./nested";
import { hostFile } from "./host";
export { typeMenuOpen } from "./menu-state";

// The type menu. Typing `#` at the end of a line with words opens it. The `#` and what follows are held by the
// menu (shown in place, not yet in the note), so Obsidian's own tag list does not open over it: the menu offers
// the vault's object types first and the ordinary tags after. Enter on a type converts the line; Enter on a tag,
// Escape, a space or a click elsewhere writes `#…` into the note as plain text.

type Item =
	| { kind: "type"; id: string; label: string; color: string; hint: string }
	| { kind: "tag"; tag: string; count: number; first: boolean; review?: boolean };

// `sel`: the menu is for a selection (Enter converts exactly it); `quiet`: opened by the command, Esc writes nothing.
interface Menu { pos: number; query: string; selected: number; sel?: { from: number; to: number }; quiet?: boolean }

// 2.4.1: an editor drawn in a frame (a canvas text card is an iframe): the frame, where it is on the page that holds it,
// and its scale (the canvas's zoom). A list then opens on that page, at full size, never cut to the card.
interface Frame {
	el: HTMLElement;
	rect: DOMRect;
	scale: number;
}
export function frameOf(view: EditorView): Frame | null {
	const el = view.dom.ownerDocument.defaultView?.frameElement as HTMLElement | null | undefined;
	if (!el) return null;
	const rect = el.getBoundingClientRect();
	return { el, rect, scale: el.clientWidth ? rect.width / el.clientWidth : 1 };
}

// The page a list opens on: the editor's own, or the one that holds its frame.
export function pageOf(view: EditorView): Document {
	let doc = view.dom.ownerDocument;
	for (let i = 0; i < 4; i++) {
		const f = doc.defaultView?.frameElement;
		if (!f) break;
		doc = f.ownerDocument;
	}
	return doc;
}

// CodeMirror places a list in the editor's own coordinates, which mean nothing on another page: for an editor in a frame
// the list is placed here instead, under the caret's line as the frame shows it (its place plus the canvas's zoom), or
// above it when the window has no room below.
// `c`: the caret's place in the editor's own coordinates, read in CodeMirror's read phase (getCoords): layout cannot be
// read while CodeMirror writes.
export function placeInFrame(view: EditorView, dom: HTMLElement, c: { left: number; top: number; bottom: number } | null): void {
	const fr = frameOf(view);
	if (!fr || !c || dom.ownerDocument === view.dom.ownerDocument) return;
	const win = dom.ownerDocument.defaultView ?? window;
	// inside the canvas's own pane (never over a sidebar), as paneSpace says for every list
	const pane = (fr.el.closest(".workspace-leaf-content, .modal") || fr.el).getBoundingClientRect();
	const at = placeBelowOrAbove({ left: fr.rect.left + c.left * fr.scale, top: fr.rect.top + c.top * fr.scale, bottom: fr.rect.top + c.bottom * fr.scale }, { width: dom.offsetWidth, height: dom.offsetHeight }, { width: Math.min(win.innerWidth, pane.right), height: win.innerHeight });
	dom.addClass("iio-in-frame");
	// CodeMirror writes its own position inline on each measure: fixed, in the window's coordinates, wins here
	dom.setCssProps({ position: "fixed", left: `${at.left}px`, top: `${at.top}px`, bottom: "" });
}

// Lists open inside the editor pane they belong to (never over a sidebar), below the line or above it with a gap.
export function paneSpace(view: EditorView): { top: number; left: number; bottom: number; right: number } {
	const fr = frameOf(view);
	if (fr) {
		const pane = fr.el.closest(".workspace-leaf-content, .modal") || fr.el;
		const r = pane.getBoundingClientRect();
		const win = fr.el.ownerDocument.defaultView ?? window;
		return roomInFrame({ top: Math.max(0, r.top), left: Math.max(0, r.left), bottom: Math.min(win.innerHeight, r.bottom), right: Math.min(win.innerWidth, r.right) }, fr.rect, fr.scale);
	}
	// 2.4.1: an editor in a dialog (ICOR Planner's task) has the dialog's room, not only its own field's
	const pane = view.dom.closest(".workspace-leaf-content, .modal") || view.dom;
	const r = pane.getBoundingClientRect();
	const win = view.dom.ownerDocument.defaultView ?? window;
	return { top: Math.max(0, r.top), left: Math.max(0, r.left), bottom: Math.min(win.innerHeight, r.bottom), right: Math.min(win.innerWidth, r.right) };
}

// Menus and lists drawn on the page itself, so a narrow pane, a card or an open sidebar never cuts them off: on the page
// of the editor's own window (2.4.1). A pop-out window (ICOR Scratchpad's, a tab dragged out) has a page of its own;
// a menu put on the main window's page opened there, out of sight. An editor in a frame (a canvas text card) uses the
// page that holds the frame.
export function pageTooltips(): Extension {
	const page = new Compartment();
	const on = (doc: Document) => tooltips({ parent: doc.body, tooltipSpace: paneSpace });
	return [
		page.of(on(document)),
		ViewPlugin.define((view) => {
			let doc: Document = document;
			const follow = () => {
				const own = pageOf(view);
				if (own === doc || !own.body) return;
				doc = own;
				// never inside an update: the next turn
				window.setTimeout(() => {
					try {
						view.dispatch({ effects: page.reconfigure(on(own)) });
					} catch {
						/* the editor is gone */
					}
				}, 0);
			};
			follow();
			return { update: follow };
		}),
	];
}

// Each editor with the type menu (a daily note's, an open object's own) knows how to open it.
const openers = new WeakMap<EditorView, (view: EditorView) => boolean>();
// Open the type menu for the selection, or for the cursor's line (the command "Make this an object", ⌘⇧O).
export function openTypeMenu(view: EditorView): boolean {
	const open = openers.get(view);
	return open ? open(view) : false;
}

const openMenu = StateEffect.define<Menu>();
const setMenu = StateEffect.define<Menu>();
const closeMenu = StateEffect.define<null>();

// Is a suggester or picker open in this editor (the `#` type menu, or the `@`/link list)? While one is, it owns
// ↑ ↓ ↵ Tab Esc, before any of Objects' own keys (↓ leaving a box at its end, arrows past a closed object) (1.18.0).
// 2.1.0: only a list of THIS editor counts (listOwnsKeys): Obsidian's suggester when it was opened for this editor,
// never a list anywhere else on the page (a property field's, another pane's), which used to take the arrows away.
export function pickerOpen(view: EditorView): boolean {
	const state = view.state;
	// only a list on screen ("active"): "pending" is the @/[[ source still deciding after the last keystroke, with no
	// list shown; counting it made ↵ right after "- first point" a plain line (1.21.0, flow qualification F01-12)
	const completion = completionStatus(state) === "active";
	const typeMenu = typeMenuOpen(state);
	const doc = view.dom.ownerDocument;
	// Obsidian's own suggesters (the `@` list in a note, a link list) float as a suggestion container on the page
	const shown = !!doc?.body?.querySelector(":scope > .suggestion-container");
	const own = shown ? obsidianSuggest(view) : { owner: null, mine: null };
	return listOwnsKeys({ completion, typeMenu, shown, owner: own.owner, mine: own.mine, focused: view.hasFocus });
}

// Obsidian's suggester that is open now (the `@` list, a link list) and the editor it was opened for, next to this
// view's own editor. `owner` undefined: this Obsidian does not say.
interface SuggestManager { currentSuggest?: { context?: { editor?: unknown } | null; close?: () => void } | null }
// the app, for an open object's own editor (it has no Obsidian editor of its own to ask)
let appRef: App | null = null;
function suggestManager(view: EditorView): SuggestManager | undefined {
	const info = view.state.field(editorInfoField, false);
	const app = info?.app ?? appRef;
	return (app?.workspace as unknown as { editorSuggest?: SuggestManager } | undefined)?.editorSuggest;
}
function obsidianSuggest(view: EditorView): { owner: unknown; mine: unknown } {
	const info = view.state.field(editorInfoField, false);
	const es = suggestManager(view);
	if (!es || !("currentSuggest" in es)) return { owner: undefined, mine: info?.editor };
	const cur = es.currentSuggest;
	return { owner: cur ? cur.context?.editor ?? null : null, mine: info?.editor };
}

// The `@` list of this editor closes before the `#` menu opens (2.1.0): never both at once, so a name picked from
// the list can never land in a line that is being made an object.
function closeOtherLists(view: EditorView): void {
	if (completionStatus(view.state) !== null) closeCompletion(view);
	const es = suggestManager(view);
	const cur = es?.currentSuggest;
	const info = view.state.field(editorInfoField, false);
	if (cur && info?.editor && cur.context?.editor === info.editor) cur.close?.();
}

// `context`: where a conversion happens and from which note (the daily note's editor by default; an open object's
// own editor for `#type` inside an object).
export type MenuContext = (view: EditorView) => { editor: ConvertEditor; file: TFile } | null;

const noteContext: MenuContext = (view) => {
	const info = view.state.field(editorInfoField, false) as MarkdownView | undefined;
	// 2.4.1: a canvas text card's note is its canvas
	const file = hostFile(view.state);
	return info?.editor && file ? { editor: info.editor, file } : null;
};

// The type menu in a note: only in the daily notes (where inline objects are drawn); elsewhere `#` stays Obsidian's tag.
export function typeMenuExtension(plugin: InlineObjects, ctx?: MenuContext, global = true): Extension {
	appRef = plugin.app;
	const context: MenuContext = ctx ?? ((view) => {
		const c = noteContext(view);
		return c && plugin.inScope(c.file.path) ? c : null;
	});
	let tagCache: { at: number; tags: [string, number][] } | null = null;
	const tags = (): [string, number][] => {
		if (tagCache && Date.now() - tagCache.at < 30_000) return tagCache.tags;
		const counts = new Map<string, number>();
		for (const f of plugin.app.vault.getMarkdownFiles()) {
			const cache = plugin.app.metadataCache.getFileCache(f);
			if (!cache) continue;
			for (const t of getAllTags(cache) || []) {
				const k = t.replace(/^#/, "");
				counts.set(k, (counts.get(k) || 0) + 1);
			}
		}
		const list = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
		tagCache = { at: Date.now(), tags: list };
		return list;
	};

	const items = (query: string, view: EditorView, menu: Menu): Item[] => {
		const q = query.toLowerCase();
		const s = plugin.store;
		const fits = (words: string) => !q || words.toLowerCase().split(/[\s-]+/).some((w) => w.startsWith(q));
		const out: Item[] = [];
		for (const t of s.objectTypes()) if (fits(`${t.id} ${t.label}`)) out.push({ kind: "type", id: t.id, label: t.label, color: t.color, hint: t.folder });
		if (plannerApi(plugin.app) && fits("task")) {
			out.splice(Math.min(1, out.length), 0, { kind: "type", id: "task", label: "Task", color: s.color("planner-item"), hint: "ICOR Planner" });
		}
		if (!menu.sel && !menu.quiet && q.length >= 3 && "review".startsWith(q) && !out.length) {
			const file = context(view)?.file;
			if (file && dailyDate(file.path, s.dailyFolder) && (plugin.app as App & { plugins?: { plugins?: Record<string, unknown> } }).plugins?.plugins?.["icor-for-life-focus"]) {
				return [{ kind: "tag", tag: "review", count: 0, first: true, review: true }];
			}
		}
		// ordinary tags only when no type fits what was typed, and only a few (a tag is not what the menu is for)
		if (out.length) return out;
		const match = q ? prepareFuzzySearch(q) : null;
		let n = 0;
		for (const [tag, count] of tags()) {
			if (match && !match(tag)) continue;
			out.push({ kind: "tag", tag, count, first: n === 0 });
			if (++n >= 3) break;
		}
		return out;
	};

	const field = StateField.define<Menu | null>({
		create: () => null,
		update(v, tr) {
			for (const e of tr.effects) {
				if (e.is(openMenu) || e.is(setMenu)) v = e.value;
				else if (e.is(closeMenu)) v = null;
			}
			if (v && tr.docChanged)
				v = { ...v, pos: tr.changes.mapPos(v.pos, -1), sel: v.sel ? { from: tr.changes.mapPos(v.sel.from, 1), to: tr.changes.mapPos(v.sel.to, -1) } : undefined };
			return v;
		},
	});

	const close = (view: EditorView) => view.dispatch({ effects: closeMenu.of(null) });
	// write what the menu held into the note as plain text
	// (no "input" user event on it: Obsidian's own tag list then does not open over the plain #word)
	const commitPlain = (view: EditorView, extra = "") => {
		const m = view.state.field(field);
		if (!m) return;
		if (m.sel || m.quiet) return close(view);
		const text = "#" + m.query + extra;
		view.dispatch({ changes: { from: m.pos, insert: text }, selection: { anchor: m.pos + text.length }, effects: closeMenu.of(null) });
	};
	const choose = (view: EditorView, item: Item | undefined) => {
		const m = view.state.field(field);
		if (!m) return;
		if (!item) return commitPlain(view);
		if (item.kind === "tag") {
			const before = view.state.doc.sliceString(Math.max(0, m.pos - 1), m.pos);
			// a tag picked after `#` typed right after a word (1.18.0): a space before it, never "Paco#tag"
			const text = (before && !/\s/.test(before) ? " " : "") + "#" + item.tag + (item.review ? "\n" : " ");
			view.dispatch({ changes: { from: m.pos, insert: text }, selection: { anchor: m.pos + text.length }, effects: closeMenu.of(null) });
			return;
		}
		close(view);
		const ctx = context(view);
		if (!ctx) return;
		const { editor, file } = ctx;
		plugin.holdKeys(view); // what is typed while the object is being made goes into it
		const done = (ok: boolean) => {
			if (!ok) plugin.releaseKeys();
		};
		if (m.sel) return void plugin.converter.convertRange(editor, file, m.sel.from, m.sel.to, item.id).then(done, () => done(false));
		const line = view.state.doc.lineAt(m.pos);
		void plugin.converter.convertLine(editor, file, line.number - 1, m.pos - line.from, item.id).then(done, () => done(false));
	};

	const pending = EditorView.decorations.compute([field], (state: EditorState) => {
		const m = state.field(field);
		// for a selection (or ⌘⇧O), what is typed shows in the menu itself: the words in the note stay untouched
		if (!m || m.sel || m.quiet) return Decoration.none;
		return Decoration.set([Decoration.widget({ widget: new PendingWidget(m.query), side: -1 }).range(m.pos)]);
	});

	const tooltip = showTooltip.compute([field], (state: EditorState): Tooltip | null => {
		const m = state.field(field);
		if (!m) return null;
		return {
			pos: m.sel ? m.sel.from : m.pos, // for selected words: right under where they start
			above: false,
			strictSide: false,
			arrow: false,
			create: (view: EditorView): TooltipView => {
				const dom = createDiv();
				dom.className = "iio-menu iio-list suggestion-container";
				let caret: { left: number; right: number; top: number; bottom: number } | null = null;
				// for a selection (or ⌘⇧O): the filter typed shows here, at the top of the menu
				const filter = dom.createDiv({ cls: "iio-menu__filter" });
				const list = dom.createDiv({ cls: "suggestion" });
				keyHints(dom, { hints: [["↑↓", "choose"], ["↵", "turn into it"], ["esc", "keep the text"]], bar: true, cls: "iio-list__foot" });
				let shown: Item[] = [];
				// more types below the fold: the list fades out at the bottom (and shows its scrollbar)
				const more = () => list.toggleClass("has-more", list.scrollTop + list.clientHeight < list.scrollHeight - 2);
				list.addEventListener("scroll", more);
				const render = (s: EditorState) => {
					const mm = s.field(field);
					if (!mm) return;
					shown = items(mm.query, view, mm);
					filter.toggle(!!(mm.sel || mm.quiet));
					filter.empty();
					if (mm.query) filter.createSpan({ text: mm.query });
					else filter.createSpan({ cls: "iio-menu__placeholder", text: "Make it a…" });
					list.empty();
					if (!shown.length) list.createDiv({ cls: "suggestion-empty", text: "No type or tag. Esc keeps the text." });
					shown.forEach((it, i) => {
						const el = list.createDiv({ cls: "suggestion-item iio-sugg iio-list__row" + (i === mm.selected ? " is-selected" : "") });
						if (it.kind === "type") {
							el.addClass("iio-sugg--type");
							// the ICOR kit's type badge, as Objects draws a type everywhere (a task: the Planner's task type)
							const badge = el.createSpan({ cls: "iio-sugg__badge" });
							const t = it.id === "task" ? "planner-item" : it.id;
							if (plugin.store.schema.types[t]) badgeIn(badge, plugin.objects.store, t, 20);
							else badge.createSpan({ cls: "iio-dot" }).style.setProperty("--iio-type", it.color);
							el.createSpan({ cls: "iio-sugg__label", text: it.label });
						} else {
							el.addClass("iio-sugg--tag");
							if (it.first) el.addClass("iio-sugg--first-tag");
							el.createSpan({ cls: "iio-sugg__hash", text: "#" });
							el.createSpan({ cls: "iio-sugg__label", text: it.review ? "review · Follow up in Inbox" : it.tag });

						}
						el.addEventListener("mousedown", (e) => {
							e.preventDefault();
							choose(view, it);
						});
						el.addEventListener("mousemove", () => {
							const cur = view.state.field(field);
							if (cur && cur.selected !== i) view.dispatch({ effects: setMenu.of({ ...cur, selected: i }) });
						});
					});
					const sel = list.children[mm.selected] as HTMLElement | undefined;
					sel?.scrollIntoView({ block: "nearest" });
					window.requestAnimationFrame(more);
				};
				render(view.state);
				(view as unknown as { iioItems: () => Item[] }).iioItems = () => shown;
				return {
					dom,
					update: (u: ViewUpdate) => {
						if (u.startState.field(field) !== u.state.field(field)) render(u.state);
					},
					// 2.4.1: in a canvas text card (a frame) the menu is moved onto the page around the card
					getCoords: (pos: number) => {
						caret = view.coordsAtPos(pos);
						return caret ?? { left: 0, right: 0, top: -10000, bottom: -10000 };
					},
					positioned: () => placeInFrame(view, dom, caret),
				};
			},
		};
	});

	const current = (view: EditorView): Item[] => {
		const m = view.state.field(field);
		return m ? items(m.query, view, m) : [];
	};
	const move = (d: number) => (view: EditorView) => {
		const m = view.state.field(field);
		if (!m) return false;
		const n = current(view).length;
		if (!n) return true;
		view.dispatch({ effects: setMenu.of({ ...m, selected: (m.selected + d + n) % n }) });
		return true;
	};
	// 2.4.1: the menu's keys stop at the editor, so a dialog around it (ICOR Planner's task) never closes on its Escape
	const keys = keymap.of([
		{ key: "ArrowDown", run: move(1) },
		{ key: "ArrowUp", run: move(-1) },
		{ key: "Ctrl-n", run: move(1) },
		{ key: "Ctrl-p", run: move(-1) },
		{
			key: "Enter",
			run: (view) => {
				const m = view.state.field(field);
				if (!m) return false;
				view.dom.ownerDocument.body.addClass("iio-keys"); // chosen with the keys: the object shows its key hints
				choose(view, current(view)[m.selected]);
				return true;
			},
			stopPropagation: true,
		},
		{
			key: "Tab",
			run: (view) => {
				const m = view.state.field(field);
				if (!m) return false;
				choose(view, current(view)[m.selected]);
				return true;
			},
		},
		{
			key: "Escape",
			run: (view) => {
				if (!view.state.field(field)) return false;
				commitPlain(view);
				return true;
			},
			stopPropagation: true,
		},
		{
			key: "Backspace",
			run: (view) => {
				const m = view.state.field(field);
				if (!m) return false;
				if (!m.query) close(view);
				else view.dispatch({ effects: setMenu.of({ ...m, query: m.query.slice(0, -1), selected: 0 }) });
				return true;
			},
		},
	]);

	const input = EditorView.inputHandler.of((view, from, to, text) => {
		const m = view.state.field(field);
		if (m) {
			// a selection's menu: other keys never reach the words (esc or a click closes the menu)
			if ((m.sel || m.quiet) && !/^[\p{L}\p{N}_/-]+$/u.test(text)) return true;
			if (/^[\p{L}\p{N}_/-]+$/u.test(text)) {
				view.dispatch({ effects: setMenu.of({ ...m, query: m.query + text, selected: 0 }) });
			} else {
				commitPlain(view, text);
			}
			return true;
		}
		if (text !== "#") return false;
		if (!context(view)) return false;
		if (from !== to) {
			// `#` on a selection: the menu for exactly that text, never replacing it
			const sel = view.state.selection.main;
			if (sel.empty || !view.state.doc.sliceString(sel.from, sel.to).trim()) return false;
			closeOtherLists(view);
			view.dispatch({ effects: openMenu.of({ pos: sel.to, query: "", selected: 0, sel: { from: sel.from, to: sel.to } }) });
			return true;
		}
		const line = view.state.doc.lineAt(from);
		if (from !== line.to) return false; // only at the end of a line
		if (!triggerAt(line.text + "#")) return false;
		// never inside a code block (1.18.0)
		const above: string[] = [];
		for (let n = 1; n < line.number; n++) above.push(view.state.doc.line(n).text);
		if (inCodeBlock(above)) return false;
		closeOtherLists(view);
		view.dispatch({ effects: openMenu.of({ pos: from, query: "", selected: 0 }) });
		return true;
	});

	// the cursor moved away (a click, another pane): what the menu held becomes plain text
	const watch = EditorView.updateListener.of((u) => {
		const m = u.state.field(field);
		if (!m || !u.selectionSet) return;
		const main = u.state.selection.main;
		if (u.transactions.some((t) => t.effects.some((e) => e.is(openMenu)))) return;
		if (m.sel || m.quiet) {
			const same = m.sel ? main.from === m.sel.from && main.to === m.sel.to : main.head === m.pos;
			if (!same) window.setTimeout(() => u.view.state.field(field) === m && u.view.dispatch({ effects: closeMenu.of(null) }), 0);
			return;
		}
		const head = main.head;
		if (head !== m.pos) {
			const text = "#" + m.query;
			window.setTimeout(() => {
				if (u.view.state.field(field) !== m) return;
				u.view.dispatch({ changes: { from: m.pos, insert: text }, effects: closeMenu.of(null) });
			}, 0);
		}
	});
	// 2.4.1: while the menu is open its Escape is its own, also in a dialog (ICOR Planner's task): Obsidian sends a key to
	// the newest key scope first, and a dialog's scope closed the dialog before the editor saw the key. Obsidian's own
	// suggesters do the same.
	const escScope = ViewPlugin.define((view) => {
		let scope: Scope | null = null;
		const drop = () => {
			if (scope) plugin.app.keymap.popScope(scope);
			scope = null;
		};
		const sync = () => {
			const open = !!view.state.field(field, false);
			if (open && !scope) {
				scope = new Scope(plugin.app.scope);
				scope.register([], "Escape", () => {
					if (view.state.field(field, false)) commitPlain(view);
					return false;
				});
				plugin.app.keymap.pushScope(scope);
			} else if (!open) drop();
		};
		return { update: sync, destroy: drop };
	});
	const blur = EditorView.domEventHandlers({
		blur: (_e, view) => {
			if (view.state.field(field)) window.setTimeout(() => view.state.field(field) && commitPlain(view), 0);
			return false;
		},
	});

	const opener = (view: EditorView) => {
		if (!context(view)) return false;
		closeOtherLists(view);
		const sel = view.state.selection.main;
		if (!sel.empty && view.state.doc.sliceString(sel.from, sel.to).trim()) {
			view.dispatch({ effects: openMenu.of({ pos: sel.to, query: "", selected: 0, sel: { from: sel.from, to: sel.to } }) });
			return true;
		}
		const line = view.state.doc.lineAt(sel.head);
		if (!line.text.trim()) return false;
		view.dispatch({ selection: { anchor: line.to }, effects: openMenu.of({ pos: line.to, query: "", selected: 0, quiet: true }) });
		return true;
	};

	const register = ViewPlugin.define((view) => {
		openers.set(view, opener);
		return { destroy: () => openers.delete(view) };
	});
	// ⌘⇧O (1.9.1): the type menu for the line or the selection, as a key of this editor (no default hotkey: the
	// command stays for Settings → Hotkeys). Only where the menu works (a daily note, an open object); elsewhere the key
	// passes on untouched. ⌘⇧O is no key of Obsidian's or of the ICOR plugins.
	const makeKey = keymap.of([{ key: "Mod-Shift-o", run: (view) => !!context(view) && opener(view) }]);
	// the menu is drawn on the page itself, so a narrow pane or an open sidebar never cuts it off
	const onPage = global ? [pageTooltips()] : [];
	return [field, menuFieldsOf.of(field), pending, tooltip, ...onPage, register, Prec.highest(keys), Prec.high(makeKey), Prec.highest(input), watch, escScope, blur];
}

class PendingWidget extends WidgetType {
	constructor(private query: string) {
		super();
	}
	override eq(o: PendingWidget): boolean {
		return o.query === this.query;
	}
	toDOM(): HTMLElement {
		const el = createSpan();
		el.className = "iio-pending";
		el.textContent = "#" + this.query;
		return el;
	}
	override ignoreEvent(): boolean {
		return false;
	}
}
