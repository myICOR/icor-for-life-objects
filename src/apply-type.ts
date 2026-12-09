import { Notice, TFolder, normalizePath, type TFile } from 'obsidian';
import type ObjectsPlugin from './main';
import { addLinksTo, freePath, linkNote, journalSlugTitle, journalTypeFromLinks, pathFromPattern, peopleField, prefillLinks, safeName, typeChange } from './core';

/** What changeType and applyTypeTo need of the plugin (a test passes a small fake). */
export type TypeHost = Pick<ObjectsPlugin, 'app' | 'store'> & { typeGuard?: { expect(path: string, type: string): void } | null };

/** The folder a note of type `to` belongs in, or null when it is there already (or the type has no folder). A type made
 *  in a work folder first (`made_in`, the artifact; 2.0.3) never moves: its folder (10 Files/Artifacts) is where the
 *  person's AI files a finished one with its page, and moving the note alone would part it from its page. */
export function targetFolder(plugin: TypeHost, file: TFile, to: string): string | null {
  const spec = plugin.store.schema.types[to], folder = spec?.folder;
  if (!folder || spec.made_in?.trim()) return null;
  const f = normalizePath(folder);
  return file.path.startsWith(f + '/') ? null : f;
}

/** Sets `type`, adds the new type's empty fields (or the values picked for them), keeps every other field, and moves the
 *  note to the type's folder. `add` puts links into list fields the note may already have, only adding (1.22.3): all
 *  in the one write of the properties. */
export async function changeType(plugin: TypeHost, file: TFile, to: string, values: Record<string, unknown> = {}, add: Record<string, string[]> = {}): Promise<TFile> {
  const app = plugin.app, s = plugin.store.schema, spec = s.types[to];
  const from = file.path;
  // which note a link is: the file it resolves to from here, so `[[People/Ann Lee]]` and `[[Ann Lee|Ann]]` are one
  const same = (l: string) => { const t = linkNote(l); return app.metadataCache.getFirstLinkpathDest(t, from)?.path ?? t.toLowerCase(); };
  if (!spec) throw new Error(`there is no type ${to}`);
  plugin.typeGuard?.expect(file.path, to);   // this plugin's own write, not a raw edit
  await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
    const plan = typeChange(s, to, Object.keys(fm));
    fm.type = to;
    for (const a of plan.add) fm[a.field] = values[a.field] ?? a.empty;
    for (const [field, links] of Object.entries(add)) if (links.length) fm[field] = addLinksTo(fm[field], links, same);
  });
  const dest = targetFolder(plugin, file, to);
  if (dest) {
    let at = '';
    for (const part of dest.split('/')) {
      at = at ? `${at}/${part}` : part;
      const have = app.vault.getAbstractFileByPath(at);
      if (!have) await app.vault.createFolder(at);
      else if (!(have instanceof TFolder)) throw new Error(`${at} is a file, not a folder`);
    }
    let path = normalizePath(`${dest}/${file.name}`);
    if (app.vault.getAbstractFileByPath(path)) path = normalizePath(`${dest}/${safeName(`${file.basename} (${spec.label})`)}.${file.extension}`);
    await app.fileManager.renameFile(file, path);
  }
  new Notice(`${file.basename} is now ${/^[aeiou]/i.test(spec.label) ? 'an' : 'a'} ${spec.label.toLowerCase()}`);
  return file;
}

export interface ApplyInput {
  /** the type's closed required fields at their first value (closedDefaults) */
  base: Record<string, unknown>;
  /** the notes the note links, each as its link text with its type (main's noteTargets) */
  targets: { name: string; type: string | null }[];
  /** the note's text as the editor has it (its first line names a dated entry that has no title yet) */
  text: string;
  /** whether the note has a title of its own (not "Untitled note") */
  titled: boolean;
  /** today, YYYY-MM-DD */
  today: string;
  /** whether People from what you write is on (fillPeople) */
  fillPeople: boolean;
}

/** Applies type `to` to a note without one: the type's closed required fields at their first value, a journal entry's
 *  type by the people it links (Interaction, else Note), its date today, a `name`/`title` from the title; the people the
 *  note links into its type's people field, whatever the type (a journal entry's `linked_people`, a company's or a
 *  meeting's `people`; 1.22.3, as People from what you write: only adding, in the one write of the properties); then changeType. A type named by day and words (a journal entry: YYYY/MM/YYYY-MM-DD_<slug>.md) gets that
 *  name, its slug from the title or else the note's first line, made free with -2, -3… (1.22.3: a second one the same day
 *  stayed "Untitled note.md" in the type's folder). Never deletes a field. */
export async function applyTypeTo(host: TypeHost, file: TFile, to: string, o: ApplyInput): Promise<TFile> {
  const s = host.store.schema, spec = s.types[to];
  if (!spec) throw new Error(`there is no type ${to}`);
  // the title as it is now: changeType may have to add " (Journal entry)" to the name when its folder has one already
  const title = file.basename;
  const values: Record<string, unknown> = { ...o.base };
  if (to === 'journal') values.journal_type = journalTypeFromLinks(s, o.targets);
  if (spec.fields.includes('date')) values.date = o.today;
  if (spec.fields.includes('name') && o.titled) values.name = title;
  if (spec.fields.includes('title') && o.titled) values.title = title;
  const add: Record<string, string[]> = {};
  const pf = o.fillPeople ? peopleField(s, to) : null;
  if (pf) add[pf] = (prefillLinks(s, to, o.targets)[pf] ?? []).map((n) => `[[${n}]]`);
  const f = await changeType(host, file, to, values, add);
  const rel = /<slug>/.test(spec.path ?? '') ? pathFromPattern(spec.path, o.today, journalSlugTitle(title, o.titled, o.text)) : null;
  if (rel && spec.folder) {
    const app = host.app;
    const dest = freePath(normalizePath(`${spec.folder}/${rel}`), (p) => !!app.vault.getAbstractFileByPath(p) && p !== f.path);
    if (dest !== f.path) {
      const dir = dest.slice(0, dest.lastIndexOf('/'));
      if (!app.vault.getAbstractFileByPath(dir)) await app.vault.createFolder(dir);
      await app.fileManager.renameFile(f, dest);
    }
  }
  return f;
}

/** 1.22.4 (m5): an entry Objects made at once while ICOR Journal is off, renamed by Obsidian's inline title to the words
 *  typed there ("Weekly review week 50.md"), goes back to the name its type's pattern gives it: YYYY/MM/YYYY-MM-DD_<slug>.md
 *  in the type's folder (the day its old name started with, else `today`), made free with -2, -3… as applying a type
 *  does, and the words go into `title` word for word (as ICOR Journal's own title line writes them). Null when the type
 *  has no <slug> pattern, or the name is a dated one already (the plugin's own rename back). */
export async function placeDatedEntry(host: TypeHost, file: TFile, type: string, oldPath: string, today: string): Promise<TFile | null> {
  const spec = host.store.schema.types[type];
  if (!spec?.folder || !/<slug>/.test(spec.path ?? '')) return null;
  // the pattern's file name as a test: a name it gives (its own rename back) is left alone, whatever the pattern's order
  const shape = datedShape(spec.path ?? '');
  const words = file.basename;
  if (shape.test(words)) return null;
  const oldBase = oldPath.slice(oldPath.lastIndexOf('/') + 1).replace(/\.md$/, '');
  const day = shape.exec(oldBase)?.groups?.day ?? today;
  const rel = pathFromPattern(spec.path, day, words);
  if (!rel) return null;
  const app = host.app;
  if (spec.fields.includes('title')) await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => { fm.title = words; });
  const dest = freePath(normalizePath(`${spec.folder}/${rel}`), (p) => !!app.vault.getAbstractFileByPath(p) && p !== file.path);
  if (dest === file.path) return file;
  let at = '';
  for (const part of dest.slice(0, dest.lastIndexOf('/')).split('/')) {
    at = at ? `${at}/${part}` : part;
    if (!app.vault.getAbstractFileByPath(at)) await app.vault.createFolder(at);
  }
  await app.fileManager.renameFile(file, dest);
  return file;
}

/** The file names a dated pattern gives (YYYY-MM-DD_<slug> → 2026-12-06_weekly-review, -2…), its day as `day`. */
export function datedShape(pattern: string): RegExp {
  const base = pattern.slice(pattern.lastIndexOf('/') + 1).replace(/\.md$/, '');
  let day = false;
  const src = base.split(/(YYYY-MM-DD|YYYY|MM|DD|<slug>)/).map((part) => {
    if (part === 'YYYY-MM-DD') { const g = day ? '\\d{4}-\\d{2}-\\d{2}' : '(?<day>\\d{4}-\\d{2}-\\d{2})'; day = true; return g; }
    if (part === 'YYYY') return '\\d{4}';
    if (part === 'MM' || part === 'DD') return '\\d{2}';
    if (part === '<slug>') return '[a-z0-9]+(?:-[a-z0-9]+)*';
    return part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }).join('');
  return new RegExp(`^${src}(?:-\\d+)?$`);
}
