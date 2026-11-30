import { App, TFile, normalizePath } from 'obsidian';
import { kindsOf, type Schema } from './core';
import bundled from './default-schema.json';

/** The schema: `_System/schema.json` in the vault (every device has it), else the copy this plugin was built with. */
export class SchemaStore {
  schema: Schema = bundled as unknown as Schema;
  from: string = 'built in';

  constructor(private app: App, private path: () => string, private templates: () => string = () => '_System/Templates') {}

  async load(): Promise<void> {
    const p = normalizePath(this.path());
    try {
      const f = this.app.vault.getAbstractFileByPath(p);
      const text = f instanceof TFile ? await this.app.vault.cachedRead(f) : (await this.app.vault.adapter.exists(p)) ? await this.app.vault.adapter.read(p) : null;
      if (text) {
        const s = JSON.parse(text) as Schema;
        if (s && typeof s === 'object' && s.types) { this.schema = s; this.from = p; return; }
      }
    } catch (e) {
      console.error('ICOR Objects: the schema could not be read, the built-in one is used', e);
    }
    this.schema = bundled as unknown as Schema;
    this.from = 'built in';
  }

  /** The `type` a note says it is. */
  typeOf(file: TFile): string | null {
    // a template says `type: project` too, but it is a form, not a project; nothing in _System is an object
    const tpl = normalizePath(this.templates());
    if (file.path.startsWith('_System/') || file.path.startsWith(tpl + '/')) return null;
    const t: unknown = this.app.metadataCache.getFileCache(file)?.frontmatter?.type;
    return typeof t === 'string' && t.trim() ? t.trim() : null;
  }

  /** Every note that counts as `type`: of that type or of a kind of it (a restaurant where a company is asked). */
  notesOfKind(type: string): TFile[] {
    const kinds = new Set(kindsOf(this.schema, type));
    return this.app.vault.getMarkdownFiles().filter((f) => { const t = this.typeOf(f); return !!t && kinds.has(t); }).sort((a, b) => a.basename.localeCompare(b.basename));
  }

  /** Every note of one type, by name. */
  notesOf(type: string): TFile[] {
    return this.app.vault.getMarkdownFiles().filter((f) => this.typeOf(f) === type).sort((a, b) => a.basename.localeCompare(b.basename));
  }

  label(type: string | null): string {
    if (!type) return 'Note';
    return this.schema.types[type]?.label ?? type;
  }

  icon(type: string | null): string {
    return (type && this.schema.types[type]?.icon) || 'file-text';
  }
}
