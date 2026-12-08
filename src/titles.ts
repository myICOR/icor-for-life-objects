import type { App, Plugin, TFile } from 'obsidian';
import type { SchemaStore } from './vaultschema';
import { datedTitle, highlightName, isA, taskTitle } from './core';
import { JOURNAL_ID, suiteMethod } from './suite';

/* What a note is called wherever Objects lists it (R3-31): Connections, the pickers, the @ menu. Its file name is for
   links; a person reads its title. A journal entry: ICOR Journal's own title (api.entries()), else Journal's rules for
   its file name (core.readableTitle, apostrophes back); a PDF highlight: the start of its quote, or "Area on p. 1 of …";
   a task: its title without the source id; a dated note: its words. */

type Entry = { path?: unknown; title?: unknown };
type Entries = () => Entry[];

/** ICOR Journal's titles by path, asked once and kept until a note changes (watchTitles). */
const cache = new WeakMap<App, Map<string, string> | null>();

export function journalTitles(app: App): Map<string, string> | null {
  if (cache.has(app)) return cache.get(app) ?? null;
  const entries = suiteMethod<Entries>(app, JOURNAL_ID, 'entries');
  let map: Map<string, string> | null = null;
  if (entries) {
    try {
      map = new Map();
      for (const e of entries() ?? []) if (typeof e?.path === 'string' && typeof e.title === 'string' && e.title.trim()) map.set(e.path, e.title.trim());
    } catch { map = null; }
  }
  cache.set(app, map);
  return map;
}

/** Forget the Journal's titles when a note changes, moves or goes (the next list asks again). */
export function watchTitles(plugin: Plugin) {
  const forget = () => { cache.delete(plugin.app); };
  plugin.registerEvent(plugin.app.metadataCache.on('changed', forget));
  plugin.registerEvent(plugin.app.vault.on('rename', forget));
  plugin.registerEvent(plugin.app.vault.on('delete', forget));
}

/** The title a person reads for `file`. */
export function noteTitle(app: App, store: SchemaStore, file: TFile): string {
  if (file.extension !== 'md') return file.basename;
  const fm = app.metadataCache.getFileCache(file)?.frontmatter;
  const type = store.typeOf(file);
  const s = store.schema;
  if (type && s.types.journal && isA(s, type, 'journal')) {
    const t = journalTitles(app)?.get(file.path);
    if (t) return t;
  }
  if (type && s.types['pdf-highlight'] && isA(s, type, 'pdf-highlight')) return highlightName(fm, file.basename);
  const title: unknown = fm?.title;
  if (typeof title === 'string' && title.trim()) return title.trim();
  if (type === 'planner-item') return taskTitle(fm, file.basename);
  const bare = file.basename.replace(/\s*\((?:manual|todoist|ticktick|things|reminders|google|outlook|gmail|imap|clickup|linear|asana)-[^()]+\)(?:-\d+)?\s*$/i, '');
  return datedTitle(file.basename, fm) ?? (bare || file.basename);
}
