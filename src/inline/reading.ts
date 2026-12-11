import { Component, Keymap, MarkdownPostProcessorContext, MarkdownRenderChild, MarkdownRenderer, TFile, setIcon } from "obsidian";
import type InlineObjects from "./inline";
import { foldGlyph, icon, taskCircle, taskDay, taskDone, taskLate, titleOf, twinHover } from "./portal";
import { drawValueRow, hasProperties } from "./props";
import { ChainsWhileDrawing, nestVerdict, objectWords, splitNote } from "./logic";
import { objectLineTargets, pieceOf, planLines, splitItem } from "./reading-core";

// Reading view of a daily note (1.11.1): a line that became an object reads as the same box as in editing view. Its
// words are the title, the type at the right end of the title row, the quiet properties row, the object's words. Never
// Obsidian's embed of the note (its file name as a header, its own page head, the template's "Original Text").
// A post-processor on the daily note's own sections (public API); the box's words are rendered by a
// MarkdownRenderChild that lives as long as the section and draws again when the object changes.
export function drawReading(inline: InlineObjects, el: HTMLElement, ctx: MarkdownPostProcessorContext): void {
	// 2.4.2: a canvas card too (a text card read, a note on a card), as in its editor since 2.4.1. A text card renders
	// with no source path: its canvas is the note.
	const host = (ctx as unknown as { containerEl?: HTMLElement }).containerEl;
	const source = ctx.sourcePath || canvasPathOf(inline, host ?? el);
	if (!inline.inScope(source)) return;
	// 1.21.0: in every note; inside a box's words the same as in the note (task rows, pills, boxes), never a box of a
	// note inside itself and never deeper than MAX_NEST (a quiet row with "Open" instead)
	const chain = readChain(el, source);
	// task rows last: a row takes away the line break beside it, which the boxes below still need to find the lines
	const rows = () => taskRowsIn(inline, el, source, inline.baseDateFor(chain[0] || source));
	pills(inline, el, source);
	missingTags(inline, el, source);
	const embeds = Array.from(el.querySelectorAll<HTMLElement>(".internal-embed"));
	if (!embeds.length) return void rows();
	// which mention of an object each line is (the closed memory counts them one by one): the lines above this section
	const info = ctx.getSectionInfo(el);
	const before = info ? objectLineTargets(info.text.split("\n").slice(0, info.lineStart)) : [];
	const counted = new Map<string, number>();
	const nthOf = (path: string): number => {
		if (!counted.has(path)) counted.set(path, before.filter((t) => inline.store.resolve(t, source)?.path === path).length);
		const n = counted.get(path)!;
		counted.set(path, n + 1);
		return n;
	};
	const objectOf = (e: Element): { file: TFile; type: string } | null => {
		if (!e.matches(".internal-embed")) return null;
		const target = (e.getAttribute("src") || "").split(/[#^|]/)[0]?.trim() || "";
		const file = target ? inline.store.resolve(target, source) : null;
		const type = file ? inline.store.typeOf(file) : null;
		return file && type && file.path !== source ? { file, type } : null;
	};
	const containers = new Set<HTMLElement>();
	for (const e of embeds) if (e.parentElement && /^(P|LI)$/.test(e.parentElement.tagName) && objectOf(e)) containers.add(e.parentElement);
	for (const container of containers) {
		// a list item's own marks (its fold arrow, bullet, checkbox) and its nested lists stay around its lines
		const { lead, nodes, nested } = splitItem(Array.from(container.childNodes));
		const pieces = nodes.map((n) => pieceOf(n, (e) => !!objectOf(e)));
		const lines = planLines(pieces);
		if (!lines.some((l) => l.embed !== null)) continue;
		const inList = container.tagName === "LI";
		const out: Node[] = [];
		let para: HTMLElement | null = null;
		for (const ln of lines) {
			if (ln.embed === null) {
				const part = nodes.slice(ln.from, ln.to);
				if (!part.length && ln.br === null) continue;
				if (!para) {
					para = inList ? createSpan({ cls: "iio-read-line" }) : createEl("p");
					out.push(para);
				}
				para.append(...part);
				if (ln.br !== null) para.append(nodes[ln.br]!);
				continue;
			}
			// the line's break before the box is the box's edge now
			if (para?.lastChild?.nodeName === "BR") para.lastChild.remove();
			para = null;
			const embed = nodes[ln.embed] as HTMLElement;
			const obj = objectOf(embed)!;
			const words = ln.words ? trimmed(nodes.slice(ln.from, ln.embed)) : [];
			const alias = (embed.getAttribute("alt") || "").trim();
			const shown = alias && alias !== (embed.getAttribute("src") || "").trim() ? alias : "";
			const nth = nthOf(obj.file.path);
			const verdict = nestVerdict(obj.file.path, chain);
			if (verdict !== "ok") {
				out.push(stubBox(inline, obj.file, obj.type, words, shown, verdict));
				embed.remove();
				continue;
			}
			// inside a box's words a nested object starts folded to its title row, as in editing view (where it is a tag
			// until ⌘. opens it); opened here it stays open while the app runs (1.21.0)
			const inner = chain.length > 1;
			const openKey = `${chain.join("\u0000")}\u0000${obj.file.path}\u0000${nth}`;
			const closed = inner ? !readOpen.has(openKey) : inline.isClosed(source, obj.file.path, nth);
			const box = createDiv({ cls: "iio-read" + (closed ? " is-closed" : ""), attr: { "data-path": obj.file.path } });
			box.style.setProperty("--iio-type", inline.store.color(obj.type));
			box.style.setProperty("--iio-glyph", inline.store.glyph(obj.type));
			ctx.addChild(new ReadBox(inline, box, obj.file, obj.type, words, shown, closed, source, nth, [...chain, obj.file.path], inner ? openKey : ""));
			out.push(box);
			embed.remove();
		}
		// what is left of a paragraph that was only blank text and breaks goes
		const kept = out.filter((n) => !(n.instanceOf(HTMLElement) && !n.matches(".iio-read") && !(n.textContent || "").trim() && !n.querySelector("img, .internal-embed, a, span")));
		if (inList) {
			container.empty();
			container.append(...lead, ...kept, ...nested);
		} else container.replaceWith(...kept);
	}
	rows();
}

// A line that became an object whose note is gone: a quiet "not found" at the end of its words, as in editing view,
// never Obsidian's "not created yet" card (1.21.0). An embed alone on its line stays Obsidian's.
// The canvas a card sits on (2.4.2): the canvas view that holds it.
function canvasPathOf(inline: InlineObjects, el: HTMLElement): string {
	const node = el.closest?.(".canvas-node");
	if (!node) return "";
	for (const leaf of inline.app.workspace.getLeavesOfType("canvas")) {
		const v = leaf.view as unknown as { containerEl?: HTMLElement; file?: TFile | null };
		if (v.containerEl?.contains(node)) return v.file?.path ?? "";
	}
	return "";
}

function missingTags(inline: InlineObjects, el: HTMLElement, source: string): void {
	for (const e of Array.from(el.querySelectorAll<HTMLElement>(".internal-embed"))) {
		if (e.closest(".iio-read__body")) continue;
		const target = (e.getAttribute("src") || "").split(/[#^|]/)[0]?.trim() || "";
		if (!target || /\.[a-z0-9]+$/i.test(target) && !/\.md$/i.test(target)) continue;
		if (inline.store.resolve(target, source) || !inline.wasMade(target)) continue;
		const prev = sibling(e, -1);
		const next = sibling(e, 1);
		if (!prev || prev.nodeName === "BR" || (next && next.nodeName !== "BR")) continue;
		const tag = createSpan({ cls: "iio-missing", text: "not found" });
		tag.setAttribute("aria-label", `The note “${target}” is not there any more`);
		if (prev.nodeType === 3) prev.textContent = (prev.textContent || "").replace(/\s+$/, "");
		e.replaceWith(tag);
	}
}

// The words before the embed, without the blank at their ends.
function trimmed(part: Node[]): Node[] {
	const nodes = [...part];
	const first = nodes[0];
	if (first?.nodeType === 3) first.textContent = (first.textContent || "").replace(/^\s+/, "");
	const last = nodes[nodes.length - 1];
	if (last?.nodeType === 3) last.textContent = (last.textContent || "").replace(/\s+$/, "");
	return nodes.filter((n) => n.nodeType !== 3 || n.textContent);
}

class ReadBox extends MarkdownRenderChild {
	private body: HTMLElement | null = null;
	private props: HTMLElement | null = null;
	private drawing = 0;
	private shownWords: Component | null = null; // what the last drawing of the words rendered (its links, embeds)
	private tasks = new Set<string>(); // the tasks shown as rows: their day or done state changes the box too

	constructor(private inline: InlineObjects, box: HTMLElement, private file: TFile, private type: string, private words: Node[], private shown: string, private closed: boolean, private source: string, private nth = 0, private chain: string[] = [], private openKey = "") {
		super(box);
	}

	override onload(): void {
		const p = this.inline;
		const box = this.containerEl;
		const head = box.createDiv({ cls: "iio-read__head" });
		// the fold arrow in the gutter, as in editing view (1.17.0, ICOR-75): always there, so an object never reads as a
		// plain line; a click folds it to its title row or opens it, and the note remembers it as editing view does
		// 1.18.0: the fold toggle is the object's type icon in its colour (dim when folded), no chevron
		const fold = head.createSpan({ cls: "iio-row__fold", attr: { role: "button", tabindex: "0" } });
		const label = this.type === "planner-item" ? "Task" : p.store.label(this.type) || "";
		const name = titleOf(p, this.file, this.shown);
		const setFold = () => {
			box.toggleClass("is-closed", this.closed);
			foldGlyph(p, this.type, fold, !this.closed, name, this.file);
		};
		setFold();
		const flip = (e: Event) => {
			e.preventDefault();
			e.stopPropagation();
			this.closed = !this.closed;
			setFold();
			if (this.openKey) {
				if (this.closed) readOpen.delete(this.openKey);
				else {
					readOpen.add(this.openKey);
					// kept small: the oldest opened go first
					while (readOpen.size > 300) readOpen.delete(readOpen.values().next().value as string);
				}
				if (!this.closed && !this.drawn) void this.draw();
			} else p.setClosed(this.source, this.file.path, this.nth, this.closed);
		};
		fold.addEventListener("click", flip);
		fold.addEventListener("keydown", (e) => {
			if (e.key === "Enter" || e.key === " ") flip(e);
		});
		// a task made from a line with links (2.2.0): its circle before its words, as in editing view
		if (this.type === "planner-item") {
			box.addClass("iio-read--task");
			taskCircle(head.createSpan({ cls: "iio-check-round", attr: { "aria-hidden": "true" } }), taskDone(p, this.file.path));
		}
		const title = head.createDiv({ cls: "iio-read__title" });
		if (this.words.length) title.append(...this.words);
		else title.setText(name);
		// the type at the right end of the title row, as in editing view: its glyph, its word on hover; a click opens the
		// object (⌘: in a new tab)
		// 1.18.0: the type word alone, quiet, as a Linked-mentions row (the icon is the fold toggle at the row's start)
		const tag = head.createSpan({ cls: "iio-read__type", attr: { role: "link", tabindex: "0", "aria-label": `${label}: open ${name}` } });
		tag.createSpan({ cls: "iio-read__typeword", text: label });
		const open = (e: MouseEvent | KeyboardEvent) => {
			e.preventDefault();
			void p.app.workspace.openLinkText(this.file.path, this.source, Keymap.isModEvent(e));
		};
		tag.addEventListener("click", open);
		tag.addEventListener("keydown", (e) => {
			if (e.key === "Enter") open(e);
		});
		// the properties line and the words hang from one rule under the title row, 17 px in (folded: hidden)
		const rule = box.createDiv({ cls: "iio-read__rule" });
		if (hasProperties(p, this.type)) this.props = rule.createDiv({ cls: "iio-read__props iio-read__meta" });
		this.body = rule.createDiv({ cls: "iio-read__body" });
		// a folded nested box draws its words only once it is opened (a long chain of boxes costs nothing folded)
		if (!(this.openKey && this.closed)) void this.draw();
		this.registerEvent(
			p.app.metadataCache.on("changed", (f) => {
				if ((f.path === this.file.path || this.tasks.has(f.path)) && this.drawn) void this.draw();
			}),
		);
	}

	private drawn = false;
	private async draw(): Promise<void> {
		const p = this.inline;
		this.drawn = true;
		// one drawing at a time: a newer one (two changes close together) makes an older one stop after each wait
		const n = ++this.drawing;
		const stale = () => n !== this.drawing || !this.body;
		const text = await p.app.vault.cachedRead(this.file);
		if (stale()) return;
		if (this.props) {
			const row = createDiv();
			const has = await drawValueRow(p, this.file, this.type, row);
			if (stale()) return;
			this.props.empty();
			this.props.append(...Array.from(row.childNodes));
			this.props.toggleClass("is-empty", !has);
		}
		const words = objectWords(splitNote(text).body, p.store.heads(this.type)).join("\n");
		const into = createDiv();
		const child = new Component();
		if (words.trim()) {
			this.addChild(child);
			// the boxes drawn inside these words know what is open around them (the chain), so a note never shows
			// inside itself (1.21.0)
			readChains.set(into, this.chain);
			// the fallback by note holds only while these words are drawn (a renderer may draw away from the page): never
			// afterwards, so the note opened or previewed on its own is never taken for one inside this box (1.21.0)
			await chainBySource.during(this.file.path, this.chain, () => MarkdownRenderer.render(p.app, words, into, this.file.path, child));
			if (stale()) return void this.removeChild(child);
			this.tasks = taskRowsIn(p, into, this.file.path, p.baseDateFor(this.source));
		}
		if (this.shownWords) this.removeChild(this.shownWords);
		this.shownWords = words.trim() ? child : null;
		const body = this.body!;
		body.empty();
		readChains.set(body, this.chain);
		body.append(...Array.from(into.childNodes));
		body.toggleClass("is-empty", !words.trim());
	}

}

// A task alone on its line is a row, as in editing view: the circle, its words, its day as a word with the calendar
// at the row's right end. In a note's own words and in a box's words alike (1.21.0: it was only inside boxes, so a
// task alone in a note read as a plain link with an icon). Returns the tasks drawn as rows.
function taskRowsIn(p: InlineObjects, body: HTMLElement, source: string, base: string): Set<string> {
	const found = new Set<string>();
	for (const row of Array.from(body.querySelectorAll<HTMLElement>(".iio-read-task[data-path]"))) found.add(row.dataset.path!);
	for (const a of Array.from(body.querySelectorAll<HTMLAnchorElement>("a.internal-link"))) {
		if (a.closest(".iio-read-task, .internal-embed")) continue;
		const href = (a.getAttribute("data-href") || a.getAttribute("href") || "").split(/[#^|]/)[0] || "";
		const f = href ? p.store.resolve(href, source) : null;
		if (!f || !f.path.startsWith("07 Planner/")) continue;
		const prev = sibling(a, -1);
		const next = sibling(a, 1);
		if ((prev && prev.nodeName !== "BR") || (next && next.nodeName !== "BR")) continue;
		found.add(f.path);
		const row = createDiv({ cls: "iio-read-task" + (taskDone(p, f.path) ? " is-done" : ""), attr: { "data-path": f.path } });
		row.style.setProperty("--iio-type", p.store.color("planner-item"));
		row.style.setProperty("--iio-glyph", p.store.glyph("planner-item"));
		taskCircle(row.createSpan({ cls: "iio-check-round", attr: { "aria-hidden": "true" } }), taskDone(p, f.path));
		a.replaceWith(row);
		// a row, not a typed link: its words in the text colour, as in editing view
		a.addClass("iio-read-task__title");
		a.removeAttribute("data-ico-type");
		a.removeAttribute("style");
		row.append(a);
		const day = taskDay(p, f.path, base);
		if (day) {
			const d = row.createSpan({ cls: "iio-pill__day" + (taskLate(p, f.path) ? " is-late" : "") });
			setIcon(d.createSpan({ cls: "iio-pill__dayicon", attr: { "aria-hidden": "true" } }), "calendar");
			d.appendText(day);
		}
		// the row is a line of its own: the break beside it goes
		if (next?.nodeName === "BR") (next as ChildNode).remove();
		else if (prev?.nodeName === "BR") (prev as ChildNode).remove();
	}
	return found;
}

// ---- nesting in reading view (1.21.0) ----
// What is open around a place: set on the words of each box (while they are drawn, and once they are in the box), and
// by note as a fallback for a renderer that draws away from the page first.
const readChains = new WeakMap<HTMLElement, string[]>();
const readOpen = new Set<string>(); // nested boxes opened in reading view, by chain, object and mention
const chainBySource = new ChainsWhileDrawing();

function readChain(el: HTMLElement, source: string): string[] {
	for (let n: HTMLElement | null = el; n; n = n.parentElement) {
		const c = readChains.get(n);
		if (c) return c;
	}
	return chainBySource.get(source) ?? [source];
}

// A box that cannot open here (already open around it, or too deep): its title row and a quiet "Open".
function stubBox(p: InlineObjects, file: TFile, type: string, words: Node[], shown: string, verdict: "cycle" | "deep"): HTMLElement {
	const box = createDiv({ cls: "iio-read iio-read--stub", attr: { "data-path": file.path } });
	box.style.setProperty("--iio-type", p.store.color(type));
	box.style.setProperty("--iio-glyph", p.store.glyph(type));
	const head = box.createDiv({ cls: "iio-read__head" });
	const name = titleOf(p, file, shown);
	const glyph = head.createSpan({ cls: "iio-row__fold" });
	foldGlyph(p, type, glyph, false, name, file);
	const title = head.createDiv({ cls: "iio-read__title" });
	if (words.length) title.append(...words);
	else title.setText(name);
	const row = box.createDiv({ cls: "iio-portal__stub" });
	row.createSpan({ cls: "iio-portal__stubtext", text: verdict === "cycle" ? "Already open above" : "Nested too deep to show here" });
	const open = row.createSpan({ cls: "iio-portal__stubopen", text: "Open", attr: { role: "link", tabindex: "0", "aria-label": `Open ${name} in its own tab` } });
	const go = (e: Event) => {
		e.preventDefault();
		void p.app.workspace.openLinkText(file.path, "", "tab");
	};
	open.addEventListener("click", go);
	open.addEventListener("keydown", (e) => {
		if (e.key === "Enter") go(e);
	});
	return box;
}

// The node beside one, skipping blank text (-1 before, 1 after).
function sibling(n: Node, dir: -1 | 1): Node | null {
	let s = dir < 0 ? n.previousSibling : n.nextSibling;
	while (s && s.nodeType === 3 && !(s.textContent || "").trim()) s = dir < 0 ? s.previousSibling : s.nextSibling;
	return s;
}

// A link to an object made on this page, or one standing alone on its line, reads as its pill, as in editing view: the
// type's icon and the title in a 22 px box of the type's colour. Other links stay links.
function pills(inline: InlineObjects, el: HTMLElement, source: string): void {
	for (const a of Array.from(el.querySelectorAll<HTMLAnchorElement>("a.internal-link"))) {
		if (a.closest(".iio-read__body, .internal-embed, .iio-read-task")) continue;
		const href = (a.getAttribute("data-href") || a.getAttribute("href") || "").split(/[#^|]/)[0] || "";
		const f = href ? inline.store.resolve(href, source) : null;
		const t = f ? inline.store.typeOf(f) : null;
		if (!f || !t || f.path === source) continue;
		const prev = sibling(a, -1);
		const next = sibling(a, 1);
		const alone = (!prev || prev.nodeName === "BR") && (!next || next.nodeName === "BR");
		if (alone && f.path.startsWith("07 Planner/")) continue; // a task alone on its line becomes a row (taskRowsIn)
		if (!inline.madeFrom(f, source) && !alone) continue;
		a.removeAttribute("data-ico-type");
		a.removeAttribute("style");
		a.addClass("iio-pill", "iio-read-pill");
		a.style.setProperty("--iio-type", inline.store.color(t));
		const words = a.textContent || "";
		a.empty();
		icon(inline, t, a, f);
		a.createSpan({ cls: "iio-pill__title", text: words });
		twinHover(a, f.path);
	}
}
