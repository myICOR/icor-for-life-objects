import { firstN, lettersHold, typoNotes } from "../vault-index";
import { foldName, looksLikeName, mentionName, titleBeingWritten } from "../core";
import { createObject } from "../create";
import { Notice, Platform, Scope, TFile, editorInfoField, editorLivePreviewField, setIcon } from "obsidian";
import { Annotation, EditorSelection, EditorState, Extension, Facet, Prec, RangeSetBuilder, StateEffect, StateField, Text, Transaction } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView, KeyBinding, ViewPlugin, ViewUpdate, WidgetType, keymap, placeholder } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab, redo, redoDepth, undo, undoDepth } from "@codemirror/commands";
import { foldedRanges, indentUnit } from "@codemirror/language";
import { autocompletion, closeCompletion, completionStatus, CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import type InlineObjects from "./inline";
import { PropsBlock, hasProperties, today } from "./props";
import { plannerApi } from "./planner";
import { openTypeMenu, pageTooltips, pickerOpen, typeMenuExtension } from "./typemenu";
import { NestedEditor } from "./nested";
import { indentGuideExtension } from "../indent-guides";
import { dayLabel, isLate } from "../daylabel";
import { keyHints, statusGlyph } from "../icor-kit";
import { avatarInto } from "../ui";
import { type Stop, IMAGE_OR_DAY, belowObject, frontRange, objectClick, outOfBox, shiftTabOut, splitLine, staticLines, tabIntoObject, tabStays, wikilinkAt, aixExcerpt, aixSection, atListContentStart, enterOnObjectLine, entryStop, nestKey, nestPath, nestVerdict, nextStop, onEdgeRow } from "./logic";
import { aloneOnLine, elbowGeometry, elbowMark, titledEmbedAt, titledBefore, toggleEmphasis, markerRevealed, listContinue, linkRevealed, foldMention, nearestMention, remapOpen, unfoldMention, basename, dateMention, matchFolded, matchWords, mentionOpen, pillDay, wikilinks, sameButBlankLines, displayName, formatDate, linkFieldFor, splitNote, withBody, wordsChanged, writingEnd } from "./logic";
import { hostFile } from "./host";

export const refreshPortals = StateEffect.define<null>();
// a pill's object, opened under its line (and folded away again)
export const unfold = StateEffect.define<string>();
export const fold = StateEffect.define<string>();
// in the daily note (1.9.5): one mention of it, by where its pill starts; folded by a place on its line, so the same
// object written twice opens and closes each time on its own
export const unfoldAt = StateEffect.define<number>();
export const foldAt = StateEffect.define<{ path: string; pos: number }>();
// where the words of a list item that became an object start (px from the line's left), measured on screen
const leftOf = new Map<string, number>();
const remote = Annotation.define<boolean>();

const EMBED_LINE = /^([ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+)?)!\[\[([^\]|#^]+)(?:\|[^\]]*)?\]\][ \t]*$/;
const LINK = /(!?)\[\[([^\]|#^]+)(?:\|([^\]]*))?\]\]/g;

// One object in the note: a pill (a link to an object, inside the text) or a portal (an embedded object, a line).
// `closed`: an embedded object folded to a pill in this note (the embed stays in the text)
// `titled`: a line that became an object: its words are the object's title and stay in the line; the embed at its end
// (`words ![[object]]`) is drawn as a small type tag, and the object's body opens under the line
// `nth`: which mention of this object in the note it is (0 the first), for the closed memory (1.9.5)
export interface ObjectRange { from: number; to: number; path: string; typeId: string; portal: boolean; text: string; closed?: boolean; titled?: boolean; nth?: number }

// A line that became an object: its words, then the embed of the object at its end.
export const TITLED_LINE = /^([ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?)(.*\S)[ \t]+(!\[\[([^\]|#^]+)(?:\|[^\]]*)?\]\])[ \t]*$/;

// ---- a pill's open body hangs from the pill (1.18.0, 5 Dec, with a sketch) ----
// A pill in a sentence opened with ⌘.: its body under the line is indented behind the faint type-coloured rule.
// 2.3.1 (Tom's correction to 2.3.0's curved elbow): that rule is one straight 1 px line, its x the centre of the
// glyph (--iio-elbow-x), its top just under it (--iio-elbow-rise), down the box; no curve. Where the glyph sits is
// measured on screen, at every draw and resize (one rect per open box), so the line follows it when the line wraps;
// nothing is added to the line itself, so its words never move.
export const pillElbows = ViewPlugin.fromClass(
	class {
		constructor(readonly view: EditorView) {
			this.schedule();
		}
		update(u: ViewUpdate) {
			if (u.docChanged || u.viewportChanged || u.geometryChanged || u.selectionSet || u.transactions.some((t) => t.effects.length)) this.schedule();
		}
		schedule() {
			this.view.requestMeasure({
				read: (v) => {
					const out: { wrap: HTMLElement; x: number; rise: number }[] = [];
					for (const slot of Array.from(v.contentDOM.querySelectorAll<HTMLElement>(':scope > .iio-portal-slot[data-unfolded="1"]'))) {
						// 2.3.0 (4.1, one look): every open object, a line that became one too, hangs from its glyph the
						// same way a task does (2.3.1: a straight line under the glyph, never a curve)
						const wrap = slot.querySelector<HTMLElement>(":scope > .iio-portal");
						const line = slot.previousElementSibling as HTMLElement | null;
						if (!wrap || !line || !line.matches(".cm-line")) continue;
						const path = wrap.dataset.path || "";
						// a line that became an object: its glyph in the line's front column (7.2)
						const front = wrap.matches(".is-titled") ? line.querySelector<HTMLElement>(".iio-front") : null;
						const pills = front ? [front] : Array.from(line.querySelectorAll<HTMLElement>(".iio-pill.is-open"));
						const pill = pills.find((x) => x.dataset.path === path && (!wrap.dataset.key || x.dataset.key === wrap.dataset.key)) ?? pills.find((x) => x.dataset.path === path) ?? pills[0];
						if (!pill) continue;
						// the mark that shows: a task row's circle hides the icon (display: none, a 0×0 box), so the first
						// child alone measured the line from the page's corner, a rule up through the words above (1.21.0)
						// after 2.3.0: by kind, the circle first (elbowMark), never in the order they stand: a titled task's
						// fold is a disclosure control in the gutter before its circle, left of the circle's centre
						const mark = elbowMark((sel) => pill.querySelector<HTMLElement>(sel), (x) => x.getBoundingClientRect().width) ?? pill;
						const m = mark.getBoundingClientRect();
						if (!m.width && !m.height) continue;
						const w = wrap.getBoundingClientRect();
						const geo = elbowGeometry({ left: m.left, width: m.width, bottom: m.bottom }, { left: w.left, top: w.top });
						out.push({ wrap, x: geo.x, rise: geo.rise });
					}
					return out;
				},
				write: (rows) => {
					for (const r of rows) {
						if (r.x < 0) {
							r.wrap.style.removeProperty("--iio-elbow-x");
							r.wrap.style.removeProperty("--iio-elbow-rise");
							r.wrap.addClass("is-hung");
							continue;
						}
						r.wrap.removeClass("is-hung");
						r.wrap.style.setProperty("--iio-elbow-x", `${r.x}px`);
						r.wrap.style.setProperty("--iio-elbow-rise", `${r.rise}px`);
					}
				},
			});
		}
	},
);

// ---- the objects of a daily note, drawn as pills and open objects (Live Preview only) ----

export function objectsExtension(plugin: InlineObjects): Extension {
	// `ctx` is a state with Obsidian's fields (Live Preview, the file); `doc` the text to read
	// 1.21.0 (review: "find must not resolve every link on each keystroke"): what a line holds is kept by the note and the
	// line's text, so a keystroke resolves only the line it changed; the rest is read from the cache. The cache is
	// emptied when the vault's links or the editor change (refreshPortals, a reconfigure), so a renamed or new note
	// is found again.
	interface Part { kind: "titled" | "embed" | "link"; rel: number; len: number; path: string; typeId: string; text: string }
	const lineCache = new Map<string, Part[]>();
	// a line is kept only when every link on it was read for sure: a note whose metadata Obsidian has not read yet (just
	// made, renamed or being written) has no type for a moment, and keeping that line as "no object" drew Obsidian's
	// own embed card in its place until the line changed (1.21.3, flow qualification F01-DOM)
	let unsure = false;
	const typed = (f: TFile | null): string | null => {
		if (!f) return null;
		// 2.2.0 (5.1): a note a conversion is writing this very moment is that object from the first frame (never the raw
		// `![[…]]` for a moment); once Obsidian has read it, its own type counts, and its "changed" reads every line again
		const t = plugin.store.typeOf(f) ?? plugin.pendingType(f);
		if (!t && f.extension === "md" && !plugin.app.metadataCache.getFileCache(f)) unsure = true;
		return t;
	};
	// a task's note (ICOR Planner's), typed or not yet
	const typedOrTask = (f: TFile | null): string | null => (f ? typed(f) ?? (f.path.startsWith("07 Planner/") ? "planner-item" : null) : null);
	const scanLine = (text: string, from: string): Part[] => {
		const parts: Part[] = [];
		const tl = TITLED_LINE.exec(text);
		if (tl && !tl[2]!.includes("![[")) {
			const f = plugin.store.resolve(tl[4]!.trim(), from);
			// 2.2.0: a task hangs from a line with links the way every object does (`words ![[task|title]]`)
			const t = typedOrTask(f);
			if (f && t && f.path !== from) parts.push({ kind: "titled", rel: text.lastIndexOf(tl[3]!), len: tl[3]!.length, path: f.path, typeId: t, text: tl[3]! });
		}
		// 2.0.1: the same line with words written on after its embed ("Steve Huynh ![[Steve Huynh]] posted…") is still
		// titled: the embed right after its object's title is its glyph, never a second name or Obsidian's embed card
		if (!parts.length && text.includes("![[")) {
			const EM = /!\[\[([^\]|#^]+)(?:\|([^\]]*))?\]\]/g;
			let e: RegExpExecArray | null;
			while ((e = EM.exec(text))) {
				const f = plugin.store.resolve(e[1]!.trim(), from);
				const t = typed(f);
				if (!f || !t || f.path === from) continue;
				if (!titledBefore(text, e.index, e[2] || titleOf(plugin, f, ""))) continue;
				parts.push({ kind: "titled", rel: e.index, len: e[0].length, path: f.path, typeId: t, text: e[0] });
			}
		}
		const em = EMBED_LINE.exec(text);
		if (em) {
			const f = plugin.store.resolve(em[2]!.trim(), from);
			const t = typed(f);
			if (f && t && f.path !== from) parts.push({ kind: "embed", rel: em[1]!.length, len: text.length - em[1]!.length, path: f.path, typeId: t, text: text.slice(em[1]!.length).trim() });
			return parts;
		}
		LINK.lastIndex = 0;
		let m: RegExpExecArray | null;
		while ((m = LINK.exec(text))) {
			if (m[1]) continue;
			const f = plugin.store.resolve(m[2]!.trim(), from);
			const t = typedOrTask(f);
			if (!f || !t) continue;
			// a pill for an object made from this note, or one standing alone on its line; other links stay links
			if (!plugin.madeFrom(f, from) && !aloneOnLine(text, m.index, m.index + m[0].length)) continue;
			parts.push({ kind: "link", rel: m.index, len: m[0].length, path: f.path, typeId: t, text: m[0] });
		}
		return parts;
	};
	const find = (ctx: EditorState, doc: Text, fresh = false): ObjectRange[] => {
		if (!ctx.field(editorLivePreviewField, false)) return [];
		const from = hostFile(ctx)?.path;
		if (!from || !plugin.inScope(from)) return [];
		if (fresh || lineCache.size > 4000) lineCache.clear();
		const out: ObjectRange[] = [];
		// the same object written twice is two mentions, each closed on its own: counted per object, in order
		const seen = new Map<string, number>();
		const nthOf = (path: string) => {
			const n = seen.get(path) ?? 0;
			seen.set(path, n + 1);
			return n;
		};
		for (let n = 1; n <= doc.lines; n++) {
			const line = doc.line(n);
			if (!line.text.includes("[[")) continue;
			const key = from + "\u0000" + line.text;
			let parts = lineCache.get(key);
			if (!parts) {
				unsure = false;
				parts = scanLine(line.text, from);
				if (!unsure) lineCache.set(key, parts);
			}
			for (const pt of parts) {
				const at = line.from + pt.rel;
				if (pt.kind === "titled") {
					const nth = nthOf(pt.path);
					out.push({ from: at, to: at + pt.len, path: pt.path, typeId: pt.typeId, portal: false, text: pt.text, titled: true, closed: plugin.isClosed(from, pt.path, nth), nth });
				} else if (pt.kind === "embed") {
					const nth = nthOf(pt.path);
					// closed: the embed (after its list marker) drawn as a tag in its line, so the cursor can sit right after it
					if (plugin.isClosed(from, pt.path, nth)) out.push({ from: at, to: line.to, path: pt.path, typeId: pt.typeId, portal: false, text: pt.text, closed: true, nth });
					else out.push({ from: line.from, to: line.to, path: pt.path, typeId: pt.typeId, portal: true, text: line.text, nth });
				} else out.push({ from: at, to: at + pt.len, path: pt.path, typeId: pt.typeId, portal: false, text: pt.text });
			}
		}
		return out;
	};

	const baseOf = (s: EditorState) => plugin.baseDateFor(hostFile(s)?.path || "");
	const build = (doc: Text, selection: EditorSelection, objs: ObjectRange[], open: readonly number[], base = ""): DecorationSet => {
		const sel = selection.main;
		const decos: { from: number; to: number; d: Decoration }[] = [];
		const opened = new Set<string>();
		for (const o of objs) {
			const selected = sel.from === o.from && sel.to === o.to;
			if (o.titled) {
				// the line stays the title (the person's words, editable as any line); the embed is a small type tag at
				// its end; open, the line and the object's body below it read as one light box
				const ln = doc.lineAt(o.from);
				const open = !o.closed;
				// the embed (and the space before it) disappears from view: the line reads as the person's words only;
				// the fold arrow (left) and the type (right end of the row) are drawn beside the line, not in it
				const sp = o.from > ln.from && /[ \t]/.test(doc.sliceString(o.from - 1, o.from)) ? 1 : 0;
				decos.push({ from: o.from - sp, to: o.to, d: Decoration.replace({}) });
				// 2.3.0 (7.1, 7.2): the type's glyph in one front column at the line's start, inside the text column: in place
				// of a list marker (and a task's checkbox), or right after the indent; the words start one column later.
				// 2.2.0 (decision 1): a task made from a line with links is one task row: its glyph is its circle (a click ticks
				// it in ICOR Planner), its day at the row's end, the same fold as a task's pill row. One circle only: the
				// glyph's, in the front column (no second circle widget at the words' start).
				const task = o.typeId === "planner-item" ? { done: taskDone(plugin, o.path), day: taskDay(plugin, o.path, base), late: taskLate(plugin, o.path) } : null;
				const fr = frontRange(ln.text);
				const tag = new TagWidget(plugin, o.path, o.typeId, open, selected, task);
				if (fr.to > fr.from) decos.push({ from: ln.from + fr.from, to: ln.from + fr.to, d: Decoration.replace({ widget: tag }) });
				else decos.push({ from: ln.from + fr.from, to: ln.from + fr.from, d: Decoration.widget({ widget: tag, side: -1 }) });
				if (task?.day) decos.push({ from: ln.to, to: ln.to, d: Decoration.widget({ widget: new TaskDayWidget(task.day, task.late), side: 1 }) });
				const rowCls = task ? " iio-taskrow iio-titled-task" + (task.done ? " is-done" : "") : "";
				decos.push({ from: ln.from, to: ln.from, d: Decoration.line({ attributes: { class: "iio-titled iio-front-line" + rowCls + (open ? " is-open" : ""), style: `--iio-type: ${plugin.store.color(o.typeId)}; --iio-glyph: ${plugin.store.glyph(o.typeId)}; --iio-left: ${leftOf.get(o.path) || 0}px`, "data-path": o.path } }) });
				if (open) decos.push({ from: ln.to, to: ln.to, d: Decoration.widget({ widget: new PortalWidget(plugin, o.path, o.typeId, false, true, "", true, true, lineIndent(ln.text)), block: true, side: 1 }) });
				continue;
			}
			if (o.portal) {
				const shown = /\|([^\]]*)\]\][ \t]*$/.exec(o.text)?.[1] || "";
				decos.push({ from: o.from, to: o.to, d: Decoration.replace({ widget: new PortalWidget(plugin, o.path, o.typeId, selected, false, shown), block: true }) });
			} else {
				const alias = /\|([^\]]*)\]\]$/.exec(o.text)?.[1];
				const ln = doc.lineAt(o.from);
				const caretHere = sel.empty && sel.head >= ln.from && sel.head <= ln.to;
				const taskRow = o.typeId === "planner-item" && aloneOnLine(ln.text, o.from - ln.from, o.to - ln.from);
				const pill = new PillWidget(plugin, o.path, o.typeId, alias || "", selected, open.includes(o.from), !!o.closed).withDay(base).nearCaret(!!o.closed && caretHere).asRow(taskRow);
				// a task alone on its line is a task row: a round checkbox before it, its day at the row's right end
				if (taskRow) {
					decos.push({ from: ln.from, to: ln.from, d: Decoration.line({ class: "iio-taskrow" }) });
					// 2.3.0 (7.2): its circle is its glyph in the front column, in place of a bullet or a checkbox
					const fr = frontRange(ln.text);
					if (fr.to > fr.from && !o.closed) decos.push({ from: ln.from + fr.from, to: ln.from + fr.to, d: Decoration.replace({}) });
				}
				// 2.3.0 (7.2): any other object alone on its line is an object line too: its glyph in the front column
				else if (aloneOnLine(ln.text, o.from - ln.from, o.to - ln.from)) decos.push({ from: ln.from, to: ln.from, d: Decoration.line({ class: "iio-objrow" }) });
				if (o.closed && !(sel.head >= ln.from && sel.head <= ln.to)) {
					// a closed object, the cursor elsewhere: its line is one row with just the tag (Obsidian's own
					// embed never draws there)
					decos.push({ from: ln.from, to: ln.to, d: Decoration.replace({ widget: new ClosedRow(pill, ln.text), block: true }) });
				} else {
					// a pill; or a closed object with the cursor on its line: the tag in the line, the cursor right after it
					decos.push({ from: o.from, to: o.to, d: Decoration.replace({ widget: pill }) });
					if (o.closed) decos.push({ from: ln.from, to: ln.from, d: Decoration.line({ class: "iio-closed-line", attributes: { "data-path": o.path } }) });
				}
				// each open mention its own body under its own line (one per object and line)
				const key = `${ln.number}:${o.path}`;
				if (open.includes(o.from) && !opened.has(key)) {
					opened.add(key);
					const end = ln.to;
					// right under its own tag alone on the line above: the tag is its name; under a sentence it shows it
					const bare = true; // the tag above is its name: no head repeating it (F2 shows the name to rename it)
					decos.push({ from: end, to: end, d: Decoration.widget({ widget: new PortalWidget(plugin, o.path, o.typeId, false, true, alias || "", bare), block: true, side: 1 }) });
				}
			}
		}
		return Decoration.set(decos.map((x) => x.d.range(x.from, x.to)), true);
	};

	// one field holds the objects, what is unfolded and the decorations (a field may not read another's new value)
	// `open`: the pills opened under their line, each by where it starts in the note (1.9.5: never by its path, so the
	// same object written twice opens and closes each time on its own); moved along with every edit
	interface Drawn { objs: ObjectRange[]; open: number[]; decos: DecorationSet }
	const field = StateField.define<Drawn>({
		create: (s) => {
			const objs = find(s, s.doc);
			return { objs, open: [], decos: build(s.doc, s.selection, objs, [], baseOf(s)) };
		},
		// never tr.state here: the new state is still being made
		update(v, tr) {
			let open = v.open;
			// the effects speak of the note as it was (its places and its objects)
			const before = tr.startState.doc;
			const lineBefore = (pos: number) => before.lineAt(Math.max(0, Math.min(pos, before.length)));
			const byPath: string[] = [];
			for (const e of tr.effects) {
				if (e.is(unfoldAt)) open = unfoldMention(open, e.value);
				else if (e.is(foldAt)) open = foldMention(open, v.objs, e.value.pos, e.value.path, lineBefore);
				else if (e.is(fold)) open = open.filter((k) => v.objs.find((o) => o.from === k)?.path !== e.value);
				else if (e.is(unfold)) byPath.push(e.value);
			}
			const fresh = tr.reconfigured || tr.effects.some((e) => e.is(refreshPortals));
			const changed = tr.docChanged || fresh;
			const objs = changed ? find(tr.startState, tr.newDoc, fresh) : v.objs;
			// an open pill moves with the text (renamed, it stays open: it starts where it started)
			if (changed) open = remapOpen(open, objs, (p, assoc) => tr.changes.mapPos(p, assoc));
			// only a path (right after converting): the mention of it closest to the cursor
			for (const path of byPath) {
				const o = nearestMention(objs.filter((x) => !x.portal && !x.titled), path, tr.newSelection.main.head);
				if (o) open = unfoldMention(open, o.from);
			}
			if (changed) return { objs, open, decos: build(tr.newDoc, tr.newSelection, objs, open, baseOf(tr.startState)) };
			if (tr.selection || open !== v.open) return { objs: v.objs, open, decos: build(tr.newDoc, tr.newSelection, v.objs, open, baseOf(tr.startState)) };
			return v;
		},
		provide: (f) => [
			EditorView.decorations.from(f, (d) => d.decos),
			EditorView.atomicRanges.of((v) => v.state.field(f).decos),
		],
	});
	const objects = {
		field,
		read: (s: EditorState) => s.field(field, false)?.objs || [],
		isOpen: (s: EditorState, o: { from: number }) => !!s.field(field, false)?.open.includes(o.from),
	};
	// Live Preview turned on or off: draw again
	const lpWatch = ViewPlugin.fromClass(
		class {
			update(u: ViewUpdate) {
				if (u.startState.field(editorLivePreviewField, false) !== u.state.field(editorLivePreviewField, false))
					window.setTimeout(() => u.view.dispatch({ effects: refreshPortals.of(null) }), 0);
			}
		},
	);
	// A line that became an object inside a list: its box starts where the item's words start (the bullet or number
	// stays outside it, to the left), for the title row and the body alike, at any depth
	const align = ViewPlugin.fromClass(
		class {
			constructor(readonly view: EditorView) {
				this.schedule();
			}
			update(u: ViewUpdate) {
				if (u.docChanged || u.viewportChanged || u.geometryChanged || u.transactions.some((t) => t.effects.length)) this.schedule();
			}
			schedule() {
				this.view.requestMeasure({
					read: (v) => {
						const out: { line: HTMLElement; slot: HTMLElement | null; x: number }[] = [];
						for (const o of plugin.objectsField ? plugin.objectsField.read(v.state) : []) {
							if (!o.titled) continue;
							const ln = v.state.doc.lineAt(o.from);
							const marker = /^[ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?/.exec(ln.text)?.[0].length || 0;
							let dom: HTMLElement | null = null;
							try {
								const at = v.domAtPos(ln.from);
								dom = ((at.node.nodeType === 1 ? at.node : at.node.parentElement) as HTMLElement | null)?.closest(".cm-line") as HTMLElement | null;
							} catch {
								dom = null;
							}
							// 2.3.0 (7.2): the box hangs from the glyph in the line's front column, wherever the line starts
							const front = dom?.querySelector<HTMLElement>(":scope .iio-front");
							if (dom && front) {
								const next = dom.nextElementSibling as HTMLElement | null;
								const x = Math.max(0, Math.round(front.getBoundingClientRect().left - dom.getBoundingClientRect().left));
								out.push({ line: dom, slot: next && next.matches(".iio-portal-slot") ? next : null, x });
								continue;
							}
							const c = v.coordsAtPos(ln.from + marker, 1);
							if (!dom || !c) continue;
							// the box's inner padding (a transparent left border on the open title line, 1.11.1) is inside the
							// box, not before it
							const inset = parseFloat(getComputedStyle(dom).borderLeftWidth) || 0;
							const x = Math.max(0, c.left - dom.getBoundingClientRect().left - inset);
							const next = dom.nextElementSibling as HTMLElement | null;
							out.push({ line: dom, slot: next && next.matches(".iio-portal-slot") ? next : null, x: marker ? x : 0 });
						}
						return out;
					},
					write: (rows) => {
						let changed = false;
						for (const r of rows) {
							r.slot?.style.setProperty("--iio-left", `${r.x}px`);
							const path = r.line.dataset.path || "";
							if (path && leftOf.get(path) !== r.x) {
								leftOf.set(path, r.x);
								changed = true;
							}
						}
						// the title row's box is drawn from the line's own attributes: redraw once with the measured edge
						if (changed) window.setTimeout(() => this.view.dispatch({ effects: refreshPortals.of(null) }), 0);
					},
				});
			}
		},
	);
	// no key of the note is captured next to an object: ⌘↵, ⌘↑/⌘↓ and every folding key stay Obsidian's and ICOR
	// Outliner's (an object opens and closes with ⌘., or ↵ on its closed line)
	// Obsidian draws its own preview of an embed right under its line (file name, headings) whenever the cursor is
	// next to it. Under a closed or open object that preview never shows: the object is already drawn.
	const noPreview = ViewPlugin.fromClass(
		class {
			obs: MutationObserver;
			constructor(readonly view: EditorView) {
				this.obs = new MutationObserver(() => this.hide());
				this.obs.observe(view.contentDOM, { childList: true });
				this.hide();
			}
			hide() {
				const from = hostFile(this.view.state)?.path || "";
				for (const el of Array.from(this.view.contentDOM.querySelectorAll<HTMLElement>(":scope > .iio-closed-line, :scope > .iio-closed-row, :scope > .iio-titled, :scope > .iio-portal-slot"))) {
					const next = el.nextElementSibling as HTMLElement | null;
					if (!next || !next.matches(".internal-embed")) continue;
					const src = (next.getAttribute("src") || "").split("#")[0] ?? "";
					next.toggleClass("iio-no-preview", plugin.store.resolve(src, from)?.path === el.dataset.path);
				}
			}
			destroy() {
				this.obs.disconnect();
			}
		},
	);
	plugin.objectsField = objects;
	pluginRef = plugin;
	// keys pressed while a new object is opening are held for it (see InlineObjects.entering)
	const holding = (view: EditorView) => !!plugin.entering && plugin.entering.view === view && Date.now() < plugin.entering.until;
	// typing at the end of a line that became an object goes on the title's words, before its tag
	const titledInput = EditorView.inputHandler.of((view, from, to, text) => {
		// the caret waits on the drawn line past the box: typing goes there (the landing filter), never onto the title
		if (from !== to || holding(view) || view.state.field(landingField, false)) return false;
		const t = titledAt(plugin.objectsField ? plugin.objectsField.read(view.state) : [], view.state.doc, from);
		if (!t) return false;
		view.dispatch({ changes: { from: t.end, insert: text }, selection: { anchor: t.end + text.length }, userEvent: "input.type" });
		return true;
	});
	const hold = EditorView.inputHandler.of((view, _from, _to, text) => {
		if (!holding(view)) return false;
		// the ↵ that chose the type is never also a line in the new object
		if (/^\r?\n?$/.test(text) && Date.now() - (plugin.entering!.since || 0) < 300) return true;
		plugin.entering!.buffer += text;
		return true;
	});
	// the same for the ↵ that chose the type, arriving again as a typed line break
	const holdBreak = EditorView.domEventHandlers({
		beforeinput: (e, view) => {
			if (!holding(view) || !/^insert(LineBreak|Paragraph)$/.test(e.inputType) || Date.now() - (plugin.entering!.since || 0) >= 300) return false;
			e.preventDefault();
			return true;
		},
	});
	const holdKeys = keymap.of([
		{ key: "Enter", run: (v) => (holding(v) ? (Date.now() - (plugin.entering!.since || 0) >= 300 && (plugin.entering!.buffer += "\n"), true) : false) },
		{ key: "Backspace", run: (v) => (holding(v) ? ((plugin.entering!.buffer = plugin.entering!.buffer.slice(0, -1)), true) : false) },
	]);
	// a line that became an object whose note is gone (deleted, renamed away by another app): its embed reads as a
	// quiet "not found" tag, never Obsidian's empty embed card with the raw file name; raw where the cursor is (1.21.0)
	const missingCache = new Map<string, { rel: number; len: number; link: string } | null>();
	const missingDecos = (s: EditorState, doc: Text, selection: EditorSelection, fresh = false): DecorationSet => {
		if (!s.field(editorLivePreviewField, false)) return Decoration.none;
		const from = hostFile(s)?.path;
		if (!from || !plugin.inScope(from)) return Decoration.none;
		const head = selection.main.head;
		const out: { from: number; to: number; d: Decoration }[] = [];
		if (fresh || missingCache.size > 4000) missingCache.clear();
		for (let n = 1; n <= doc.lines; n++) {
			const line = doc.line(n);
			if (!line.text.includes("![[") || (head >= line.from && head <= line.to)) continue;
			// what a line says is kept by its text, as find keeps it: a keystroke looks up only the line it changed
			const key = from + "\u0000" + line.text;
			let hit = missingCache.get(key);
			if (hit === undefined) {
				const tl = TITLED_LINE.exec(line.text);
				hit = !tl || tl[2]!.includes("![[") || plugin.store.resolve(tl[4]!.trim(), from) || !plugin.wasMade(tl[4]!.trim()) ? null : { rel: line.text.lastIndexOf(tl[3]!), len: tl[3]!.length, link: tl[4]!.trim() };
				missingCache.set(key, hit);
			}
			if (!hit) continue;
			out.push({ from: line.from + hit.rel, to: line.from + hit.rel + hit.len, d: Decoration.replace({ widget: new MissingTag(hit.link) }) });
		}
		return Decoration.set(out.map((x) => x.d.range(x.from, x.to)), true);
	};
	const missing = StateField.define<DecorationSet>({
		create: (s) => missingDecos(s, s.doc, s.selection),
		// never tr.state here: the new state is still being made
		update: (v, tr) => {
			const moved = !!tr.selection && tr.startState.doc.lineAt(tr.startState.selection.main.head).number !== tr.newDoc.lineAt(tr.newSelection.main.head).number;
			const fresh = tr.reconfigured || tr.effects.some((e) => e.is(refreshPortals));
			return tr.docChanged || moved || fresh ? missingDecos(tr.startState, tr.newDoc, tr.newSelection, fresh) : v;
		},
		provide: (f) => EditorView.decorations.from(f),
	});
	// 1.21.1: a line that became an object says on itself what CSS used to ask with :has() (a style pass over the whole
	// note on every keystroke): its box is the one being edited (iio-box-active), Obsidian folded its indented lines
	// (iio-folded)
	const titleState = ViewPlugin.fromClass(
		class {
			decorations: DecorationSet;
			constructor(view: EditorView) {
				this.decorations = this.make(view);
			}
			update(u: ViewUpdate) {
				if (u.docChanged || u.viewportChanged || u.transactions.some((t) => t.effects.length || t.reconfigured)) this.decorations = this.make(u.view);
			}
			make(view: EditorView): DecorationSet {
				const objs = plugin.objectsField ? plugin.objectsField.read(view.state) : [];
				if (!objs.length) return Decoration.none;
				const doc = view.state.doc;
				const folded = foldedRanges(view.state);
				const active = activeBoxes.get(view)?.at();
				const out: { at: number; d: Decoration }[] = [];
				for (const o of objs) {
					if (!o.titled) continue;
					const ln = doc.lineAt(o.from);
					const cls: string[] = [];
					if (active !== undefined && active >= ln.from && active <= ln.to + 1) cls.push("iio-box-active");
					let isFolded = false;
					folded.between(ln.to, ln.to, (from) => {
						if (from === ln.to) isFolded = true;
					});
					if (isFolded) cls.push("iio-folded");
					if (cls.length) out.push({ at: ln.from, d: Decoration.line({ class: cls.join(" ") }) });
				}
				return Decoration.set(out.map((x) => x.d.range(x.at)), true);
			}
		},
		{ decorations: (v) => v.decorations },
	);
	// 2.3.0 (7.3, decision 2): a plain click on a [[mention]] of a typed note in the daily note opens a peek over the
	// note, as a click on a pill does; the caret stays where it was. ⌘-click (a new tab), a link to a heading or a block,
	// and a link to a note that is no object keep Obsidian's own click. Caught before Obsidian's editor sees the press.
	const mentionPeek = ViewPlugin.fromClass(
		class {
			private armed: HTMLElement | null = null;
			constructor(readonly view: EditorView) {
				view.dom.addEventListener("mousedown", this.down, true);
				view.dom.addEventListener("mouseup", this.stop, true);
				view.dom.addEventListener("click", this.click, true);
			}
			// the link under a plain press, when it is a mention of an object; else null (Obsidian's own click)
			private target(e: MouseEvent): { el: HTMLElement; path: string } | null {
				if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return null;
				const el = (e.target as HTMLElement | null)?.closest?.<HTMLElement>(".cm-hmd-internal-link");
				if (!el || el.closest(".iio-pill, .iio-portal-slot")) return null;
				const s = this.view.state;
				const from = hostFile(s)?.path;
				if (!from || !s.field(editorLivePreviewField, false) || !plugin.inScope(from)) return null;
				let pos: number;
				try {
					pos = this.view.posAtDOM(el, 0);
				} catch {
					return null;
				}
				const line = s.doc.lineAt(pos);
				const link = wikilinkAt(line.text, pos - line.from);
				if (!link) return null;
				const f = plugin.store.resolve(link.target, from);
				if (!f || f.path === from || !(plugin.store.typeOf(f) || f.path.startsWith("07 Planner/"))) return null;
				return { el, path: f.path };
			}
			private down = (e: MouseEvent) => {
				const t = this.target(e);
				this.armed = t ? t.el : null;
				if (!t) return;
				// the caret stays where it was: the press never reaches the editor
				e.preventDefault();
				e.stopPropagation();
			};
			private stop = (e: MouseEvent) => {
				if (!this.armed) return;
				e.preventDefault();
				e.stopPropagation();
			};
			private click = (e: MouseEvent) => {
				const was = this.armed;
				this.armed = null;
				if (!was) return;
				e.preventDefault();
				e.stopPropagation();
				const t = this.target(e);
				if (t) plugin.peek(this.view, t.path, t.el);
			};
			destroy() {
				this.view.dom.removeEventListener("mousedown", this.down, true);
				this.view.dom.removeEventListener("mouseup", this.stop, true);
				this.view.dom.removeEventListener("click", this.click, true);
			}
		},
	);
	return [landingKeys(), Prec.highest(field), Prec.highest(missing), titleState, lpWatch, noPreview, align, pillElbows, mentionPeek, Prec.highest(hold), Prec.high(titledInput), Prec.highest(holdBreak), Prec.highest(holdKeys), Prec.highest(keymap.of(outerKeys(plugin))), boxFocusField];
}

// A line that became an object, with the cursor after its title's words (on or after the tag): where the words end.
function titledAt(objs: ObjectRange[], doc: Text, pos: number): { o: ObjectRange; end: number } | null {
	const line = doc.lineAt(pos);
	const o = objs.find((x) => x.titled && x.from >= line.from && x.to <= line.to);
	if (!o) return null;
	// the one space before the tag separates it; spaces the person types at the end of the title are the title's
	const end = o.from > line.from && /[ \t]/.test(doc.sliceString(o.from - 1, o.from)) ? o.from - 1 : o.from;
	return pos > end ? { o, end } : null;
}

// The object the cursor is on: selected, or right next to it (a portal: on the line just below or above it).
// `strict`: only a pill touching the cursor or the embed right above.
export function objectAt(plugin: InlineObjects, view: EditorView, strict = false): ObjectRange | null {
	const objs = plugin.objectsField ? plugin.objectsField.read(view.state) : [];
	const sel = view.state.selection.main;
	for (const o of objs) if (sel.from === o.from && sel.to === o.to) return o;
	if (!sel.empty) return null;
	const doc = view.state.doc;
	const line = doc.lineAt(sel.head);
	const touching = objs.find((o) => !o.portal && (sel.head === o.to || (!o.closed && sel.head === o.from)));
	if (touching) return touching;
	if (!strict) {
		const onLine = objs.filter((o) => !o.portal && o.from >= line.from && o.to <= line.to);
		if (onLine.length === 1) return onLine[0] ?? null;
		if (onLine.length > 1) return null;
	}
	for (const o of objs) if (o.closed && (sel.head === o.to + 1 || justBelow(doc, o, sel.head))) return o;
	if (!objs.some((o) => !o.portal && !o.closed && o.from >= line.from && o.to <= line.to)) {
		for (const o of objs) if (o.portal && justBelow(doc, o, sel.head)) return o;
	}
	return null;
}

// Where an element drawn in the note sits (a pill, a fold arrow, an open body under a line): undefined once it is gone.
function posOf(view: EditorView, el: HTMLElement): number | undefined {
	try {
		return view.posAtDOM(el);
	} catch {
		return undefined;
	}
}

// The cursor at the start of the line under a portal (before or right after its list marker).
function justBelow(doc: Text, o: ObjectRange, head: number): boolean {
	const line = doc.lineAt(o.from);
	if (line.number >= doc.lines) return false;
	const next = doc.line(line.number + 1);
	const marker = /^[ \t]*(?:[-*+]|\d+[.)])?[ \t]?/.exec(next.text)?.[0].length || 0;
	return head >= next.from && head <= next.from + marker;
}

function outerKeys(plugin: InlineObjects): KeyBinding[] {
	// The open object hanging under line `n` (its line became the object, or a pill on it is open): null when none.
	const openOn = (view: EditorView, objs: ObjectRange[], n: number): ObjectRange | null => {
		if (n < 1 || n > view.state.doc.lines) return null;
		const ln = view.state.doc.line(n);
		return objs.find((o) => !o.portal && o.from >= ln.from && o.to <= ln.to && (o.titled ? !o.closed : plugin.objectsField!.isOpen(view.state, o))) ?? null;
	};
	// An embedded object that is the whole of line `n` (its box is the line): its box, or null.
	const embedOn = (view: EditorView, n: number): PortalEditor | null => {
		if (n < 1 || n > view.state.doc.lines) return null;
		const portal = plugin.portalAtLine(view, n);
		return portal && !portal.unfolded ? portal : null;
	};
	// 2.1.0 (daily page objects, round 1): one path for ↑ and ↓ (nextStop). ↓ from an object's line goes into its open
	// box when the caret is on the line's last row on screen, whether or not the note has a line below it; ↑ from the
	// line under a box goes into the box's last line. A folded object is a line like any other. Arrows never unfold.
	const step = (dir: 1 | -1) => (view: EditorView): boolean => {
		if (pickerOpen(view)) return false; // an open list owns the arrows
		const sel = view.state.selection.main;
		if (!sel.empty) return false;
		const doc = view.state.doc;
		const line = doc.lineAt(sel.head);
		const objs = plugin.objectsField ? plugin.objectsField.read(view.state) : [];
		// the caret waits on the line drawn past the note's last line (or before its first): it is below (above) the
		// object of that line, so ↑ (↓) goes into that object's box; the other way there is nothing more
		const landing = view.state.field(landingField, false);
		if (landing) {
			if (landing.before === dir < 0) return true;
			const n = doc.lineAt(landing.pos).number;
			const o = landing.before ? null : openOn(view, objs, n);
			const box = o ? null : embedOn(view, n);
			if (o) plugin.enterPortal(view, o.path, "end", 0, undefined, o.from);
			else if (box) box.focusAt(landing.before ? "top" : "end");
			else view.dispatch({ effects: setLanding.of(null) });
			return true;
		}
		const here = view.coordsAtPos(sel.head, dir > 0 ? -1 : 1);
		const end = view.coordsAtPos(dir > 0 ? line.to : line.from, dir > 0 ? -1 : 1);
		const edge = onEdgeRow(here ? here.top : null, end ? end.top : null);
		const below = dir > 0 ? openOn(view, objs, line.number) : null;
		const embedBelow = dir > 0 && !below ? embedOn(view, line.number + 1) : null;
		const above = dir < 0 ? openOn(view, objs, line.number - 1) : null;
		const embedAbove = dir < 0 && !above ? embedOn(view, line.number - 1) : null;
		const stop = nextStop({ at: "line", edge, open: !!(below || embedBelow), boxAbove: !!(above || embedAbove) }, dir);
		if (stop.to === "box-below") {
			if (below) plugin.enterPortal(view, below.path, "top", 0, undefined, below.from);
			else embedBelow!.focusAt("top");
			return true;
		}
		if (stop.to === "box-above") {
			if (above) plugin.enterPortal(view, above.path, "end", 0, undefined, above.from);
			else embedAbove!.focusAt("end");
			return true;
		}
		return false;
	};
	// Backspace once selects the object before the cursor, twice deletes it
	const backspace = (view: EditorView): boolean => {
		if (pickerOpen(view)) return false;
		const objs = plugin.objectsField ? plugin.objectsField.read(view.state) : [];
		const sel = view.state.selection.main;
		const doc = view.state.doc;
		// after a title's tag: Backspace edits the title (the tag stays)
		const t = sel.empty ? titledAt(objs, doc, sel.head) : null;
		if (t && t.end > doc.lineAt(t.o.from).from) {
			view.dispatch({ changes: { from: t.end - 1, to: t.end }, selection: { anchor: t.end - 1 }, userEvent: "delete.backward" });
			return true;
		}
		for (const o of objs) {
			if (sel.from === o.from && sel.to === o.to) {
				const file = hostFile(view.state);
				if (o.portal) {
					// an open object: its words are never lost (asked first when it was written in)
					view.dispatch({ selection: { anchor: doc.lineAt(o.from).from } });
					if (file) void plugin.converter.removeEmbed(view, file.path, o.path, o.from);
					return true;
				}
				view.dispatch({ changes: { from: o.from, to: o.to }, selection: { anchor: o.from }, effects: foldAt.of({ path: o.path, pos: o.from }), userEvent: "delete.object" });
				if (file) void plugin.converter.removed(file.path, o.path, o.text);
				return true;
			}
		}
		if (!sel.empty) return false;
		// 2.1.0: at the start of a list item's words the bullet goes first (the bullet editor's own Backspace: ICOR
		// Outliner's or Obsidian's), never the object above selected; on the bare line that is left, it does
		const here = doc.lineAt(sel.head);
		if (atListContentStart(here.text, sel.head - here.from)) return false;
		for (const o of objs) {
			if (o.portal ? justBelow(doc, o, sel.head) : sel.head === o.to || (!!o.closed && justBelow(doc, o, sel.head))) {
				view.dispatch({ selection: { anchor: o.from, head: o.to } });
				return true;
			}
		}
		return false;
	};
	// ↵ on a pill (the pill selected) opens it here. 2.1.0: ↵ at the end of an object's line: open, into its first body
	// line; folded, a new line below the object as anywhere in a list (the list editor's own ↵: ICOR Outliner's or
	// Obsidian's, the marker carried on), with the caret first put past the hidden embed of a line that became an
	// object, so the embed stays on its own line (↵ at the end of the words used to carry the embed down with it)
	const enter = (view: EditorView): boolean => {
		if (pickerOpen(view)) return false;
		const objs = plugin.objectsField ? plugin.objectsField.read(view.state) : [];
		const sel = view.state.selection.main;
		const o = objs.find((x) => !x.portal && sel.from === x.from && sel.to === x.to && !sel.empty);
		if (o) {
			if (o.closed) plugin.openClosed(view, o);
			else plugin.openPill(view, o, "writing");
			return true;
		}
		if (!sel.empty) return false;
		const doc = view.state.doc;
		const line = doc.lineAt(sel.head);
		const onLine = objs.filter((x) => !x.portal && x.from >= line.from && x.to <= line.to);
		const t = onLine.find((x) => x.titled && !doc.sliceString(x.to, line.to).trim());
		const wordsEnd = t ? (t.from > line.from && /[ \t]/.test(doc.sliceString(t.from - 1, t.from)) ? t.from - 1 : t.from) : -1;
		const open = openOn(view, objs, line.number);
		const act = enterOnObjectLine({ head: sel.head, lineTo: line.to, wordsEnd, objects: onLine.length, open: !!open });
		if (act === "body" && open) {
			plugin.enterPortal(view, open.path, "start", 0, undefined, open.from);
			return true;
		}
		if (act === "past-embed") view.dispatch({ selection: { anchor: line.to } });
		return false;
	};
	// 2.2.0 (6.4): the object on line `n` whose box a line below it can go into: a line that became an object, an
	// embedded object, a folded one, or a task alone on its line. Null when the line holds none.
	const objectLine = (view: EditorView, objs: ObjectRange[], n: number): ObjectRange | null => {
		if (n < 1 || n > view.state.doc.lines) return null;
		const ln = view.state.doc.line(n);
		return objs.find((o) => o.from >= ln.from && o.to <= ln.to && (!!o.titled || o.portal || !!o.closed || (o.typeId === "planner-item" && aloneOnLine(ln.text, o.from - ln.from, o.to - ln.from)))) ?? null;
	};
	// 2.2.0 (6.4): Tab anywhere on a line right under an object's line, at that line's indent: the line (with its own
	// indented lines) goes into the object, at the end of its words; the box opens with the caret on it there (⌘Z takes
	// it back, ⇧Tab at the start of the line in the box moves it out again). Anywhere else Tab stays the list editor's
	// (ICOR Outliner's or Obsidian's): `- a` then Tab on `- b` under it indents as before when `- a` is no object.
	const tab = (view: EditorView): boolean => {
		if (pickerOpen(view) || inCanvas(view.state)) return false;
		const sel = view.state.selection.main;
		if (!sel.empty || !hostFile(view.state)) return false;
		const doc = view.state.doc;
		const objs = plugin.objectsField ? plugin.objectsField.read(view.state) : [];
		// the caret waits on the line drawn past the note's last line, under an object: an empty line under it, so the
		// box opens on a fresh line (never Obsidian's Tab, which would indent the object's own line)
		const landing = view.state.field(landingField, false);
		if (landing) {
			if (landing.before) return false;
			const below = objectLine(view, objs, doc.lineAt(landing.pos).number);
			if (!below) return false;
			view.dispatch({ effects: setLanding.of(null) });
			plugin.mover.open(view, below);
			return true;
		}
		const line = doc.lineAt(sel.head);
		const o = objectLine(view, objs, line.number - 1);
		if (!o) return false;
		const plan = tabIntoObject(doc.toString().split("\n"), line.number - 1, true, sel.head - line.from);
		if (!plan) return false;
		void plugin.mover.into(view, o, plan);
		return true;
	};
	return [
		{ key: "ArrowDown", run: step(1) },
		{ key: "ArrowUp", run: step(-1) },
		{ key: "Backspace", run: backspace },
		{ key: "Enter", run: enter },
		{ key: "Tab", run: tab },
	];
}

export function icon(plugin: InlineObjects, typeId: string, parent: HTMLElement, file?: TFile | null): void {
	const el = parent.createSpan({ cls: "iio-icon" });
	el.style.setProperty("--iio-type", plugin.store.color(typeId));
	el.style.setProperty("--iio-glyph", plugin.store.glyph(typeId));
	el.setAttribute("aria-label", typeId === "planner-item" ? "Task" : plugin.store.label(typeId));
	// 1.22.0: a person's or a company's picture (its `image`) in the icon's place, when it has one
	if (avatarInto(el, plugin.objects.store, file, typeId, 16)) return;
	const name = plugin.store.schema.types[typeId]?.icon || (typeId === "planner-item" ? "square-check" : "circle");
	setIcon(el, name);
	el.setAttribute("aria-label", typeId === "planner-item" ? "Task" : plugin.store.label(typeId));
}

// The fold toggle of an object's title row is the object's type icon in the type's glyph colour (1.18.0, 5 Dec:
// "replace the dropdown icon with the object icon"): no chevron. Folded, the icon dims (CSS on .is-closed), and
// aria-expanded says it. The same in editing and reading view.
export function foldGlyph(plugin: InlineObjects, typeId: string, el: HTMLElement, open: boolean, name: string, file?: TFile | null): void {
	el.empty();
	el.addClass("iio-row__fold--glyph");
	el.toggleClass("is-closed", !open);
	el.style.setProperty("--iio-type", plugin.store.color(typeId));
	el.style.setProperty("--iio-glyph", plugin.store.glyph(typeId));
	// 1.22.0: a person's or a company's picture as its fold toggle, when it has one
	if (typeId === "planner-item") setIcon(el, open ? "chevron-down" : "chevron-right");
	else if (!avatarInto(el, plugin.objects.store, file, typeId, 16)) setIcon(el, plugin.store.schema.types[typeId]?.icon || (typeId === "planner-item" ? "square-check" : "circle"));
	el.setAttrs({ "aria-expanded": String(open), "aria-label": `${open ? "Close" : "Open"} ${name}` });
}

// A task's circle (1.18.0): open, a ring in the task's type colour; done, the kit's done glyph (the green ring with a
// drawn tick), never a filled dot.
export function taskCircle(box: HTMLElement, done: boolean): void {
	box.empty();
	box.toggleClass("is-done", done);
	if (done) statusGlyph(box, "done", { title: "Done" });
}

// A line's words without link marks: "Lunch with [[Amy Tran]]" -> "Lunch with Amy Tran".
export function plainWords(line: string): string {
	return line.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2").replace(/\[\[([^\]]+)\]\]/g, "$1").replace(/(^|\s)@(?=\S)/g, "$1").trim();
}

// A title, with the people and objects that were links in the words it was made from drawn as small chips (a task
// made from "Ask [[Bill Ostrowski]] about the van" keeps Bill as a chip inside its tag).
export function drawTitle(plugin: InlineObjects, el: HTMLElement, path: string, text: string): void {
	const d = plugin.converter.drafting;
	const c = d && d.notePath === path ? d : [...plugin.converter.conversions].reverse().find((x) => x.notePath === path && x.original);
	const links = c ? wikilinks(c.original).filter((l) => l.shown && text.includes(l.shown)) : [];
	if (!links.length) return void el.setText(text);
	let rest = text;
	for (const l of links) {
		const at = rest.indexOf(l.shown);
		if (at === -1) continue;
		if (at) el.appendText(rest.slice(0, at));
		const f = plugin.store.resolve(l.target, c!.sourcePath);
		const t = f ? plugin.store.typeOf(f) : null;
		const chip = el.createSpan({ cls: "iio-inchip" });
		if (t) icon(plugin, t, chip, f);
		chip.appendText(l.shown);
		rest = rest.slice(at + l.shown.length);
	}
	if (rest) el.appendText(rest);
}

// A task's day at the end of its row (1.11.0): the calendar and the day as a word ("Today", "Tomorrow", "Fri 11 Dec");
// on a pill in a sentence, the word alone.
// 1.17.0 (ICOR-75): a day that has passed while the task is open reads in the warning colour ("Yesterday"); 1.18.0:
// the danger red (var(--ik-danger, var(--text-error))), with the word.
function taskDayEl(parent: HTMLElement, day: string, row: boolean, late = false): HTMLElement {
	const el = parent.createSpan({ cls: "iio-pill__day" + (late ? " is-late" : "") });
	if (row) setIcon(el.createSpan({ cls: "iio-pill__dayicon", attr: { "aria-hidden": "true" } }), "calendar");
	el.appendText(day);
	return el;
}

// Is a task done (ticked here or in ICOR Planner)?
export function taskDone(plugin: InlineObjects, path: string): boolean {
	const f = plugin.app.vault.getAbstractFileByPath(path);
	const fm = f instanceof TFile ? plugin.app.metadataCache.getFileCache(f)?.frontmatter : null;
	return !!fm && (fm.done_local === true || fm.status === "done");
}

// Is a task's planned day past while it is still open (1.17.0)?
export function taskLate(plugin: InlineObjects, path: string): boolean {
	if (!path.startsWith("07 Planner/")) return false;
	const f = plugin.app.vault.getAbstractFileByPath(path);
	const fm = f instanceof TFile ? plugin.app.metadataCache.getFileCache(f)?.frontmatter : null;
	return isLate(fm?.planned_day ? String(fm.planned_day).slice(0, 10) : "", taskDone(plugin, path));
}

// The same object shown twice on a page: hovering one washes both (1.17.0, ICOR-75, the twin of the link look). Only
// in the same pane; a wash left behind by a pill CodeMirror drew again under the pointer goes on the next hover.
export function twinHover(el: HTMLElement, path: string): void {
	el.dataset.path = path;
	const scope = (): ParentNode => el.closest(".workspace-leaf-content") ?? el.doc;
	el.addEventListener("mouseenter", () => {
		const root = scope();
		root.querySelectorAll(".iio-pill.is-twin").forEach((x) => x.removeClass("is-twin"));
		root.querySelectorAll<HTMLElement>(`.iio-pill[data-path="${CSS.escape(path)}"]`).forEach((x) => { if (x !== el) x.addClass("is-twin"); });
	});
	el.addEventListener("mouseleave", () => scope().querySelectorAll(".iio-pill.is-twin").forEach((x) => x.removeClass("is-twin")));
}

// A task's day for its tag ("Fri"), from the Planner's note; "" when it has none.
export function taskDay(plugin: InlineObjects, path: string, base: string): string {
	if (!path.startsWith("07 Planner/")) return "";
	const f = plugin.app.vault.getAbstractFileByPath(path);
	const fm = f instanceof TFile ? plugin.app.metadataCache.getFileCache(f)?.frontmatter : null;
	return pillDay(fm?.planned_day ? String(fm.planned_day) : "", base || today());
}

export function titleOf(plugin: InlineObjects, f: TFile, alias: string): string {
	if (alias) return alias;
	const fm = plugin.app.metadataCache.getFileCache(f)?.frontmatter;
	if (fm && typeof fm.title === "string" && fm.title) return fm.title;
	const m = /^\d{4}-\d{2}-\d{2}_(.*)$/.exec(f.basename);
	if (m) return m[1]!.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase());
	return displayName(f.basename);
}

// How far in a line's words start, in em (tabs and list markers), for what is drawn under it.
function lineIndent(text: string): number {
	const m = /^([ \t]*)((?:[-*+]|\d+[.)])[ \t]+)?/.exec(text)!;
	const tabs = m[1]!.replace(/ {4}/g, "\t").length;
	return tabs * 1.6 + (m[2] ? 1.4 : 0);
}

// A fold arrow that has the focus (it is never in the Tab order: Tab stays Obsidian's) opens or closes with Enter or
// Space, as a button does. Only these two keys, only while the arrow itself has the focus.
function foldKeys(fold: HTMLElement, toggle: () => void): void {
	fold.addEventListener("keydown", (e) => {
		if (e.key !== "Enter" && e.key !== " ") return;
		e.preventDefault();
		e.stopPropagation();
		toggle();
	});
}

// The glyph of a line that became an object (2.3.0, 7.1 / 7.2: one front column): the type's icon in a fixed-width
// column at the line's start, inside the text column, never in the gutter and never after the words; a task's is its
// circle (checkable). The glyph folds and unfolds the object (⌘-click opens its note in a new tab); a right-click offers
// what can be done with it. The type word that stood at the row's right end is gone: the glyph says the type, and its
// tooltip (aria-label) names it (INKLINERL: one fact in one place).
class TagWidget extends WidgetType {
	// `task` (2.2.0): a task made from a line with links: its glyph is its circle, ticked or not (its day is drawn at the
	// row's end by TaskDayWidget)
	constructor(private plugin: InlineObjects, readonly path: string, private typeId: string, private open: boolean, private selected: boolean, private task: { done: boolean; day: string; late: boolean } | null = null) {
		super();
	}
	override eq(o: TagWidget): boolean {
		const a = this.task;
		const b = o.task;
		return o.path === this.path && o.typeId === this.typeId && o.open === this.open && o.selected === this.selected && (a === b || (!!a && !!b && a.done === b.done && a.day === b.day && a.late === b.late));
	}
	override ignoreEvent(): boolean {
		return true;
	}
	toDOM(view: EditorView): HTMLElement {
		const p = this.plugin;
		const holder = createSpan();
		holder.className = "iio-row iio-front" + (this.open ? " is-open" : " is-closed") + (this.selected ? " is-selected" : "");
		holder.dataset.path = this.path;
		holder.style.setProperty("--iio-type", p.store.color(this.typeId));
		holder.style.setProperty("--iio-glyph", p.store.glyph(this.typeId));
		const label = p.store.label(this.typeId) || (this.typeId === "planner-item" ? "Task" : "");
		const own = p.app.vault.getAbstractFileByPath(this.path);
		const file = own instanceof TFile ? own : null;
		// this line's mention (the same object may be written on another line too)
		const toggle = () => {
			const pos = posOf(view, holder);
			if (this.open) return p.closePortal(view, this.path, pos);
			const o = p.mentionAt(view, this.path, pos);
			if (o) p.openClosed(view, o);
		};
		const press = (el: HTMLElement, act: () => void) =>
			el.addEventListener("mousedown", (e) => {
				if (e.button !== 0) return;
				e.preventDefault();
				e.stopPropagation();
				if (e.metaKey || e.ctrlKey) return void p.app.workspace.openLinkText(this.path, "", "tab");
				act();
			});
		// the fold toggle: the type's icon; a task's sits in the gutter as a disclosure control (its circle is its glyph)
		const fold = holder.createSpan({ cls: "iio-row__fold" + (this.typeId === "planner-item" ? " iio-row__fold--task" : ""), attr: { role: "button", tabindex: "-1" } });
		foldGlyph(p, this.typeId, fold, this.open, label, file);
		press(fold, toggle);
		foldKeys(fold, toggle);
		if (this.typeId === "planner-item") {
			// a task line's glyph is its circle (2.3.0), the one circle of a titled task (2.2.0): a click ticks it (done in
			// ICOR Planner)
			const done = this.task ? this.task.done : taskDone(p, this.path);
			holder.toggleClass("is-done", done);
			const box = holder.createSpan({ cls: "iio-check-round", attr: { role: "checkbox", "aria-checked": String(done), "aria-label": done ? `${label}: done` : `${label}: mark done` } });
			taskCircle(box, done);
			press(box, () => tickTask(p, this.path, done));
		}
		holder.addEventListener("contextmenu", (e) => {
			e.preventDefault();
			e.stopPropagation();
			p.objectMenu(e, view, this.path, this.open, posOf(view, holder));
		});
		return holder;
	}
}

// What a task's circle says when ICOR Planner is off (it ticks the task in the Planner).
const PLANNER_OFF = "ICOR Planner is not on.";

// A task's circle ticked done (or open again) in ICOR Planner (2.2.0): the one handler of every task circle drawn in a
// note's editor, a titled task line's glyph (TagWidget) and a task's pill row alike.
function tickTask(p: InlineObjects, path: string, done: boolean): void {
	const api = plannerApi(p.app);
	if (!api?.setTask) return void new Notice(PLANNER_OFF);
	void api.setTask(path, { done: !done }).then(() => window.setTimeout(() => p.refresh(), 300));
}

// A titled task line's day at the row's end (2.2.0), as a task's pill row has it: its own small widget at the line's end,
// so it stands on the row's right edge (the glyph's front column holds it in place otherwise).
class TaskDayWidget extends WidgetType {
	constructor(private day: string, private late: boolean) {
		super();
	}
	override eq(o: TaskDayWidget): boolean {
		return o.day === this.day && o.late === this.late;
	}
	toDOM(): HTMLElement {
		const holder = createSpan({ cls: "iio-taskday" });
		taskDayEl(holder, this.day, true, this.late);
		return holder;
	}
}

class PillWidget extends WidgetType {
	constructor(private plugin: InlineObjects, readonly path: string, private typeId: string, private alias: string, private selected: boolean, private open: boolean, private closed = false) {
		super();
	}
	private day = "";
	private near = false; // a closed object with the cursor on its line: a soft focus ring (↵ opens it)
	withDay(base: string): this {
		this.day = taskDay(this.plugin, this.path, base);
		return this;
	}
	nearCaret(on: boolean): this {
		this.near = on;
		return this;
	}
	private row = false;
	private done = false;
	asRow(on: boolean): this {
		this.row = on;
		this.done = on && taskDone(this.plugin, this.path);
		return this;
	}
	override eq(o: PillWidget): boolean {
		return o.path === this.path && o.typeId === this.typeId && o.alias === this.alias && o.selected === this.selected && o.open === this.open && o.closed === this.closed && o.day === this.day && o.near === this.near && o.row === this.row && o.done === this.done;
	}
	override ignoreEvent(): boolean {
		return true;
	}
	toDOM(view: EditorView): HTMLElement {
		const p = this.plugin;
		const el = createSpan();
		el.className = "iio-pill" + (this.selected ? " is-selected" : "") + (this.open ? " is-open" : "") + (this.closed ? " is-closed" : "") + (this.near ? " has-caret" : "");
		if (this.closed) {
			// a folded object: a chevron says it opens
			const chev = el.createSpan({ cls: "iio-pill__chev" });
			setIcon(chev, "chevron-right");
		}
		el.style.setProperty("--iio-type", p.store.color(this.typeId));
		el.style.setProperty("--iio-glyph", p.store.glyph(this.typeId));
		el.dataset.path = this.path; // its open body finds it to draw the elbow from it (1.18.0)
		const f = p.app.vault.getAbstractFileByPath(this.path);
		icon(p, this.typeId, el, f instanceof TFile ? f : null);
		const titleEl = el.createSpan({ cls: "iio-pill__title" });
		if (this.row) {
			// the same fold arrow as every object's title row, at its left
			const fold = el.createSpan({ cls: "iio-row__fold iio-row__fold--task", attr: { role: "button", tabindex: "-1" } });
			foldGlyph(p, this.typeId, fold, this.open, "Task");
			// this pill's mention, not the first of the same object in the note
			const toggle = () => {
				const pos = posOf(view, el);
				if (pos === undefined) return;
				if (this.open) view.dispatch({ effects: foldAt.of({ path: this.path, pos }) });
				else {
					const o = p.mentionAt(view, this.path, pos);
					if (o && !o.portal) p.openPill(view, o, "writing");
				}
			};
			fold.addEventListener("mousedown", (e) => {
				e.preventDefault();
				e.stopPropagation();
				toggle();
			});
			foldKeys(fold, toggle);
		}
		if (this.row && f instanceof TFile) {
			// ticked: done in ICOR Planner (and struck through here)
			const fm = p.app.metadataCache.getFileCache(f)?.frontmatter;
			const done = !!fm && (fm.done_local === true || fm.status === "done");
			el.toggleClass("is-done", done);
			const box = el.createSpan({ cls: "iio-check-round", attr: { role: "checkbox", "aria-checked": String(done), "aria-label": done ? "Done" : "Mark done" } });
			taskCircle(box, done);
			box.addEventListener("mousedown", (e) => {
				e.preventDefault();
				e.stopPropagation();
				tickTask(p, this.path, done);
			});
			el.insertBefore(box, el.firstChild);
		}
		drawTitle(p, titleEl, this.path, f instanceof TFile ? titleOf(p, f, this.alias) : this.path);
		if (this.day) taskDayEl(el, this.day, this.row, taskLate(p, this.path)); // a task's day, small
		if (!this.row) twinHover(el, this.path);

		el.addEventListener("contextmenu", (e) => {
			e.preventDefault();
			e.stopPropagation();
			p.objectMenu(e, view, this.path, false, posOf(view, el));
		});
		// after a rename the pill keeps the person's words, and offers the new title once
		const offer = p.titleOffers.get(this.path);
		if (offer && this.alias && this.alias !== offer.now) {
			const use = el.createSpan({ cls: "iio-pill__offer", text: `use “${offer.now}”`, attr: { "aria-label": "Use the new title" } });
			use.addEventListener("mousedown", (e) => {
				e.preventDefault();
				e.stopPropagation();
				p.useNewTitle(view, this.path);
			});
		}
		// 2.3.0 (7.3, decision 2): a click on an object inside a sentence opens a peek over the note; its glyph (and ⌘.)
		// unfolds it under the line; an object line (a task row, an object alone on its line) opens under the line as
		// before; ⌘-click opens it as its own tab
		el.addEventListener("mousedown", (e) => {
			if (e.button !== 0) return;
			e.preventDefault();
			const t = e.target as HTMLElement;
			const act = objectClick({
				mod: e.metaKey || e.ctrlKey,
				closed: this.closed,
				glyph: !!t.closest(".iio-icon, .iio-row__fold"),
				// a titled task line (2.2.0) is a task row whose words are a sentence: an object in them peeks
				line: this.row || !!el.closest(".iio-objrow, .iio-taskrow:not(.iio-titled-task), .iio-closed-row"),
			});
			if (act === "tab") return void p.app.workspace.openLinkText(this.path, "", true);
			if (act === "peek") return void p.peek(view, this.path, el);
			if (this.closed) {
				const o = p.mentionAt(view, this.path, posOf(view, el));
				return void (o && p.openClosed(view, o));
			}
			if (act === "toggle" && this.open) {
				const pos = posOf(view, el);
				if (pos !== undefined) view.dispatch({ effects: foldAt.of({ path: this.path, pos }) });
				return;
			}
			try {
				const pos = view.posAtDOM(el);
				const o = (p.objectsField ? p.objectsField.read(view.state) : []).find((x) => x.from === pos && x.path === this.path);
				if (o) p.openPill(view, o, "writing");
			} catch {
				// gone from the note
			}
		});
		return el;
	}
}

// A closed object: its line drawn as a row holding just the pill (indented like the line).
class ClosedRow extends WidgetType {
	constructor(private pill: PillWidget, private lineText: string) {
		super();
	}
	override eq(o: ClosedRow): boolean {
		return o.lineText === this.lineText && this.pill.eq(o.pill);
	}
	override ignoreEvent(): boolean {
		return true;
	}
	toDOM(view: EditorView): HTMLElement {
		const row = createDiv();
		row.className = "iio-closed-row";
		row.dataset.path = this.pill.path;
		const indent = /^[ \t]*/.exec(this.lineText)?.[0].replace(/\t/g, "    ").length || 0;
		row.style.paddingLeft = `${indent * 0.55}em`;
		row.appendChild(this.pill.toDOM(view));
		return row;
	}
}


class PortalWidget extends WidgetType {
	// `shown`: the title its link gives it (`![[2026-12-19_spring-workshop|Spring workshop with Carlos]]`)
	// `bare`: opened right under its own tag, alone on the line above (the tag shows its name)
	// `titled`: the body of a line that became an object (the line above is its title): stays open until closed
	// `key`: inside a body, which mention of the object this is (nestKey), so ⌘. folds this one (1.21.0)
	constructor(private plugin: InlineObjects, readonly path: string, private typeId: string, private selected: boolean, readonly unfolded: boolean, private shown = "", readonly bare = false, readonly titled = false, private indent = 0, readonly key = "") {
		super();
	}
	override eq(o: PortalWidget): boolean {
		return o.path === this.path && o.typeId === this.typeId && o.selected === this.selected && o.unfolded === this.unfolded && o.shown === this.shown && o.bare === this.bare && o.titled === this.titled && o.indent === this.indent && o.key === this.key;
	}
	override updateDOM(dom: HTMLElement): boolean {
		if ((dom.dataset.unfolded === "1") !== this.unfolded || (dom.dataset.bare === "1") !== this.bare) return false;
		const wrap = dom.firstElementChild as HTMLElement | null;
		if (dom.dataset.path !== this.path || (dom.dataset.shown || "") !== this.shown) {
			// renamed (the same file under a new name, or a new title in its link): the open object stays as it is,
			// cursor and all; only its title changes
			const ed = this.plugin.portals.find((x) => x.wrap === wrap);
			if (!ed || ed.file.path !== this.path) return false;
			dom.dataset.path = this.path;
			dom.dataset.shown = this.shown;
			ed.key = this.key;
			if (wrap) {
				wrap.dataset.path = this.path;
				wrap.dataset.key = this.key;
			}
			ed.retitled(titleOf(this.plugin, ed.file, this.shown));
		}
		wrap?.toggleClass("is-selected", this.selected);
		return true;
	}
	override ignoreEvent(): boolean {
		return true;
	}
	override get estimatedHeight(): number {
		return 160;
	}
	toDOM(view: EditorView): HTMLElement {
		const p = this.plugin;
		// the slot gives the object its space in the note (the editor measures it); the object sits inside
		const slot = createDiv();
		slot.className = "iio-portal-slot";
		slot.dataset.path = this.path;
		slot.dataset.unfolded = this.unfolded ? "1" : "0";
		slot.dataset.bare = this.bare ? "1" : "0";
		slot.dataset.shown = this.shown;
		if (this.titled) slot.addClass("is-titled-slot"); // 1.21.1: instead of :has(> .iio-portal.is-titled)
		const wrap = slot.createDiv({ cls: "iio-portal" + (this.selected ? " is-selected" : "") + (this.unfolded ? " is-unfolded" : "") + (this.bare ? " is-bare" : "") + (this.titled ? " is-titled" : "") });
		// a line that became an object: its box starts where the line's words start, measured on screen (--iio-left, set
		// on the slot by the measuring plugin above), never by a padding of its own, so the title row and the body are one
		// box with one left edge (1.9.1; an inline padding here pushed the body right of the title row)
		if (this.titled) slot.style.setProperty("--iio-left", `${leftOf.get(this.path) || 0}px`);
		wrap.dataset.path = this.path;
		wrap.dataset.key = this.key;
		wrap.style.setProperty("--iio-type", p.store.color(this.typeId));
		wrap.style.setProperty("--iio-glyph", p.store.glyph(this.typeId)); // the rule beside the body (1.18.0)
		const file = p.app.vault.getAbstractFileByPath(this.path);
		// 1.21.0: never the same note open inside itself (A in B in A), and never deeper than MAX_NEST levels: a quiet
		// row says so, with a way to open the object in its own tab; no editor, so nothing can loop
		const verdict = nestVerdict(this.path, chainOf(view));
		if (verdict !== "ok") {
			wrap.addClass("iio-portal--stub");
			const row = wrap.createDiv({ cls: "iio-portal__stub" });
			row.createSpan({ cls: "iio-portal__stubtext", text: verdict === "cycle" ? "Already open above" : "Nested too deep to show here" });
			const open = row.createSpan({ cls: "iio-portal__stubopen", text: "Open", attr: { role: "link", tabindex: "0", "aria-label": `Open ${file instanceof TFile ? titleOf(p, file, this.shown) : this.path} in its own tab` } });
			const go = (e: Event) => {
				e.preventDefault();
				e.stopPropagation();
				void p.app.workspace.openLinkText(this.path, "", "tab");
			};
			open.addEventListener("mousedown", (e) => e.preventDefault());
			open.addEventListener("click", go);
			open.addEventListener("keydown", (e) => {
				if (e.key === "Enter") go(e);
			});
			return slot;
		}
		const head = wrap.createDiv({ cls: "iio-portal__head" });
		icon(p, this.typeId, head);
		// the title, once: here in the head (one line, "…" when long); click it (or F2) to rename. It comes from the
		// object's name (its link's title, its name field, its file name), never from its words
		const titleEl = head.createSpan({ cls: "iio-portal__title", attr: { tabindex: "-1" } });
		const date = file instanceof TFile ? /^(\d{4}-\d{2}-\d{2})_/.exec(file.basename)?.[1] : null;
		// a journal entry's identity is its date: its head shows the date (its words are all in its body, once);
		// a named object (a project, a meeting, a person…) shows its name
		const title = file instanceof TFile ? titleOf(p, file, this.shown) : this.path;
		const dateLabel = date ? dayLabel(date) : "";
		titleEl.setText(this.bare ? "" : title);
		void dateLabel;
		const dateEl: HTMLElement | null = null;
		// close: one clear control at the top right
		const close = head.createSpan({ cls: "iio-portal__close", attr: { "aria-label": "Close (⌘.)", role: "button" } });
		setIcon(close, "chevrons-down-up");
		close.addEventListener("mousedown", (e) => {
			e.preventDefault();
			e.stopPropagation();
		}, true);
		close.addEventListener("click", (e) => {
			e.stopPropagation();
			p.closePortal(view, p.portals.find((x) => x.wrap === wrap)?.file.path ?? this.path, posOf(view, wrap));
		}, true);
		if (Platform.isMobile) {
			// a phone has no keys to show: one Done to step out
			const done = head.createSpan({ cls: "iio-portal__done", text: "Done" });
			done.addEventListener("click", (e) => {
				e.stopPropagation();
				p.portals.find((x) => x.wrap === wrap)?.exit("down");
			}, true);
		}
		// right-click on the head: what can be done with the object (under its name now, after a rename)
		head.addEventListener("contextmenu", (e) => {
			e.preventDefault();
			p.objectMenu(e, view, p.portals.find((x) => x.wrap === wrap)?.file.path ?? this.path, true, posOf(view, wrap));
		});
		if (!(file instanceof TFile)) return slot;
		const props = hasProperties(p, this.typeId) ? wrap.createDiv({ cls: "iio-portal__props" }) : null;
		const body = wrap.createDiv({ cls: "iio-portal__body" });
		// 1.21.0 (review: "don't open a full editor for every embedded object at once"): the box's editor is made once
		// the box comes near the screen (or is opened, entered, or made right now); until then its words are a light
		// static copy, the same lines without an editor
		const mount = (): PortalEditor => {
			const had = p.portals.find((x) => x.wrap === wrap);
			if (had) return had;
			stopWatching(slot);
			lazyMounts.delete(wrap);
			wrap.removeClass("is-static");
			body.empty();
			const ed = new PortalEditor(p, file, body, view, wrap, this.typeId, this.unfolded, date ? title : "", this.bare, this.titled, this.key);
			if (props) ed.attachProps(props);
			ed.markProps();
			ed.attachTitle(titleEl, title, dateLabel, dateEl);
			// a quiet footer: the few keys that matter where you are (none on a phone)
			if (!Platform.isMobile) {
				const foot = wrap.createDiv({ cls: "iio-portal__hints" });
				const sets: [string, [string, string][]][] = [
					["in-words", [["Mod+.", "close"], ["Mod+Enter", "open"], ["esc", "back"]]],
					["in-props", [["↵", "edit"], ["esc", "back"]]],
					["in-title", [["↵", "save"], ["esc", "cancel"]]],
				];
				for (const [cls, hints] of sets) keyHints(foot, { hints, cls: `iio-portal__keyset is-${cls}` });
			}
			return ed;
		};
		// a click anywhere in the object puts the cursor in it (no navigation away)
		wrap.addEventListener("mousedown", (e) => {
			const t = e.target as HTMLElement;
			if (e.button !== 0) return;
			if (t.closest(".iio-portal__body .cm-content") || t.closest(".iio-props") || t.closest(".iio-portal__close") || t.closest(".iio-portal__title")) return;
			e.preventDefault();
			e.stopPropagation();
		}, true);
		// the cursor goes in once the press is over (the note's editor would take the focus back on release)
		wrap.addEventListener("click", (e) => {
			const t = e.target as HTMLElement;
			if (t.closest(".iio-portal__body .cm-content") || t.closest(".iio-props") || t.closest(".iio-portal__close")) return;
			e.stopPropagation();
			const ed = mount();
			if (t.closest(".iio-portal__title")) return void window.setTimeout(() => ed.editTitle(), 0);
			window.setTimeout(() => ed.focusAt("writing"), 0);
		}, true);
		wrap.toggleClass("no-props", !props);
		wrap.addClass("props-quiet");
		const now = (this.unfolded && !this.titled) || this.selected || p.entering?.path === this.path || p.wantsMount(this.path);
		if (now) mount();
		else {
			wrap.addClass("is-static");
			lazyMounts.set(wrap, mount);
			// watched once its copy is drawn: measured with its real height, never as an empty frame that fits on screen
			void drawStatic(p, file, this.typeId, body).then(() => {
				if (lazyMounts.has(wrap)) watchNear(slot, () => mount());
			});
		}
		return slot;
	}
	override destroy(dom: HTMLElement): void {
		stopWatching(dom);
		if (dom.firstElementChild) lazyMounts.delete(dom.firstElementChild as HTMLElement);
		this.plugin.portals.find((x) => x.wrap === dom.firstElementChild)?.destroy();
	}
}

export class PortalEditor {
	view: EditorView | null = null;
	readonly chain: string[]; // the note, then every object open around this one, then this one (1.21.0)
	private saved = "";
	private timer: number | null = null;
	private pendingFocus: "start" | "end" | "writing" | "newline" | null = null;
	private dead = false;

	props: PropsBlock | null = null;

	constructor(
		private plugin: InlineObjects,
		readonly file: TFile,
		private parent: HTMLElement,
		readonly outer: EditorView,
		readonly wrap: HTMLElement,
		readonly typeId: string,
		readonly unfolded: boolean,
		public title = "", // a journal entry's title: its first line is hidden while it says the same
		readonly bare = false, // right under its own tag: the head shows no name
		readonly titled = false, // the body of a line that became an object: stays open when the cursor leaves
		public key = "", // inside a body: which mention of the object this is (nestKey), what ⌘. folds (1.21.0)
	) {
		this.chain = [...chainOf(outer), file.path];
		// made here, not as a field: a field's initializer runs before the constructor's parameters are set (ES2022)
		this.scope = this.makeScope();
		plugin.portals.push(this);
		// focus anywhere in the object (its words or its properties): the focus look, its keys, and folding when it goes
		wrap.addEventListener("pointerdown", () => {
			this.pressing = true;
			// one set of listeners per press, all removed together by whichever ends it first: let go, cancelled (a touch
			// turned into a scroll), or the window lost the focus
			this.pressEnd?.abort();
			const end = (this.pressEnd = new AbortController());
			const done = () => {
				end.abort();
				this.pressing = false;
				// after CodeMirror has read the release (it places the cursor on mouseup, after this capture listener)
				window.setTimeout(() => {
					if (!this.active) return;
					this.wrap.addClass("is-entered");
					this.markInner();
				}, 0);
			};
			wrap.doc.addEventListener("pointerup", done, { capture: true, signal: end.signal });
			wrap.doc.addEventListener("pointercancel", done, { capture: true, signal: end.signal });
			wrap.win.addEventListener("blur", done, { signal: end.signal });
		}, true);
		wrap.addEventListener("focusin", (e) => {
			const t = e.target as HTMLElement;
			wrap.toggleClass("is-in-props", !!t.closest(".iio-props"));
			if (t.closest(".iio-props")) this.lastPos = null; // in the properties: no place in the words any more
			wrap.toggleClass("is-in-title", !!t.closest(".iio-portal__title"));
			this.focusChanged(true);
		});
		wrap.addEventListener("focusout", (e) => {
			const to = e.relatedTarget as Node | null;
			if (to && wrap.contains(to)) return;
			window.setTimeout(() => {
				if (wrap.contains(wrap.ownerDocument.activeElement)) return;
				this.focusChanged(false);
			}, 0);
		});
		void this.load();
	}

	// No words of the person's yet (the template's scaffold is no words): at rest the box shows no empty room under its
	// title, no rule beside nothing (1.21.0: "an empty tail with too much room")
	private markBlank(v: EditorView): void {
		const b = bounds(v.state);
		this.wrap.toggleClass("is-blank", !v.state.doc.sliceString(b.start, b.end).trim());
	}

	// The box's properties line, read once per change for the CSS (classes instead of :has(), which made each keystroke
	// in a note with many boxes cost a style pass over all of them, 1.21.0): no line at all, or one empty and folded.
	private propsWatch: MutationObserver | null = null;
	markProps(): void {
		const holder = this.wrap.querySelector<HTMLElement>(":scope > .iio-portal__props");
		const el = holder?.querySelector<HTMLElement>(".iio-props");
		this.wrap.toggleClass("no-props", !holder);
		this.wrap.toggleClass("props-quiet", !el || (el.hasClass("is-empty") && el.hasClass("is-folded")));
	}

	attachProps(el: HTMLElement): void {
		this.propsWatch = new MutationObserver(() => this.markProps());
		this.propsWatch.observe(el, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
		this.props = new PropsBlock(this.plugin, this.file, this.typeId, el, {
			toWords: () => this.focusAt("start"),
			toLine: () => this.exit("up"),
			leaveDown: () => this.exit("down"),
		}, this.plugin.baseDate(this.outer));
	}

	// The property rows the keys walk through (2.1.0): none when the object has no properties.
	rowCount(): number {
		return this.props ? this.props.fieldCount : 0;
	}

	// Take the caret to where the key path says (nextStop), from inside this box.
	go(stop: Stop): void {
		if (stop.to === "row") return void this.props?.focus(stop.row);
		if (stop.to === "body") return this.focusAt(stop.end ? "end" : "start");
		if (stop.to === "line") return this.exit("up");
		if (stop.to === "below") return this.exit("down");
	}

	// ---- the title: renamed in place (F2 or a click; 2.1.0: never by ↑, which goes to the object's line) ----
	private titleEl: HTMLElement | null = null;

	// The object was renamed while open: the head shows the new title (unless it is being typed), and a journal
	// entry's first line shows again once it no longer says the same.
	// The head: a named object's name; a journal entry's date until the person names it, then its name with the
	// date small after it. Under its own tag (a pill right above it) only the date or nothing: the tag shows the name.
	updateHead(): void {
		const el = this.titleEl;
		if (!el || el.querySelector("input")) return;
		el.setText(this.bare ? "" : this.name); // its title, once (the line above it, when it has one)
	}

	retitled(title: string): void {
		this.name = title;
		this.updateHead();
		if (this.title) {
			this.title = title;
			this.view?.dispatch({ effects: refreshPortals.of(null) });
		}
	}

	private name = ""; // the object's name, shown in the editor while renaming
	attachTitle(el: HTMLElement, name: string, _dateLabel: string, _dateEl: HTMLElement | null = null): void {
		this.name = name;
		this.titleEl = el;
	}

	// `origin`: where the person came from; esc (and ↵) go back there ("Add…" when they came up from the properties)
	editTitle(origin: "words" | "props" = "words"): void {
		// a line that became an object: its title is that line, edited right there
		if (this.titled) return void this.exit("up");
		const el = this.titleEl;
		if (!el || el.querySelector("input")) return;
		this.wrap.addClass("is-renaming"); // an object under its tag shows its name only while it is being renamed
		const before = this.name || el.textContent || ""; // the current name (a journal head shows its date)
		el.empty();
		const input = el.createEl("input", { cls: "iio-portal__titleinput", type: "text" });
		input.value = before;
		input.setAttribute("data-ink-plugin", "icor-inline-objects");
		let done = false;
		const pos = this.lastPos;
		const finish = async (save: boolean, then: "words" | "props" | "none") => {
			if (done) return;
			done = true;
			this.wrap.removeClass("is-renaming");
			if (origin === "props" && then === "words") then = "props";
			const now = input.value.trim();
			el.empty();
			if (save && now) this.name = now;
			el.setText(save && now ? now : before);
			this.updateHead();
			// back into the words exactly where the cursor was; coming from the properties or the title (no place in the
			// words): the end of the words, so typing never lands in front of the person's own sentence
			const back = () => {
				const v = this.view;
				if (!v || pos === null) this.focusAt("writing");
				else this.focusNow(Math.min(pos, v.state.doc.length));
			};
			if (then === "words") back();
			else if (then === "props") this.props && this.props.fieldCount ? this.props.focus("first") : this.focusAt("start");
			if (!(save && now && now !== before)) return;
			const outer = this.outer;
			const file = this.file;
			await this.plugin.converter.renameObject(file, this.typeId, before, now);
			// the object stays open under its new name; should it have been drawn again, the cursor goes back into it
			if (then === "words")
				for (const ms of [150, 600, 1500])
					window.setTimeout(() => {
						const doc = this.wrap.ownerDocument;
						const a = doc.activeElement;
						if (a && a !== doc.body && a.isConnected) return;
						const p = this.plugin.portals.find((x) => x.file === file && x.outer === outer);
						if (p && pos !== null && p.view) p.focusNow(Math.min(pos, p.view.state.doc.length));
						else p?.focusAt("writing");
					}, ms);
		};
		input.addEventListener("keydown", (e) => {
			if (e.metaKey || e.ctrlKey) return;
			if (e.key === "Enter") {
				e.preventDefault();
				void finish(true, "words");
			} else if (e.key === "ArrowDown") {
				e.preventDefault();
				void finish(true, "props");
			} else if (e.key === "Escape") {
				e.preventDefault();
				e.stopPropagation();
				void finish(false, "words");
			} else if (e.key === "ArrowUp") {
				// 2.1.0: ↑ never traps here: the name is kept and the caret goes up to the object's line
				e.preventDefault();
				void finish(true, "none");
				this.exit("up");
			}
			e.stopPropagation();
		});
		input.addEventListener("blur", () => void finish(true, "none"));
		input.focus();
		input.select();
	}

	private lastPos: number | null = null; // where the cursor last was in the words

	// Where this body sits in the note around it: a place on the line of its mention (1.9.5)
	at(): number | undefined {
		return posOf(this.outer, this.wrap);
	}

	// A pill's body folds away: in the daily note just this mention; inside another object by its name.
	foldMe(pos = this.at()): void {
		const nested = this.plugin.portals.some((p) => p.view === this.outer);
		this.outer.dispatch({ effects: !nested && pos !== undefined ? foldAt.of({ path: this.file.path, pos }) : fold.of(this.key || this.file.path) });
	}

	active = false;
	private pressing = false; // a mouse button went down in this box and is not up yet
	private pressEnd: AbortController | null = null;
	private focusChanged(has: boolean): void {
		if (has === this.active) return;
		this.active = has;
		this.wrap.toggleClass("is-active", has);
		// the properties line ("Add…") appears once the press that entered the box is over: appearing under a pressed
		// mouse it moved the words down while CodeMirror placed the cursor, so a click landed on the line above (1.21.0,
		// flow qualification F01-06)
		if (!has) this.wrap.removeClass("is-entered");
		else if (!this.pressing) this.wrap.addClass("is-entered");
		// the boxes around an edited box know it (has-inner-active): they show no invitation of their own. Under a pressed
		// mouse this waits for the release, as is-entered does: the outer box's "Add…" folding away moved the words
		// while CodeMirror placed the cursor
		if (!has || !this.pressing) this.markInner();
		// its title line in the note shows it is being edited (a box of a line that became an object, in a note's editor)
		if (this.titled && !this.outer.state.facet(nestChain).length) {
			if (has) activeBoxes.set(this.outer, this);
			else if (activeBoxes.get(this.outer) === this) activeBoxes.delete(this.outer);
			const outer = this.outer;
			window.setTimeout(() => outer.dispatch({ effects: activeBoxChanged.of(null) }), 0);
		}
		// while inside, the keys Obsidian would send to the daily note act on this object instead
		if (has) this.plugin.app.keymap.pushScope(this.scope);
		else {
			this.plugin.app.keymap.popScope(this.scope);
			void this.flush();
			// 2.1.0: leaving a box never folds it: only the person folds and opens (⌘., the glyph, the close button)
		}
		// one caret (2.1.0): the note around this box hides its own caret while the focus is in any of its boxes
		const outer = this.outer;
		window.setTimeout(() => syncBoxFocus(this.plugin, outer), 0);
	}

	markInner(): void {
		const all = this.plugin.portals;
		for (const p of all) p.wrap.toggleClass("has-inner-active", all.some((q) => q !== p && q.wrap.hasClass("is-active") && p.wrap.contains(q.wrap)));
	}

	private async load(): Promise<void> {
		const text = await this.plugin.app.vault.read(this.file);
		if (this.dead) return;
		this.saved = splitNote(text).body;
		this.view = new EditorView({
			state: EditorState.create({ doc: this.saved, extensions: this.extensions() }),
			parent: this.parent,
		});
		this.updateHead();
		this.markBlank(this.view);
		if (this.pendingFocus) {
			this.focusAt(this.pendingFocus);
			this.pendingFocus = null;
		}
	}

	private extensions(): Extension[] {
		// while the link list is open, the arrows and Escape are its own
		const exit = (dir: "down" | "up") => (v?: EditorView) => {
			if (v && pickerOpen(v)) return false;
			this.exit(dir);
			return true;
		};
		// the first and last lines that show (the template's empty headings are hidden)
		const edge = (v: EditorView, down: boolean) => {
			const s = v.state.selection.main;
			if (!s.empty) return false;
			const b = bounds(v.state);
			const doc = v.state.doc;
			const line = doc.lineAt(s.head);
			const limit = doc.lineAt(down ? b.end : b.start).number;
			if (down ? line.number < limit : line.number > limit) return false;
			// on the first (last) line: the edge when the cursor is on its first (last) row on screen
			const here = v.coordsAtPos(s.head);
			const end = v.coordsAtPos(down ? line.to : line.from);
			if (!here || !end) return true;
			return Math.abs(here.top - end.top) < 4;
		};
		const atLast = (v: EditorView) => edge(v, true);
		const atFirst = (v: EditorView) => edge(v, false);
		return [
			history(),
			nestChain.of(this.chain),
			boxFocusField,
			Prec.highest(
				keymap.of([
					// an open list (the `#` type menu, the `@` list) owns ↑ ↓ ↵ Esc before this box's own keys (1.18.0)
					{
						key: "ArrowDown",
						run: (v) => {
							if (pickerOpen(v) || !atLast(v)) return false;
							// the folded AI expansion under the words takes the focus first (1.19.0, ICOR-78)
							const row = v.dom.querySelector<HTMLElement>(".ik-aix--fold");
							if (row && v.posAtDOM(row) >= v.state.selection.main.head) {
								row.focus();
								return true;
							}
							return exit("down")(v);
						},
					},
					// ↵ next to a chip (a task, a person…) opens it under its line, right here
					{
						key: "Enter",
						run: (v) => {
							if (pickerOpen(v)) return false;
							if (Date.now() - this.picked < 250) return true; // the ↵ that picked a name, arriving twice
							// a list goes on, as in a note: the next item's marker; an empty item ends the list (1.18.0)
							const sel = v.state.selection.main;
							if (!sel.empty) return false;
							const line = v.state.doc.lineAt(sel.head);
							const cont = listContinue(line.text);
							if (!cont) return false;
							if ("clear" in cont) v.dispatch({ changes: { from: line.from, to: line.to }, selection: { anchor: line.from }, userEvent: "input" });
							else v.dispatch({ changes: { from: sel.head, insert: cont.insert }, selection: { anchor: sel.head + cont.insert.length }, userEvent: "input", scrollIntoView: true });
							return true;
						},
					},
					// ↑ on the first line goes to the last property row, or to the object's own line when it has none
					// (2.1.0: the same path as ↓, backwards; never a rename field inside the box)
					{
						key: "ArrowUp",
						run: (v) => {
							if (!atFirst(v) || pickerOpen(v)) return false;
							this.go(nextStop({ at: "body", edge: true, rows: this.rowCount() }, -1));
							return true;
						},
					},
					// 2.2.0 (6.4): Tab on an empty line with nothing written above it in the box (its first line) does nothing:
					// never an indented empty line with a guide that says nothing
					{
						key: "Tab",
						run: (v) => {
							if (pickerOpen(v)) return false;
							const sel = v.state.selection.main;
							if (!sel.empty) return false;
							const doc = v.state.doc;
							return tabStays(doc.toString().split("\n"), doc.lineAt(sel.head).number - 1, doc.lineAt(bounds(v.state).start).number - 1);
						},
					},
					// 2.2.0 (6.4): ⇧Tab at the start of a top-level line moves it (with its indented lines) out of the object, to
					// below the object's line in the note; elsewhere it outdents as before
					{ key: "Shift-Tab", run: (v) => (pickerOpen(v) ? false : this.moveOut(v)) },
					// esc: back to the note; under a pill in a sentence, right after the pill (where the cursor was)
					// 2.4.1: esc stops here, so a dialog around the note (ICOR Planner's task) stays open: the box's own link list
					// closes first; any other list open (Obsidian's, the type menu) keeps its own Escape
					{ key: "Escape", run: (v) => (completionStatus(v.state) === "active" ? (closeCompletion(v), true) : false), stopPropagation: true },
					{ key: "Escape", run: (v) => (pickerOpen(v) ? false : (this.exitBack(), true)), stopPropagation: true },
					// ⌘Z here: the typing first, then (nothing left to undo here) the conversion that made this object
					{ key: "Mod-z", run: () => (this.undoKey(), true) },
				]),
			),
			keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]), // Tab / ⇧Tab indent, as in Obsidian
			indentUnit.of("\t"), // one tab a level, as Obsidian writes lists (1.18.0)
			indentGuideExtension(), // plain indented lines: the same guides as lists (1.18.0)
			pillElbows, // a pill opened inside this body hangs its body from the pill too
			EditorView.lineWrapping,
			EditorView.inputHandler.of((v, from, to, text) => {
				const pending = this.plugin.entering;
				if (pending?.view === v && Date.now() < pending.until) {
					if (!/^\r?\n?$/.test(text) || Date.now() - (pending.since ?? 0) >= 300) pending.buffer += text;
					return true;
				}
				if (/^\r?\n$/.test(text) && Date.now() - this.picked < 250) return true;
				// a space typed right after the space that came with a picked name: one space, not two
				const auto = this.autoSpace;
				this.autoSpace = -1;
				if (text === " " && from === to && from === auto && v.state.doc.sliceString(from - 1, from) === " ") return true;
				return false;
			}),
			placeholder("Write…"),
			markdownLook,
			// `#type` inside the object: a new object made from this one (shown here as a pill)
			typeMenuExtension(this.plugin, (v) => ({ editor: new NestedEditor(v), file: this.file }), false),
			lookCtx.of({
				path: this.file.path,
				heads: () => this.plugin.store.heads(this.typeId),
				base: this.plugin.baseDate(this.outer),
				resolve: (link) => {
					const f = this.plugin.app.metadataCache.getFirstLinkpathDest(link, this.file.path);
					const t = f ? this.plugin.store.typeOf(f) ?? (f.path.startsWith("07 Planner/") ? "planner-item" : null) : null;
					return f && t ? { path: f.path, typeId: t, title: titleOf(this.plugin, f, "") } : null;
				},
			}),
			pictureSource.of((link) => {
				const f = this.plugin.app.metadataCache.getFirstLinkpathDest(link, this.file.path);
				return f ? this.plugin.app.vault.getResourcePath(f) : null;
			}),
			pageTooltips(), // the link list: above the note, inside its pane, on its own window's page (2.4.1)
			autocompletion({
				override: [this.linkCompletion.bind(this)],
				icons: false,
				closeOnBlur: true,
				tooltipClass: () => "iio-portal-tip iio-list",
				optionClass: () => "iio-list__row",
				addToOptions: [{ position: 10, render: (c) => this.rowIcon(c as unknown as { iioType?: string }) }],
			}),
			listFooter,
			EditorView.updateListener.of((u: ViewUpdate) => {
				if (u.docChanged) this.markBlank(u.view);
				if (u.docChanged && u.transactions.some((t) => t.docChanged && !t.isUserEvent("undo") && !t.isUserEvent("redo") && !t.isUserEvent("iio.convert"))) this.plugin.converter.edited(u.view);
				if (u.docChanged && !u.transactions.some((t) => t.annotation(remote))) this.schedule();
				// the place in the words: only where the person put the cursor (a click, a key, typing), never where the
				// plugin put it on the way back from the properties
				if (u.view.hasFocus && u.transactions.some((t) => t.isUserEvent("select") || t.isUserEvent("input") || t.isUserEvent("delete") || t.isUserEvent("move")))
					this.lastPos = u.state.selection.main.head;
				if (u.focusChanged) {
					const has = u.view.hasFocus;
					window.setTimeout(() => this.view?.dispatch({ effects: focusEffect.of(has) }), 0);
				}
			}),
			EditorView.domEventHandlers({
				// the ↵ that picked a name may arrive a second time as a typed line break: never a new line
				beforeinput: (e) => {
					if (!/^insert(LineBreak|Paragraph)$/.test(e.inputType)) return false;
					// the ↵ that picked a name, or that opened this object, never also makes a new line here
					if (Date.now() - this.picked >= 250 && Date.now() - this.openedAt >= 300) return false;
					e.preventDefault();
					return true;
				},
				mousedown: (e) => {
					const a = (e.target as HTMLElement).closest<HTMLElement>(".iio-link:not(.iio-link--raw)");
					if (a) {
						e.preventDefault();
						void this.plugin.app.workspace.openLinkText(a.dataset.target || "", this.file.path, e.metaKey || e.ctrlKey ? "tab" : false);
						return true;
					}
					const pill = (e.target as HTMLElement).closest<HTMLElement>(".iio-npill");
					if (pill && pill.dataset.path) {
						e.preventDefault();
						// 2.3.0 (7.3): an object inside a sentence opens a peek; its glyph, the glyph in a line's front
						// column, and an object line open it (or fold it) under its line, right here
						const key = pill.dataset.key || pill.dataset.path;
						const front = pill.matches(".iio-npill--tag");
						const act = objectClick({
							mod: e.metaKey || e.ctrlKey,
							glyph: front || !!(e.target as HTMLElement).closest(".iio-icon, .iio-nested-fold"),
							line: !!pill.closest(".iio-taskrow, .iio-objrow"),
						});
						if (act === "tab") void this.plugin.app.workspace.openLinkText(pill.dataset.path, this.file.path, "tab");
						else if (act === "peek" && this.view) this.plugin.peek(this.view, pill.dataset.path, pill);
						else if (act === "toggle" && this.isOpenInside(key)) this.view?.dispatch({ effects: fold.of(key) });
						else this.openInside(key, posOf(this.view!, pill));
						return true;
					}
					return false;
				},
			}),
		];
	}

	// `[[` offers notes; `@` offers the people and objects, and writes the link.
	private linkCompletion(ctx: CompletionContext): CompletionResult | null {
		const wl = ctx.matchBefore(/\[\[[^\]\n]*$/);
		if (wl) {
			const q = wl.text.slice(2);
			// 1.24.0 (ICOR-83): the notes come from the vault index, a name is compared only when its letters allow a
			// match, and the first 30 are picked without sorting every note (a key in a box walked 20,000 names twice)
			// The names that hold every typed letter are compared on their folded form (word by word, inside, letter by
			// letter); a typo is looked for only when those leave room in the list, among the vault's words (each once).
			const index = this.plugin.objects.index;
			const hold = lettersHold(q);
			const fq = foldName(q);
			const found: { f: TFile; r: number }[] = [];
			const rankOf = (f: TFile, m: number) => m * 10 + (this.plugin.store.typeOf(f) ? 0 : 5);
			const had = new Set<TFile>();
			for (const e of index.all()) {
				if (!hold(e.mask)) continue;
				const m = matchFolded(e.folded[0] ?? "", fq);
				if (m >= 0) { found.push({ f: e.file, r: rankOf(e.file, m) }); had.add(e.file); }
			}
			if (found.length < 30) for (const e of typoNotes(index, q)) {
				if (!had.has(e.file) && matchWords(e.file.basename, q) === 3) found.push({ f: e.file, r: rankOf(e.file, 3) });
			}
			const files = firstN(found, 30, (a, b) => a.r - b.r || a.f.basename.length - b.f.basename.length || (a.f.path < b.f.path ? -1 : a.f.path > b.f.path ? 1 : 0)).map((x) => x.f);
			return {
				from: wl.from + 2,
				options: files.map((f) => {
					const t = this.plugin.store.typeOf(f);
					return { label: f.basename, detail: t ? this.plugin.store.label(t) : "", apply: `${f.basename}]]`, iioType: t || undefined };
				}),
				filter: false,
			};
		}
		const at = ctx.matchBefore(/(?:^|[\s([{"'])@[\p{L}\p{M}\p{N} ._'’-]{0,80}$/u);
		if (at) {
			const start = at.text.indexOf("@");
			const typed = at.text.slice(start + 1);
			if (typed.startsWith(" ") || typed.includes("  ")) return null;
			const title = typed.trimEnd();
			const q = title.toLowerCase();
			const newTitle = titleBeingWritten(typed) && /\p{L}/u.test(title);
			const makeContact = this.typeId === "meeting" && looksLikeName(typed) && typed === title;
			// 1.24.0: the names are kept by the vault index (not read from every note per key), and only those whose
			// letters allow a match are compared
			// The names that hold every typed letter are compared (word by word, inside, letter by letter); a typo is
			// looked for only when those leave room in the list, among the vault's words (each once).
			const hold = lettersHold(q);
			const fq = foldName(q);
			const all = this.plugin.store.nameList().filter((x) => hold(x.mask));
			if (!newTitle && !mentionOpen(all.map((x) => x.n), typed.toLowerCase()) && !dateMention(typed, this.plugin.baseDate(this.outer))) return null;
			const ranked = all.map(({ n, f, folded }) => ({ n, f, r: matchFolded(folded, fq) })).filter((x) => x.r >= 0);
			if (ranked.length < 20) {
				const had = new Set(ranked.map((x) => x.n));
				const near = new Set(typoNotes(this.plugin.objects.index, q).map((e) => e.file));
				if (near.size) for (const x of this.plugin.store.nameList()) {
					if (near.has(x.f) && !had.has(x.n) && matchWords(x.n, q) === 3) ranked.push({ n: x.n, f: x.f, r: 3 });
				}
			}
			const names = ranked
				.sort((a, b) => a.r - b.r || a.n.length - b.n.length)
				.map((x) => [x.n, x.f] as [string, TFile]);
			// a date typed after @ ("dec 5"): a chip that links to that day's daily note
			const dm = dateMention(at.text.slice(start + 1), this.plugin.baseDate(this.outer));
			const dateOpt = dm
				? [{
					label: dayLabel(dm.day),
					detail: "Day",
					iioType: "scratchpad",
					apply: (view: EditorView, _c: unknown, from: number, to: number) => {
						const next = view.state.doc.sliceString(to, to + 1);
						const text = `[[${dm.day}|${dm.shown}]]` + (next === " " ? "" : " ");
						view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length } });
						this.picked = Date.now();
					},
				}]
				: [];
			const prefix = ctx.state.sliceDoc(ctx.state.doc.lineAt(at.from).from, at.from + start);
			const person = this.typeId === "meeting" ? this.plugin.objects.mentions.personBefore(prefix, this.file.path) : null;
			const canCreate = newTitle && !dateOpt.length && !names.some(([n]) => n.toLowerCase() === q);
			const create = makeContact && canCreate
				? (person ? ["company", "person"] : ["person", "company"]).filter(t => this.plugin.store.schema.types[t]).map(type => ({
					label: `New ${type} “${typed}”`,
					iioType: type,
					apply: (view: EditorView, _c: unknown, from: number, to: number) => {
						this.picked = Date.now();
						void this.createMention(view, from, to, type, title, person);
					},
				})) : [];
			const chooseType = canCreate ? [{
				label: `New “${title}” as…`,
				apply: (view: EditorView, _c: unknown, from: number, to: number) => {
					this.picked = Date.now();
					const original = view.state.sliceDoc(from, to);
					this.plugin.objects.mentions.chooseType(title, (type) => {
						if (this.view !== view || !view.dom.isConnected || view.state.sliceDoc(from, to) !== original) return;
						view.focus();
						void this.createMention(view, from, to, type, title, person);
					});
				},
			}] : [];
			if (!names.length && !dateOpt.length && !canCreate) return null;
			return {
				from: at.from + start,
				options: [...dateOpt, ...names.slice(0, 20).map(([n, f]) => ({
					label: n,
					detail: this.plugin.store.label(this.plugin.store.typeOf(f) || ""),
					iioType: this.plugin.store.typeOf(f) || undefined,
					apply: (view: EditorView, _c: unknown, from: number, to: number) => {
						// the person and a space, nothing more (a space already there is kept, not doubled)
						const next = view.state.doc.sliceString(to, to + 1);
						const text = `[[${f.basename}${n !== f.basename ? "|" + n : ""}]]` + (next === " " ? "" : " ");
						view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length + (next === " " ? 1 : 0) } });
						this.picked = Date.now();
						this.autoSpace = next === " " ? -1 : from + text.length;
						void this.addMention(f);
						if (person && this.plugin.store.typeOf(f) === "company") this.plugin.objects.mentions.suggestCompany(person, f);
					},
				})), ...create, ...chooseType],
				filter: false,
			};
		}
		return null;
	}

	private async createMention(view: EditorView, from: number, to: number, type: string, typed: string, person: TFile | null): Promise<void> {
		const { app, objects } = this.plugin;
		const original = view.state.sliceDoc(from, to);
		try {
			const f = await createObject(app, objects.store, objects.options.templatesFolder, { type, title: mentionName(type, typed), values: {}, links: {} });
			// A user may already be typing the next words. Replace only the original mention and let CodeMirror map the caret.
			if (this.view !== view || !view.dom.isConnected || to > view.state.doc.length || view.state.sliceDoc(from, to) !== original) {
				new Notice(f.basename + " was created. Pick it again to link it.");
				return;
			}
			const spaced = view.state.sliceDoc(to, to + 1) === " ";
			const insert = "[[" + f.basename + "]]" + (spaced ? "" : " ");
			const here = view.state.selection.main.empty && view.state.selection.main.head === to;
			view.dispatch({ changes: { from, to, insert }, ...(here ? { selection: { anchor: from + insert.length + Number(spaced) } } : {}), userEvent: "input.complete" });
			if (here) this.autoSpace = spaced ? -1 : from + insert.length;
			await this.addMention(f);
			if (person && type === "company") objects.mentions.suggestCompany(person, f);
		} catch (error) {
			new Notice("Could not finish adding the object. " + String(error));
		}
	}

	private openedAt = 0; // when the cursor was put in this object by a key or a click
	private autoSpace = -1; // where the space after a picked name ends: a space typed there is not doubled
	private picked = 0; // when a name was last picked from the list: the ↵ that picked it never also breaks the line

	private rowIcon(c: { iioType?: string }): Node | null {
		const t = c.iioType;
		if (!t) return null;
		const el = createSpan();
		el.className = "iio-icon";
		el.style.setProperty("--iio-type", this.plugin.store.color(t));
		setIcon(el, this.plugin.store.schema.types[t]?.icon || "file");
		return el;
	}

	// Someone mentioned with @ joins the object's matching link field (People for a person), once.
	private async addMention(f: TFile): Promise<void> {
		const t = this.plugin.store.typeOf(f);
		if (!t || this.typeId === "planner-item") return;
		const field = linkFieldFor(this.plugin.store.schema, this.typeId, t);
		if (!field) return;
		const many = this.plugin.store.schema.types[this.typeId]?.links?.[field]?.many !== false;
		const link = `[[${f.basename}]]`;
		await this.plugin.app.fileManager.processFrontMatter(this.file, (fm: Record<string, unknown>) => {
			const cur = fm[field];
			const list: unknown[] = Array.isArray(cur) ? (cur as unknown[]) : cur ? [cur] : [];
			if (list.some((x) => String(x).replace(/^"|"$/g, "").toLowerCase().startsWith(`[[${f.basename.toLowerCase()}`))) return;
			if (many) fm[field] = [...list, link];
			else if (!list.length) fm[field] = link;
		});
	}

	private schedule(): void {
		if (this.timer !== null) window.clearTimeout(this.timer);
		this.timer = window.setTimeout(() => void this.flush(), 400);
	}

	get dirty(): boolean {
		return this.timer !== null;
	}

	async flush(): Promise<void> {
		if (this.timer !== null) {
			window.clearTimeout(this.timer);
			this.timer = null;
		}
		if (!this.view) return;
		const body = this.view.state.doc.toString();
		// an empty line to write on (after converting, or opening the object again) is not saved on its own
		if (body === this.saved || sameButBlankLines(body, this.saved)) return;
		this.saved = body;
		await this.plugin.app.vault.process(this.file, (data) => withBody(data, body));
	}

	// The file changed outside this portal (the note itself, another portal, a sync).
	async external(): Promise<void> {
		if (!this.view || this.dirty) return;
		const body = splitNote(await this.plugin.app.vault.read(this.file)).body;
		const mine = this.view?.state.doc.toString() ?? "";
		// the same words (only a blank line apart, like the fresh line after converting): keep what is on screen
		if (!this.view || this.dirty || body === mine || body.replace(/\s+/g, "") === mine.replace(/\s+/g, "")) return;
		this.saved = body;
		const head = Math.min(this.view.state.selection.main.head, body.length);
		// a change made elsewhere is not a step of the person's own undo history here (so ⌘Z right after a conversion
		// made inside this object still undoes that conversion)
		this.view.dispatch({ changes: { from: 0, to: this.view.state.doc.length, insert: body }, selection: { anchor: head }, annotations: [remote.of(true), Transaction.addToHistory.of(false)] });
	}

	// The keys of the note's editor that would otherwise reach the daily note behind the portal.
	private scope: Scope;
	private makeScope(): Scope {
		// with an object open inside this one, the keys act on the inner one (the one the cursor is in)
		const sc = new Scope(this.plugin.app.scope);
		const me = (): PortalEditor => this.plugin.focusedPortal() || this;
		// ⌘↵ the full page in this tab (back with ⌘[ or the back arrow); ⌘⌥↵ in a new tab
		// Obsidian's own meanings, for the object the cursor is in: ⌘↵ opens it in a new tab, ⌘⌥↵ in a new split
		sc.register(["Mod"], "Enter", () => (me().fullPage("tab"), false));
		sc.register(["Mod", "Alt"], "Enter", () => (me().fullPage("split"), false));
		sc.register(["Mod"], "z", () => (me().undoKey(), false));
		// ⌘⇧O (1.9.1): the type list for the line or the selection in this object
		sc.register(["Mod", "Shift"], "o", () => {
			const p = me();
			if (p.view) openTypeMenu(p.view);
			return false;
		});
		sc.register(["Mod", "Shift"], "z", () => {
			const p = me();
			if (p.view && p.view.hasFocus && redoDepth(p.view.state) > 0) {
				redo(p.view);
				void p.plugin.converter.check(p.file.path, p.view, "redo");
			} else redo(p.outer);
			return false;
		});
		sc.register(["Mod"], "l", () => (me().toggleCheckbox(), false));
		sc.register(["Mod"], ".", () => {
			const p = me();
			// 1.18.0 (5 Dec): ⌘. folds the object the cursor is IN: a task alone on the cursor's line folds or
			// unfolds under it, anywhere else this object closes. A chip next to the cursor is never opened (it used
			// to be, so ⌘. next to a nested task or goal opened it instead of closing), and a task's state never changes.
			if (p.view) p.plugin.toggleInBody(p, p.view);
			else p.plugin.closePortal(p.outer, p.file.path, p.at());
			return false;
		});
		sc.register([], "F2", () => (me().editTitle(), false));

		// 2.0.1: on and off again, as in a note; never marks piled up (toggleEmphasis)
		const wrapWith = (mark: "*" | "**") => () => {
			const v = me().view;
			if (!v) return false;
			const r = v.state.selection.main;
			const e = toggleEmphasis(v.state.doc.toString(), r.anchor, r.head, mark);
			if (e.changes.length) v.dispatch({ changes: e.changes, selection: { anchor: e.anchor, head: e.head }, userEvent: "input.format" });
			return false;
		};
		sc.register(["Mod"], "b", wrapWith("**"));
		sc.register(["Mod"], "i", wrapWith("*"));
		return sc;
	}

	// The object as its own page: in this tab (Obsidian's back returns here, the cursor where it was) or a new one.
	fullPage(where: "tab" | "split"): void {
		void this.flush();
		void this.plugin.openFullPage(this.outer, this.file.path, this.view?.state.selection.main.head ?? 0, where);
	}

	// ⌘Z inside an object. Right after it was made, with nothing written in it yet: the conversion is undone, the
	// same as "Turn back into text" (one press, wherever the cursor is in it). Else the typing here first, then the
	// note's own undo.
	undoKey(): void {
		const conv = this.plugin.converter;
		const c = conv.freshFor(this.file.path);
		if (c && this.view && !wordsChanged(splitNote(c.baseline).body, this.view.state.doc.toString())) {
			void conv.undoConversion(c);
			return;
		}
		// 2.2.0 (6.4): right after a line came into this box with Tab, ⌘Z takes it back to the note (the note's own undo
		// step: the line is in the note again first, then the object lets go of it)
		if (this.plugin.mover.freshInto(this)) {
			this.exit("down");
			undo(this.outer);
			return;
		}
		if (this.view && this.view.hasFocus && undoDepth(this.view.state) > 0) {
			undo(this.view);
			void conv.check(this.file.path, this.view, "undo");
			return;
		}
		this.exit("down");
		undo(this.outer);
	}

	// The object whose chip touches the cursor (right before or after it), if any.
	chipAt(v: EditorView, any = false): string | null {
		const head = v.state.selection.main.head;
		const line = v.state.doc.lineAt(head);
		const re = /!?\[\[([^\]|#]+)(?:\|[^\]]*)?\]\]/g;
		let m: RegExpExecArray | null;
		while ((m = re.exec(line.text))) {
			const x = line.from + m.index;
			const y = x + m[0].length;
			// right before the chip, or right after it with words still following on the line (at the end of a line ↵ is
			// a new line, as anywhere else when writing)
			if (head !== x && head !== y) continue;
			const info = v.state.facet(lookCtx).resolve(m[1]!.trim());
			// at the end of a line ↵ is a new line, except right after a task (↵ opens it, as in the daily note)
			if (info && (head === x || y < line.to || info.typeId === "planner-item" || any)) return info.path;
		}
		return null;
	}

	// A link in this body as an object: its path and type, or null (the same lookup the body's look uses).
	resolveLink(link: string): { path: string; typeId: string } | null {
		return this.view ? this.view.state.facet(lookCtx).resolve(link) : null;
	}

	// What is open inside this body, by key.
	openKeys(): ReadonlySet<string> {
		return this.view?.state.field(nestedOpen, false) ?? new Set();
	}

	// Is an object linked in this body open under its line here? `key`: its path, or nestKey(path, n) for its n-th mention.
	isOpenInside(key: string): boolean {
		return !!this.view?.state.field(nestedOpen, false)?.has(key);
	}

	// An object linked inside this one opens under its line, with the cursor in it. `near`: a place on that line.
	openInside(key: string, near?: number): void {
		const v = this.view;
		if (!v) return;
		v.dispatch({ effects: unfold.of(key) });
		this.plugin.enterPortal(v, nestPath(key), "writing", 0, undefined, near);
	}

	// Tick or untick the checkbox on the cursor's line. False when the line has none.
	toggleCheckbox(): boolean {
		const v = this.view;
		if (!v) return false;
		const line = v.state.doc.lineAt(v.state.selection.main.head);
		const m = /^(\s*[-*+] \[)( |x|X)\]/.exec(line.text);
		if (!m) return false;
		v.dispatch({ changes: { from: line.from + m[1]!.length, to: line.from + m[1]!.length + 1, insert: m[2] === " " ? "x" : " " } });
		return true;
	}

	openFields(): boolean {
		if (!this.props || !this.props.fieldCount) return false;
		this.props.focus("first");
		return true;
	}

	// a remembered place in the words (back from the full page)
	focusPos(pos: number): void {
		const set = () => {
			const v = this.view;
			if (!v) return void window.setTimeout(set, 50);
			this.focusNow(pos);
		};
		window.setTimeout(set, 40);
	}

	// The cursor at `pos` in the words, now, with the focus in the editor; the note scrolls only as far as needed.
	focusNow(pos: number): void {
		this.openedAt = Date.now();
		const v = this.view;
		if (!v) return void this.focusPos(pos);
		v.focus();
		v.dispatch({ selection: { anchor: Math.min(pos, v.state.doc.length) } });
		this.reveal();
	}

	// Scroll the note just enough to show the cursor (never so far that an outer object's title goes off screen).
	reveal(): void {
		window.requestAnimationFrame(() => {
			const v = this.view;
			if (!v) return;
			let root: EditorView = this.outer;
			for (let i = 0; i < 6; i++) {
				const owner = this.plugin.portals.find((x) => x.view === root);
				if (!owner) break;
				root = owner.outer;
			}
			const r = v.coordsAtPos(v.state.selection.main.head);
			if (!r) return;
			const box = root.scrollDOM.getBoundingClientRect();
			const pad = 48;
			if (r.bottom > box.bottom - pad) root.scrollDOM.scrollTop += r.bottom - (box.bottom - pad);
			else if (r.top < box.top + pad) root.scrollDOM.scrollTop -= box.top + pad - r.top;
		});
	}

	focusAt(where: "top" | "start" | "end" | "writing" | "props" | "newline"): void {
		// 2.1.0: entering from the object's line (↓): its first property row, or its first body line when it has none
		if (where === "top") {
			const stop = entryStop(this.rowCount());
			if (stop.to === "row") return this.go(stop);
			where = "start";
		}
		if (where === "props") {
			if (this.openFields()) return;
			where = "writing";
		}
		// right after converting: a fresh line under the object's words, so typing never runs onto them
		if (where === "newline" && this.view) {
			const doc = this.view.state.doc;
			const b = bounds(this.view.state);
			const at = Math.min(b.end, Math.max(b.start, writingEnd(doc.toString())));
			const line = doc.lineAt(at);
			// not an edit of its own: not saved unless you write on it, and not something ⌘Z has to undo first;
			// an empty line already under the words ("Write…") is used as it is
			const next = line.number < doc.lines ? doc.line(line.number + 1) : null;
			if (line.text.trim() && next && !next.text.trim() && next.from <= b.end) {
				this.view.focus();
				const v = this.view;
				this.openedAt = Date.now();
				v.dispatch({ selection: { anchor: next.from } });
				window.setTimeout(() => {
					v.dispatch({ selection: { anchor: Math.min(next.from, v.state.doc.length) } });
					this.reveal();
				}, 30);
				return;
			}
			const fresh = !!line.text.trim();
			if (fresh) this.view.dispatch({ changes: { from: at, insert: "\n" }, annotations: [remote.of(true), Transaction.addToHistory.of(false)] });
			const target = fresh ? at + 1 : at;
			this.view.focus();
			// set the cursor once the focus has settled (a fresh editor takes its selection from the page on focus)
			const v = this.view;
			v.dispatch({ selection: { anchor: target } });
			window.setTimeout(() => {
				v.dispatch({ selection: { anchor: Math.min(target, v.state.doc.length) } });
				this.reveal();
			}, 30);
			return;
		}
		if (!this.view) {
			this.pendingFocus = where;
			return;
		}
		this.openedAt = Date.now();
		const doc = this.view.state.doc;
		const b = bounds(this.view.state);
		const pos = where === "start" ? b.start : where === "end" ? b.end : Math.min(b.end, Math.max(b.start, writingEnd(doc.toString())));
		this.view.dispatch({ selection: { anchor: pos } });
		this.view.focus();
		this.reveal();
	}

	exitBack(): void {
		// Read the live document before blur. Blank template prompts and metadata are outside the writing bounds.
		if (this.view) {
			const { state } = this.view;
			const { start, end } = bounds(state);
			if (!state.doc.sliceString(start, end).trim()) {
				this.plugin.closePortal(this.outer, this.file.path, this.at());
				return;
			}
		}
		if (this.unfolded && !this.titled) {
			// back to this body's own pill (the same object may be written on another line too)
			const at = this.at();
			const o = at === undefined ? null : this.plugin.mentionAt(this.outer, this.file.path, at);
			if (o) {
				void this.flush();
				this.outer.dispatch({ selection: { anchor: o.to } });
				this.outer.focus();
				return;
			}
			// inside another object: its chip in that object's words
			const owner = this.plugin.portals.find((p) => p.view === this.outer);
			const v = owner?.view;
			if (v) {
				const doc = v.state.doc.toString();
				const name = basename(this.file.path);
				const at = doc.indexOf(`[[${name}`);
				if (at !== -1) {
					const end = doc.indexOf("]]", at) + 2;
					void this.flush();
					v.dispatch({ selection: { anchor: end } });
					v.focus();
					return;
				}
			}
		}
		this.exit("down");
	}

	exit(dir: "down" | "up"): void {
		void this.flush();
		const v = this.outer;
		let pos: number;
		try {
			pos = v.posAtDOM(this.wrap);
		} catch {
			v.focus();
			return;
		}
		const line = v.state.doc.lineAt(pos);
		if (this.unfolded && dir === "up") {
			v.dispatch({ selection: { anchor: line.to }, scrollIntoView: true });
			v.focus();
			return;
		}
		// 1.21.4: in a note's own editor the place to land past its first or last line is a line drawn there, not written:
		// leaving a box changes nothing in the file; the line is written only once the person types on it. Inside an
		// object's box a blank line is never saved on its own, so there it stays a real line.
		const inNote = !v.state.facet(nestChain).length;
		if (dir === "down") {
			if (line.number < v.state.doc.lines) {
				v.dispatch({ selection: { anchor: v.state.doc.line(line.number + 1).from }, scrollIntoView: true });
			} else if (inNote) {
				v.dispatch({ selection: { anchor: line.to }, effects: setLanding.of({ pos: line.to, before: false }), scrollIntoView: true });
			} else {
				// a line to land on, not an edit ⌘Z should have to undo before the conversion
				v.dispatch({ changes: { from: line.to, insert: "\n" }, selection: { anchor: line.to + 1 }, scrollIntoView: true, annotations: Transaction.addToHistory.of(false) });
			}
		} else if (line.number > 1) {
			v.dispatch({ selection: { anchor: v.state.doc.line(line.number - 1).to }, scrollIntoView: true });
		} else if (inNote) {
			v.dispatch({ selection: { anchor: line.from }, effects: setLanding.of({ pos: line.from, before: true }), scrollIntoView: true });
		} else {
			v.dispatch({ changes: { from: line.from, insert: "\n" }, selection: { anchor: line.from }, scrollIntoView: true, annotations: Transaction.addToHistory.of(false) });
		}
		v.focus();
	}

	// 2.2.0 (6.4): ⇧Tab at the start of a top-level line of this box (a box in a note's own editor): the line, with its
	// indented lines, goes out of the object to below the object's line (and the lines indented under it) in the note.
	// The note holds the words first, then the object lets go of them. Not an undo step: Tab takes it back in.
	moveOut(v: EditorView): boolean {
		const sel = v.state.selection.main;
		if (!sel.empty || this.outer.state.facet(nestChain).length) return false;
		const at = this.at();
		if (at === undefined) return false;
		const doc = v.state.doc;
		const line = doc.lineAt(sel.head);
		const plan = shiftTabOut(doc.toString().split("\n"), line.number - 1, sel.head - line.from, doc.lineAt(bounds(v.state).start).number - 1);
		if (!plan) return false;
		const outer = this.outer;
		const objLine = outer.state.doc.lineAt(Math.min(at, outer.state.doc.length));
		const end = outer.state.doc.line(belowObject(outer.state.doc.toString().split("\n"), objLine.number - 1) + 1).to;
		const indent = splitLine(objLine.text).indent;
		const text = outOfBox(plan.text, indent);
		// the note first
		outer.dispatch({ changes: { from: end, insert: "\n" + text }, annotations: [Transaction.addToHistory.of(false), Transaction.userEvent.of("iio.move")] });
		if (outer.state.doc.sliceString(end + 1, end + 1 + text.length) !== text) return true;
		// then the object lets go of the lines (and the line break after them, or before the last one)
		const a = doc.line(plan.from + 1).from;
		const b = doc.line(plan.to + 1).to;
		const [x, y] = b < doc.length ? [a, b + 1] : [Math.max(0, a - 1), b];
		v.dispatch({ changes: { from: x, to: y }, annotations: [remote.of(true), Transaction.addToHistory.of(false)] });
		void this.flush();
		// the caret on the line in the note, where it was in the line
		const col = Math.min(sel.head - line.from, (text.split("\n")[0] ?? "").length - indent.length);
		outer.focus();
		outer.dispatch({ selection: { anchor: end + 1 + indent.length + Math.max(0, col) }, scrollIntoView: true });
		return true;
	}

	destroy(): void {
		if (activeBoxes.get(this.outer) === this) activeBoxes.delete(this.outer);
		// folded or redrawn with the focus in it: the note's caret comes back (one caret, 2.1.0)
		if (this.active) {
			this.active = false;
			const outer = this.outer;
			window.setTimeout(() => syncBoxFocus(this.plugin, outer), 0);
		}
		this.pressEnd?.abort();
		this.propsWatch?.disconnect();
		this.plugin.app.keymap.popScope(this.scope);
		void this.flush();
		this.dead = true;
		this.view?.destroy();
		this.view = null;
		this.plugin.portals = this.plugin.portals.filter((x) => x !== this);
	}
}

// The box being edited in a note's editor, by where it hangs (a place on its title line): its title line wears it.
const activeBoxes = new WeakMap<EditorView, PortalEditor>();
export const activeBoxChanged = StateEffect.define<null>();

// ---- one caret (2.1.0, daily page objects round 1) ----
// The focus is in one of the note's boxes (its words or a property row): the note's own caret layer steps aside, so
// only one caret ever blinks. The box's editor hides its own caret when it is not focused (CSS), the reverse.
export const setBoxFocus = StateEffect.define<boolean>();
export const boxFocusField = StateField.define<boolean>({
	create: () => false,
	update(v, tr) {
		for (const e of tr.effects) if (e.is(setBoxFocus)) v = e.value;
		return v;
	},
	provide: (f) => [
		EditorView.editorAttributes.from(f, (on): Record<string, string> => (on ? { class: "iio-box-focus" } : {})),
		// the editor itself took the focus back: no box has it any more
		EditorView.updateListener.of((u) => {
			if (u.focusChanged && u.view.hasFocus && u.state.field(f)) window.setTimeout(() => u.view.dispatch({ effects: setBoxFocus.of(false) }), 0);
		}),
	],
});

// Is the focus in one of the boxes of this editor? Said on the editor (its caret steps aside while it is).
function syncBoxFocus(plugin: InlineObjects, outer: EditorView): void {
	const inside = plugin.portals.some((p) => p.outer === outer && p.active);
	const had = outer.state.field(boxFocusField, false);
	if (had === undefined || had === inside) return;
	try {
		outer.dispatch({ effects: setBoxFocus.of(inside) });
	} catch {
		// the editor is gone
	}
}

// ---- the place to land past a note's first or last line (1.21.4) ----
// Leaving a box on a note's last line (or its first) used to add a line to the note to put the cursor on, so merely
// entering and leaving a box changed the file. Now the line is drawn, not written: a quiet empty line after the box
// with the cursor in it. Typing there writes the line break and the words, ↵ writes the line; anything else (a click
// elsewhere, an arrow, ⌫, esc, leaving the editor) lets it go, and the file never changed.
export interface Landing { pos: number; before: boolean }
export const setLanding = StateEffect.define<Landing | null>();
export const landingField = StateField.define<Landing | null>({
	create: () => null,
	update(v, tr) {
		for (const e of tr.effects) if (e.is(setLanding)) return e.value;
		return landingAfter(v, tr.docChanged, tr.selection ? { head: tr.selection.main.head, empty: tr.selection.main.empty } : null);
	},
	provide: (f) => [
		EditorView.decorations.from(f, (l) => (l ? Decoration.set([Decoration.widget({ widget: new LandingLine(l.before), block: true, side: l.before ? -2 : 2 }).range(l.pos)]) : Decoration.none)),
		EditorView.editorAttributes.from(f, (l): Record<string, string> => (l ? { class: "iio-landing" } : {})),
	],
});

// What becomes of a landing place after a change: gone once the note changed or the cursor moved off it.
export function landingAfter(l: Landing | null, docChanged: boolean, sel: { head: number; empty: boolean } | null): Landing | null {
	if (!l || docChanged) return null;
	if (sel && (!sel.empty || sel.head !== l.pos)) return null;
	return l;
}

// The text that typing on a landing place writes, and where the cursor goes: the line break comes with the words.
export function landingWrite(l: Landing, text: string): { insert: string; cursor: number } {
	return l.before ? { insert: text + "\n", cursor: l.pos + text.length } : { insert: "\n" + text, cursor: l.pos + 1 + text.length };
}

// A composition that began on the landing place has ended: the letters it left between the place and the caret move
// onto the drawn line (one change). Null: nothing was composed there.
export function composedMove(l: Landing, head: number, text: string): { insert: string; cursor: number } | null {
	if (head <= l.pos || !text) return null;
	return landingWrite(l, text);
}

// A change made while the caret waits on the landing place (typed, pasted, dropped, a command, a completion, an IME
// composition): when it is exactly one insertion at that place, it goes onto the drawn line instead of onto the box's
// title line. Anything else (a replacement, several places) is left as it is. Null: not a change to redirect.
export function landingRewrite(l: Landing, changes: readonly { from: number; to: number; insert: string }[]): { insert: string; cursor: number } | null {
	if (changes.length !== 1) return null;
	const c = changes[0]!;
	if (c.from !== l.pos || c.to !== l.pos || !c.insert) return null;
	return landingWrite(l, c.insert);
}

class LandingLine extends WidgetType {
	constructor(private before: boolean) {
		super();
	}
	override eq(o: LandingLine): boolean {
		return o.before === this.before;
	}
	toDOM(): HTMLElement {
		const el = createDiv({ cls: "iio-landing-line", attr: { "aria-hidden": "true" } });
		el.createSpan({ cls: "iio-landing-line__caret" });
		return el;
	}
	override ignoreEvent(): boolean {
		return false;
	}
}

// a composition that started on the landing place, by editor
const composingAt = new WeakMap<EditorView, Landing | null>();

// a landing write of Objects' own (↵ and ⇥ on the drawn line): never redirected a second time
const landingRaw = Annotation.define<boolean>();

const landingKeys = (): Extension => [
	landingField,
	// every user insertion at the landing place lands on the drawn line: typing, paste, drop, commands, completions and
	// IME composition all arrive here as one transaction (1.21.4, review round 10)
	EditorState.transactionFilter.of((tr) => {
		const l = tr.startState.field(landingField, false);
		if (!l || !tr.docChanged || tr.annotation(landingRaw)) return tr;
		// a command's insertion often carries no user event (Obsidian's "Insert current date", a template): it counts too;
		// a change from elsewhere (a sync, another editor of the file, Objects' own) never does
		const ue = tr.annotation(Transaction.userEvent);
		if (ue?.startsWith("iio.") || ue?.startsWith("input.type.compose") || tr.annotation(Transaction.remote) || tr.annotation(remote) || tr.annotation(Transaction.addToHistory) === false) return tr;
		const changes: { from: number; to: number; insert: string }[] = [];
		tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => changes.push({ from: fromA, to: toA, insert: inserted.toString() }));
		const w = landingRewrite(l, changes);
		if (!w) return tr;
		// the transaction's own effects and annotations go along (a completion's, a command's), with the redirected text
		const own = ((tr as unknown as { annotations?: readonly Annotation<unknown>[] }).annotations ?? []).filter((a) => a.type !== Transaction.time);
		return { changes: { from: l.pos, insert: w.insert }, selection: { anchor: w.cursor }, effects: [...tr.effects, setLanding.of(null)], annotations: [...own, landingRaw.of(true)], scrollIntoView: true };
	}),
	Prec.highest(
		keymap.of([
			{
				key: "Enter",
				run: (v) => {
					const l = v.state.field(landingField, false);
					if (!l) return false;
					v.dispatch({ changes: { from: l.pos, insert: "\n" }, selection: { anchor: l.before ? l.pos : l.pos + 1 }, effects: setLanding.of(null), userEvent: "input", annotations: landingRaw.of(true) });
					return true;
				},
			},
			{
				// ⇥ acts on the drawn line, where the caret shows: the line is written, indented one level
				key: "Tab",
				run: (v) => {
					const l = v.state.field(landingField, false);
					if (!l) return false;
					const w = landingWrite(l, "\t");
					v.dispatch({ changes: { from: l.pos, insert: w.insert }, selection: { anchor: w.cursor }, effects: setLanding.of(null), userEvent: "input.indent", annotations: landingRaw.of(true) });
					return true;
				},
			},
			...["Backspace", "Delete", "Escape"].map((key) => ({ key, run: (v: EditorView) => (v.state.field(landingField, false) ? (v.dispatch({ effects: setLanding.of(null) }), true) : false) })),
		]),
	),
	EditorView.updateListener.of((u) => {
		if (u.focusChanged && !u.view.hasFocus && u.state.field(landingField, false)) window.setTimeout(() => u.view.dispatch({ effects: setLanding.of(null) }), 0);
	}),
	// an IME or dead-key composition (´ then e): left alone while it is composed (changing the text under an input method
	// breaks it: a stray "´" stayed), then, once it ends, its letters move onto the drawn line in one change
	EditorView.domEventHandlers({
		compositionstart: (_e, view) => {
			const l = view.state.field(landingField, false);
			composingAt.set(view, l ? { ...l } : null);
			return false;
		},
		compositionend: (_e, view) => {
			const l = composingAt.get(view);
			composingAt.delete(view);
			if (!l) return false;
			// after CodeMirror has taken the composed text in
			window.setTimeout(() => {
				const head = view.state.selection.main.head;
				const m = composedMove(l, head, view.state.doc.sliceString(l.pos, Math.max(l.pos, head)));
				if (m) view.dispatch({ changes: { from: l.pos, to: head, insert: m.insert }, selection: { anchor: m.cursor }, userEvent: "input.type", annotations: landingRaw.of(true) });
			}, 0);
			return false;
		},
	}),
];

// ---- boxes made lazily (1.21.0) ----
// The boxes still waiting for their editor, by their frame: entering one (a key, a click, ⌘., coming back) makes it.
const lazyMounts = new Map<HTMLElement, () => PortalEditor>();
const watchers = new WeakMap<HTMLElement, IntersectionObserver>();

// Make the waiting boxes of an object in a view now (the cursor is about to go into one).
export function mountPending(view: EditorView, path: string): boolean {
	let made = false;
	for (const [wrap, mount] of [...lazyMounts]) {
		if (!wrap.isConnected) {
			lazyMounts.delete(wrap);
			continue;
		}
		if (wrap.dataset.path === path && view.contentDOM.contains(wrap)) {
			mount();
			made = true;
		}
	}
	return made;
}

// The waiting box under a line of a view, made now (↑/↓ into it from the line above or below, 1.21.0).
export function mountAtLine(view: EditorView, n: number): PortalEditor | null {
	for (const [wrap, mount] of [...lazyMounts]) {
		if (!wrap.isConnected || !view.contentDOM.contains(wrap)) continue;
		try {
			if (view.state.doc.lineAt(view.posAtDOM(wrap)).number === n) return mount();
		} catch {
			// not in this view any more
		}
	}
	return null;
}

// Call `near` once the slot comes on screen (in its own window: a pop-out has its own).
function watchNear(slot: HTMLElement, near: () => void, tries = 0): void {
	if (!slot.isConnected) {
		if (tries < 20) window.requestAnimationFrame(() => watchNear(slot, near, tries + 1));
		return;
	}
	const W = slot.ownerDocument.defaultView ?? window;
	const io = new W.IntersectionObserver((entries) => {
		if (entries.some((e) => e.isIntersecting)) near();
	}, { rootMargin: "0px" });
	io.observe(slot);
	watchers.set(slot, io);
}

function stopWatching(slot: HTMLElement): void {
	watchers.get(slot)?.disconnect();
	watchers.delete(slot);
}

// The light copy of a box's words before its editor is made: one line each, as the editor draws them at rest.
async function drawStatic(p: InlineObjects, file: TFile, typeId: string, body: HTMLElement): Promise<void> {
	const text = await p.app.vault.cachedRead(file);
	if (!body.isConnected && !body.parentElement) return;
	if (!body.closest(".is-static")) return; // the editor came first
	// 2.2.0 (5.4): as the editor shows them at rest: no template headings, no AI expansion, no empty lines between words
	const words = staticLines(splitNote(text).body, p.store.heads(typeId));
	body.empty();
	const box = body.createDiv({ cls: "iio-portal__static" });
	for (const w of words) box.createDiv({ cls: "iio-portal__staticline", text: plainWords(w.replace(/!\[\[[^\]]*\]\]\s*$/, "")) || "\u00a0" });
	body.closest(".iio-portal")?.toggleClass("is-blank", !words.length);
}

// ---- nesting (1.21.0): what is open around a place, so an object never opens inside itself ----

// A note's editor inside a canvas card. Since 2.4.1 inline objects work there (Tom, 11 Dec); only Tab-into-an-object
// stays the canvas's own key there.
export function inCanvas(state: EditorState): boolean {
	const info = state.field(editorInfoField, false) as unknown as { containerEl?: HTMLElement } | undefined;
	return !!info?.containerEl?.closest?.(".canvas-node");
}

// Each object's editor knows the chain of notes around it: the note, then the objects open around it, outermost first.
const nestChain = Facet.define<string[], string[]>({ combine: (v) => v[0] || [] });

// A stand-in for the note around an object shown on its own (the peek, 2.3.0): no words, no DOM on the page, only the
// chain of notes it is shown from, so the object's editor never opens a note inside itself.
export function detachedOuter(chain: string[]): EditorView {
	return new EditorView({ state: EditorState.create({ extensions: [nestChain.of(chain)] }) });
}

// The chain around a view: an object's editor gives its own; a note's editor is the note alone.
export function chainOf(view: EditorView): string[] {
	const own = view.state.facet(nestChain);
	if (own.length) return own;
	const root = hostFile(view.state)?.path;
	return root ? [root] : [];
}

// A key of what is open inside a body, under the object's new name after a rename.
function renamedKey(key: string): string {
	const to = pluginRef?.renamedPath(nestPath(key));
	return to ? key.replace(nestPath(key), to) : key;
}

// The mentions on a hidden line (the template's scaffold) count too, as nthMention counts them.
function countHidden(text: string, ctx: LookCtx, seen: Map<string, number>): void {
	const re = /!?\[\[([^\]|#]+)(?:\|[^\]]*)?\]\]/g;
	let m: RegExpExecArray | null;
	while ((m = re.exec(text))) {
		if (IMAGE_OR_DAY(m[1]!)) continue;
		const info = ctx.resolve(m[1]!.trim());
		if (info) seen.set(info.path, (seen.get(info.path) ?? 0) + 1);
	}
}

// A line that became an object whose note is gone: a quiet tag instead of the raw file name (1.21.0). The words of the
// line stay as the person wrote them; the embed shows raw again where the cursor is, to fix or remove.
export class MissingTag extends WidgetType {
	constructor(private link: string) {
		super();
	}
	override eq(o: MissingTag): boolean {
		return o.link === this.link;
	}
	toDOM(): HTMLElement {
		const el = createSpan({ cls: "iio-missing", text: "not found" });
		el.setAttribute("aria-label", `The note “${this.link}” is not there any more`);
		return el;
	}
}

// ---- the portal's look: headings, lists and links drawn as Live Preview draws them; the template's empty
// headings hidden. The line the cursor is on shows its marks, like Live Preview. ----

interface Look { decos: DecorationSet; hidden: DecorationSet; start: number; end: number; focused: boolean }

// the portal's editor tells its look when it has the cursor: only then does the cursor's line show its marks
const focusEffect = StateEffect.define<boolean>();

/** A nested task's leading whitespace, one list indent per level whatever it is written with (1.20.0: four spaces
 *  drew about 13 px against a tab's 2.25 em, so a space-indented task sat off its guides). */
class IndentSpace extends WidgetType {
	constructor(private lv: number) {
		super();
	}
	override eq(o: IndentSpace): boolean {
		return o.lv === this.lv;
	}
	toDOM(): HTMLElement {
		const s = createSpan();
		s.className = "iio-indent-space";
		s.style.setProperty("--iio-indent-lv", String(this.lv));
		return s;
	}
	override ignoreEvent(): boolean {
		return false;
	}
}

class Bullet extends WidgetType {
	constructor(private num = "") {
		super();
	}
	override eq(o: Bullet): boolean {
		return o.num === this.num;
	}
	toDOM(): HTMLElement {
		const s = createSpan();
		s.className = "iio-bullet" + (this.num ? " is-num" : "");
		if (this.num) s.textContent = this.num;
		return s;
	}
}

// The @ and [[ list ends in the same key hints as the type menu.
const listFooter = ViewPlugin.fromClass(
	class {
		update(u: ViewUpdate) {
			if (completionStatus(u.state) === null) return;
			window.requestAnimationFrame(() => {
				const tip = document.querySelector(".cm-tooltip-autocomplete.iio-list");
				if (!tip || tip.querySelector(".iio-list__foot")) return;
				keyHints(tip as HTMLElement, { hints: [["↑↓", "choose"], ["↵", "insert"], ["esc", "close"]], bar: true, cls: "iio-list__foot" });
			});
		}
	},
);

// The objects linked inside an object (made there with #type, or people mentioned): drawn as chips.
let pluginRef: InlineObjects | null = null;

class NestedPill extends WidgetType {
	constructor(private link: string, private alias = "", private open = false, private day = "", private row = false, private done = false, private tag = false, private key = "") {
		super();
	}
	override eq(o: NestedPill): boolean {
		return o.link === this.link && o.alias === this.alias && o.open === this.open && o.day === this.day && o.row === this.row && o.done === this.done && o.tag === this.tag && o.key === this.key;
	}
	toDOM(view: EditorView): HTMLElement {
		const info = view.state.facet(lookCtx).resolve(this.link);
		const el = createSpan();
		el.className = "iio-pill iio-npill";
		if (!info || !pluginRef) {
			el.setText(this.link);
			return el;
		}
		el.dataset.path = info.path;
		el.dataset.key = this.key || info.path;
		if (this.open) el.addClass("is-open");
		el.style.setProperty("--iio-type", pluginRef.store.color(info.typeId));
		el.style.setProperty("--iio-glyph", pluginRef.store.glyph(info.typeId));
		const own = pluginRef.app.vault.getAbstractFileByPath(info.path);
		icon(pluginRef, info.typeId, el, own instanceof TFile ? own : null);
		// a task's glyph is its circle: on a task row, and in the front column of a line that became a task (2.3.0)
		if (this.row || (this.tag && info.typeId === "planner-item")) {
			el.addClass("is-task");
			const p = pluginRef;
			const f = p.app.vault.getAbstractFileByPath(info.path);
			const fm = f instanceof TFile ? p.app.metadataCache.getFileCache(f)?.frontmatter : null;
			const done = !!fm && (fm.done_local === true || fm.status === "done");
			el.toggleClass("is-done", done);
			const arrow = el.createSpan({ cls: "iio-nested-fold", attr: { role: "button", "aria-expanded": String(this.open), "aria-label": this.open ? "Close task details" : "Open task details" } });
			setIcon(arrow, this.open ? "chevron-down" : "chevron-right");
			const box = el.createSpan({ cls: "iio-check-round", attr: { role: "checkbox", "aria-checked": String(done), "aria-label": done ? "Done" : "Mark done" } });
			taskCircle(box, done);
			box.addEventListener("mousedown", (e) => {
				e.preventDefault();
				e.stopPropagation();
				void plannerApi(p.app)?.setTask?.(info.path, { done: !done }).then(() => window.setTimeout(() => p.refresh(), 300));
			});
		}
		if (this.tag) {
			// the line's words are the title: the glyph alone in the line's front column (2.3.0), named for a screen reader
			// and in its tooltip (the type, once: no type word after the words)
			el.addClass("iio-npill--tag");
			el.addClass("iio-front");
			el.setAttribute("aria-label", `${pluginRef.store.label(info.typeId) || (info.typeId === "planner-item" ? "Task" : "")}: ${this.alias || info.title}`);
			return el;
		}
		drawTitle(pluginRef, el.createSpan({ cls: "iio-pill__title" }), info.path, this.alias || info.title);
		if (this.day) taskDayEl(el, this.day, this.row, taskLate(pluginRef, info.path));
		if (!this.row) twinHover(el, info.path);
		return el;
	}
	override ignoreEvent(): boolean {
		return false;
	}
}

// A day written in the words: a quiet chip with a calendar icon; a click opens that day's daily note.
class DateChip extends WidgetType {
	constructor(private day: string, private shown: string) {
		super();
	}
	override eq(o: DateChip): boolean {
		return o.day === this.day && o.shown === this.shown;
	}
	toDOM(): HTMLElement {
		const el = createSpan();
		el.className = "iio-datechip";
		setIcon(el.createSpan({ cls: "iio-datechip__icon" }), "calendar");
		el.createSpan({ text: this.shown || dayLabel(this.day) });
		el.setAttribute("aria-label", formatDate(this.day));
		el.addEventListener("mousedown", (e) => {
			e.preventDefault();
			e.stopPropagation();
			const p = pluginRef;
			if (!p) return;
			const [y, mo] = this.day.split("-");
			const path = `${p.store.dailyFolder}/${y}/${mo}/${this.day}.md`;
			void p.app.workspace.openLinkText(p.app.vault.getAbstractFileByPath(path) ? path : this.day, "", e.metaKey || e.ctrlKey ? "tab" : false);
		});
		return el;
	}
	override ignoreEvent(): boolean {
		return true;
	}
}

// Where a portal's pictures come from: set per portal editor (the object's own folder resolves the link).
const pictureSource = Facet.define<(link: string) => string | null, (link: string) => string | null>({ combine: (v) => v[0] || (() => null) });

class Checkbox extends WidgetType {
	constructor(private checked: boolean) {
		super();
	}
	override eq(o: Checkbox): boolean {
		return o.checked === this.checked;
	}
	toDOM(view: EditorView): HTMLElement {
		const box = createEl("input");
		box.type = "checkbox";
		box.className = "task-list-item-checkbox iio-check";
		box.checked = this.checked;
		box.addEventListener("mousedown", (e) => {
			e.preventDefault();
			const line = view.state.doc.lineAt(view.posAtDOM(box));
			const at = line.text.indexOf("[");
			if (at === -1) return;
			view.dispatch({ changes: { from: line.from + at + 1, to: line.from + at + 2, insert: this.checked ? " " : "x" } });
		});
		return box;
	}
	override ignoreEvent(): boolean {
		return true;
	}
}

class Picture extends WidgetType {
	constructor(private link: string, private url: string) {
		super();
	}
	override eq(o: Picture): boolean {
		return o.link === this.link && o.url === this.url;
	}
	toDOM(view: EditorView): HTMLElement {
		const wrap = createSpan();
		wrap.className = "iio-picture";
		const src = this.url || view.state.facet(pictureSource)(this.link);
		if (src) wrap.createEl("img", { attr: { src, alt: this.link || this.url } });
		else wrap.setText(this.link || this.url);
		return wrap;
	}
}

interface LookCtx {
	path: string; // the object's note (its AI expansion's open state is remembered by it)
	heads: () => string[]; // the type's template headings: shown only when the person wrote under them
	base: string; // the day relative days count from (the note's own day)
	resolve: (link: string) => { path: string; typeId: string; title: string } | null;
	open: Set<string>; // objects opened under their line inside this object
}

// The embed that makes a body line an object (its words, then the embed: 1.18.0), where it starts; -1 when none. A
// task alone on its line is a task row, never this. The same test the look's loop makes, made before the line's marker
// is drawn, so the glyph can take the marker's place (2.3.0).
function frontEmbedAt(text: string, ctx: LookCtx): number {
	if (!text.includes("![[")) return -1;
	const re = /!\[\[([^\]|#]+)(?:\|([^\]]*))?\]\]/g;
	let m: RegExpExecArray | null;
	while ((m = re.exec(text))) {
		if (IMAGE_OR_DAY(m[1]!)) continue;
		const info = ctx.resolve(m[1]!.trim());
		if (!info) continue;
		if (info.typeId === "planner-item" && aloneOnLine(text, m.index, m.index + m[0].length)) continue;
		if (titledEmbedAt(text) === m.index || titledBefore(text, m.index, m[2] || info.title)) return m.index;
	}
	return -1;
}

// A task alone on its line (a task row) in a body: its circle stands in the front column (2.3.0).
function taskRowLine(text: string, ctx: LookCtx): boolean {
	const m = /!?\[\[([^\]|#]+)(?:\|[^\]]*)?\]\]/.exec(text);
	if (!m || IMAGE_OR_DAY(m[1]!) || !aloneOnLine(text, m.index, m.index + m[0].length)) return false;
	return ctx.resolve(m[1]!.trim())?.typeId === "planner-item";
}

function look(doc: Text, selection: EditorSelection, focused: boolean, ctx: LookCtx, aixOpen = false): Look {
	const cursorLine = focused ? doc.lineAt(selection.main.head).number : -1;
	const hidden: { from: number; to: number }[] = [];
	// The template's headings are the scaffold, not the person's words: the one at the top (and the blank lines
	// under it) and any that are still empty are not shown. The person's words all are, the first line included.
	const heads = ctx.heads();
	const isTpl = (t: string) => {
		const m = /^## (.+?)\s*$/.exec(t);
		return !!m && heads.includes(m[1]!);
	};
	const blank = (n: number) => !doc.line(n).text.trim();
	let start = 0;
	let first = 1;
	while (first <= doc.lines && blank(first)) first++;
	if (first <= doc.lines && isTpl(doc.line(first).text)) {
		let last = first;
		while (last + 1 < doc.lines && blank(last + 1)) last++; // never the very last line: a line to write on
		hidden.push({ from: 0, to: doc.line(last).to });
		start = Math.min(doc.length, doc.line(last).to + 1);
	}
	let end = doc.length;
	for (let n = first + 1; n <= doc.lines; n++) {
		if (!isTpl(doc.line(n).text)) continue;
		let j = n + 1;
		while (j <= doc.lines && !/^#{1,6} /.test(doc.line(j).text)) j++;
		let empty = true;
		for (let k = n + 1; k < j; k++) if (!blank(k)) empty = false;
		if (!empty) continue;
		// the blank lines right before it go too, all but one (a fresh line to write on is never hidden)
		let from = n;
		while (from - 2 >= first && blank(from - 1) && blank(from - 2)) from--;
		const lineFrom = doc.line(from);
		const lineTo = doc.line(j - 1);
		hidden.push({ from: lineFrom.from, to: lineTo.to });
		if (j > doc.lines) end = Math.max(start, lineFrom.from - 1);
		n = j - 1;
	}
	const items: { from: number; to: number; d: Decoration }[] = [];
	const atomic: { from: number; to: number }[] = [...hidden];
	for (const h of hidden) items.push({ from: h.from, to: h.to, d: Decoration.replace({ block: true }) });
	// ---- the AI Expansion card (1.19.0, ICOR-78): the AI's part under the person's words, one quiet card. Folded by
	// default to one row (the label, the first words, a fold button); open, the card on its lines (INKLINE's ik-aix
	// classes, which the theme draws). A daily note is the person's page: the AI's text shows when they ask for it.
	const docLines: string[] = [];
	for (let n = 1; n <= doc.lines; n++) docLines.push(doc.line(n).text);
	const span = aixSection(docLines);
	const aixShown = !!span && span.last > span.head && !hidden.some((h) => doc.line(span.head + 1).from >= h.from && doc.line(span.head + 1).from <= h.to);
	const aixHead = span && aixShown ? span.head + 1 : -1; // 1-based
	const gapLines = new Set<number>();
	if (span && aixShown) {
		const headLine = doc.line(aixHead);
		const endLine = doc.line(span.end + 1);
		// the blank lines between the person's words and the card fold away (shown again where the cursor is)
		let g = aixHead - 1;
		while (g > first && blank(g)) gapLines.add(g--);
		const words = headLine.from > start && g >= first;
		if (!aixOpen && words) {
			const excerpt = aixExcerpt(docLines, span);
			items.push({ from: headLine.from, to: endLine.to, d: Decoration.replace({ block: true, widget: new AixFoldRow(excerpt) }) });
			atomic.push({ from: headLine.from, to: endLine.to });
			hidden.push({ from: headLine.from, to: endLine.to });
			if (span.end + 1 >= doc.lines) end = Math.max(start, doc.line(Math.max(1, g)).to);
		} else {
			const lastN = span.last + 1;
			const edit = cursorLine >= aixHead && cursorLine <= lastN;
			const blanks = new Set(span.blanks.map((k) => k + 1));
			for (let n = aixHead; n <= lastN; n++) {
				const cls = ["ik-aix", "ik-aix--in"];
				if (n === aixHead) cls.push("ik-aix--first");
				if (n === lastN) cls.push("ik-aix--last");
				// the first blank line under the label is the 8 px room to the text; the others fold away
				if (blanks.has(n) && n !== cursorLine) cls.push(n === aixHead + 1 ? "ik-aix--blank ik-aix--space" : "ik-aix--blank");
				if (edit) cls.push("is-edit");
				const l = doc.line(n);
				items.push({ from: l.from, to: l.from, d: Decoration.line({ class: cls.join(" ") }) });
			}
			if (cursorLine !== aixHead) items.push({ from: headLine.from, to: headLine.to, d: Decoration.replace({ widget: new AixOpenLabel(words) }) });
			else items.push({ from: headLine.from, to: headLine.from, d: Decoration.line({ class: "iio-h iio-h2" }) });
		}
		// the blank line right above the card (or the folded row) is the 8 px room above it; the others fold to nothing
		// the blank lines under the open card, up to the next heading or the end, fold away too: the room under it is its own
		if (aixOpen || !words) for (let n = span.last + 2; n <= span.end + 1; n++) if (blank(n)) gapLines.add(n);
		for (const n of gapLines) if (n !== cursorLine) items.push({ from: doc.line(n).from, to: doc.line(n).from, d: Decoration.line({ class: n === aixHead - 1 ? "ik-aix-gap ik-aix-gap--space" : "ik-aix-gap" }) });
	}
	const isHidden = (pos: number) => hidden.some((h) => pos >= h.from && pos <= h.to);
	// the last line, when empty, says where to write ("Write…"), with or without the cursor in it
	const wl = doc.lineAt(Math.min(end, doc.length));
	const inAix = !!span && aixShown && wl.number >= aixHead && wl.number <= span.end + 1;
	if (doc.length && !wl.text.trim() && !isHidden(wl.from) && !inAix && !gapLines.has(wl.number)) items.push({ from: wl.from, to: wl.from, d: Decoration.line({ class: "iio-write" + (wl.number === cursorLine ? " is-here" : "") }) });
	// blank lines between the last words and that line are no room of their own at rest either (1.21.0: "an empty
	// tail with too much room"); they show where the cursor is
	if (doc.length && !wl.text.trim() && !inAix) {
		let n = wl.number - 1;
		while (n >= 1 && !doc.line(n).text.trim() && !isHidden(doc.line(n).from) && !gapLines.has(n)) {
			if (n !== cursorLine) items.push({ from: doc.line(n).from, to: doc.line(n).from, d: Decoration.line({ class: "iio-tail" }) });
			n--;
		}
	}
	const opened = new Set<string>();
	const seenPaths = new Map<string, number>(); // the mentions of each object so far: the same object twice opens on its own line (1.21.0)
	for (let n = 1; n <= doc.lines; n++) {
		const line = doc.line(n);
		if (isHidden(line.from) && line.length) {
			// a hidden line still counts its mentions, as nthMention does
			countHidden(line.text, ctx, seenPaths);
			continue;
		}
		const here = n === cursorLine;
		if (n === aixHead) {
			countHidden(line.text, ctx, seenPaths);
			continue; // drawn above (the label, or the raw heading where the cursor is)
		}
		const h = /^(#{1,6})\s/.exec(line.text);
		if (h) {
			countHidden(line.text, ctx, seenPaths); // a heading's links count as mentions too, as nthMention counts them
			items.push({ from: line.from, to: line.from, d: Decoration.line({ class: `iio-h iio-h${h[1]!.length}` }) });
			if (!here) items.push({ from: line.from, to: line.from + h[0].length, d: Decoration.replace({}) });
			continue;
		}
		let m: RegExpExecArray | null;
		const taken: [number, number][] = [];
		const free = (x: number, y: number) => !taken.some(([p, q]) => x < q && y > p);
		const take = (x: number, y: number) => taken.push([x, y]);
		const cb = /^(\s*)([-*+]) \[( |x|X)\] /.exec(line.text);
		const li = /^(\s*)([-*+]|\d+[.)])\s/.exec(line.text);
		// a list line drawn as Obsidian draws one: a round bullet (or its number) hanging in front, one indent per level
		const level = (s: string) => s.replace(/ {4}/g, "\t").replace(/ +/g, "").length;
		const hang = (lv: number) => ({ style: `padding-left: calc(${lv} * var(--list-indent, 2.25em) + 1.4em); text-indent: -1.4em; --iio-li-level: ${lv};` });
		// 2.3.0 (7.1, 7.2): a line that became an object inside this one wears its type's glyph in the front column at the
		// line's start, in place of its bullet (or checkbox), as in the note itself; never after its words
		const fAt = frontEmbedAt(line.text, ctx);
		// a task alone on its line: its circle is its glyph, in place of the bullet or the checkbox (2.3.0)
		const taskLine = fAt < 0 && taskRowLine(line.text, ctx);
		let front: { from: number; to: number } | null = null;
		if (cb) {
			// a nested task wears the same guides as a nested bullet: one per level, under its parent's mark (1.19.0)
			const lv = level(cb[1]!);
			items.push({ from: line.from, to: line.from, d: Decoration.line({ class: "iio-li iio-task" + (cb[3] === " " ? "" : " is-done") + (lv > 0 ? ` iio-li-nested iio-li-l${Math.min(4, lv)}` : "") }) });
			// written with spaces, the indent is drawn one list indent per level, like a tab (raw while the cursor is in it)
			if (lv > 0 && / /.test(cb[1]!) && !markerRevealed(focused, selection.ranges, line.from, line.from + cb[1]!.length)) items.push({ from: line.from, to: line.from + cb[1]!.length, d: Decoration.replace({ widget: new IndentSpace(lv) }) });
			const shut = !markerRevealed(focused, selection.ranges, line.from + cb[1]!.length, line.from + cb[0].length);
			if (fAt >= 0) front = shut ? { from: line.from + cb[1]!.length, to: line.from + cb[0].length } : { from: line.from + cb[0].length, to: line.from + cb[0].length };
			else if (shut && taskLine) items.push({ from: line.from + cb[1]!.length, to: line.from + cb[0].length, d: Decoration.replace({}) });
			else if (shut) items.push({ from: line.from + cb[1]!.length, to: line.from + cb[0].length, d: Decoration.replace({ widget: new Checkbox(cb[3] !== " ") }) });
			take(line.from, line.from + cb[0].length);
		} else if (li) {
			// 1.18.0: the bullet shows on the cursor's line too (so "- " becomes a bullet as it is typed); raw only while
			// the cursor is in the marker itself
			const raw = markerRevealed(focused, selection.ranges, line.from + li[1]!.length, line.from + li[0].length);
			items.push({ from: line.from, to: line.from, d: Decoration.line({ class: "iio-li" + (!raw && level(li[1]!) > 0 ? ` iio-li-nested iio-li-l${Math.min(4, level(li[1]!))}` : ""), attributes: raw ? {} : hang(level(li[1]!)) }) });
			if (fAt >= 0) front = raw ? { from: line.from + li[0].length, to: line.from + li[0].length } : { from: line.from, to: line.from + li[0].length };
			else if (!raw && taskLine) items.push({ from: line.from, to: line.from + li[0].length, d: Decoration.replace({}) });
			else if (!raw) items.push({ from: line.from, to: line.from + li[0].length, d: Decoration.replace({ widget: new Bullet(/^\d/.test(li[2]!) ? li[2]! : "") }) });
		} else if (fAt >= 0) {
			const at = line.from + frontRange(line.text).from;
			front = { from: at, to: at };
			items.push({ from: line.from, to: line.from, d: Decoration.line({ class: "iio-front-line" }) });
		}
		// a day ([[2027-01-08|jan 8]]): a small date chip that opens that day's note, always, even on the cursor's line
		const DAY = /\[\[(\d{4}-\d{2}-\d{2})(?:\|([^\]]*))?\]\]/g;
		while ((m = DAY.exec(line.text))) {
			const x = line.from + m.index;
			const y = x + m[0].length;
			take(x, y);
			atomic.push({ from: x, to: y });
			items.push({ from: x, to: y, d: Decoration.replace({ widget: new DateChip(m[1]!, m[2] || "") }) });
		}
		// links and embeds of objects (people, tasks, projects…): chips, always, even on the cursor's line
		const OBJ = /(!?)\[\[([^\]|#]+)(?:\|([^\]]*))?\]\]/g;
		const openHere: { path: string; typeId: string; alias: string; bare: boolean; key: string }[] = [];
		while ((m = OBJ.exec(line.text))) {
			if (IMAGE_OR_DAY(m[2]!)) continue;
			const info = ctx.resolve(m[2]!.trim());
			if (!info) {
				// a line that became an object whose note is gone (deleted, or never synced): a quiet "not found" tag
				// instead of the raw file name; the words stay the person's (1.21.0)
				if (m[1] === "!" && titledEmbedAt(line.text) === m.index && !here && !!pluginRef?.wasMade(m[2]!.trim())) {
					const x = line.from + m.index;
					const y = x + m[0].length;
					take(x, y);
					atomic.push({ from: x, to: y });
					items.push({ from: x, to: y, d: Decoration.replace({ widget: new MissingTag(m[2]!.trim()) }) });
				}
				continue;
			}
			const nth = seenPaths.get(info.path) ?? 0;
			seenPaths.set(info.path, nth + 1);
			const key = nestKey(info.path, nth);
			const x = line.from + m.index;
			const y = x + m[0].length;
			take(x, y);
			atomic.push({ from: x, to: y });
			const alone = aloneOnLine(line.text, m.index, m.index + m[0].length);
			const row = info.typeId === "planner-item" && alone;
			if (row) items.push({ from: line.from, to: line.from, d: Decoration.line({ class: "iio-taskrow" }) });
			// 2.3.0 (7.2): any other object alone on its line is an object line: its glyph in the front column
			else if (alone) items.push({ from: line.from, to: line.from, d: Decoration.line({ class: "iio-objrow" }) });
			// a line that became an object inside this one (its words, then the embed at its end, 1.18.0): the words are
			// its title, so the embed is drawn as the type's glyph alone, never a second copy of the words
			const tag = !row && m[1] === "!" && (titledEmbedAt(line.text) === m.index || titledBefore(line.text, m.index, m[3] || info.title));
			const circle = row || (tag && info.typeId === "planner-item");
			const pill = new NestedPill(m[2]!.trim(), m[3] || "", ctx.open.has(key), pluginRef ? taskDay(pluginRef, info.path, ctx.base) : "", row, circle && !!pluginRef && taskDone(pluginRef, info.path), tag, key);
			if (tag && front && m.index === fAt) {
				// 2.3.0: the glyph in the front column (in place of the marker); the embed and the space before it hidden
				const sp = m.index > 0 && /[ \t]/.test(line.text[m.index - 1]!) ? 1 : 0;
				items.push({ from: x - sp, to: y, d: Decoration.replace({}) });
				atomic.push({ from: x - sp, to: y });
				if (front.to > front.from) {
					items.push({ from: front.from, to: front.to, d: Decoration.replace({ widget: pill }) });
					atomic.push({ ...front });
				} else items.push({ from: front.from, to: front.from, d: Decoration.widget({ widget: pill, side: -1 }) });
			} else items.push({ from: x, to: y, d: Decoration.replace({ widget: pill }) });
			if (ctx.open.has(key) && !opened.has(key)) {
				opened.add(key);
				openHere.push({ ...info, alias: m[3] || "", bare: true, key });
			}
		}
		for (const o of openHere) items.push({ from: line.to, to: line.to, d: Decoration.widget({ widget: new PortalWidget(pluginRef!, o.path, o.typeId, false, true, o.alias, o.bare, false, 0, o.key), block: true, side: 1 }) });
		// pictures: ![[picture.png]] and ![alt](url)
		const IMG = /!\[\[([^\]|#]+\.(?:png|jpe?g|gif|webp|svg|avif|bmp))(?:\|[^\]]*)?\]\]|!\[[^\]]*\]\(([^)\s]+)\)/gi;
		while ((m = IMG.exec(line.text))) {
			const x = line.from + m.index;
			const y = x + m[0].length;
			take(x, y);
			if (!here) items.push({ from: x, to: y, d: Decoration.replace({ widget: new Picture(m[1] || "", m[2] || "") }) });
		}
		// other links: their words, as Live Preview draws them; raw ([[ ]] in text-3) only while the selection touches
		// that link's own range, not anywhere on its line (1.17.0, ICOR-75)
		LINK.lastIndex = 0;
		while ((m = LINK.exec(line.text))) {
			const a = line.from + m.index;
			const b = a + m[0].length;
			if (!free(a, b)) continue;
			take(a, b);
			const shownFrom = m[3] !== undefined ? b - 2 - m[3].length : a + 2 + (m[1] ? 1 : 0);
			if (!linkRevealed(focused, selection.ranges, a, b)) {
				items.push({ from: a, to: shownFrom, d: Decoration.replace({}) });
				items.push({ from: shownFrom, to: b - 2, d: Decoration.mark({ class: "iio-link cm-hmd-internal-link", attributes: { "data-target": m[2]! } }) });
				items.push({ from: b - 2, to: b, d: Decoration.replace({}) });
			} else {
				items.push({ from: a, to: shownFrom, d: Decoration.mark({ class: "iio-link__mark cm-formatting-link" }) });
				items.push({ from: shownFrom, to: b - 2, d: Decoration.mark({ class: "iio-link iio-link--raw", attributes: { "data-target": m[2]! } }) });
				items.push({ from: b - 2, to: b, d: Decoration.mark({ class: "iio-link__mark cm-formatting-link" }) });
			}
		}
		// inline code, bold, italic: the marks hidden, the words styled
		const INLINE: [RegExp, number, string][] = [
			[/`([^`\n]+)`/g, 1, "iio-code"],
			[/\*\*([^*\n]+)\*\*|__([^_\n]+)__/g, 2, "iio-strong"],
			[/(?<![*\w])\*([^*\n]+)\*(?!\*)|(?<![_\w])_([^_\n]+)_(?![_\w])/g, 1, "iio-em"],
		];
		for (const [re, w, cls] of INLINE) {
			re.lastIndex = 0;
			while ((m = re.exec(line.text))) {
				const x = line.from + m.index;
				const y = x + m[0].length;
				if (!free(x, y)) continue;
				take(x, y);
				if (!here) {
					items.push({ from: x, to: x + w, d: Decoration.replace({}) });
					items.push({ from: x + w, to: y - w, d: Decoration.mark({ class: cls }) });
					items.push({ from: y - w, to: y, d: Decoration.replace({}) });
				} else items.push({ from: x, to: y, d: Decoration.mark({ class: cls }) });
			}
		}
	}
	const decos = Decoration.set(items.map((it) => it.d.range(it.from, it.to)), true);
	atomic.sort((x, y) => x.from - y.from || x.to - y.to);
	const hb = new RangeSetBuilder<Decoration>();
	for (const h of atomic) {
		try {
			hb.add(h.from, h.to, Decoration.replace({}));
		} catch {
			// overlapping ranges are skipped
		}
	}
	return { decos, hidden: hb.finish(), start, end, focused };
}

// what an object's editor knows for its look: its own flag, how links resolve, what is opened inside it
const lookCtx = Facet.define<Omit<LookCtx, "open">, Omit<LookCtx, "open">>({ combine: (v) => v[0] || { path: "", heads: () => ["Original Text", "AI Expansion"], base: "", resolve: () => null } });
// whether this object's AI expansion is open (1.19.0, ICOR-78): remembered per entry in Objects' data
const aixSet = StateEffect.define<boolean>();
const aixOpenField = StateField.define<boolean>({
	create: (s) => !!pluginRef?.aixIsOpen(s.facet(lookCtx).path),
	update(v, tr) {
		for (const e of tr.effects) if (e.is(aixSet)) v = e.value;
		return v;
	},
});
const nestedOpen = StateField.define<Set<string>>({
	create: () => new Set(),
	update(v, tr) {
		let next = v;
		for (const e of tr.effects) {
			if (e.is(unfold)) next = new Set([...next, e.value]);
			else if (e.is(fold)) next = new Set([...next].filter((p) => p !== e.value));
		}
		// renamed while open inside this object: it stays open under its new name
		// renamed while open inside this object: it stays open under its new name, remapped when the plugin announces the
		// change (refreshPortals); the lookup has no side effect (1.21.3)
		if (pluginRef && tr.effects.some((e) => e.is(refreshPortals)) && [...next].some((k) => pluginRef!.renamedPath(nestPath(k)) !== undefined)) next = new Set([...next].map((k) => renamedKey(k)));
		return next;
	},
});

const lookField = StateField.define<Look>({
	create: (s) => look(s.doc, s.selection, false, { ...s.facet(lookCtx), open: s.field(nestedOpen, false) || new Set() }, s.field(aixOpenField, false) ?? false),
	update: (v, tr) => {
		let focused = v.focused;
		let openChanged = false;
		let aixOpen = tr.startState.field(aixOpenField, false) ?? false;
		for (const e of tr.effects) {
			if (e.is(focusEffect)) focused = e.value;
			if (e.is(unfold) || e.is(fold) || e.is(refreshPortals)) openChanged = true;
			if (e.is(aixSet)) {
				aixOpen = e.value;
				openChanged = true;
			}
		}
		if (!(tr.docChanged || tr.selection || focused !== v.focused || openChanged)) return v;
		// what is opened inside, from the effects (a field may not read another field's new value here)
		const open = new Set([...(tr.startState.field(nestedOpen, false) || [])].map((k) => renamedKey(k)));
		for (const e of tr.effects) {
			if (e.is(unfold)) open.add(e.value);
			else if (e.is(fold)) open.delete(e.value);
		}
		return look(tr.newDoc, tr.newSelection, focused, { ...tr.startState.facet(lookCtx), open }, aixOpen);
	},
	provide: (f) => [EditorView.decorations.from(f, (l) => l.decos), EditorView.atomicRanges.of((v) => v.state.field(f).hidden)],
});

function bounds(state: EditorState): { start: number; end: number } {
	const l = state.field(lookField, false);
	return l ? { start: l.start, end: Math.min(l.end, state.doc.length) } : { start: 0, end: state.doc.length };
}

const markdownLook = [nestedOpen, aixOpenField, lookField];

// ---- the AI Expansion card's widgets (1.19.0, ICOR-78) ----
// INKLINE's AI glyph (the kit's `sparkle`): our own drawing, coloured by the theme (--aix-glyph)
function aixLabel(parent: HTMLElement): HTMLElement {
	const el = parent.createSpan({ cls: "ik-aix__label" });
	const svg = el.createSvg("svg", { cls: ["ik-aix__glyph", "svg-icon"], attr: { viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.75", "stroke-linecap": "round", "aria-hidden": "true" } });
	svg.createSvg("path", { attr: { d: "M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6" } });
	el.createSpan({ cls: "ik-aix__k", text: "AI expansion" });
	return el;
}

// Opens or folds the AI expansion of the object whose editor holds `dom`, and remembers it for that entry.
// The end of the person's words above the folded row: the last line before it that is not blank.
const wordsEnd = (view: EditorView, row: HTMLElement): number => {
	const doc = view.state.doc;
	let n = doc.lineAt(Math.max(0, view.posAtDOM(row) - 1)).number;
	while (n > 1 && !doc.line(n).text.trim()) n--;
	return doc.line(n).to;
};
const aixView = (dom: HTMLElement): EditorView | null => {
	const root = dom.closest<HTMLElement>(".cm-editor");
	return root ? EditorView.findFromDOM(root) : null;
};
function aixToggle(dom: HTMLElement, open: boolean, focusAfter: boolean): void {
	const view = aixView(dom);
	if (!view) return;
	pluginRef?.setAixOpen(view.state.facet(lookCtx).path, open);
	view.dispatch({ effects: aixSet.of(open) });
	// folded: a cursor that was in the AI's text would type into what is now hidden; it goes to the end of the words
	if (!open) {
		const row = view.dom.querySelector<HTMLElement>(".ik-aix--fold");
		const at = row ? wordsEnd(view, row) : bounds(view.state).end;
		if (view.state.selection.main.head > at) view.dispatch({ selection: { anchor: at } });
	}
	if (focusAfter) window.requestAnimationFrame(() => view.dom.querySelector<HTMLElement>(open ? ".ik-aix__label .ik-aix__tg" : ".ik-aix--fold")?.focus());
}

// a button inside an editor: a press never moves the cursor, a click or Enter / Space acts
function aixButton(el: HTMLElement, act: (byKey: boolean) => void, keys?: (e: KeyboardEvent) => boolean): void {
	el.addEventListener("mousedown", (e) => {
		e.preventDefault();
		e.stopPropagation();
	});
	el.addEventListener("click", (e) => {
		e.preventDefault();
		e.stopPropagation();
		act(false);
	});
	el.addEventListener("keydown", (e) => {
		if (e.key === "Enter" || e.key === " ") {
			e.preventDefault();
			e.stopPropagation();
			act(true);
			return;
		}
		if (keys?.(e)) {
			e.preventDefault();
			e.stopPropagation();
		}
	});
}

// Folded: one 40 px row, the whole row a button (the label, the first words, a right chevron)
class AixFoldRow extends WidgetType {
	constructor(private excerpt: string) {
		super();
	}
	override eq(o: AixFoldRow): boolean {
		return o.excerpt === this.excerpt;
	}
	override ignoreEvent(): boolean {
		return true;
	}
	override get estimatedHeight(): number {
		return 56;
	}
	toDOM(): HTMLElement {
		const slot = createDiv({ cls: "ik-aix-slot" });
		const row = slot.createDiv({ cls: "ik-aix ik-aix--fold", attr: { role: "button", tabindex: "0", "aria-expanded": "false", "aria-label": "Show the AI expansion" } });
		aixLabel(row);
		row.createSpan({ cls: "ik-aix__ex", text: this.excerpt });
		setIcon(row.createSpan({ cls: "ik-aix__tg", attr: { "aria-hidden": "true" } }), "chevron-right");
		aixButton(row, (byKey) => aixToggle(row, true, byKey), (e) => {
			const view = aixView(row);
			if (!view) return false;
			if (e.key === "ArrowUp") {
				// back to the end of the person's words
				view.focus();
				view.dispatch({ selection: { anchor: wordsEnd(view, row) }, scrollIntoView: true });
				return true;
			}
			if (e.key === "ArrowDown" || e.key === "Escape") {
				const p = pluginRef?.portals.find((x) => x.view === view);
				if (!p) return false;
				if (e.key === "Escape") p.exitBack();
				else p.exit("down");
				return true;
			}
			return false;
		});
		return slot;
	}
}

// Open: the label row ends in the same button, a down chevron
class AixOpenLabel extends WidgetType {
	constructor(private canFold: boolean) {
		super();
	}
	override eq(o: AixOpenLabel): boolean {
		return o.canFold === this.canFold;
	}
	override ignoreEvent(e: Event): boolean {
		return !!(e.target as HTMLElement | null)?.closest?.(".ik-aix__tg");
	}
	toDOM(): HTMLElement {
		const wrap = createSpan();
		const label = aixLabel(wrap);
		if (this.canFold) {
			const tg = label.createSpan({ cls: "ik-aix__tg", attr: { role: "button", tabindex: "0", "aria-expanded": "true", "aria-label": "Hide the AI expansion" } });
			setIcon(tg, "chevron-down");
			aixButton(tg, (byKey) => aixToggle(tg, false, byKey));
		}
		return label;
	}
}
