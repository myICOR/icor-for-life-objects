// Pure logic for inline objects: no Obsidian, no DOM. Everything here is tested in test/logic.test.mjs.

import { dayLabel, relDay } from "../daylabel";
export interface LinkDef { to: string; many?: boolean }
export interface TypeDef {
	label?: string;
	folder?: string | null;
	template?: string | null;
	color?: string;
	icon?: string | null;
	owner?: string;
	required?: string[];
	fields?: string[];
	values?: Record<string, string[]>;
	labels?: Record<string, Record<string, string>>;
	links?: Record<string, LinkDef>;
	path?: string;
	extends?: string;
	quick?: string[];
	// made in a work folder first (the artifact: `08 Workbench`), never from a line
	made_in?: string;
}
export interface Schema {
	palette?: Record<string, string>;
	// the fields every type carries (`type`, `created`, `tags`)
	common?: string[];
	// the fields any type may carry without listing them (`from`, since the scaffold of 4 Dec 2026)
	shared?: string[];
	types: Record<string, TypeDef>;
}

export interface ObjectType {
	id: string;
	label: string;
	color: string; // a hex colour from the palette
	folder: string;
	template: string;
	quick: string[];
}

// Types a person makes while writing: their own types with a folder and a template, the way new-entity.py offers them.
// `colorOf`: the colour Objects gives a type (its schema colour, else its stage's); the palette's when it has none.
export function objectTypes(schema: Schema, colorOf: (id: string) => string | null = () => null): ObjectType[] {
	const out: ObjectType[] = [];
	for (const [id, t] of Object.entries(schema.types || {})) {
		if (!t || t.owner !== "you" || !t.folder || !t.template) continue;
		if (id === "scratchpad" || id === "capture") continue;
		if (t.path === "<Title>/<Title>.md") continue; // a folder per note (an artifact): not made from a line
		if (typeof t.made_in === "string" && t.made_in.trim()) continue; // made in a work folder of its own (2.0.3)
		out.push({
			id,
			label: t.label || id,
			color: colorOf(id) || typeColor(schema, id),
			folder: t.folder,
			template: t.template,
			quick: quickFields(schema, id),
		});
	}
	const order = ["journal", "project", "meeting", "person", "note", "goal", "topic", "habit", "company", "key-element", "source"];
	const rank = (id: string) => (order.indexOf(id) === -1 ? 99 : order.indexOf(id));
	return out.sort((a, b) => rank(a.id) - rank(b.id) || a.label.localeCompare(b.label));
}

export function typeColor(schema: Schema, id: string): string {
	const c = schema.types?.[id]?.color || "";
	if (/^#[0-9a-f]{3,8}$/i.test(c)) return c;
	return schema.palette?.[c] || "#8E897D";
}

// The quick fields a type shows when the vault's schema has no `quick` list for it (a schema from before inline
// objects): the lists the mockup's schema carries, else the type's first two link fields.
export const DEFAULT_QUICK: Record<string, string[]> = {
	journal: ["key_element", "linked_people", "journal_type"],
	meeting: ["people", "projects"],
	project: ["goal", "key_elements"],
	note: ["projects", "topics"],
	person: ["companies", "relation"],
};

// The fields a type shows while writing: the schema's `quick` list (an empty list: none), else the defaults; kept to
// fields the type has.
export function quickFields(schema: Schema, id: string): string[] {
	const t = schema.types?.[id];
	if (!t) return [];
	const fields = new Set([...(t.fields || []), ...Object.keys(t.links || {})]);
	const list = Array.isArray(t.quick) ? t.quick : DEFAULT_QUICK[id] ?? Object.keys(t.links || {}).slice(0, 2);
	return list.filter((f) => typeof f === "string" && fields.has(f));
}

// Does the vault's schema let this type carry this field (its own fields, its links, or the shared ones)? Fields the
// schema does not know yet (`from`, a journal entry's `title`) are written only once it has them.
export function hasField(schema: Schema, id: string, field: string): boolean {
	const t = schema.types?.[id];
	if (!t) return false;
	return !!(t.fields?.includes(field) || t.links?.[field] || schema.common?.includes(field) || (Array.isArray(schema.shared) && schema.shared.includes(field)));
}

export type FieldKind =
	| { kind: "link"; to: string; many: boolean }
	| { kind: "option"; options: string[]; labels: Record<string, string> }
	| { kind: "date" }
	| { kind: "text" };

const DATE_FIELDS = /(^|_)(date|due|birthday|last_contact|issued_on|expiry_date|recorded_on|started_on|published|captured|consumed)$/;

export function fieldKind(schema: Schema, typeId: string, field: string): FieldKind {
	const t = schema.types?.[typeId] || {};
	const link = t.links?.[field];
	if (link) return { kind: "link", to: link.to, many: link.many !== false };
	const opts = t.values?.[field];
	if (opts && opts.length) return { kind: "option", options: opts, labels: t.labels?.[field] || {} };
	if (field === "date" || DATE_FIELDS.test(field)) return { kind: "date" };
	return { kind: "text" };
}

export function fieldLabel(field: string): string {
	const map: Record<string, string> = {
		key_element: "Key Element", key_elements: "Key Elements", linked_people: "People",
		linked_projects: "Projects", linked_topics: "Topics", journal_type: "Kind",
	};
	if (map[field]) return map[field];
	const s = field.replace(/_/g, " ");
	return s.charAt(0).toUpperCase() + s.slice(1);
}

// Is `t` the type `target`, or a kind of it (schema `extends`)?
export function isA(schema: Schema, t: string | null | undefined, target: string): boolean {
	for (let i = 0; i < 10 && t; i++) {
		if (t === target) return true;
		t = schema.types?.[t]?.extends;
	}
	return false;
}

// Which field of `typeId` takes a link to a note of `targetType`? The first link field whose target fits.
export function linkFieldFor(schema: Schema, typeId: string, targetType: string): string | null {
	const links = schema.types?.[typeId]?.links || {};
	for (const [field, def] of Object.entries(links)) {
		if (isA(schema, targetType, def.to)) return field;
	}
	return null;
}

// ---- the trigger ----------------------------------------------------------------------------------------------

// `#` (and what is typed after it) at the end of a line that already has words. Not a heading (`# ` at the start).
export function triggerAt(lineBefore: string): { start: number; query: string } | null {
	const m = /^(.*\S)[ \t]+#([\p{L}\p{N}_/-]*)$/u.exec(lineBefore);
	if (!m) return glued(lineBefore);
	const head = m[1] ?? "";
	// the words before must be more than a list marker or a checkbox
	if (/^\s*([-*+]|\d+[.)])(\s+\[.\])?$/.test(head)) return null;
	if (hashMeansElse(head)) return null;
	return { start: lineBefore.length - (m[2] ?? "").length - 1, query: m[2] ?? "" };
}

// `#` typed right after the line's last character, no space (1.18.0, 5 Dec: "Call Paco#"): the same menu, only
// for the `#` itself (a word with a tag in it, "word#tag", stays the person's text).
function glued(lineBefore: string): { start: number; query: string } | null {
	const m = /^(.*[\p{L}\p{N}.,;:!?)"'\u2019\u201d\]])#$/u.exec(lineBefore);
	if (!m) return null;
	const head = m[1]!;
	if (!/\p{L}|\p{N}/u.test(splitLine(head).text)) return null;
	if (hashMeansElse(head)) return null;
	// an existing tag at the line's end: "#project#" is a tag being typed, not a new object
	if (/(^|\s)#[\p{L}\p{N}_/-]+$/u.test(head)) return null;
	// a word that ends in # is a name in its own right ("C#", "F#", "C++#"): a # glued to a single letter, or to a word
	// that ends in "+", is the person's text (1.21.0); "Call Al#", "Hi#" and "Call Paco#" still open the list
	if (/(^|[^\p{L}\p{N}+])(\p{L}|[\p{L}\p{N}]+\+{1,2})$/u.test(head)) return null;
	return { start: lineBefore.length - 1, query: "" };
}

// Where a `#` means something else: a heading's leading #s, inside a link ([[Note#Heading), a web address
// (https://…#anchor) or inline code.
function hashMeansElse(head: string): boolean {
	if (/^\s*#+$/.test(head)) return true;
	// a heading line: its #s are the heading's, and a # at its end (glued, or after a space) is not a type list; also a
	// heading inside a quote or a list item ("> ## Plan #", "- ## Plan #"), 1.19.0
	if (/^\s*(?:(?:[-*+]|\d+[.)])[ \t]+|>[ \t]?)*#{1,6}\s/.test(head)) return true;
	if (head.lastIndexOf("[[") > head.lastIndexOf("]]")) return true;
	// the line is an object already (its words, then its embed): a second object would take the embed's file name as
	// its title (1.21.0); its type changes from its menu instead
	if (/!\[\[[^\]]+\]\][ \t]*$/.test(head)) return true;
	const last = head.split(/\s/).pop() ?? "";
	if (/:\/\/|^www\.|^<?https?:/i.test(last)) return true;
	if (((head.match(/`/g) || []).length % 2) === 1) return true;
	return false;
}

// Is a line inside a fenced code block? `above`: the note's lines before it.
export function inCodeBlock(above: string[]): boolean {
	let open = false;
	for (const l of above) if (/^[ \t]*(```|~~~)/.test(l)) open = !open;
	return open;
}

export interface LineParts { indent: string; marker: string; text: string }

export function splitLine(line: string): LineParts {
	const m = /^([ \t]*)((?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?(.*)$/.exec(line) || ["", "", "", line];
	return { indent: m[1] || "", marker: m[2] || "", text: m[3] || "" };
}

function indentWidth(s: string, tab = 4): number {
	let w = 0;
	for (const c of s) w += c === "\t" ? tab - (w % tab) : 1;
	return w;
}

export interface Block { from: number; to: number; head: string; children: string[] }

// The line and its indented children (blank lines inside the block are kept; trailing blank lines are not).
export function extractBlock(lines: string[], lineNo: number): Block {
	const head = lines[lineNo] ?? "";
	const base = indentWidth(splitLine(head).indent);
	let to = lineNo;
	for (let i = lineNo + 1; i < lines.length; i++) {
		const l = lines[i] ?? "";
		if (!l.trim()) continue;
		if (indentWidth(/^[ \t]*/.exec(l)![0]) > base) to = i;
		else break;
	}
	return { from: lineNo, to, head, children: outdent(lines.slice(lineNo + 1, to + 1)) };
}

// Remove one level of indentation: the smallest indentation the children share, up to one tab or four spaces...
// in practice the children's own common indent, so `\t- a` / `\t\t- b` becomes `- a` / `\t- b`.
export function outdent(children: string[]): string[] {
	const ind = children.filter((l) => l.trim()).map((l) => /^[ \t]*/.exec(l)![0]);
	if (!ind.length) return children.map(() => "");
	let common = ind[0] ?? "";
	for (const s of ind) {
		let k = 0;
		while (k < common.length && k < s.length && common[k] === s[k]) k++;
		common = common.slice(0, k);
	}
	return children.map((l) => (l.startsWith(common) ? l.slice(common.length) : l.trimStart()));
}

// ---- names and mentions ---------------------------------------------------------------------------------------

const BAD = /[[\]#^|\\/:*?"<>]/g;

// The `[[target|shown]]` links in a text.
export function wikilinks(text: string): { target: string; shown: string }[] {
	const out: { target: string; shown: string }[] = [];
	const re = /!?\[\[([^\]|#^]+)(?:#[^\]|]*)?(?:\|([^\]]+))?\]\]/g;
	let m: RegExpExecArray | null;
	while ((m = re.exec(text))) out.push({ target: (m[1] ?? "").trim(), shown: (m[2] || m[1] || "").trim() });
	return out;
}

// `@Name` mentions, matched against known names (the longest name that fits wins: `@Gary Lund` over `@Gary`).
export function mentions(text: string, names: string[]): string[] {
	const out: string[] = [];
	const sorted = [...new Set(names)].filter(Boolean).sort((a, b) => b.length - a.length);
	const lower = text.toLowerCase();
	let i = lower.indexOf("@");
	while (i !== -1) {
		if (i === 0 || /[\s([]/.test(text[i - 1] ?? "")) {
			for (const n of sorted) {
				const nl = n.toLowerCase();
				if (lower.startsWith(nl, i + 1)) {
					const after = text[i + 1 + n.length];
					if (after === undefined || !/[\p{L}\p{N}]/u.test(after)) {
						out.push(n);
						break;
					}
				}
			}
		}
		i = lower.indexOf("@", i + 1);
	}
	return out;
}

// The title a line gives: no trigger, no list marker, links shown as their words, `@` dropped, no character a file
// name cannot carry, no leading or trailing dot or space.
export function cleanTitle(text: string): string {
	let s = splitLine(text).text;
	s = s.replace(/[ \t]+#[\p{L}\p{N}_/-]*$/u, "");
	s = s.replace(/!?\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2").replace(/!?\[\[([^\]]+)\]\]/g, "$1");
	s = s.replace(/(^|\s)@(?=\S)/g, "$1");
	s = s.replace(/\*\*|__|==|`/g, "");
	s = s.replace(BAD, " ").replace(/\s+/g, " ").trim();
	s = s.replace(/^[.\s]+|[.\s]+$/g, "");
	if (s.length > 120) s = s.slice(0, 120).replace(/\s+\S*$/, "").trim();
	return s;
}

export function slugify(title: string, maxWords = 8): string {
	const words = title
		.normalize("NFKD")
		.replace(/[̀-ͯ]/g, "")
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, " ")
		.trim()
		.split(" ")
		.filter(Boolean);
	return words.slice(0, maxWords).join("-") || "entry";
}

// ---- paths ----------------------------------------------------------------------------------------------------

export function journalPath(folder: string, date: string, title: string): string {
	const [y, m] = date.split("-");
	return `${folder}/${y}/${m}/${date}_${slugify(title)}.md`;
}

export function objectPath(folder: string, title: string): string {
	return `${folder}/${title}.md`;
}

export function uniquePath(path: string, exists: (p: string) => boolean): string {
	if (!exists(path)) return path;
	const base = path.replace(/\.md$/, "");
	for (let i = 2; i < 1000; i++) {
		const p = `${base} ${i}.md`;
		if (!exists(p)) return p;
	}
	return `${base} ${Date.now()}.md`;
}

export function basename(path: string): string {
	return path.replace(/^.*\//, "").replace(/\.md$/, "");
}

// A daily note's date from its path: the note's name is YYYY-MM-DD and it lives in the daily notes folder.
export function dailyDate(path: string, dailyFolder: string): string | null {
	const f = dailyFolder.replace(/\/+$/, "");
	if (f && !path.startsWith(f + "/")) return null;
	const m = /(\d{4}-\d{2}-\d{2})\.md$/.exec(path);
	return m ? m[1] ?? null : null;
}

// ---- notes ----------------------------------------------------------------------------------------------------

export function splitNote(text: string): { front: string; body: string } {
	if (!text.startsWith("---\n") && !text.startsWith("---\r\n")) return { front: "", body: text };
	const m = /\n---[ \t]*(\r?\n|$)/.exec(text.slice(3));
	if (!m) return { front: "", body: text };
	const end = 3 + m.index + m[0].length;
	return { front: text.slice(0, end), body: text.slice(end) };
}

export function withBody(text: string, body: string): string {
	return splitNote(text).front + body;
}

export function fillTemplate(template: string, v: { title: string; date: string; time: string }): string {
	return template
		.replace(/\r\n?/g, "\n")
		.replace(/\{\{title\}\}/g, v.title)
		.replace(/\{\{date\}\}/g, v.date)
		.replace(/\{\{time\}\}/g, v.time);
}

const LINE = (field: string) => new RegExp(`^${field.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}:[^\\n]*$`, "m");

// Set one field in the front matter of a rendered template, keeping every other line (and its comment) as it is.
// A field missing from the template is added before the closing `---`.
export function setField(text: string, field: string, value: string | string[]): string {
	const { front, body } = splitNote(text);
	if (!front) return text;
	const q = (v: string) => (/^!?\[\[.*\]\]$/.test(v) || /[:#[\]{},]/.test(v) ? JSON.stringify(v) : v);
	const line = Array.isArray(value) ? `${field}: [${value.map(q).join(", ")}]` : `${field}: ${q(value)}`;
	const re = LINE(field);
	let f: string;
	if (re.test(front)) {
		f = front.replace(re, (old) => {
			const comment = /\s#\s.*$/.exec(old.replace(/^[^:]*:/, ""));
			return comment && !/\[\[/.test(comment[0]) ? line.padEnd(Math.max(line.length + 1, 43)) + comment[0].trim() : line;
		});
	} else {
		f = front.replace(/\n---[ \t]*(\r?\n|$)$/, `\n${line}\n---$1`);
	}
	return f + body;
}

// note.md carries the fields of every note_type, marked `# meeting only`; drop the ones that do not apply.
export function pruneByNoteType(text: string, noteType: string): string {
	const { front, body } = splitNote(text);
	if (!front || !noteType) return text;
	const lines = front.split("\n").filter((l) => {
		const m = /^([A-Za-z_][\w-]*):([^#\n]*)(#\s*([a-z][a-z ,/]*?)\s+only\b.*)?$/.exec(l);
		if (!m || !m[3]) return true;
		if (!["", "[]", "false"].includes((m[2] ?? "").trim())) return true;
		return (m[4] ?? "").split(/[ ,/]+/).includes(noteType);
	});
	return lines.join("\n") + body;
}

// The headings of a template's body ("Original Text", "AI Expansion", "Notes"…): the scaffold, not the person's words.
export function templateHeads(template: string): string[] {
	return [...splitNote(template.replace(/\r\n?/g, "\n")).body.matchAll(/^## (.+?)\s*$/gm)].map((m) => m[1] ?? "");
}

// The body of a new object: the person's words, word for word, under the template's first heading (a journal
// entry's "Original Text", a meeting's "Notes"); the template's other headings are left out while they are empty
// (an AI adds "AI Expansion" when it expands the entry). A template without headings: its text, then the words.
export function objectBody(templateBody: string, words: string): string {
	const w = words.replace(/\s+$/, "");
	const body = templateBody.replace(/\r\n?/g, "\n");
	const parts = body.split(/^(?=## )/m);
	if (parts.length > 1 || /^## /.test(body)) {
		const lead = /^## /.test(parts[0] ?? "") ? "" : parts.shift() || "";
		const out: string[] = lead.trim() ? [lead.replace(/\n*$/, "\n\n")] : [];
		parts.forEach((p, i) => {
			const head = p.split("\n")[0] ?? "";
			const rest = p.slice(head.length).trim();
			if (i === 0) out.push(`${head}\n\n${[rest, w].filter(Boolean).join("\n\n")}\n`);
			else if (rest) out.push(`\n${head}\n\n${rest}\n`);
		});
		return out.join("");
	}
	const lead = body.trim() ? body.replace(/\n*$/, "\n\n") : "";
	return lead + (w ? w + "\n" : "");
}

// Where the writing goes on in a body: the end of its first section when it starts with a heading (a journal
// entry's "Original Text"), else the end of the body.
export function writingEnd(body: string): number {
	const m = /^\s*## [^\n]*\n([\s\S]*?)(?=\n## |$)/.exec(body);
	if (m) {
		let k = m.index + m[0].length;
		while (k > m.index && /\s/.test(body[k - 1] ?? "")) k--;
		return k;
	}
	let k = body.length;
	while (k > 0 && /\s/.test(body[k - 1] ?? "")) k--;
	return k;
}

// ---- dates ----------------------------------------------------------------------------------------------------

const FULL_DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

function iso(d: Date): string {
	const p = (n: number) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function fromIso(s: string): Date {
	const [y, m, d] = s.split("-").map(Number);
	return new Date(y ?? 0, (m ?? 1) - 1, d ?? 1, 12);
}

// "today", "tomorrow", "yesterday", a weekday ("fri": the next Friday, today when it is Friday), "12 dec", "dec 12",
// "12.12.", "2026-12-12", "in 3 days". The date as YYYY-MM-DD, or null.
export function parseDate(input: string, today: string): string | null {
	const s = input.trim().toLowerCase().replace(/[,.]+$/, "");
	if (!s) return null;
	const t = fromIso(today);
	const add = (n: number) => { const d = new Date(t); d.setDate(d.getDate() + n); return iso(d); };
	if (s === "today" || s === "tod") return today;
	if (s === "tomorrow" || s === "tom" || s === "tmr") return add(1);
	if (s === "yesterday") return add(-1);
	let m = /^in (\d+) (day|days|week|weeks)$/.exec(s);
	if (m) return add(Number(m[1]) * ((m[2] ?? "").startsWith("week") ? 7 : 1));
	m = /^(next )?([a-z]+)$/.exec(s);
	if (m && (m[2] ?? "").length >= 2) {
		const word = m[2] ?? "";
		const k = FULL_DAYS.findIndex((f) => f.startsWith(word));
		if (k !== -1) {
			let diff = (k - t.getDay() + 7) % 7;
			if (m[1] && diff === 0) diff = 7;
			return add(diff);
		}
	}
	m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
	if (m) return valid(Number(m[1]), Number(m[2]), Number(m[3]));
	m = /^(\d{1,2})\.(\d{1,2})\.?(\d{2,4})?$/.exec(s);
	if (m) return nearest(t, Number(m[1]), Number(m[2]), m[3]);
	m = /^(\d{1,2})(?:st|nd|rd|th)? ([a-z]{3,})\.?(?: (\d{4}))?$/.exec(s);
	if (m) { const mo = MONTHS.indexOf((m[2] ?? "").slice(0, 3)); if (mo !== -1) return nearest(t, Number(m[1]), mo + 1, m[3]); }
	m = /^([a-z]{3,})\.? (\d{1,2})(?:st|nd|rd|th)?(?:,? (\d{4}))?$/.exec(s);
	if (m) { const mo = MONTHS.indexOf((m[1] ?? "").slice(0, 3)); if (mo !== -1) return nearest(t, Number(m[2]), mo + 1, m[3]); }
	return null;
}

function valid(y: number, m: number, d: number): string | null {
	const dt = new Date(y, m - 1, d, 12);
	if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
	return iso(dt);
}

// A day and month without a year: this year, or next year when that day has already passed by more than a month.
function nearest(t: Date, d: number, m: number, y?: string): string | null {
	if (y) return valid(y.length === 2 ? 2000 + Number(y) : Number(y), m, d);
	const here = valid(t.getFullYear(), m, d);
	if (!here) return null;
	const diff = (fromIso(here).getTime() - t.getTime()) / 864e5;
	return diff < -31 ? valid(t.getFullYear() + 1, m, d) : here;
}

export function formatDate(isoDate: string): string {
	const d = fromIso(isoDate);
	const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()];
	const mon = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getMonth()];
	return `${day} ${d.getDate()} ${mon} ${d.getFullYear()}`;
}

// ---- values in the strip --------------------------------------------------------------------------------------

// A front-matter value as the words the strip shows: links as their names, lists joined.
export function shownValue(v: unknown): string {
	const one = (x: unknown) => (typeof x === "string" || typeof x === "number" || typeof x === "boolean" ? String(x) : "").replace(/^"?\[\[([^\]|]+)(\|[^\]]*)?\]\]"?$/, "$1");
	if (Array.isArray(v)) return v.map(one).filter(Boolean).join(", ");
	if (v === null || v === undefined) return "";
	return one(v);
}

// The words typed into a link field, as names: "Gary Lund, Brian Fox," -> ["Gary Lund", "Brian Fox"].
export function namesOf(input: string): string[] {
	return input.split(",").map((s) => s.trim().replace(/^\[\[|\]\]$/g, "")).filter(Boolean);
}

// The part of a comma list being typed now.
export function lastSegment(input: string): string {
	const i = input.lastIndexOf(",");
	return (i === -1 ? input : input.slice(i + 1)).trim();
}

export function replaceLastSegment(input: string, value: string, many: boolean): string {
	if (!many) return value;
	const i = input.lastIndexOf(",");
	const head = i === -1 ? "" : input.slice(0, i + 1) + " ";
	return head + value + ", ";
}

// ---- tasks ----------------------------------------------------------------------------------------------------

// "30", "30m", "30 min", "1h", "1h30", "1.5h", "90 minutes" -> minutes, or null.
export function parseMinutes(input: string): number | null {
	const s = input.trim().toLowerCase().replace(/\s+/g, "");
	if (!s) return null;
	let m = /^(\d+(?:[.,]\d+)?)(h|hr|hrs|hour|hours)(\d+)?(m|min|mins|minutes)?$/.exec(s);
	if (m) return Math.round(parseFloat((m[1] ?? "0").replace(",", ".")) * 60) + (m[3] ? Number(m[3]) : 0);
	m = /^(\d+)(m|min|mins|minute|minutes)?$/.exec(s);
	if (m) return Number(m[1]);
	return null;
}

export function describeMinutes(n: number | null | undefined): string {
	if (!n) return "";
	if (n < 60) return `${n} min`;
	const h = Math.floor(n / 60);
	const r = n % 60;
	return r ? `${h}h ${r}min` : `${h}h`;
}

// A planned day and half as words: "today, afternoon", "Fri 4 Dec, morning".
export function describeWhen(day: string | null | undefined, half: string | null | undefined, today: string): string {
	if (!day) return "";
	const t = fromIso(today);
	const add = (n: number) => { const d = new Date(t); d.setDate(d.getDate() + n); return iso(d); };
	const name = day === today ? "today" : day === add(1) ? "tomorrow" : dayLabel(day);
	return half === "pm" ? `${name} afternoon` : half === "am" ? `${name} morning` : name;
}

// ---- a selection that becomes an object ------------------------------------------------------------------------

export interface SelectionParts { title: string; body: string[]; multi: boolean }

// The selected text: its first line is the title, the rest (outdented) the body.
export function selectionParts(selected: string): SelectionParts {
	const lines = selected.replace(/\s+$/, "").split("\n");
	const multi = lines.filter((l) => l.trim()).length > 1;
	return { title: cleanTitle(lines[0] ?? ""), body: multi ? outdent(lines.slice(1)) : [], multi };
}

// What takes the selection's place: a link inside the sentence, or an embed on a line of its own.
export function selectionReplacement(pre: string, post: string, link: string, multi: boolean, indent: string): string {
	if (!multi) return `[[${link}]]`;
	const before = pre.trim() && !/^\s*([-*+]|\d+[.)])\s*$/.test(pre) ? "\n" + indent : "";
	const after = post.trim() ? "\n" + indent : "";
	return `${before}![[${link}]]${after}`;
}

// A link that stands alone on its line (a list marker or a checkbox before it at most).
export function aloneOnLine(line: string, linkFrom: number, linkTo: number): boolean {
	return /^[ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?$/.test(line.slice(0, linkFrom)) && !line.slice(linkTo).trim();
}

// The target of a front-matter link value: "[[2026-12-03]]" or "[[01 Daily Notes/2026/12/2026-12-03|x]]" -> the link text.
export function linkTarget(v: unknown): string {
	const first: unknown = Array.isArray(v) ? v[0] : v;
	const s = typeof first === "string" ? first : "";
	const m = /^\s*"?!?\[\[([^\]|#]+)/.exec(s);
	return m ? (m[1] ?? "").trim() : "";
}

// The last conversions, kept between restarts (newest last, at most `max`).
export function keepLast<T>(list: T[], max = 50): T[] {
	return list.length > max ? list.slice(list.length - max) : list;
}

// How well a name matches what was typed: 0 it starts with it, 1 a word in it starts with it, 2 the letters appear
// in order (fuzzy), -1 no match.
export function matchRank(name: string, query: string): number {
	const n = name.toLowerCase();
	const q = query.trim().toLowerCase();
	if (!q) return 0;
	if (n.startsWith(q)) return 0;
	if (n.split(/[\s\-_(),.]+/).some((w) => w.startsWith(q))) return 1;
	let i = 0;
	for (const c of n) if (c === q[i]) i++;
	return i >= q.length ? 2 : -1;
}

// ---- words back into the note (undoing a conversion without losing anything written inside) ----------------------

// The words of an object's body: its text without the template's "## Original Text" heading and an empty
// "## AI Expansion" heading; leading and trailing blank lines dropped.
export function objectWords(body: string, heads: string[] = ["Original Text", "AI Expansion"]): string[] {
	const lines = body.replace(/\r\n?/g, "\n").split("\n");
	const out: string[] = [];
	const isHead = (l: string) => {
		const m = /^## (.+?)\s*$/.exec(l);
		return !!m && (heads.includes(m[1] ?? "") || m[1] === "Original Text");
	};
	let seen = false; // a word before: a heading after it is the person's unless its section is empty
	for (let i = 0; i < lines.length; i++) {
		const l = lines[i] ?? "";
		if (isHead(l)) {
			let j = i + 1;
			while (j < lines.length && !/^#{1,6} /.test(lines[j] ?? "")) j++;
			const empty = !lines.slice(i + 1, j).some((x) => x.trim());
			if (!seen || empty) continue; // the leading scaffold heading, or an empty one
		}
		if (l.trim()) seen = true;
		out.push(l);
	}
	while (out.length && !(out[0] ?? "").trim()) out.shift();
	while (out.length && !(out[out.length - 1] ?? "").trim()) out.pop();
	return out;
}

// The original block with every line now in the object put back as its children (one level in), word for word.
// The head line stays as it was; a journal entry's first line (the head's own words) is not repeated.
export function blockWithWords(original: string, words: string[]): string {
	const lines = original.replace(/[ \t]+$/, "").split("\n");
	const head = lines[0] ?? "";
	const parts = splitLine(head);
	let rest = [...words];
	if (rest.length && (rest[0] ?? "").trim() === parts.text.trim()) rest = rest.slice(1);
	if (!rest.length) return lines.join("\n");
	const inner = parts.indent + "\t";
	return [head, ...rest.map((l) => (l.trim() ? inner + l : ""))].join("\n");
}

// Did the object change after it was made? Its words (whitespace aside) or any field value.
export function wordsChanged(madeBody: string, nowBody: string): boolean {
	const norm = (b: string) => objectWords(b).join("\n").replace(/\s+/g, " ").trim();
	return norm(madeBody) !== norm(nowBody);
}

export function fieldsChanged(made: Record<string, unknown>, now: Record<string, unknown>): boolean {
	const empty = (v: unknown) => v === null || v === undefined || v === "" || (Array.isArray(v) && !v.length);
	const keys = new Set([...Object.keys(made), ...Object.keys(now)]);
	for (const k of keys) {
		const a = made[k];
		const b = now[k];
		if (empty(a) && empty(b)) continue;
		if (JSON.stringify(a) !== JSON.stringify(b)) return true;
	}
	return false;
}

// A path in the vault's system or templates folders: never an object, never offered.
export function excludedPath(path: string, folders: string[]): boolean {
	return folders.some((f) => f && (path === f || path.startsWith(f.replace(/\/+$/, "") + "/")));
}

// The name a new object gets from typed words: a person or a company takes a capital on each word, anything else on
// its first word ("nadia brooks" -> "Nadia Brooks", "the budget review" -> "The budget review").
export function nameFor(typeId: string, words: string): string {
	const t = cleanTitle(words);
	if (typeId === "person" || typeId === "company") return t.replace(/(^|\s)(\p{Ll})/gu, (_m, a: string, b: string) => a + b.toUpperCase());
	return t.charAt(0).toUpperCase() + t.slice(1);
}

// ---- 0.5: folding -------------------------------------------------------------------------------------------------

// The folded properties in one line: "Investments · Steve Larkin and 6 others · Interaction". Nothing set: "".
export function summaryLine(values: { shown: string[] }[]): string {
	return values
		.filter((v) => v.shown.length)
		.map((v) => (v.shown.length === 1 ? v.shown[0] : `${v.shown[0]} and ${v.shown.length - 1} other${v.shown.length === 2 ? "" : "s"}`))
		.join(" · ");
}

// Where an object is folded to a pill: one key per note and mention. The first mention of an object in a note keeps
// the key it always had (so what was closed before 1.9.5 stays closed); the second is "#2", the third "#3"…
export function closedKey(source: string, path: string, nth = 0): string {
	return nth > 0 ? `${source}::${path}#${nth + 1}` : `${source}::${path}`;
}

// ---- 1.9.5: the same object written more than once in a note; each mention opens and closes on its own ----

export interface Mention { from: number; to: number; path: string; portal?: boolean; titled?: boolean }
type LineAt = (pos: number) => { from: number; to: number };

// The mention a place in the note means (the cursor, a click, an open body under a line): of that object (any, when
// `path` is null), on the place's line; the one around the place, else the first on that line.
export function mentionAt<T extends Mention>(objs: readonly T[], path: string | null, pos: number, line: LineAt): T | null {
	const ln = line(pos);
	const here = objs.filter((o) => (path === null || o.path === path) && o.from >= ln.from && o.from <= ln.to);
	return here.find((o) => pos >= o.from && pos <= o.to) ?? here[0] ?? null;
}

// The mention of an object closest to a place (right after converting, or coming back from its full page).
export function nearestMention<T extends Mention>(objs: readonly T[], path: string, pos: number): T | null {
	let best: T | null = null;
	let gap = Infinity;
	for (const o of objs) {
		if (o.path !== path) continue;
		const d = pos < o.from ? o.from - pos : pos > o.to ? pos - o.to : 0;
		if (d < gap) {
			best = o;
			gap = d;
		}
	}
	return best;
}

// The pills opened under their line: kept by where each pill starts in the note.
export function unfoldMention(open: readonly number[], at: number): number[] {
	return open.includes(at) ? [...open] : [...open, at];
}

// Fold the open pill of `path` on the line of `pos` (the others, the same object's included, stay as they are).
export function foldMention(open: readonly number[], objs: readonly Mention[], pos: number, path: string | null, line: LineAt): number[] {
	const ln = line(pos);
	return open.filter((k) => {
		const o = objs.find((x) => x.from === k);
		return !(o && (path === null || o.path === path) && o.from >= ln.from && o.from <= ln.to);
	});
}

// After an edit: each open pill moves with the text (`map` with -1 keeps a place before what was typed there, +1 after
// it); one whose pill is gone closes. A rename keeps it open: the pill starts where it started.
export function remapOpen(open: readonly number[], objs: readonly Mention[], map: (pos: number, assoc: -1 | 1) => number): number[] {
	const out: number[] = [];
	for (const k of open) {
		const a = map(k, -1);
		const b = map(k, 1);
		const o = objs.find((x) => !x.portal && !x.titled && (x.from === a || x.from === b));
		if (o && !out.includes(o.from)) out.push(o.from);
	}
	return out;
}

// A remembered list (open properties, closed objects): the item in or out, nothing doubled.
export function setIn(list: string[], item: string, on: boolean): string[] {
	const rest = list.filter((x) => x !== item);
	return on ? [...rest, item] : rest;
}

// The `from` of an object made inside another object (or a daily note): a link to that note by its name.
export function fromLink(sourcePath: string): string {
	return `[[${basename(sourcePath)}]]`;
}

// ---- 0.6 --------------------------------------------------------------------------------------------------------

// "tomorrow afternoon", "fri", "12 dec morning" -> the day (counted from `base`, the note's own day) and the half.
export function whenFromWords(words: string, base: string): { day: string; half: "am" | "pm" | null } | null {
	const w = words.trim().toLowerCase();
	if (!w) return null;
	const half = /\b(afternoon|pm|evening|aft)\b/.test(w) ? "pm" : /\b(morning|am)\b/.test(w) ? "am" : null;
	const dayWords = w.replace(/\b(in the )?(afternoon|morning|evening|pm|am|aft)\b/g, "").trim().replace(/^(on|by|before|until|till|this)\s+/, "");
	const day = parseDate(dayWords || "today", base);
	return day ? { day, half } : null;
}

// Does an object's text start with its own title (a line or block that became the object)? Then the open object
// shows the title once, in its header.
export function startsWithTitle(words: string[], title: string): boolean {
	const norm = (x: string) => x.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2").replace(/\[\[([^\]]+)\]\]/g, "$1").replace(/[@*_`]/g, "").replace(/\s+/g, " ").trim().toLowerCase();
	return !!words.length && !!title && norm(words[0] ?? "") === norm(title);
}

// ---- 0.7 --------------------------------------------------------------------------------------------------------

// A note's name as a person reads it: a Planner task's file name carries its id in brackets at the end
// ("Call Brian (manual-mx88yp3e-1itl1o)"), which nobody should see.
export function displayName(basename: string): string {
	return basename.replace(/\s*\((?:manual|todoist|clickup|outlook|email|asana|ticktick|things)-[a-z0-9]+(?:-[a-z0-9]+)*\)\s*$/i, "").trim() || basename;
}

// Do two lines say the same words (link marks, @, punctuation and letter case aside)? A journal entry's first line
// is hidden under its title only while it says the same as the title.
export function sameWords(a: string, b: string): boolean {
	const norm = (x: string) =>
		x
			.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
			.replace(/\[\[([^\]]+)\]\]/g, "$1")
			.replace(/[^\p{L}\p{N}]+/gu, " ")
			.trim()
			.toLowerCase();
	return !!norm(a) && norm(a) === norm(b);
}

// "New Key Element: …" is offered only when no name starts with the words typed (or has a word that does).
export function offerNew(names: string[], query: string): boolean {
	const q = query.trim();
	if (!q) return false;
	return !names.some((n) => matchWords(n, q) === 0 || matchWords(n, q) === 1);
}

// The row ↑ from the words lands on: the first empty one, else the last.
export function firstEmptyRow(filled: boolean[]): number {
	const i = filled.findIndex((f) => !f);
	return i === -1 ? filled.length - 1 : i;
}

// A day for a task as words: the half only when the person chose it (ICOR Planner keeps every planned day as a
// morning unless told otherwise).
export function whenLabel(dayLabel: string, half: string | null | undefined, chosen: boolean): string {
	if (half === "pm") return `${dayLabel}, afternoon`;
	if (half === "am" && chosen) return `${dayLabel}, morning`;
	return dayLabel;
}

// ---- 0.7.1 ------------------------------------------------------------------------------------------------------

// After a rename: the links whose title the plugin wrote (an embed, or a link alone on its line: whole-line and block
// conversions) take the new title; a link inside a sentence keeps the person's words. `ours` says whether a link
// target is the renamed object. `bare`: embeds without a title get the new one (a journal entry, named by its date).
export function retitleLinks(text: string, was: string, now: string, ours: (target: string) => boolean, bare = false): string {
	const lines = text.split("\n");
	return lines
		.map((line) =>
			line.replace(/(!?)\[\[([^\]|#^]+)(\|[^\]]*)?\]\]/g, (all: string, bang: string, target: string, alias: string | undefined, at: number) => {
				if (!ours(target.trim())) return all;
				const shown = alias ? alias.slice(1) : "";
				// a link or embed alone on its line carries a title the plugin wrote; one after words (a line that became
				// an object: its words are the title) or in a sentence (the person's words) is left as it is
				const own = aloneOnLine(line, at, at + all.length);
				if (!own) return all;
				if (alias ? shown === was || shown === now : bang && bare) return `${bang}[[${target}|${now}]]`;
				return all;
			}),
		)
		.join("\n");
}

// ---- 0.8 --------------------------------------------------------------------------------------------------------

// Do two bodies differ only in blank lines? (An empty line to write on is not saved until something is written.)
export function sameButBlankLines(a: string, b: string): boolean {
	const norm = (x: string) => x.replace(/[ \t]+$/gm, "").replace(/\n{2,}/g, "\n").replace(/^\n+|\n+$/g, "");
	return norm(a) === norm(b);
}

// The title a line gives, as the person wrote it: punctuation kept ("Idea: a monthly letter"); only what a link's
// title cannot hold (`[`, `]`, `|`) and the `#type` at the end go. The file name is made safe on its own.
export function lineTitle(text: string): string {
	let s = splitLine(text).text;
	s = s.replace(/[ \t]+#[\p{L}\p{N}_/-]*$/u, "");
	s = s.replace(/!?\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2").replace(/!?\[\[([^\]]+)\]\]/g, "$1");
	s = s.replace(/(^|\s)@(?=\S)/g, "$1");
	s = s.replace(/\*\*|__|==|`/g, "");
	s = s.replace(/[[\]|]/g, " ").replace(/\s+/g, " ").trim();
	if (s.length > 120) s = s.slice(0, 120).replace(/\s+\S*$/, "").trim();
	return s;
}

// ---- 0.9 --------------------------------------------------------------------------------------------------------

// The part of a selection that becomes the object: its words. The spaces and punctuation around them (a ⇧⌥→
// selection takes the space before a word, a drag may take the full stop after it) stay in the sentence.
export function trimSelection(text: string): { start: number; end: number } {
	const multi = text.replace(/\s+$/, "").includes("\n");
	const lead = multi ? /^\s*/ : /^[\s("'“‘[]*/;
	const tail = multi ? /\s*$/ : /[\s.,;:!?)"'”’\]]*$/;
	const start = lead.exec(text)![0].length;
	const end = Math.max(start, text.length - tail.exec(text.slice(start))![0].length);
	return start >= end ? { start: 0, end: 0 } : { start, end };
}

// ---- 0.9.1 ------------------------------------------------------------------------------------------------------


// ---- 0.10 -------------------------------------------------------------------------------------------------------

// A journal entry's Kind from its line: "Thought: …" a thought, "Milestone: …" a milestone, a line with a person an
// interaction, else a note. The words stay as they are.
export function journalKind(line: string, hasPeople: boolean): "thought" | "milestone" | "interaction" | "note" {
	const s = splitLine(line).text.trim().toLowerCase();
	if (/^thought\s*:/.test(s)) return "thought";
	if (/^milestone\s*:/.test(s)) return "milestone";
	return hasPeople ? "interaction" : "note";
}

// ---- 0.11 -------------------------------------------------------------------------------------------------------

// "@Steve Larkin" in words carried into an object becomes a link, as an @ typed inside it does. `names`: every name
// a typed note answers to -> its note's name. The longest name wins; an unknown @word stays as it is.
export function linkMentions(text: string, names: Map<string, string>): string {
	const known = [...names.keys()].sort((a, b) => b.length - a.length);
	let out = "";
	let i = 0;
	while (i < text.length) {
		const at = text.indexOf("@", i);
		if (at === -1) break;
		out += text.slice(i, at);
		const ok = at === 0 || /[\s([]/.test(text[at - 1] ?? "");
		const low = text.toLowerCase();
		const n = ok ? known.find((k) => low.startsWith(k.toLowerCase(), at + 1) && !/[\p{L}\p{N}]/u.test(text[at + 1 + k.length] || "")) : undefined;
		if (n) {
			const shown = text.slice(at + 1, at + 1 + n.length);
			const target = names.get(n)!;
			out += target === shown ? `[[${target}]]` : `[[${target}|${shown}]]`;
			i = at + 1 + n.length;
		} else {
			out += "@";
			i = at + 1;
		}
	}
	return out + text.slice(i);
}

// A task's day on its row (1.11.0, one way to write a day): "Today", "Tomorrow", "Yesterday" counted from today, else
// "Fri 11 Dec" (the year only when it is not this year). `base` (the note's day) is kept for the callers; a task's day
// reads from today, as the Planner says it.
export function pillDay(day: string | null | undefined, _base?: string): string {
	if (!day || !/^\d{4}-\d{2}-\d{2}/.test(day)) return "";
	return relDay(day.slice(0, 10));
}

// ---- 0.13 -------------------------------------------------------------------------------------------------------

// The fields a note gains when its type changes: the new type's fields it does not have yet, empty. Nothing it has
// is ever removed (changing back loses nothing).
export function fieldsToAdd(schema: Schema, typeId: string, has: string[]): string[] {
	const t = schema.types?.[typeId];
	if (!t) return [];
	const all = [...(t.fields || []), ...Object.keys(t.links || {})];
	return [...new Set(all)].filter((f) => !has.includes(f) && f !== "type");
}

// A name as a person reads it: a note named "Company (Key Element)" to tell it apart from another "Company" reads
// "Company" where its kind is clear already.
export function plainName(name: string, typeLabel: string): string {
	const esc = typeLabel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	return typeLabel ? name.replace(new RegExp(`\\s*\\(${esc}\\)\\s*$`, "i"), "").trim() || name : name;
}

// A day word right after selected words ("before Friday", "by tomorrow", "on Monday"): the words for the task's day.
export function dayWordsAfter(text: string): string | null {
	const m = /^\s*(?:before|by|on|until|till)?\s*(today|tonight|tomorrow|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\b/i.exec(text);
	return m ? (m[1] ?? "").toLowerCase().replace("tonight", "today") : null;
}

// A date typed after @ ("dec 5", "5 december", "tomorrow"): the day as YYYY-MM-DD and the words as typed.
export function dateMention(query: string, base: string): { day: string; shown: string } | null {
	const q = query.trim();
	if (q.length < 3) return null;
	const day = parseDate(q, base);
	return day ? { day, shown: q } : null;
}

// ---- 0.14.2: how long a task takes (ICOR: a Speedy takes under 15 minutes, a Task 15 minutes or more) ----------

export const SPEEDY_MINUTES = 15;

// The rows of the How long list: what was typed first (as a length), then the ICOR steps.
export function lengthChoices(query: string): { label: string; value: string; more?: boolean }[] {
	const q = query.trim().toLowerCase();
	const out: { label: string; value: string; more?: boolean }[] = [];
	const n = q ? parseMinutes(q) : null;
	if (n) out.push({ label: n < SPEEDY_MINUTES ? `${describeMinutes(n)} (Speedy)` : describeMinutes(n), value: String(n) });
	if (q && !n) return out;
	const steps: { label: string; value: string; more?: boolean }[] = [
		{ label: "Under 15 min (Speedy)", value: "10" },
		{ label: "15 min", value: "15" },
		{ label: "30 min", value: "30" },
		{ label: "45 min", value: "45" },
		{ label: "1 h", value: "60" },
		{ label: "More than 1 h…", value: "", more: true },
	];
	for (const s of steps) if (!q && !out.some((o) => o.value === s.value)) out.push(s);
	return out;
}

// Speedy or Task, from a length in minutes.
export function kindFor(minutes: number | null): "speedy" | "task" | null {
	if (minutes == null) return null;
	return minutes < SPEEDY_MINUTES ? "speedy" : "task";
}

// ---- 0.14.2: names with spaces ("@Nadia Brooks") ---------------------------------------------------------------

// Letters without their accents, in lower case: "José" -> "jose".
export function fold(s: string): string {
	return s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

// How well a name matches what was typed, words and spaces included: 0 every typed word starts a word of the name,
// in order ("nadia br" -> "Nadia Brooks"); 1 the typed words appear inside the name; 2 the letters appear in order
// (fuzzy); -1 no match. Accents and letter case aside.
export function matchWords(name: string, query: string, typo = true): number {
	const r = matchFolded(fold(name), fold(query).trim());
	if (r >= 0 || !typo) return r;
	return typoNear([name], query) ? 3 : -1; // a typo away ("@Pcao" finds Paco, 1.21.0)
}

// The same on a name and a query that are folded already (1.24.0: the vault index keeps each note's name folded, so
// a key in a box does not fold twenty thousand names again): 0, 1, 2 as matchWords, -1 no match; never a typo.
export function matchFolded(n: string, q: string): number {
	if (!q) return 0;
	const words = n.split(/[\s\-_(),.]+/).filter(Boolean);
	const typed = q.split(/\s+/);
	let i = 0;
	let all = true;
	for (const t of typed) {
		while (i < words.length && !(words[i] ?? "").startsWith(t)) i++;
		if (i >= words.length) {
			all = false;
			break;
		}
		i++;
	}
	if (all) return 0;
	if (n.includes(q)) return 1;
	let k = 0;
	const flat = q.replace(/\s+/g, "");
	for (const c of n) if (c === flat[k]) k++;
	return k >= flat.length ? 2 : -1;
}

// Does the @ list stay open? While the typed words still match a name; once a finished word (one followed by a
// space) matches nothing, the person is just writing ("@Mike said hi").
export function mentionOpen(names: string[], query: string): boolean {
	if (!/\s/.test(query)) return true;
	const done = query.replace(/\s+\S*$/, ""); // the words finished so far
	return names.some((n) => {
		const r = matchWords(n, query);
		return (r === 0 || r === 1) && matchWords(n, done) !== -1;
	});
}

// ---- 1.10.0 (ICOR-60) ---------------------------------------------------------------------------------------------

// Does a line hold a link the person wrote (a `[[note]]` or a `[words](url)`)? Embeds (`![[…]]`) are what it shows,
// not links to keep.
export function keepsLinks(text: string): boolean {
	return /(?<!!)\[\[[^\]]+\]\]/.test(text) || /(?<!!)\[[^\]]+\]\([^)]+\)/.test(text);
}

// What a whole line becomes when it is made a task in place. A line with links keeps its words exactly as written,
// links and all: converting never loses a link (ICOR-60). 2.2.0 (daily page objects, decision 1): the whole line is
// the task and the task hangs from it the way every other object does, `words ![[task|title]]` (the embed hidden, the
// line drawn as one task row, its box under it), never "… → [[task|task]]" after the words. A line without links
// becomes the task's pill, as before. `shown`: "|title" (the task's title as the Planner keeps it).
export function taskLine(parts: LineParts, link: string, shown: string): string {
	const bare = shown === `|${link}` ? "" : shown;
	if (titledTask(parts)) return `${parts.indent}${parts.marker}${parts.text.replace(/[ \t]+$/, "")} ![[${link}|${shown.replace(/^\|/, "") || link}]]`;
	return `${parts.indent}${parts.marker}[[${link}${bare}]]`;
}

// Does a line made a task keep its words as the task's line (it has links), or become the task's pill (2.2.0)?
export function titledTask(parts: LineParts): boolean {
	return keepsLinks(parts.text);
}

// Is a link drawn raw, its [[ ]] showing (1.17.0, ICOR-75)? Only while the editor has the focus and a selection range
// touches the link's own range [from, to] (the cursor right before or after it counts), never because the cursor is
// elsewhere on its line.
export function linkRevealed(focused: boolean, ranges: readonly { from: number; to: number }[], from: number, to: number): boolean {
	return focused && ranges.some((r) => r.from <= to && r.to >= from);
}

// ---- ⌘. folds the object the cursor is in (1.18.0, 5 Dec 2026) ----------------------------------------------

export interface FoldObj { from: number; to: number; path: string; typeId: string; portal: boolean; titled?: boolean; closed?: boolean }
export interface FoldSel { from: number; to: number; head: number; empty: boolean }

// What ⌘. acts on in a note (the daily note itself is no object): the innermost object whose header the cursor is on,
// never one nested below it, and only ever its fold, never a task's state. A line that became an object (its header
// line) wins over pills in its words; then a task alone on its line or a closed object's row; then the one pill of a
// sentence (it opens under its line). `isOpen`: is a pill's body open under its line. Null: none here.
export function foldTarget<T extends FoldObj>(objs: T[], line: { from: number; to: number }, sel: FoldSel, isOpen: (o: T) => boolean): { o: T; action: "open" | "close" } | null {
	const act = (o: T): { o: T; action: "open" | "close" } => {
		if (o.portal) return { o, action: "close" };
		if (o.titled || o.closed) return { o, action: o.closed ? "open" : "close" };
		return { o, action: isOpen(o) ? "close" : "open" };
	};
	const exact = objs.find((o) => !o.portal && sel.from === o.from && sel.to === o.to);
	if (exact) return act(exact);
	if (!sel.empty && sel.head >= line.from && sel.head <= line.to) {
		// a selection inside one line counts as the cursor on that line
	} else if (!sel.empty) return null;
	const onLine = objs.filter((o) => !o.portal && o.from >= line.from && o.to <= line.to);
	const titled = onLine.find((o) => o.titled);
	if (titled) return act(titled);
	const row = onLine.find((o) => o.closed || o.typeId === "planner-item");
	if (row) return act(row);
	if (onLine.length === 1) return act(onLine[0]!);
	return null;
}

// Inside an object's body (its own editor): the path of a nested object whose header is the cursor's line (a task
// alone on its line), else null, and then ⌘. closes the body's own object. A pill in a sentence of the body is never
// the target, however close the cursor is to it: the cursor is in the body's object, not in the pill's.
// 1.21.0 (5 Dec: "⌘. folds/unfolds only the outermost object, never the nested one the cursor is on"): a nested
// object's header line inside a body is the target too, at any depth: a line that became an object (its words, then
// its embed), an embed alone on its line, or any object's link alone on its line (a task row among them).
export function bodyFoldTarget(text: string, _head: number, resolve: (link: string) => { path: string; typeId: string } | null): string | null {
	const t = bodyFoldAt(text, resolve);
	return t ? t.path : null;
}

// The same, with where the nested object's link starts in the line (to count which mention of it this is).
export function bodyFoldAt(text: string, resolve: (link: string) => { path: string; typeId: string } | null): { path: string; at: number } | null {
	const titled = titledEmbedAt(text);
	if (titled >= 0) {
		const m = /^!\[\[([^\]|#^]+)/.exec(text.slice(titled));
		const info = m ? resolve(m[1]!.trim()) : null;
		if (info) return { path: info.path, at: titled };
	}
	const re = /!?\[\[([^\]|#]+)(?:\|[^\]]*)?\]\]/g;
	let m: RegExpExecArray | null;
	while ((m = re.exec(text))) {
		if (!aloneOnLine(text, m.index, m.index + m[0].length)) continue;
		if (IMAGE_OR_DAY(m[1]!)) continue;
		const info = resolve(m[1]!.trim());
		if (info) return { path: info.path, at: m.index };
	}
	return null;
}

// A link that is a picture or a day ([[2026-12-05]]): never an object's chip inside a body.
export function IMAGE_OR_DAY(target: string): boolean {
	return /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i.test(target) || /^\d{4}-\d{2}-\d{2}$/.test(target.trim());
}

// ---- the same object twice in one body, nesting depth, cycles (1.21.0) --------------------------------------------

// Which mention of `path` in a body the link at (line `lineIdx`, offset `at`) is: 0 the first, 1 the second… counted
// as the body's look counts them (every object link and embed, pictures and days left out).
export function nthMention(lines: readonly string[], lineIdx: number, at: number, path: string, resolve: (link: string) => { path: string } | null): number {
	let n = 0;
	for (let i = 0; i <= lineIdx && i < lines.length; i++) {
		const re = /!?\[\[([^\]|#]+)(?:\|[^\]]*)?\]\]/g;
		let m: RegExpExecArray | null;
		const text = lines[i] ?? "";
		while ((m = re.exec(text))) {
			if (i === lineIdx && m.index >= at) return n;
			if (IMAGE_OR_DAY(m[1]!)) continue;
			if (resolve(m[1]!.trim())?.path === path) n++;
		}
	}
	return n;
}

// What is open inside a body is kept by key: the object's path for its first mention, "path\nN" for its N-th, so ⌘. on
// the second mention opens (and folds) the second. A path never holds a line break.
export function nestKey(path: string, nth = 0): string {
	return nth > 0 ? `${path}\n${nth}` : path;
}
export function nestPath(key: string): string {
	const i = key.indexOf("\n");
	return i === -1 ? key : key.slice(0, i);
}
export function nestNth(key: string): number {
	const i = key.indexOf("\n");
	return i === -1 ? 0 : Number(key.slice(i + 1)) || 0;
}

// The deepest an object opens inside other objects in one note (the note itself is level 0). Deeper, a quiet row says
// so and opens the object in its own tab instead.
export const MAX_NEST = 4;

// May an object open here? `chain`: the note's own path, then the object open around this place, outermost first.
// "cycle": it is already open around this place (A inside B inside A), drawn as a stub, never a second editor of the
// same file inside itself; "deep": past MAX_NEST levels; "ok" otherwise.
export function nestVerdict(path: string, chain: readonly string[], max = MAX_NEST): "ok" | "cycle" | "deep" {
	if (chain.includes(path)) return "cycle";
	if (chain.length - 1 >= max) return "deep";
	return "ok";
}

// Does an object take the words of the line it ends as its title (renamed when the line is edited)? In a daily note
// always, as before; in any other note only when it was made from that note (1.21.0: inline objects work in every
// note now, and a line someone wrote around an embed in a project page must never rename the embedded note).
export function titleFollowsLine(daily: boolean, madeHere: boolean): boolean {
	return daily || madeHere;
}

// Where inline objects work (1.21.0, 5 Dec: "No matter where I am I expect to be able to create object conversions
// like on daily notes"): every Markdown note of the vault, journal entries, notes, projects, people and meetings alike.
// Left out: anything that is not a Markdown note (a canvas, a base), the system and templates folders (a template's
// embeds are placeholders), and the Planner's own task files (a task is a leaf; the Planner draws its notes itself).
// 2.4.1 (11 Dec, Tom: "I cannot create objects inside Task descriptions … needs to become possible"): a Planner task's own
// note is in (its description in the Planner's task page, the tray, its tab), and so is a canvas (its text cards; a
// note on a card is a note). The Planner's week notes and routines stay its own.
export function inlineScope(path: string, excluded: readonly string[], plannerFolder = "07 Planner"): boolean {
	if (!/\.(md|canvas)$/i.test(path)) return false;
	const p = plannerFolder.replace(/\/+$/, "");
	// in the Planner's folder only its task folders (Manual, Todoist, …): never its own files at the top (the calendar
	// events, its README), its weeks, routines or habit check-ins
	if (path.startsWith(p + "/") && !path.slice(p.length + 1).includes("/")) return false;
	return !excludedPath(path, [...excluded, `${p}/Weeks`, `${p}/Routines`, `${p}/Habits`]);
}

// A line that became an object: its words, then the embed of the object at its end ("Call Paco ![[2026-12-05_call]]").
// Where that embed starts in the line, or -1 (no words before it, or more after it). Inside an object's body the
// embed is then drawn as the type's glyph alone: the words are already its title (1.18.0, 5 Dec).
export function titledEmbedAt(line: string): number {
	const m = /^([ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?)(.*\S)[ \t]+(!\[\[[^\]|#^]+(?:\|[^\]]*)?\]\])[ \t]*$/.exec(line);
	if (!m || m[2]!.includes("![[")) return -1;
	return line.lastIndexOf(m[3]!);
}

// ---- lists inside an object's box (1.18.0, 5 Dec: "I can no longer create bullet lists") ----------------------

// Is a list marker (from..end, "- " or "1. ") shown raw? Only in a focused box, with the cursor inside it or right
// before it, or a selection over it; right after it (where the cursor is once "- " is typed) it is the bullet.
export function markerRevealed(focused: boolean, ranges: readonly { from: number; to: number; empty: boolean }[], from: number, end: number): boolean {
	if (!focused) return false;
	return ranges.some((r) => (r.empty ? r.from >= from && r.from < end : r.from < end && r.to > from));
}

// ↵ on a list line: the next item's marker (a bullet the same, a number one up, a checkbox open), or, on an empty item,
// the end of the list (its marker goes). Null: not a list line.
export function listContinue(text: string): { insert: string } | { clear: true } | null {
	const m = /^([ \t]*)(?:([-*+])|(\d+)([.)]))([ \t]+)(\[[ xX]\][ \t]+)?(.*)$/.exec(text);
	if (!m) return null;
	if (!m[7]!.trim()) return { clear: true };
	const marker = m[2] ?? `${Number(m[3]) + 1}${m[4]}`;
	return { insert: `\n${m[1]}${marker}${m[5]}${m[6] ? "[ ] " : ""}` };
}

// Indent guides for plain indented lines (1.18.0, 5 Dec: "indents are not obvious enough and should get vertical
// lines too, like it's with bullets"): per line, the leading indent units (a tab, or four spaces) as [from, to] offsets
// in the line. Not on list lines (Obsidian draws theirs), inside a fenced code block, or on a line with only spaces.
export function indentGuides(lines: string[]): { line: number; units: [number, number][] }[] {
	const out: { line: number; units: [number, number][] }[] = [];
	let fence = false;
	lines.forEach((text, i) => {
		if (FENCE_LINE.test(text)) {
			fence = !fence;
			return;
		}
		if (fence) return;
		const units = indentUnits(text);
		if (units.length) out.push({ line: i, units });
	});
	return out;
}

// A code fence opens or closes on this line (its guides, and every guide below it, depend on it).
export const FENCE_LINE = /^[ \t]*(```|~~~)/;

// The leading indent units of one line outside code (a tab, or four spaces), as [from, to) offsets; none on a blank
// line, a list line or a fence line (Obsidian and the box draw their own guides there). Pure (1.19.0: guides are
// recomputed only for the lines a change touched).
export function indentUnits(text: string): [number, number][] {
	if (!text.trim() || FENCE_LINE.test(text)) return [];
	if (/^[ \t]*(?:[-*+]|\d+[.)])[ \t]/.test(text)) return [];
	const units: [number, number][] = [];
	let at = 0;
	for (;;) {
		if (text[at] === "\t") units.push([at, (at += 1)]);
		else if (text.startsWith("    ", at)) units.push([at, (at += 4)]);
		else break;
	}
	return units;
}

// Where an open box's line runs (2.3.1: straight, never a curve): from under the centre of the glyph (a task's circle,
// a pill's icon, a line's type glyph) straight down the box. `x`: the glyph's centre from the box's left edge;
// `rise`: from under the glyph to the box's top. Never negative (a glyph left of the box hangs at its edge).
// The mark of an object's glyph its open box hangs from (the line's top): the first of these that shows, a task's
// circle first. After 2.3.0: a line with links made a task (`words ![[task|title]]`) holds its fold as an invisible
// target out in the gutter (`.iio-row__fold--task`, as wide as the front column, left of the circle) before its circle;
// taken in the order they stand, that target was measured, its middle left of the box, and the line stood left of
// the circle. A plain fold (the glyph of any other line that became an object) still counts; a task's only last.
export const ELBOW_MARKS = [":scope > .iio-check-round", ":scope > .iio-icon", ":scope > .iio-row__fold:not(.iio-row__fold--task)", ":scope > .iio-row__fold"] as const;
export function elbowMark<T>(find: (selector: string) => T | null, width: (mark: T) => number): T | null {
	for (const sel of ELBOW_MARKS) {
		const m = find(sel);
		if (m && width(m) > 0) return m;
	}
	return null;
}

export function elbowGeometry(mark: { left: number; width: number; bottom: number }, body: { left: number; top: number }): { x: number; rise: number } {
	return { x: Math.max(0, Math.round(mark.left + mark.width / 2 - body.left)), rise: Math.max(0, Math.round(body.top - mark.bottom)) };
}

// ---- the AI Expansion card (1.19.0, ICOR-78) -------------------------------------------------------------------
// A journal entry's `## AI Expansion` section, from its heading to the line before the next # or ## heading (or the
// end), drawn as one card (INKLINE's ik-aix classes); in an inline object it is folded to one row until the person
// opens it. The heading is matched as `## AI Expansion`, ignoring case and extra spaces; fenced code is skipped.
// 0-based lines: the heading, the last line that is not blank, the line before the next heading (or the last line),
// the blank lines right under the heading. Pure; ICOR Journal has its own copy (no plugin depends on another).
export interface AixSpan { head: number; last: number; end: number; blanks: number[] }
export const AIX_HEAD = /^##[ \t]+ai[ \t]+expansion[ \t]*$/i;
export function aixSection(lines: readonly string[]): AixSpan | null {
	let fence = false;
	let span: AixSpan | null = null;
	for (let i = 0; i < lines.length; i++) {
		const t = lines[i] ?? "";
		if (/^[ \t]{0,3}(```|~~~)/.test(t)) {
			fence = !fence;
			continue;
		}
		if (fence) continue;
		if (span) {
			if (/^#{1,2}[ \t]/.test(t)) {
				span.end = i - 1;
				break;
			}
			continue;
		}
		if (AIX_HEAD.test(t)) span = { head: i, last: i, end: lines.length - 1, blanks: [] };
	}
	if (!span) return null;
	for (let k = span.end; k > span.head; k--)
		if ((lines[k] ?? "").trim()) {
			span.last = k;
			break;
		}
	for (let k = span.head + 1; k <= span.last && !(lines[k] ?? "").trim(); k++) span.blanks.push(k);
	return span;
}

// The first words of the AI's text, as one plain line, for the folded row. Pure.
export function aixExcerpt(lines: readonly string[], span: AixSpan, max = 200): string {
	// tables are left out (their pipes and dashes are no words to read) and a callout's [!type] marker goes (1.20.0)
	return lines
		.slice(span.head + 1, span.last + 1)
		.filter((l) => !/^\s*\|.*\|\s*$/.test(l))
		.map((l) => l.replace(/^(\s*>\s*)\[![\w-]+\][+-]?\s*/, "$1"))
		.join(" ")
		.replace(/!\[\[[^\]]*\]\]/g, " ")
		.replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
		.replace(/\[\[([^\]]+)\]\]/g, (_m, p: string) => p.split("/").pop()?.replace(/#.*$/, "") ?? p)
		.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
		.replace(/(^|\s)(#{1,6}|>|[-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/g, "$1")
		.replace(/(\*\*|__|\*|_|~~|==|`)/g, "")
		.replace(/\s+/g, " ")
		.trim()
		.slice(0, max);
}

// ---- 1.21.0, a typo away (the @ list in a box; core.ts has the same for the @ list in a note) ---------------------
export function typoNear(names: readonly string[], query: string): boolean {
	const q = fold(query).replace(/\s+/g, "");
	if (q.length < 3) return false;
	const max = q.length >= 6 ? 2 : 1;
	for (const name of names)
		for (const w of fold(name).split(/[\s\-_(),.]+/).filter(Boolean))
			for (const len of [q.length - 1, q.length, q.length + 1]) {
				if (len < 2 || len > w.length) continue;
				if (editDistance(q, w.slice(0, len)) <= max) return true;
			}
	return false;
}

function editDistance(a: string, b: string): number {
	const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
	for (let j = 0; j <= b.length; j++) d[0]![j] = j;
	for (let i = 1; i <= a.length; i++)
		for (let j = 1; j <= b.length; j++) {
			const cost = a[i - 1] === b[j - 1] ? 0 : 1;
			let v = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
			if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, d[i - 2]![j - 2]! + 1);
			d[i]![j] = v;
		}
	return d[a.length]![b.length]!;
}

// ---- 1.21.0, pure pieces of the nesting wiring (tested as behaviour) ----------------------------------------------

// Which objects' title lines a change touched: `ranges` are the changed ranges in the new text, `titled` each line that
// became an object (its object and the line's range). Only these follow their line's words (a rename); a note merely
// opened, or the cursor moved, touches none.
export function titledTouched(ranges: readonly [number, number][], titled: readonly { path: string; from: number; to: number }[]): string[] {
	return titled.filter((t) => ranges.some(([a, b]) => a <= t.to && b >= t.from)).map((t) => t.path);
}

// ⌘. inside an object's body: what happens. `open`: the keys open inside this body. A nested object's header on the
// cursor's line opens or folds that object (by its mention); anywhere else the body's own object closes.
export function bodyFoldDecision(lines: readonly string[], lineIdx: number, resolve: (link: string) => { path: string; typeId: string } | null, open: ReadonlySet<string>): { action: "open" | "fold"; key: string } | { action: "close" } {
	const hit = bodyFoldAt(lines[lineIdx] ?? "", resolve);
	if (!hit) return { action: "close" };
	const key = nestKey(hit.path, nthMention(lines, lineIdx, hit.at, hit.path, resolve));
	return { action: open.has(key) ? "fold" : "open", key };
}

// Was a note of this name made by a conversion (it may be gone now)? By the made-records' and conversions' paths.
export function madeNamed(link: string, made: readonly string[], converted: readonly string[]): boolean {
	const base = (p: string) => (p.split("/").pop() || "").replace(/\.md$/i, "").toLowerCase();
	const name = base(link);
	return !!name && (made.some((m) => base(m) === name) || converted.some((c) => base(c) === name));
}

// What the reading view draws for a note embedded in a note, followed to the end: every box with the chain around it,
// a stub where the note is already open around it or the depth runs out. Terminates for any graph (a cycle included).
export function expandNesting(root: string, embedsOf: (path: string) => string[], max = MAX_NEST): { path: string; depth: number; drawn: "box" | "cycle" | "deep" }[] {
	const out: { path: string; depth: number; drawn: "box" | "cycle" | "deep" }[] = [];
	const walk = (chain: string[]) => {
		for (const child of embedsOf(chain[chain.length - 1]!)) {
			const v = nestVerdict(child, chain, max);
			out.push({ path: child, depth: chain.length, drawn: v === "ok" ? "box" : v });
			if (v === "ok") walk([...chain, child]);
		}
	};
	walk([root]);
	return out;
}

// The chain a renderer leaves by note while it draws a box's words: set for the drawing, gone after it (never found by
// the note opened or previewed on its own later). A newer drawing of the same note keeps its own.
export class ChainsWhileDrawing {
	private by = new Map<string, string[]>();
	async during<T>(path: string, chain: string[], draw: () => Promise<T>): Promise<T> {
		this.by.set(path, chain);
		try {
			return await draw();
		} finally {
			if (this.by.get(path) === chain) this.by.delete(path);
		}
	}
	get(path: string): string[] | undefined {
		return this.by.get(path);
	}
}

// ---- 1.21.3 ---------------------------------------------------------------------------------------------------------

// Where a note renamed a moment ago is now, for what was open under its old name: only while no note has the old name
// (one made again under it wins; F01-28: a new project with the old name was sent to the renamed one). Returns the new
// path, or null; `drop` says the entry is stale and goes.
export function followRename(map: ReadonlyMap<string, string>, old: string, exists: (path: string) => boolean): { to: string | null; drop: boolean } {
	const to = map.get(old);
	if (!to) return { to: null, drop: false };
	if (exists(old)) return { to: null, drop: true };
	return { to, drop: false };
}

// Which conversion one ⌘Z undid (1.21.3): the one whose link the undo took out of the note. A conversion counts as
// undone only when no link to its note (by its current name, `notePath`) is left in the note: a title line edited
// since (its words changed, the link still there) never counts, so an unrelated ⌘Z never trashes it. First the
// conversions whose step sat right above the history's new depth; when none fits there (the history moved under it),
// the newest live one, only if its line is back exactly as it was written, as a whole line.
export function linkIn(doc: string, notePath: string): boolean {
	const name = (notePath.split("/").pop() || "").replace(/\.md$/i, "");
	if (!name) return false;
	const esc = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	return new RegExp(`\\[\\[(?:[^\\]|#^]*/)?${esc}(?:\\.md)?(?:[|#^\\]])`, "i").test(doc);
}
export function pickUndone<C extends { live: boolean; notePath: string; original: string }>(cands: readonly { c: C; depth: number }[], depth: number, doc: string, kind: "undo" | "redo"): C | null {
	if (kind !== "undo") return null;
	const gone = (c: C) => !linkIn(doc, c.notePath);
	const hits = cands.filter((x) => x.c.live && depth === x.depth - 1 && gone(x.c));
	if (hits.length) return hits[hits.length - 1]!.c;
	const live = cands.filter((x) => x.c.live);
	const newest = live[live.length - 1]?.c;
	if (!newest || !gone(newest)) return null;
	const first = (newest.original.split("\n")[0] ?? "").replace(/[ \t]+$/, "");
	if (!first.trim()) return null;
	return doc.split("\n").some((l) => l.replace(/[ \t]+$/, "") === first) ? newest : null;
}

// Conversions whose link left the note by hand (a line deleted or cut, not an undo): they are no longer the last thing
// done there, so no later ⌘Z may count them as undone and trash their note (1.21.3, review round 9).
export function linkGone<C extends { live: boolean; notePath: string }>(cands: readonly C[], doc: string): C[] {
	return cands.filter((c) => c.live && !linkIn(doc, c.notePath));
}

// ---- 2.0.1 hotfixes (8 Dec 2026) -------------------------------------------------------------------------------

// An embed in a sentence right after the words that are its object's title ("Steve Huynh ![[Steve Huynh]] posted…"):
// the line was the object's title when it was made, and the person wrote on after it. Its glyph alone then, as at
// the end of a line, never the name twice (Tom, 8 Dec: "if I start writing behind it shows the full name again").
export function titledBefore(line: string, embedAt: number, title: string): boolean {
	const t = title.trim().toLowerCase();
	if (!t || embedAt <= 0) return false;
	const before = line.slice(0, embedAt).replace(/[ \t]+$/, "");
	if (!before.toLowerCase().endsWith(t)) return false;
	const start = before.length - t.length;
	return start === 0 || /[\s([{"'“‘*_>-]/.test(before[start - 1]!);
}

// ⌘B / ⌘I in an object's box, as Obsidian toggles them: around the words, on again or off again, never marks piled up
// (Tom, 8 Dec: "it keeps adding asterisks instead of making proper format changes"). A selection over several lines
// marks each line's words on its own (a mark never spans a line break). `**` is bold, `*` italic; `***` is both.
export interface EmphasisEdit { changes: { from: number; to: number; insert: string }[]; anchor: number; head: number }

const STAR_RUN = (s: string, at: number, dir: 1 | -1): number => {
	let n = 0;
	for (let i = dir === 1 ? at : at - 1; i >= 0 && i < s.length && s[i] === "*"; i += dir) n++;
	return n;
};
// does a run of n stars on both sides carry this mark? italic: 1 or 3+; bold: 2+
const carries = (n: number, k: number): boolean => (k === 1 ? n === 1 || n >= 3 : n >= 2);

export function toggleEmphasis(doc: string, from: number, to: number, mark: "*" | "**"): EmphasisEdit {
	const k = mark.length;
	if (from > to) [from, to] = [to, from];
	// no selection: off inside a marked span (or between an empty pair), else an empty pair with the cursor inside
	if (from === to) {
		const ls = doc.lastIndexOf("\n", from - 1) + 1;
		const le = doc.indexOf("\n", from) === -1 ? doc.length : doc.indexOf("\n", from);
		const line = doc.slice(ls, le);
		const at = from - ls;
		const nb = STAR_RUN(line, at, -1);
		const na = STAR_RUN(line, at, 1);
		if (nb === na && carries(nb, k) && nb >= k && (at - nb === 0 || line[at - nb - 1] !== "*")) {
			return { changes: [{ from: from - k, to: from + k, insert: "" }], anchor: from - k, head: from - k };
		}
		const span = spanAround(line, at, k);
		if (span) {
			const changes = [{ from: ls + span.from, to: ls + span.from + k, insert: "" }, { from: ls + span.to - k, to: ls + span.to, insert: "" }];
			return { changes, anchor: from - k, head: from - k };
		}
		return { changes: [{ from, to, insert: mark + mark }], anchor: from + k, head: from + k };
	}
	const changes: EmphasisEdit["changes"] = [];
	let anchor = from;
	let head = to;
	// each line's part of the selection, without the spaces at its edges
	const parts: { a: number; b: number }[] = [];
	for (let s = from; s <= to; ) {
		const nl = doc.indexOf("\n", s);
		const e = nl === -1 || nl > to ? to : nl;
		let a = s;
		let b = e;
		while (a < b && /\s/.test(doc[a]!)) a++;
		while (b > a && /\s/.test(doc[b - 1]!)) b--;
		if (b > a) parts.push({ a, b });
		if (nl === -1 || nl >= to) break;
		s = nl + 1;
	}
	if (!parts.length) return { changes: [], anchor: from, head: to };
	// off when every part already carries the mark: the stars at each edge, inside the selection or right outside it
	// (a selection may take its marks along, or one of them); the k stars nearest the words go
	const state = parts.map(({ a, b }) => {
		const inL = STAR_RUN(doc, a, 1);
		const inR = STAR_RUN(doc, b, -1);
		const words = a + inL < b - inR;
		const left = inL + STAR_RUN(doc, a, -1);
		const right = inR + STAR_RUN(doc, b, 1);
		return { a, b, inL, inR, on: words && carries(Math.min(left, right), k) && left >= k && right >= k };
	});
	const off = state.every((p) => p.on);
	for (const p of state) {
		if (off) changes.push({ from: p.a + p.inL - k, to: p.a + p.inL, insert: "" }, { from: p.b - p.inR, to: p.b - p.inR + k, insert: "" });
		else changes.push({ from: p.a, to: p.a, insert: mark }, { from: p.b, to: p.b, insert: mark });
	}
	// the selection keeps the same words selected: their first and last character, mapped through the changes
	const first = state[0]!;
	const last = state[state.length - 1]!;
	const start = off ? first.a + first.inL : first.a;
	const end = off ? last.b - last.inR : last.b;
	const map = (pos: number, before: boolean): number => {
		let d = 0;
		for (const c of changes) {
			if (c.to < pos || (c.to === pos && c.from < pos)) d += c.insert.length - (c.to - c.from);
			else if (c.from === pos && c.to === pos && before) d += c.insert.length;
		}
		return pos + d;
	};
	anchor = map(start, true);
	head = map(end, false);
	return { changes, anchor, head };
}

// The marked span (`*words*` / `**words**`) around a cursor at `at` in `line`, or null.
function spanAround(line: string, at: number, k: number): { from: number; to: number } | null {
	const re = k === 2 ? /\*\*(?!\s)([^*\n]+?)(?<!\s)\*\*/g : /(?<!\*)\*(?!\s|\*)([^*\n]+?)(?<!\s|\*)\*(?!\*)/g;
	let m: RegExpExecArray | null;
	while ((m = re.exec(line))) {
		if (at > m.index && at < m.index + m[0].length) return { from: m.index, to: m.index + m[0].length };
	}
	return null;
}

// ---- daily page objects, round 1 (2.1.0, 11 Dec 2026): one path for the keys ------------------------------------
// ↓ and ↑ walk one path through an object, the way an outline does: its line, each property row, its body, the line
// below; ↑ is the same path backwards and always ends on the object's own line in the note, never in a second title
// inside the box. A folded object is stepped over like any line. Nothing folds or opens on the way.

// Where the caret is, as the keys see it.
// `line`: on a line of the note. `edge`: on the line's last row on screen (↓) or its first (↑). `open`: an open box
// hangs under this line (its own object's, or an embedded object on the next line). `boxAbove`: the line above ends in
// an open box (the line above's object, or an embedded object right above).
// `row`: on property row `row` of `rows`. `body`: in the box's own words; `edge`: on its last line's last row (↓) or
// its first line's first row (↑); `rows`: how many property rows the box has.
export type KeyAt =
	| { at: "line"; edge: boolean; open: boolean; boxAbove: boolean }
	| { at: "row"; row: number; rows: number }
	| { at: "body"; edge: boolean; rows: number };

// Where the key takes the caret: `native` (the editor's own move), a property row, the start or end of the body, the
// object's own line, the line below the box, the end of the box above.
// `box-below`: into the open box under the line, at its top (entryStop says where that is).
export type Stop = { to: "native" } | { to: "row"; row: number } | { to: "body"; end: boolean } | { to: "line" } | { to: "below" } | { to: "box-below" } | { to: "box-above" };

export function nextStop(k: KeyAt, dir: 1 | -1): Stop {
	if (k.at === "line") {
		if (dir > 0) return k.open && k.edge ? { to: "box-below" } : { to: "native" };
		return k.boxAbove && k.edge ? { to: "box-above" } : { to: "native" };
	}
	if (k.at === "row") {
		if (dir > 0) return k.row < k.rows - 1 ? { to: "row", row: k.row + 1 } : { to: "body", end: false };
		return k.row > 0 ? { to: "row", row: k.row - 1 } : { to: "line" };
	}
	if (!k.edge) return { to: "native" };
	if (dir > 0) return { to: "below" };
	return k.rows > 0 ? { to: "row", row: k.rows - 1 } : { to: "line" };
}

// Entering a box from its line: its first property row, or its first body line when it has no properties.
export function entryStop(rows: number): Stop {
	return rows > 0 ? { to: "row", row: 0 } : { to: "body", end: false };
}

// Is the caret on the first (↑) or last (↓) row on screen of its line? `here`: the top of the caret, `edge`: the top
// of the line's start (↑) or end (↓); null when the line is not drawn (then it counts as the edge).
export function onEdgeRow(here: number | null, edge: number | null): boolean {
	if (here === null || edge === null) return true;
	return Math.abs(here - edge) < 4;
}

// Does an open suggestion list belong to this editor, so that it owns ↑ ↓ ↵ Esc here? Our own lists (the `#` type
// menu, the box's `@` list) are this editor's by construction. Obsidian's own suggester (`shown`: one is on the page)
// counts only when it was opened for this editor (`owner` is `mine`); `owner` null: Obsidian says no editor's list is
// open (the one on the page is something else's: a property field, another pane); undefined: Obsidian does not say,
// and then the list counts only while this editor has the focus. Never because of a list anywhere else on the page.
export function listOwnsKeys(o: { completion: boolean; typeMenu: boolean; shown: boolean; owner: unknown; mine: unknown; focused: boolean }): boolean {
	if (o.completion || o.typeMenu) return true;
	if (!o.shown) return false;
	if (o.owner === undefined) return o.focused;
	if (o.owner === null || o.mine === undefined || o.mine === null) return false;
	return o.owner === o.mine;
}

// ↵ on an object's line, the caret empty. `wordsEnd`: where the words of a line that became an object end (before its
// hidden embed; -1 when the line did not become one); `objects`: objects on the line; `open`: an open box hangs under
// it. At the end of the line as it reads: open, into the box's first body line ("body"); folded, the caret first goes
// past the hidden embed ("past-embed", then the list editor's own ↵ makes the line below), so the embed never moves
// down with ↵. Anywhere else: the editor's own ↵ ("native").
export function enterOnObjectLine(o: { head: number; lineTo: number; wordsEnd: number; objects: number; open: boolean }): "body" | "past-embed" | "native" {
	const atEnd = (o.wordsEnd >= 0 && o.head >= o.wordsEnd) || (o.head === o.lineTo && o.objects > 0);
	if (!atEnd) return "native";
	if (o.open) return "body";
	return o.head !== o.lineTo ? "past-embed" : "native";
}

// Backspace at the start of a list item's words (right after its marker, or its checkbox): the marker goes first (the
// bullet editor's own Backspace), never the object above selected. `head` is the caret's place in the line.
export function atListContentStart(text: string, head: number): boolean {
	const m = /^[ \t]*(?:[-*+]|\d+[.)])(?=[ \t]|$)(?:[ \t]+\[[ xX]\](?=[ \t]|$))?[ \t]*/.exec(text);
	return !!m && head === m[0].length;
}

// A conversion reads its line, waits (the Planner makes the task, the note is written), then writes the line. The
// line is written only when it still says what was read: a name picked from the `@` list meanwhile, or a click that
// changed it, keeps the person's line as it is (never "Priya Raman]]" left behind). `now` null: the place is gone.
export function lineStillSame(read: string, now: string | null): boolean {
	return now !== null && now === read;
}

// ---- 2.2.0 (daily page objects, round 2) -------------------------------------------------------------------------

// 5.1: what a conversion just made, by its path, until Obsidian has read the new note: the line is drawn as the object
// from the first frame (never the raw `![[…]]` for a moment). Kept a short while only; `known`: the metadata cache has
// the note now (its own type counts from then on).
export class PendingTypes {
	private map = new Map<string, { type: string; until: number }>();
	constructor(private keep = 10_000) {}
	add(path: string, type: string, now: number): void {
		this.map.set(path, { type, until: now + this.keep });
	}
	get(path: string, known: boolean, now: number): string | null {
		const e = this.map.get(path);
		if (!e) return null;
		if (known || now > e.until) {
			this.map.delete(path);
			return null;
		}
		return e.type;
	}
	has(path: string, now: number): boolean {
		const e = this.map.get(path);
		return !!e && now <= e.until;
	}
}

// 5.4: the light copy of a box's words before its editor is made, as the editor shows them at rest (look()): the
// template's headings and the AI expansion (folded to its row there) left out, and no empty lines: never blank room
// between the words of an entry made from a template. A heading of the person's reads as its words.
export function staticLines(body: string, heads: string[] = ["Original Text", "AI Expansion"]): string[] {
	const words = objectWords(body, heads);
	const span = aixSection(words);
	const kept = span ? [...words.slice(0, span.head), ...words.slice(span.end + 1)] : words;
	return kept.filter((l) => l.trim()).map((l) => l.replace(/^#{1,6}[ \t]+/, ""));
}

// 6.4 (a): Tab on an empty line of a box with nothing written above it (the first line of a fresh box): nothing to
// indent under, so nothing happens (never an indented empty line with a guide that says nothing). `first`: the first
// line the box shows (0-based; the template's hidden heading is above it).
export function tabStays(lines: readonly string[], n: number, first = 0): boolean {
	if ((lines[n] ?? "").trim()) return false;
	for (let i = Math.max(0, first); i < n; i++) if ((lines[i] ?? "").trim()) return false;
	return true;
}

// 6.4 (b): Tab on a note's line right under an object's line, at the same indent as that line (never one already
// indented under something else): the line, with its own indented lines, goes into the object. `col`: where the caret
// is in the line. The text is taken off the object line's indent; `blank`: no words to move (an empty line or a bare
// bullet); `col` comes back as the caret's place in the moved first line.
export interface TabMove { from: number; to: number; text: string; blank: boolean; col: number }
export function tabIntoObject(lines: readonly string[], n: number, objectAbove: boolean, col: number): TabMove | null {
	if (!objectAbove || n < 1 || n >= lines.length) return null;
	const head = lines[n] ?? "";
	const above = lines[n - 1] ?? "";
	const ind = /^[ \t]*/.exec(head)![0];
	if (indentWidth(ind) !== indentWidth(splitLine(above).indent)) return null;
	if (inCodeBlock(lines.slice(0, n))) return null;
	const blank = !splitLine(head).text.trim();
	const to = blank ? n : extractBlock([...lines], n).to;
	const text = lines
		.slice(n, to + 1)
		.map((l) => (l.startsWith(ind) ? l.slice(ind.length) : l.trimStart()))
		.join("\n");
	return { from: n, to, text, blank: blank && to === n, col: Math.max(0, col - ind.length) };
}

// Where a line moved into an object goes: at the end of the person's words (writingEnd: under a journal entry's
// "Original Text", above its AI expansion), on a line of its own. `at`: where the moved text starts in the new body.
export function insertIntoBody(body: string, text: string): { body: string; at: number } {
	const end = writingEnd(body);
	const before = body.slice(0, end);
	const after = body.slice(end);
	const sep = !before ? "" : /^\s*#{1,6} [^\n]*$/.test(before) ? "\n\n" : "\n";
	const rest = !after ? "\n" : after.startsWith("\n") ? after : "\n" + after;
	return { body: before + sep + text + rest, at: before.length + sep.length };
}

// The moved text taken out of a body again (⌘Z after a Tab into an object): only where it was put and only while it
// still reads the same; else null (the person has changed it since, so it stays: words are never lost).
export function removeFromBody(body: string, at: number, text: string): string | null {
	if (at < 0 || body.slice(at, at + text.length) !== text) return null;
	const end = at + text.length;
	if (body[end] === "\n") return body.slice(0, at) + body.slice(end + 1);
	if (at > 0 && body[at - 1] === "\n") return body.slice(0, at - 1) + body.slice(end);
	return body.slice(0, at) + body.slice(end);
}

// 6.4 (b), the way back: ⇧Tab at the start of a top-level line of a box (before or right after its list marker) moves
// that line, with its indented lines, out of the object to below the object's line in the note. `first`: the first
// line the box shows; `col`: the caret's place in the line.
export function shiftTabOut(lines: readonly string[], n: number, col: number, first = 0): { from: number; to: number; text: string } | null {
	if (n < Math.max(0, first) || n >= lines.length) return null;
	const line = lines[n] ?? "";
	if (/^[ \t]/.test(line) || /^#{1,6} /.test(line)) return null;
	if (inCodeBlock(lines.slice(0, n))) return null;
	const p = splitLine(line);
	if (col !== 0 && col !== p.marker.length) return null;
	const to = line.trim() ? extractBlock([...lines], n).to : n;
	return { from: n, to, text: lines.slice(n, to + 1).join("\n") };
}

// The lines moved out of a box, as they go into the note below the object's line: each at the object line's indent.
export function outOfBox(text: string, indent: string): string {
	return text.split("\n").map((l) => (l ? indent + l : l)).join("\n");
}

// Where a moved-out block goes in the note: after the object's line and the lines indented under it (0-based line).
export function belowObject(lines: readonly string[], n: number): number {
	return extractBlock([...lines], n).to;
}

// ---- one look, one front column (2.3.0, daily page objects round 3) ------------------------------------------------

// Where an object line's glyph goes (7.1, 7.2): after the line's indent, in place of its list marker and a task's
// checkbox, right where its words start. `from`..`to` is the marker the glyph stands in for (empty on a plain line), so
// the words start one front column after the indent for every type, a bullet line or not. Pure.
export function frontRange(line: string): { from: number; to: number } {
	const m = /^([ \t]*)((?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?/.exec(line)!;
	return { from: m[1]!.length, to: m[0].length };
}

// What a plain click on an object drawn in a note does (7.3, decision 2): ⌘ / Ctrl opens its note in a new tab; a
// folded object opens; the glyph folds or unfolds its properties and words under the line; the words of an object
// line (a task row, an object alone on its line) open it under the line, as before; an object inside a sentence (a
// pill made from words, a [[mention]] of a typed note) opens a peek over the note.
export type ObjectClick = "tab" | "open" | "toggle" | "peek";
export function objectClick(c: { mod: boolean; glyph: boolean; line: boolean; closed?: boolean }): ObjectClick {
	if (c.mod) return "tab";
	if (c.closed) return "open";
	if (c.glyph) return "toggle";
	return c.line ? "open" : "peek";
}

// The [[link]] at a place in a line (`col`, 0-based, its brackets included), never an embed's and never one to a heading
// or a block (those keep Obsidian's own click). Pure.
export function wikilinkAt(line: string, col: number): { from: number; to: number; target: string; shown: string } | null {
	const re = /(!?)\[\[([^\]|#^]+)(?:\|([^\]]*))?\]\]/g;
	let m: RegExpExecArray | null;
	while ((m = re.exec(line))) {
		const from = m.index;
		const to = from + m[0].length;
		if (col < from || col > to) continue;
		if (m[1]) return null;
		const target = m[2]!.trim();
		return target ? { from, to, target, shown: (m[3] ?? target).trim() } : null;
	}
	return null;
}

// Where the peek stands (7.3): under the clicked object, its left edge on the object's, inside the window with a
// margin; above it when there is no room below and there is above. Pure (rectangles in px).
export function peekPlace(anchor: { left: number; top: number; bottom: number }, size: { width: number; height: number }, win: { width: number; height: number }, gap = 8, margin = 16): { left: number; top: number } {
	const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(x, Math.max(lo, hi)));
	const left = clamp(Math.round(anchor.left), margin, win.width - size.width - margin);
	const below = Math.round(anchor.bottom + gap);
	const above = Math.round(anchor.top - gap - size.height);
	if (below + size.height > win.height - margin && above >= margin) return { left, top: above };
	return { left, top: clamp(below, margin, win.height - size.height - margin) };
}

// What a key does in the peek, before anything inside it sees it (7.3): Esc closes it, unless a list or a property's
// field is open (Esc closes that first); ⌘↵ (Ctrl+↵ off a Mac) opens the note in a new tab. Pure.
export function peekKey(e: { key: string; metaKey: boolean; ctrlKey: boolean }, listOpen: boolean, mac: boolean): "close" | "open" | null {
	if (e.key === "Escape") return listOpen ? null : "close";
	if (e.key === "Enter" && (mac ? e.metaKey : e.ctrlKey)) return "open";
	return null;
}

// How an object made from selected words opens (2.3.0, review round): words inside a sentence (words before them on
// their line, past its bullet or checkbox, or after them) become a pill in the sentence and open the peek, as a plain
// click on that pill does (objectClick); whole lines, and a name that was the whole line (a pill alone on its line, an
// object line), open in place under the line, as before. Pure.
export function madeOpens(c: { multi: boolean; pre: string; post: string }): "peek" | "place" {
	if (c.multi) return "place";
	const before = c.pre.replace(/^[ \t]*(?:(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?/, "").trim();
	return before || c.post.trim() ? "peek" : "place";
}

// 2.4.1: a canvas text card is a frame. The room of a pane in the editor's own coordinates: (page − frame) / zoom.
export function roomInFrame(pane: { top: number; left: number; bottom: number; right: number }, frame: { left: number; top: number }, scale: number): { top: number; left: number; bottom: number; right: number } {
	const s = scale || 1;
	return { top: (pane.top - frame.top) / s, left: (pane.left - frame.left) / s, bottom: (pane.bottom - frame.top) / s, right: (pane.right - frame.left) / s };
}

// 2.4.1: where a list goes on the page, under a line (`at`, page coordinates) with a 4 px gap, or above it when the
// window has no room below; kept 8 px inside the window.
export function placeBelowOrAbove(at: { left: number; top: number; bottom: number }, size: { width: number; height: number }, win: { width: number; height: number }): { left: number; top: number } {
	const gap = 4, edge = 8;
	const below = at.bottom + gap;
	const top = below + size.height <= win.height - edge || at.top - gap - size.height < edge ? below : at.top - gap - size.height;
	const left = Math.max(edge, Math.min(at.left, win.width - edge - size.width));
	return { left, top: Math.max(edge, top) };
}

// 2.4.2: where the toast sits: 16 px inside the bottom right of its room (the active pane), or centred at the bottom of
// an open dialog (`centre`: clear of a dialog's side column), and lifted 8 px above any floating control there it would
// cover (a canvas's zoom bar). Window-relative right and bottom.
export function toastPlace(room: { left?: number; top?: number; right: number; bottom: number }, win: { width: number; height: number }, size: { width: number; height: number }, controls: readonly { left: number; top: number; right: number; bottom: number }[], centre = false): { right: number; bottom: number } {
	const right = centre && room.left !== undefined ? Math.max(16, Math.round(win.width - (room.left + room.right) / 2 - size.width / 2)) : Math.max(16, win.width - room.right + 16);
	let bottom = Math.max(16, win.height - room.bottom + 16);
	for (let i = 0; i < 3; i++) {
		const box = { left: win.width - right - size.width, right: win.width - right, top: win.height - bottom - size.height, bottom: win.height - bottom };
		const hit = controls.find((c) => c.left < box.right && c.right > box.left && c.top < box.bottom && c.bottom > box.top);
		if (!hit) break;
		bottom = win.height - hit.top + 8;
	}
	// never above its room's top (a tall control in a short pane)
	if (room.top !== undefined) bottom = Math.min(bottom, Math.max(16, win.height - room.top - size.height - 16));
	return { right, bottom };
}
