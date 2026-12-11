import { lettersHold, typoNotes } from "../vault-index";
import { Notice, TFile, setIcon } from "obsidian";
import type InlineObjects from "./inline";
import { nameFor } from "./convert";
import { dayLabel } from "../daylabel";
import { moveToBlock, plannerApi, setTaskKind, speedyBlocksOn, type PlannerTask } from "./planner";
import { FieldKind, matchWords, nextStop, kindFor, lengthChoices, plainName, describeMinutes, fieldKind, fieldLabel, firstEmptyRow, offerNew, parseDate, parseMinutes, quickFields, summaryLine, whenFromWords, whenLabel } from "./logic";

// A choice's symbol on the folded line: a journal entry's kind by what it is, any other choice a tag.
const OPTION_ICONS: Record<string, string> = { interaction: "message-square", thought: "lightbulb", milestone: "flag", note: "sticky-note", "meeting-notes": "users", voice: "mic", photo: "image" };

// The properties block at the top of an open object: one row per quick field, edited in place, saved as you go.

export function today(): string {
	const d = new Date();
	const p = (n: number) => String(n).padStart(2, "0");
	return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

type Kind = FieldKind | { kind: "when" } | { kind: "minutes" } | { kind: "serves" } | { kind: "readonly" } | { kind: "bucket" };
interface Field { key: string; label: string; kind: Kind }
interface Adapter {
	fields: Field[];
	load(): Promise<Record<string, string[]>>;
	set(key: string, values: string[]): Promise<string | null>; // a word for what could not be saved, or null
}
interface Sugg { label: string; value: string; hint?: string; icon?: string; color?: string; create?: string; fuzzy?: boolean; more?: boolean }

// What a task may link to (its `linked_note`), read as it is, so a change in the Planner or the schema needs no change
// here: the Planner's own list when it offers one (api.linkTypes), else the schema's link of the task type
// (`planner-item.links.linked_note.to`, one type or several), else a project. 2.1.0: a task never links to a habit
// (Tom: "a task never links to a habit"), whatever a list says.
function servesTypes(plugin: InlineObjects): string[] {
	const api = plannerApi(plugin.app);
	const own = typeof api?.linkTypes === "function" ? api.linkTypes() : null;
	const fromSchema = (plugin.store.schema.types["planner-item"]?.links?.linked_note as { to?: unknown } | undefined)?.to;
	const list = Array.isArray(own) ? own : Array.isArray(fromSchema) ? fromSchema : typeof fromSchema === "string" ? [fromSchema] : ["project"];
	return list.filter((t): t is string => typeof t === "string" && t !== "habit" && !!plugin.store.schema.types[t]);
}

// The task's link row (2.1.0): "Project", never "Project or habit"; a task with no project counts as Operations, and
// the empty row says so quietly.
export const SERVES_LABEL = "Project";
export const SERVES_EMPTY = "No project: Operations";

export function hasProperties(plugin: InlineObjects, typeId: string): boolean {
	return typeId === "planner-item" || quickFields(plugin.store.schema, typeId).length > 0;
}

function linkName(v: unknown): string {
	return (typeof v === "string" ? v : "").replace(/^"?!?\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]"?$/, "$1").trim();
}

function objectAdapter(plugin: InlineObjects, file: TFile, typeId: string): Adapter {
	const schema = plugin.store.schema;
	const fields: Field[] = quickFields(schema, typeId).map((f) => ({ key: f, label: fieldLabel(f), kind: fieldKind(schema, typeId, f) }));
	return {
		fields,
		async load() {
			const fm: Record<string, unknown> = plugin.app.metadataCache.getFileCache(file)?.frontmatter || {};
			const out: Record<string, string[]> = {};
			for (const f of fields) {
				const v = fm[f.key];
				const list: unknown[] = Array.isArray(v) ? (v as unknown[]) : v === null || v === undefined || v === "" ? [] : [v];
				out[f.key] = list.map((x) => (f.kind.kind === "link" ? linkName(x) : String(x as string))).filter(Boolean);
			}
			return out;
		},
		async set(key, values) {
			const f = fields.find((x) => x.key === key);
			if (!f) return null;
			const k = f.kind;
			await plugin.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
				if (k.kind === "link") fm[key] = k.many ? values.map((n) => `[[${n}]]`) : values[0] ? `[[${values[0]}]]` : null;
				else fm[key] = values[0] ?? null;
				if (typeId === "project" && fm.goal && fm.status === "draft") fm.status = "active"; // the goal came: it starts
			});
			return null;
		},
	};
}

// A task's properties go through ICOR Planner's API: read with searchTasks, written with setTask and linkTask.
function taskAdapter(plugin: InlineObjects, file: TFile, base: string): Adapter {
	const SERVES = servesTypes(plugin);
	let speedy = false; // the Speedy block row shows only for a Speedy
	const all: Field[] = [
		{ key: "when", label: "When", kind: { kind: "when" } },
		{ key: "minutes", label: "How long", kind: { kind: "minutes" } },
		{ key: "serves", label: SERVES_LABEL, kind: { kind: "serves" } },
		{ key: "kind", label: "Kind", kind: { kind: "readonly" } },
		// a Speedy's one quiet next step: a Speedy block of its day (shallow-work routines, custom blocks)
		{ key: "bucket", label: "Speedy block", kind: { kind: "bucket" } },
	];
	return {
		get fields() {
			return all.filter((f) => f.key !== "bucket" || speedy);
		},
		async load() {
			const api = plannerApi(plugin.app);
			const fm: Record<string, unknown> = plugin.app.metadataCache.getFileCache(file)?.frontmatter || {};
			const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
			const t: PlannerTask = api?.searchTasks?.(str(fm.title) ?? file.basename, {})?.find((x) => x.path === file.path) || {
				path: file.path, title: str(fm.title) ?? "", plannedDay: str(fm.planned_day), plannedHalf: str(fm.planned_half),
				durationMinutes: typeof fm.duration_minutes === "number" ? fm.duration_minutes : null, linkedNote: str(fm.linked_note), kind: str(fm.kind) ?? "task",
			};
			const ln = t.linkedNote ? plugin.store.resolve(linkName(t.linkedNote), file.path) : null;
			const lt = ln ? plugin.store.typeOf(ln) : null;
			// "morning" only when it was asked for: the Planner keeps every planned day as a morning otherwise
			const when = t.plannedDay ? whenLabel(dayLabel(t.plannedDay), t.plannedHalf, plugin.halfChosen(file.path)) : "";
			const mins = describeMinutes(t.durationMinutes);
			speedy = t.kind === "speedy" || fm.kind === "speedy";
			return {
				when: when ? [when] : [],
				minutes: mins ? [mins] : [],
				serves: ln && lt && SERVES.includes(lt) ? [ln.basename] : [],
				kind: [t.kind === "speedy" || fm.kind === "speedy" ? "Speedy" : "Task"],
				bucket: fm.speedy_block ? [blockName(plugin, str(fm.speedy_block) ?? "", t.plannedDay || base)] : [],
			};
		},
		async set(key, values) {
			const api = plannerApi(plugin.app);
			if (!api?.setTask) return "ICOR Planner is not on";
			const v = (values[0] || "").trim();
			if (key === "when") {
				if (!v) await api.setTask(file.path, { plannedDay: null });
				else {
					// counted from the note's own day ("tomorrow" in the 15 Dec note is the 16th); the Planner's words next
					const w = whenFromWords(v, base);
					const p = w ? { plannedDay: w.day, plannedHalf: w.half } : api.parse ? api.parse(`x ${v}`) : null;
					if (!p?.plannedDay) return `"${v}" is not a day the Planner knows`;
					plugin.setHalfChosen(file.path, p.plannedHalf === "am");
					// no half asked for: the Planner's own default (a morning), shown as just the day
					await api.setTask(file.path, { plannedDay: p.plannedDay, plannedHalf: p.plannedHalf || "am" });
				}
			} else if (key === "minutes") {
				const n = v ? parseMinutes(v) : null;
				if (v && n == null) return `"${v}" is not a length of time`;
				await api.setTask(file.path, { durationMinutes: n });
				// under 15 minutes it is a Speedy, 15 or more a Task (ICOR): the Planner's kind setter when it has one, else
				// its note's `kind`, written the way the Planner reads it
				const kind = kindFor(n);
				if (kind) await setTaskKind(plugin.app, file, kind);
			} else if (key === "bucket") {
				const day = String(plugin.app.metadataCache.getFileCache(file)?.frontmatter?.planned_day || base);
				const b = speedyBlocksOn(plugin.app, day).find((x) => x.name === v || x.id === v);
				if (v && !b) return `no Speedy block "${v}" on ${dayLabel(day)}`;
				await moveToBlock(plugin.app, file.path, b ? b.id : null, day);
			} else if (key === "serves" && v && api.linkTask) {
				const hit = plugin.store.fileNamed(SERVES, v);
				if (!hit) return `no project "${v}"`;
				await api.linkTask(file.path, hit.path);
			}
			return null;
		},
	};
}

function suggestions(plugin: InlineObjects, k: Kind, query: string, chosen: string[], base: string): Sugg[] {
	const q = query.trim();
	const t = base;
	// notes of the right type: those that start with the words first, then a word start, then fuzzy; and always a
	// last row that makes a new one with the words typed
	const files = (types: string[]) => {
		const pool = types.flatMap((ty) => plugin.store.filesOfType(ty)).filter((f) => !chosen.includes(f.basename));
		let list: { f: TFile; r: number }[];
		if (q) {
			// every typed word starts a word of the name ("cedar valley med"), accents aside; fuzzy last
			// 1.24.0: a name is compared only when it holds every typed letter (the vault index keeps each note's
			// letters); a typo is looked for only when those leave room in the list, among the vault's words
			const index = plugin.objects.index;
			const hold = lettersHold(q);
			const rankOf = (f: TFile, typo: boolean) => {
				const al = this_aliases(plugin, f);
				return Math.min(...[f.basename, ...al].map((n) => { const r = matchWords(n, q, typo); return r < 0 ? 99 : r; }));
			};
			list = pool.filter((f) => { const e = index.entry(f.path); return !e || hold(e.maskAll); }).map((f) => ({ f, r: rankOf(f, false) })).filter((x) => x.r < 99);
			if (list.length < 6) {
				const had = new Set(list.map((x) => x.f));
				const inPool = new Set(pool);
				for (const e of typoNotes(index, q)) if (inPool.has(e.file) && !had.has(e.file) && rankOf(e.file, true) === 3) list.push({ f: e.file, r: 3 });
			}
			list.sort((a, b) => a.r - b.r || a.f.basename.length - b.f.basename.length);
		} else list = pool.sort((a, b) => b.stat.mtime - a.stat.mtime).map((f) => ({ f, r: 0 }));
		const out: Sugg[] = list.slice(0, 6).map(({ f, r }) => {
			const ty = plugin.store.typeOf(f) || "";
			return { label: plainName(f.basename, plugin.store.label(ty)), value: f.basename, hint: plugin.store.label(ty), icon: plugin.store.schema.types[ty]?.icon || "file", color: plugin.store.color(ty), fuzzy: r === 2 };
		});
		// "New …" only when no name starts with the words typed (one slip of ↓ never makes a stray one)
		const known = [...pool.map((f) => f.basename), ...chosen];
		if (offerNew(known, q)) {
			const t0 = types[0];
			out.push({ label: `New ${plugin.store.label(t0!)}: ${nameFor(t0!, q)}`, value: q, icon: "plus", color: plugin.store.color(t0!), create: t0 });
		}
		return out;
	};
	if (k.kind === "link") return files([k.to]);
	if (k.kind === "serves") return files(servesTypes(plugin));
	if (k.kind === "option") {
		const ql = q.toLowerCase();
		return k.options.filter((o) => !ql || o.toLowerCase().startsWith(ql) || (k.labels[o] || "").toLowerCase().startsWith(ql)).map((o) => ({ label: k.labels[o] || cap(o), value: o }));
	}
	if (k.kind === "date") {
		const out: Sugg[] = [];
		const p = parseDate(q, t);
		if (p) out.push({ label: dayLabel(p), value: p, icon: "calendar" });
		for (const w of ["today", "tomorrow", "friday", "monday"]) {
			const d = parseDate(w, t)!;
			if (!out.some((o) => o.value === d) && (!q || w.startsWith(q.toLowerCase()))) out.push({ label: dayLabel(d), value: d, hint: dayWord(w, t), icon: "calendar" });
		}
		return out;
	}
	if (k.kind === "when") {
		// one row per day and half: what was typed first, as the date it means
		const out: Sugg[] = [];
		const seen = new Set<string>();
		const add = (words: string) => {
			const [d, ...rest] = words.trim().toLowerCase().split(/\s+/);
			const day = parseDate(d || "", t);
			const half = /after|pm|evening/.test(rest.join(" ")) ? "pm" : /morning|am/.test(rest.join(" ")) ? "am" : "";
			const id = `${day}|${half}`;
			if (!day || seen.has(id)) return;
			seen.add(id);
			const label = `${dayLabel(day)}${half === "pm" ? ", afternoon" : half === "am" ? ", morning" : ""}`;
			out.push({ label, value: words.trim(), hint: dayWord(words.trim(), t), icon: "calendar" });
		};
		if (q) add(q);
		for (const w of ["today", "today afternoon", "tomorrow", "tomorrow afternoon", "friday", "monday"]) if (!q || w.startsWith(q.toLowerCase())) add(w);
		return out;
	}
	if (k.kind === "minutes") return lengthChoices(q).map((c) => ({ label: c.label, value: c.value, icon: "timer", more: c.more }));
	if (k.kind === "bucket") {
		const blocks = speedyBlocksOn(plugin.app, t);
		const ql = q.toLowerCase();
		return blocks.filter((b) => !ql || b.name.toLowerCase().includes(ql)).map((b) => ({ label: b.name, value: b.name, hint: [b.start, b.minutes ? `${b.minutes} min` : ""].filter(Boolean).join(" · "), icon: "layers" }));
	}
	if (k.kind === "text") return q ? [{ label: q, value: q }] : [];
	return [];
}

// One wording for every picker: "Add a person…", "Add a Key Element…", "Add a day…".
function placeholderFor(plugin: InlineObjects, f: Field): string {
	const a = (w: string) => `Add ${/^[aeiou]/i.test(w) ? "an" : "a"} ${w}…`;
	const k = f.kind;
	if (k.kind === "link") {
		const label = plugin.store.label(k.to);
		return a(label === label.toLowerCase() || /^[A-Z][a-z]+$/.test(label) ? label.toLowerCase() : label);
	}
	if (k.kind === "serves") return "Add a project…";
	if (k.kind === "bucket") return "Add to a Speedy block…";
	if (k.kind === "date" || k.kind === "when") return "Add a day…";
	if (k.kind === "minutes") return "Add a length…";
	if (k.kind === "option") return a(f.label.toLowerCase());
	return a(f.label.toLowerCase());
}

// "today" means the note's own day: said so when the note is not today ("this day", "next day").
function dayWord(words: string, base: string): string {
	if (base === today()) return words;
	return words.replace(/^today\b/i, "this day").replace(/^tomorrow\b/i, "next day");
}

// A note's aliases, for matching what was typed.
function this_aliases(plugin: InlineObjects, f: TFile): string[] {
	const al: unknown = plugin.app.metadataCache.getFileCache(f)?.frontmatter?.aliases;
	return (Array.isArray(al) ? al : typeof al === "string" ? [al] : []).filter((a): a is string => typeof a === "string");
}

function blockName(plugin: InlineObjects, id: string, day: string): string {
	return speedyBlocksOn(plugin.app, day).find((b) => b.id === id)?.name || id;
}

function cap(s: string): string {
	return s ? s[0]!.toUpperCase() + s.slice(1) : s;
}

// One value of the folded properties row: its symbol, its type's colour (a link), its words.
export interface ValuePart { icon: string; color: string | null; text: string }

// The folded line as values with a symbol each (1.11.0, notes audit decision 7): a link by its type's icon in its
// type's colour ("◇ Family" is a Key Element, "👤 Paco" a person), a choice by what it is ("💬 Interaction"), a day by
// the calendar.
function valueParts(plugin: InlineObjects, fields: Field[], values: Record<string, string[]>): ValuePart[] {
	const store = plugin.store;
	const out: ValuePart[] = [];
	for (const f of fields) {
		const k = f.kind;
		if (k.kind === "readonly") continue;
		const vs = (values[f.key] || []).filter((v) => !(f.key === "journal_type" && v === "note"));
		if (!vs.length) continue;
		const first = vs[0]!;
		const text = (k.kind === "date" && /^\d{4}-\d{2}-\d{2}$/.test(first) ? dayLabel(first) : k.kind === "option" ? k.labels[first] || cap(first) : k.kind === "link" ? plainName(first, store.label(k.to)) : first) + (vs.length > 1 ? ` and ${vs.length - 1} other${vs.length === 2 ? "" : "s"}` : "");
		if (k.kind === "link") out.push({ icon: store.schema.types[k.to]?.icon || "link", color: store.color(k.to), text });
		else if (k.kind === "date") out.push({ icon: "calendar", color: null, text });
		else if (k.kind === "option") out.push({ icon: OPTION_ICONS[first.toLowerCase()] || "tag", color: null, text });
		else out.push({ icon: "text", color: null, text });
	}
	return out;
}

// The quiet properties row of an object, read only, as its box shows it folded (reading view, 1.11.1): the same
// classes and the same words as the row in editing view. Nothing is drawn when the object has no values.
export async function drawValueRow(plugin: InlineObjects, file: TFile, typeId: string, parent: HTMLElement): Promise<boolean> {
	const adapter = typeId === "planner-item" ? taskAdapter(plugin, file, today()) : objectAdapter(plugin, file, typeId);
	const parts = valueParts(plugin, adapter.fields, await adapter.load());
	parent.empty();
	if (!parts.length) return false;
	const line = parent.createSpan({ cls: "iio-props__line has-glyphs", attr: { "aria-label": parts.map((p) => p.text).join(" · ") } });
	parts.forEach((part, i) => {
		// the separator starts the value after it (1.21.1): a wrapped row never ends in a dangling "·"
		const v = line.createSpan({ cls: "iio-pval" });
		if (i) v.createSpan({ cls: "iio-pval__sep", text: "·", attr: { "aria-hidden": "true" } });
		const ic = v.createSpan({ cls: "iio-pval__icon", attr: { "aria-hidden": "true" } });
		if (part.color) ic.style.setProperty("--iio-type", part.color);
		setIcon(ic, part.icon);
		v.createSpan({ cls: "iio-pval__text", text: part.text });
	});
	return true;
}

export interface PropsHost {
	toWords(): void; // ↓ from the last row, esc
	toLine(): void; // ↑ from the first row: the object's own line in the note (2.1.0: never a rename field in the box)
	leaveDown(): void;
	changed?(): void; // the place the keys mean something changed (the footer hints)
}

export class PropsBlock {
	el: HTMLElement;
	private adapter: Adapter;
	private values: Record<string, string[]> = {};
	private rows: HTMLElement[] = [];
	private sel = -1;
	private editing: { key: string; input: HTMLInputElement; list: HTMLElement; items: Sugg[]; pick: number } | null = null;

	private summary: HTMLElement;
	private rowsEl: HTMLElement;
	private folded: boolean;
	private tempOpen = false; // unfolded for a moment by ↑, folded again on the way back to the words

	constructor(private plugin: InlineObjects, file: TFile, private typeId: string, parent: HTMLElement, private host: PropsHost, private base: string = today()) {
		this.adapter = typeId === "planner-item" ? taskAdapter(plugin, file, base) : objectAdapter(plugin, file, typeId);
		this.el = parent.createDiv({ cls: "iio-props", attr: { tabindex: "-1", role: "list", "data-ink-plugin": "icor-inline-objects" } });
		this.summary = this.el.createDiv({ cls: "iio-props__summary", attr: { role: "button" } });
		this.rowsEl = this.el.createDiv({ cls: "iio-props__rows" });
		this.folded = true; // folded to one line until you open them
		this.summary.addEventListener("mousedown", (e) => {
			e.preventDefault();
			e.stopPropagation();
			this.toggleFold();
		});
		this.el.addEventListener("keydown", (e) => this.key(e));
		this.el.addEventListener("focusout", (e) => {
			const to = e.relatedTarget as Node | null;
			if (to && this.el.contains(to)) return;
			window.setTimeout(() => {
				if (this.el.contains(this.el.ownerDocument.activeElement)) return;
				if (this.editing) this.stopEdit(false);
				if (this.tempOpen) {
					this.tempOpen = false;
					this.folded = true;
					this.render();
				}
			}, 0);
		});
		void this.refresh();
	}

	// Fold or unfold the properties, and remember it for this object.
	// Open or fold the properties. Open is for this visit: they fold back when you leave them.
	toggleFold(): void {
		if (this.editing) this.stopEdit(false); // a fold leaves one clean line, no open list
		this.folded = !this.folded;
		this.tempOpen = !this.folded;
		this.render();
	}

	// up to the object's line: properties opened only for this visit fold again
	private leaveUp(): void {
		if (this.tempOpen) {
			this.tempOpen = false;
			this.folded = true;
			this.render();
		}
		this.host.toLine();
	}

	// back to the words: properties opened only for this visit fold again
	private back(): void {
		if (this.tempOpen) {
			this.tempOpen = false;
			this.folded = true;
			this.render();
		}
		this.host.toWords();
	}

	private summaryText(): string {
		return summaryLine(
			this.adapter.fields
				.filter((f) => f.kind.kind !== "readonly")
				.map((f) => {
					const k = f.kind;
					const show = (v: string) =>
						k.kind === "date" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? dayLabel(v) : k.kind === "option" ? k.labels[v] || cap(v) : k.kind === "link" ? plainName(v, this.plugin.store.label(k.to)) : v;
					// the folded line leaves out a journal entry's default Kind ("Note" right after choosing Journal confuses)
					const vs = (this.values[f.key] || []).filter((v) => !(f.key === "journal_type" && v === "note"));
					return { shown: vs.map(show) };
				}),
		);
	}

	// The folded line as values with a symbol each (1.11.0, notes audit decision 7): a link by its type's icon in its
	// type's colour ("◇ Family" is a Key Element, "👤 Paco" a person), a choice by what it is ("💬 Interaction"), a day by
	// the calendar. Still one faint row; the words are those of summaryText.
	private summaryParts(): ValuePart[] {
		return valueParts(this.plugin, this.adapter.fields, this.values);
	}

	get fieldCount(): number {
		return this.adapter.fields.length;
	}

	async refresh(): Promise<void> {
		if (this.editing) return;
		this.values = await this.adapter.load();
		this.render();
	}

	private render(): void {
		// the summary line: folded, the values in one line; unfolded, a quiet "Properties"
		this.summary.empty();
		const chev = this.summary.createSpan({ cls: "iio-props__chev" });
		setIcon(chev, this.folded ? "chevron-right" : "chevron-down");
		const text = this.summaryText();
		this.el.toggleClass("is-empty", !text);
		if (this.folded && text) {
			const line = this.summary.createSpan({ cls: "iio-props__line has-glyphs", attr: { "aria-label": text } });
			this.summaryParts().forEach((part, i) => {
				// the separator starts the value after it (1.21.1): a wrapped row never ends in a dangling "·"
				const v = line.createSpan({ cls: "iio-pval" });
				if (i) v.createSpan({ cls: "iio-pval__sep", text: "·", attr: { "aria-hidden": "true" } });
				const ic = v.createSpan({ cls: "iio-pval__icon", attr: { "aria-hidden": "true" } });
				if (part.color) ic.style.setProperty("--iio-type", part.color);
				setIcon(ic, part.icon);
				v.createSpan({ cls: "iio-pval__text", text: part.text });
			});
			// "Add…" after the values: the stylesheet shows it only in the box being edited (1.17.0, ICOR-75); in the
			// row itself, so on a wrapped row it follows the last value (1.21.1)
			line.createSpan({ cls: "iio-props__add", text: "Add…", attr: { "aria-hidden": "true" } });
		} else if (this.folded) this.summary.createSpan({ cls: "iio-props__line is-empty", text: "Add…" });
		else this.summary.createSpan({ cls: "iio-props__line is-label", text: "Properties" });
		this.summary.setAttribute("aria-expanded", String(!this.folded));
		this.el.toggleClass("is-folded", this.folded);
		this.rowsEl.empty();
		if (this.folded) {
			this.rows = [];
			return;
		}
		this.rows = this.adapter.fields.map((f, i) => {
			const row = this.rowsEl.createDiv({ cls: "iio-prop", attr: { role: "listitem", "data-key": f.key } });
			if (f.kind.kind === "readonly") row.addClass("is-readonly");
			if (i === this.sel) row.addClass("is-sel");
			row.createSpan({ cls: "iio-prop__label", text: f.label });
			const val = row.createSpan({ cls: "iio-prop__value" });
			this.drawValue(f, val);
			row.addEventListener("mousedown", (e) => {
				e.preventDefault();
				this.select(i);
				if (f.kind.kind !== "readonly") this.edit("");
			});
			return row;
		});
	}

	private chip(parent: HTMLElement, f: Field, v: string): void {
		const c = parent.createSpan({ cls: "iio-pchip" });
		const k = f.kind;
		if (k.kind === "link" || k.kind === "serves") {
			const pool = k.kind === "link" ? [k.to] : servesTypes(this.plugin);
			const file = this.plugin.store.fileNamed(pool, v);
			const ty = file ? this.plugin.store.typeOf(file) || "" : pool[0] || "";
			const i = c.createSpan({ cls: "iio-icon" });
			i.style.setProperty("--iio-type", this.plugin.store.color(ty));
			setIcon(i, this.plugin.store.schema.types[ty]?.icon || "file");
			c.createSpan({ text: plainName(v, this.plugin.store.label(ty)) }); // "Company", not "Company (Key Element)"
		} else if (k.kind === "date") {
			c.setText(/^\d{4}-\d{2}-\d{2}$/.test(v) ? dayLabel(v) : v);
		} else if (k.kind === "option") {
			c.setText(k.labels[v] || cap(v));
			// a journal entry's Kind at its default reads quietly, so it is not taken for the Note type
			if (f.key === "journal_type" && v === "note") {
				c.addClass("is-default");
				c.createSpan({ cls: "iio-pchip__hint", text: " · change" });
			}
		} else c.setText(v);
	}

	private drawValue(f: Field, val: HTMLElement): void {
		const vs = this.values[f.key] || [];
		if (!vs.length) val.createSpan({ cls: "iio-prop__add", text: f.kind.kind === "serves" ? SERVES_EMPTY : "Add…" });
		for (const v of vs) this.chip(val, f, v);
		if (f.kind.kind === "readonly") val.createSpan({ cls: "iio-prop__note", text: "change it in the Planner" });
	}

	// `where`: a row by its number (the key path, 2.1.0), or by what it is
	focus(where: "first" | "last" | "firstEmpty" | number): void {
		if (this.folded) {
			this.folded = false;
			this.tempOpen = true;
			this.render();
		}
		if (!this.rows.length) return;
		const filled = this.adapter.fields.map((f) => f.kind.kind === "readonly" || (this.values[f.key] || []).length > 0);
		const last = this.rows.length - 1;
		this.select(typeof where === "number" ? Math.max(0, Math.min(last, where)) : where === "first" ? 0 : where === "last" ? last : firstEmptyRow(filled));
		this.el.focus();
	}

	// Is the focus (the caret) still in this block? After a save that took a moment, the focus is never taken back once
	// the person has gone elsewhere (one caret, 2.1.0).
	private hasFocus(): boolean {
		const a = this.el.doc.activeElement;
		return !!a && (a === this.el || this.el.contains(a));
	}

	private select(i: number): void {
		this.sel = i;
		this.rows.forEach((r, j) => r.toggleClass("is-sel", j === i));
	}

	private key(e: KeyboardEvent): void {
		if (e.metaKey || e.ctrlKey || e.altKey) return; // ⌘↵ and the like belong to the object
		if (this.editing) return this.editKey(e);
		const f = this.adapter.fields[this.sel];
		const stop = () => {
			e.preventDefault();
			e.stopPropagation();
		};
		if (e.key === "ArrowUp" || e.key === "ArrowDown") {
			stop();
			// one path for the keys (2.1.0): row by row, then the body below, or the object's own line above
			const next = nextStop({ at: "row", row: Math.max(0, this.sel), rows: this.rows.length }, e.key === "ArrowDown" ? 1 : -1);
			if (next.to === "row") this.select(next.row);
			else if (next.to === "line") this.leaveUp();
			else this.back();
		} else if (e.key === "Escape") {
			stop();
			this.back();
		} else if (e.key === "Enter" && f && f.kind.kind !== "readonly") {
			stop();
			this.edit("");
		} else if (e.key === "Backspace" && f && f.kind.kind !== "readonly" && (this.values[f.key] || []).length) {
			stop();
			void this.save(f, (this.values[f.key] || []).slice(0, -1));
		} else if (e.key.length === 1 && f && f.kind.kind !== "readonly") {
			stop();
			this.edit(e.key); // typing starts editing
		}
	}

	private edit(initial: string): void {
		const f = this.adapter.fields[this.sel];
		const row = this.rows[this.sel];
		if (!f || !row) return;
		row.addClass("is-editing");
		row.removeClass("is-sel");
		const val = row.querySelector(".iio-prop__value") as HTMLElement;
		val.empty();
		const many = f.kind.kind === "link" && f.kind.many;
		if (many) for (const v of this.values[f.key] || []) this.chip(val, f, v);
		const input = val.createEl("input", { cls: "iio-prop__input", type: "text" });
		input.spellcheck = false;
		input.value = initial;
		input.placeholder = placeholderFor(this.plugin, f);
		if (f.kind.kind === "bucket" && !suggestions(this.plugin, f.kind, "", [], this.base).length) input.placeholder = "No Speedy block that day: set one up in ICOR Planner";
		const list = this.el.createDiv({ cls: "iio-props__list" });
		list.style.top = `${row.offsetTop + row.offsetHeight + 2}px`;
		this.editing = { key: f.key, input, list, items: [], pick: 0 };
		input.addEventListener("input", () => this.fill());
		input.addEventListener("keydown", (e) => this.editKey(e));
		input.addEventListener("blur", () => window.setTimeout(() => this.editing?.input === input && input.ownerDocument.activeElement !== input && this.stopEdit(), 120));
		this.fill();
		input.focus();
		input.setSelectionRange(input.value.length, input.value.length);
	}

	private fill(): void {
		const ed = this.editing;
		if (!ed) return;
		const f = this.adapter.fields.find((x) => x.key === ed.key)!;
		ed.items = suggestions(this.plugin, f.kind, ed.input.value, this.values[f.key] || [], this.base);
		const strong = ed.items.findIndex((x) => !x.fuzzy && !x.create);
		const make = ed.items.findIndex((x) => !!x.create);
		ed.pick = strong !== -1 ? strong : make !== -1 ? make : 0;
		this.drawList();
	}

	private drawList(): void {
		const ed = this.editing;
		if (!ed) return;
		window.requestAnimationFrame(() => this.placeList());
		ed.list.empty();
		ed.list.toggleClass("is-empty", !ed.items.length);
		ed.items.forEach((s, i) => {
			const it = ed.list.createDiv({ cls: "iio-props__item" + (i === ed.pick ? " is-sel" : "") });
			if (s.icon) {
				const ic = it.createSpan({ cls: "iio-icon" });
				if (s.color) ic.style.setProperty("--iio-type", s.color);
				setIcon(ic, s.icon);
			}
			it.createSpan({ cls: "iio-props__itemlabel", text: s.label });
			if (s.hint) it.createSpan({ cls: "iio-props__itemhint", text: s.hint });
			it.addEventListener("mousedown", (e) => {
				e.preventDefault();
				ed.pick = i;
				void this.choose();
			});
		});
	}

	// under the row, or above it when the window has no room below
	private placeList(): void {
		const ed = this.editing;
		if (!ed) return;
		const row = this.rows[this.sel];
		if (!row) return;
		const below = row.offsetTop + row.offsetHeight + 2;
		ed.list.style.top = `${below}px`;
		const r = ed.list.getBoundingClientRect();
		if (r.bottom > window.innerHeight - 8) ed.list.style.top = `${row.offsetTop - ed.list.offsetHeight - 2}px`;
	}

	private editKey(e: KeyboardEvent): void {
		const ed = this.editing;
		if (!ed || e.metaKey || e.ctrlKey || e.altKey) return;
		const f = this.adapter.fields.find((x) => x.key === ed.key)!;
		const stop = () => {
			e.preventDefault();
			e.stopPropagation();
		};
		if (e.key === "ArrowDown" || e.key === "ArrowUp") {
			stop();
			if (!ed.items.length) return;
			ed.pick = (ed.pick + (e.key === "ArrowDown" ? 1 : -1) + ed.items.length) % ed.items.length;
			this.drawList();
		} else if (e.key === "Enter") {
			stop();
			void this.choose();
		} else if (e.key === "Escape") {
			stop();
			this.stopEdit();
		} else if (e.key === "Backspace" && !ed.input.value) {
			stop();
			const vs = this.values[f.key] || [];
			if (vs.length) void this.save(f, vs.slice(0, -1), true);
		} else if (e.key === "Tab") {
			stop();
		}
	}

	private async choose(): Promise<void> {
		const ed = this.editing;
		if (!ed) return;
		const f = this.adapter.fields.find((x) => x.key === ed.key)!;
		const s = ed.items[ed.pick];
		if (!s) {
			if (!ed.input.value.trim()) this.stopEdit();
			return;
		}
		if (s.more) {
			// "More than 1 h…": the field stays open for any length
			ed.input.value = "";
			ed.input.placeholder = "1.5h, 2h, 90 min…";
			this.fill();
			ed.input.focus();
			return;
		}
		let value = s.value;
		if (s.create) {
			const made = await this.plugin.converter.createNamed(s.create, s.value.trim());
			if (!made) return;
			value = made;
		}
		const many = f.kind.kind === "link" && f.kind.many;
		const next = many ? [...(this.values[f.key] || []), value] : [value];
		await this.save(f, next, false);
		this.stopEdit();
	}

	// Saved at once; a list field stays open for the next name.
	private async save(f: Field, values: string[], keepEditing = false): Promise<void> {
		const before = this.values[f.key] || [];
		this.values[f.key] = values; // optimistic: the row shows it now
		const err = await this.adapter.set(f.key, values);
		if (err) {
			this.values[f.key] = before;
			new Notice(`Not saved: ${err}.`);
		}
		if (keepEditing && this.editing) {
			const ed = this.editing;
			const val = this.rows[this.sel]!.querySelector(".iio-prop__value") as HTMLElement;
			val.querySelectorAll(".iio-pchip").forEach((c) => c.remove());
			for (const v of this.values[f.key] || []) {
				const tmp = createSpan();
				this.chip(tmp, f, v);
				val.insertBefore(tmp.firstChild as Node, ed.input);
			}
			ed.input.value = "";
			this.fill();
		} else if (!this.editing) {
			const had = this.hasFocus();
			this.render();
			if (had) this.el.focus();
		}
		if (this.typeId === "planner-item") window.setTimeout(() => void this.refresh(), 400); // as the Planner wrote it
		this.plugin.refresh();
	}

	private stopEdit(refocus = true): void {
		const ed = this.editing;
		if (!ed) return;
		const had = this.hasFocus();
		ed.list.remove();
		this.editing = null;
		this.render();
		this.select(this.sel);
		if (refocus && had) this.el.focus();
	}
}
