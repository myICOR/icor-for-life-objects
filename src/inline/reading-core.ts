// Reading view of a daily note (1.11.1): the pure part, no Obsidian. Obsidian renders the lines of one paragraph as
// pieces with a <br> between them; a line whose words end in the embed of an object is drawn as the object's box, the
// line's words as its title, the same box as in editing view.

// One child of a rendered paragraph: a line break, an embed (of an object or of something else), text (blank or not),
// or any other element (a link, a pill, bold words…).
export type Piece = { kind: "br" } | { kind: "embed"; object: boolean } | { kind: "text"; blank: boolean } | { kind: "other" };

// One line of a paragraph: its pieces [from, to), the <br> that ends it (null on the last line), and the object embed
// it ends in (null when it ends in none). `words`: something stands before that embed (the line is its title).
export interface PlannedLine { from: number; to: number; br: number | null; embed: number | null; words: boolean }

export function planLines(pieces: Piece[]): PlannedLine[] {
	const out: PlannedLine[] = [];
	let from = 0;
	const close = (to: number, br: number | null) => {
		let embed: number | null = null;
		// the last object embed of the line, with nothing but blank text after it
		for (let i = to - 1; i >= from; i--) {
			const p = pieces[i]!;
			if (p.kind === "text" && p.blank) continue;
			if (p.kind === "embed" && p.object) embed = i;
			break;
		}
		let words = false;
		if (embed !== null) for (let i = from; i < embed; i++) {
			const p = pieces[i]!;
			if (!(p.kind === "text" && p.blank) && p.kind !== "br") words = true;
		}
		out.push({ from, to, br, embed, words });
	};
	pieces.forEach((p, i) => {
		if (p.kind !== "br") return;
		close(i, i);
		from = i + 1;
	});
	close(pieces.length, null);
	return out;
}

// One child of a rendered paragraph as a piece of its line.
export function pieceOf(n: Node, isObject: (embed: Element) => boolean): Piece {
	if (n.nodeType === 3) return { kind: "text", blank: !(n.textContent || "").trim() };
	const e = n as HTMLElement;
	if (e.tagName === "BR") return { kind: "br" };
	if (e.matches?.(".internal-embed")) return { kind: "embed", object: isObject(e) };
	return { kind: "other" };
}

// A paragraph's or a list item's children: the item's own marks (Obsidian's fold arrow, bullet, task checkbox) before
// its words, its words (the lines), and its nested lists after them. Only the words are planned into lines and boxes.
export function splitItem(children: Node[]): { lead: Node[]; nodes: Node[]; nested: Node[] } {
	const el = (n: Node) => (n.nodeType === 1 ? (n as HTMLElement) : null);
	const mark = (n: Node) => !!el(n)?.matches(".list-collapse-indicator, .list-bullet, .task-list-item-checkbox");
	const sub = (n: Node) => /^(UL|OL)$/.test(el(n)?.tagName || "");
	return { lead: children.filter(mark), nodes: children.filter((n) => !mark(n) && !sub(n)), nested: children.filter(sub) };
}

/** The sizers of a note's own editing and reading view, never those of a note embedded in it (1.11.1: the day's week
 *  strip and weekday were drawn into every journal entry embedded on a daily note, and into Obsidian's preview of it). */
export function ownSizers(container: HTMLElement): HTMLElement[] {
	return Array.from(container.querySelectorAll<HTMLElement>(".cm-sizer, .markdown-preview-sizer")).filter(
		(s) => !s.parentElement?.closest(".markdown-embed, .internal-embed, .iio-portal, .iio-read"),
	);
}

// The objects counted as mentions above a line, the way editing view counts them (portal.ts, find): one per line, on a
// line whose words end in an embed (`words ![[object]]`) or a line that is only an embed; an embed inside a sentence
// is no mention. Each line's embed target, in order.
const TITLED = /^[ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?(.*\S)[ \t]+!\[\[([^\]|#^]+)(?:\|[^\]]*)?\]\][ \t]*$/;
const EMBED_ONLY = /^[ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+)?!\[\[([^\]|#^]+)(?:\|[^\]]*)?\]\][ \t]*$/;
export function objectLineTargets(lines: string[]): string[] {
	const out: string[] = [];
	for (const l of lines) {
		const e = EMBED_ONLY.exec(l);
		if (e) {
			out.push((e[1] ?? "").trim());
			continue;
		}
		const t = TITLED.exec(l);
		if (t && !(t[1] ?? "").includes("![[")) out.push((t[2] ?? "").trim());
	}
	return out;
}
