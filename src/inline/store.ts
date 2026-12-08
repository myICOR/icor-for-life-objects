import { TFile, normalizePath, parseYaml } from "obsidian";
import type ObjectsPlugin from "../main";
import { creatableTypes, typeLight } from "../core";
import { Schema, ObjectType, excludedPath, objectTypes, isA, splitNote, templateHeads } from "./logic";
import { foldName } from "../core";
import { letterMask } from "../vault-index";

// What inline objects know about the vault, read through Objects' own schema store (the ICOR kit's schema, Objects'
// type list, its templates folder, its daily notes folder and its type colours): one schema for the whole plugin.
export class Store {
	private types: ObjectType[] = [];
	private headsOf = new Map<string, string[]>(); // each type's template headings (the scaffold, not words)

	constructor(private objects: ObjectsPlugin) {}

	private get app() {
		return this.objects.app;
	}

	get schema(): Schema {
		return this.objects.store.schema;
	}

	get dailyFolder(): string {
		return this.objects.dailyFolder;
	}

	// the system and templates folders hold no objects (a template has a type, but it is not a person)
	get excluded(): string[] {
		return ["_System", normalizePath(this.objects.options.templatesFolder)];
	}

	// The type list again (the schema was read again): Objects' own list of the types a person makes, each with its
	// folder (as this vault names it), its template, its colour and its quick fields.
	async load(): Promise<void> {
		const own = new Set(creatableTypes(this.objects.store.schema));
		this.types = objectTypes(this.schema, (id) => this.objects.typeColour(id)?.hex ?? null)
			.filter((t) => own.has(t.id))
			.map((t) => ({ ...t, folder: this.objects.store.folderOf(t.id) ?? t.folder }));
		this.headsOf.clear();
		for (const t of this.types) {
			const tpl = await this.template(t.template);
			if (tpl) this.headsOf.set(t.id, templateHeads(tpl));
		}
	}

	// A type's template headings ("Original Text", "Notes"…), for every type the words are shown without them.
	heads(typeId: string): string[] {
		return ["Original Text", "AI Expansion", ...(this.headsOf.get(typeId) || [])];
	}

	objectTypes(): ObjectType[] {
		return this.types;
	}

	objectType(id: string): ObjectType | undefined {
		return this.types.find((t) => t.id === id);
	}

	// A type's colour, as Objects shows it everywhere (the schema's colour, else its stage's).
	color(id: string): string {
		return this.objects.typeColour(id)?.hex ?? "#8E897D";
	}

	// A type's glyph colour (1.17.0, ICOR-75): a stage's own light is the theme's glyph token for it
	// (--ik-glyph-<stage>: the light in Ink, a deeper value on Paper, where a light glyph all but vanishes); a type
	// with its own hex keeps that hex. Only for glyphs: words stay in the text colour.
	glyph(id: string): string {
		const hex = this.color(id);
		const l = id ? typeLight(this.objects.store.schema, id) : { place: null };
		return l.place ? `var(--ik-glyph-${l.place}, ${hex})` : hex;
	}

	label(id: string): string {
		return this.objects.store.label(id || null);
	}

	icon(id: string): string {
		return id === "planner-item" ? "square-check" : this.objects.store.icon(id || null);
	}

	typeOf(file: TFile | null): string | null {
		if (!file || file.extension !== "md" || excludedPath(file.path, this.excluded)) return null;
		const t = this.objects.store.typeOf(file);
		return t && this.schema.types[t] ? t : null;
	}

	// A note's type straight from its file, for a note the cache has not read yet (one made a moment ago).
	async typeFromFile(file: TFile): Promise<string | null> {
		if (excludedPath(file.path, this.excluded)) return null;
		const cached = this.typeOf(file);
		if (cached) return cached;
		try {
			const fm = parseYaml(splitNote(await this.app.vault.cachedRead(file)).front.replace(/^---\r?\n|\r?\n---[ \t]*\r?\n?$/g, "")) as { type?: unknown } | null;
			return fm && typeof fm.type === "string" && this.schema.types[fm.type] ? fm.type : null;
		} catch {
			return null;
		}
	}

	resolve(link: string, from: string): TFile | null {
		return this.app.metadataCache.getFirstLinkpathDest(link, from);
	}

	// 1.24.0 (ICOR-83): from the vault index. The types that count as `target` come from the schema; their notes from
	// the index's lists by type (no walk of the vault per chip, per key or per draw).
	filesOfType(target: string): TFile[] {
		const s = this.schema;
		const kinds = Object.keys(s.types).filter((t) => isA(s, t, target));
		return this.objects.index.ofTypes(kinds).map((e) => e.file).filter((f) => this.typeOf(f) !== null);
	}

	// The note of one of these types with this file name (a chip, a field's value): a lookup by name.
	fileNamed(targets: string[], basename: string): TFile | null {
		const s = this.schema;
		for (const target of targets) {
			for (const e of this.objects.index.named(basename)) {
				if (e.file.basename === basename && isA(s, this.typeOf(e.file), target)) return e.file;
			}
		}
		return null;
	}

	// Every name a typed note answers to (its file name and its aliases), for `@Name`. Kept while no note came, went,
	// moved or changed its type or names (the index's `gen`), so a key in an object's own editor reads it, not the vault.
	private namesFor: { gen: number; schema: Schema; map: Map<string, TFile>; list: { n: string; f: TFile; mask: number; folded: string }[] | null } | null = null;
	names(): Map<string, TFile> {
		const index = this.objects.index;
		const s = this.schema;
		// asked first: a question that finishes the index's first read moves `gen`
		void index.size;
		if (this.namesFor && this.namesFor.gen === index.gen && this.namesFor.schema === s) return this.namesFor.map;
		const types = Object.keys(s.types).filter((t) => s.types[t]?.owner === "you" && t !== "journal");
		const found = index.ofTypes(types).sort((a, b) => (a.path < b.path ? -1 : 1));
		const out = new Map<string, TFile>();
		for (const e of found) {
			const f = e.file;
			if (this.typeOf(f) === null) continue;
			out.set(f.basename, f);
			const al: unknown = this.app.metadataCache.getFileCache(f)?.frontmatter?.aliases;
			for (const a of Array.isArray(al) ? (al as unknown[]) : typeof al === "string" ? [al] : []) {
				if (typeof a === "string" && a.trim()) out.set(a.trim(), f);
			}
		}
		this.namesFor = { gen: index.gen, schema: s, map: out, list: null };
		return out;
	}

	// The same names as a list, each with its letters (letterMask): a typed query is compared only with the names
	// that hold every typed letter (lettersHold).
	nameList(): { n: string; f: TFile; mask: number; folded: string }[] {
		const map = this.names();
		const kept = this.namesFor;
		if (kept?.list) return kept.list;
		const list = [...map.entries()].map(([n, f]) => { const folded = foldName(n); return { n, f, mask: letterMask(folded), folded }; });
		if (kept) kept.list = list;
		return list;
	}

	async template(name: string): Promise<string | null> {
		try {
			return await this.app.vault.adapter.read(normalizePath(`${this.objects.options.templatesFolder}/${name}`));
		} catch {
			return null;
		}
	}
}
