import { App, TFile, normalizePath } from 'obsidian';
import { kindsOf, shownLabel, type Schema } from './core';
import type { VaultIndex } from './vault-index';
import { defaultSchema, folderIn, folderVariants, isTemplatePath, loadSchema, schemaOf, schemaSource, typeOf as kitTypeOf, type KitSchema } from './icor-kit';

/** The schema this plugin was built with (the ICOR kit's: the types that ship, to tell them from the ones a person added). */
export const SHIPPED = defaultSchema() as unknown as Schema;

/** The schema, through the ICOR kit: `_System/schema.json` in the vault (every device has it), read once and again when
 *  it changes, else the copy the kit was built with. */
export class SchemaStore {
  constructor(readonly app: App, private path: () => string, private templates: () => string = () => '_System/Templates') {}

  /** The vault index (1.24.0), set by the plugin: the notes of a type come from it, not from a walk of the vault. */
  index: VaultIndex | null = null;
  /** the lists by name, kept while no note came, went, moved or changed its type or names */
  private lists: { gen: number; schema: Schema; by: Map<string, TFile[]> } | null = null;
  private listOf(key: string, types: () => string[]): TFile[] {
    const index = this.index;
    const byName = (a: TFile, b: TFile) => a.basename.localeCompare(b.basename);
    if (!index) { const kinds = new Set(types()); return this.app.vault.getMarkdownFiles().filter((f) => { const t = this.typeOf(f); return !!t && kinds.has(t); }).sort(byName); }
    const schema = this.schema;
    // asking the index first: a question that finishes its first read moves `gen`
    const found = (): TFile[] => index.ofTypes(types()).map((e) => e.file).sort(byName);
    if (!index.ready) return found();
    if (!this.lists || this.lists.gen !== index.gen || this.lists.schema !== schema) this.lists = { gen: index.gen, schema, by: new Map() };
    let list = this.lists.by.get(key);
    if (!list) this.lists.by.set(key, (list = found()));
    // a copy: callers filter and sort what they get
    return [...list];
  }

  private get at() { return normalizePath(this.path()); }

  /** The schema in use, at once (the kit reads it again when the file has changed). */
  get schema(): Schema { return schemaOf(this.app, this.at) as unknown as Schema; }

  /** Where it came from: its path in the vault, or "built in". */
  get from(): string { return schemaSource(this.app, this.at); }

  /** Reads the schema again now. */
  async load(): Promise<void> { await loadSchema(this.app, this.at, true); }

  /** The `type` a note says it is. A template says `type: project` too, but it is a form, not a project; nothing in
   *  _System is an object. */
  typeOf(file: TFile): string | null {
    if (isTemplatePath(file.path, normalizePath(this.templates()))) return null;
    return kitTypeOf(this.app, file);
  }

  /** The folder a type lives in, from the schema, under the name this vault has it (a vault from before the folder
   *  order of 2 Dec 2026 keeps its older name); null for a type the plugins keep elsewhere. */
  folderOf(type: string): string | null {
    const f = folderIn(this.schema as unknown as KitSchema, type);
    if (!f) return null;
    return folderVariants(f).find((v) => !!this.app.vault.getAbstractFileByPath(v)) ?? f;
  }

  /** Every note that counts as `type`: of that type or of a kind of it (a restaurant where a company is asked). */
  notesOfKind(type: string): TFile[] {
    return this.listOf(`kind:${type}`, () => kindsOf(this.schema, type));
  }

  /** Every note of one type, by name. */
  notesOf(type: string): TFile[] {
    return this.listOf(`type:${type}`, () => [type]);
  }

  /** A type's label, its short words in capitals ("PDF highlight", R3-31). */
  label(type: string | null): string {
    if (!type) return 'Note';
    return shownLabel(this.schema.types[type]?.label ?? type);
  }

  icon(type: string | null): string {
    // a PDF highlight has no icon in the schema: the highlighter, as ICOR Focus shows it
    return (type && this.schema.types[type]?.icon) || (type === 'pdf-highlight' ? 'highlighter' : 'file-text');
  }
}
