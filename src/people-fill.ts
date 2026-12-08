import { MarkdownView, TFile, debounce, editorInfoField, type Editor } from 'obsidian';
import { EditorView } from '@codemirror/view';
import { Transaction } from '@codemirror/state';
import { isolateHistory } from '@codemirror/commands';
import type ObjectsPlugin from './main';
import { addToListField, bodyLinkTargets, peopleField } from './core';

/* People fill themselves (1.22.0, 6 Dec 2026: "adding a person might be already covered by mentioning it in the
   journal/note content anyway?"). When the person links a person's note in a note's words (an @mention, a [[link]]), and
   the note's type has a field of people (a journal entry's `linked_people`, a company's or a meeting's `people`), that
   person joins the field. It only adds: a person taken out of the field by hand stays out (only a link new in the words
   adds), and nothing is ever removed. It writes nothing when nothing is new, never because a note was opened, and only
   for typing in the note's own editor; the addition is one step of its own on ⌘Z. */

/** The changes that are the person's own, in CodeMirror's words. */
const USER = ['input', 'paste', 'drop', 'delete', 'move'];

/** Whether a change is the person's own: a CodeMirror user event (typing, paste, drop, delete), or, without one, a
 *  change made right at the caret of the editor they are in (a completion picked from a suggester, ours or
 *  Obsidian's [[ list, which come without a user event). A sync or another plugin's write elsewhere in the note, an
 *  undo or redo, and Objects' own addition never count. */
function isOwnEdit(tr: Transaction, focused: boolean): boolean {
  if (USER.some((ev) => tr.isUserEvent(ev))) return true;
  if (!focused || !tr.docChanged || tr.annotation(Transaction.userEvent) !== undefined) return false;
  const head = tr.startState.selection.main.head;
  let atCaret = true;
  const len = tr.startState.doc.length;
  // small and anchored at the caret (a picked name replaces the few words typed for it): never a whole-document
  // replace or a big reload range that happens to cover the caret
  tr.changes.iterChangedRanges((fromA, toA) => {
    if (head < fromA - 1 || head > toA + 1 || toA - fromA > 200 || (fromA === 0 && toA === len && len > 0)) atCaret = false;
  });
  return atCaret;
}

export class PeopleFill {
  /** the people each note linked in its words when last looked at, by path: only a link new since then adds */
  private seen = new Map<string, Set<string>>();
  private pending = new Map<string, Editor>();
  private run = debounce(() => this.flush(), 700, true);

  constructor(private plugin: ObjectsPlugin) {}

  /** The editor extension (registered by the plugin): a change counts only when the person made it in this editor
   *  (typing, paste, drop, delete, a completion); a sync, another plugin's write, an undo or redo, or Objects' own
   *  addition never does. What the note linked before the change is read from the same words, by the same rule. */
  extension() {
    return EditorView.updateListener.of((u) => {
      if (!u.docChanged || !this.plugin.options.fillPeople) return;
      if (!u.transactions.some((tr) => isOwnEdit(tr, u.view.hasFocus))) return;
      const info = u.state.field(editorInfoField, false);
      const file = info?.file ?? null;
      const editor = (info as unknown as { editor?: Editor } | null)?.editor;
      if (!file || !editor || file.extension !== 'md') return;
      if (!peopleField(this.plugin.store.schema, this.plugin.store.typeOf(file))) return;
      if (!this.seen.has(file.path)) this.seen.set(file.path, this.peopleIn(file, bodyLinkTargets(u.startState.doc.toString())));
      this.pending.set(file.path, editor);
      this.run();
    });
  }

  start() {
    const { app } = this.plugin;
    // opened again: what it links is read afresh from its words at the next change (a sync in between never adds)
    this.plugin.registerEvent(app.workspace.on('file-open', (f) => { if (f) this.seen.delete(f.path); }));
    this.plugin.registerEvent(app.vault.on('rename', (f, old) => {
      const s = this.seen.get(old);
      if (s) { this.seen.delete(old); this.seen.set(f.path, s); }
      // a person renamed: the people seen keep following them, so the new name is not taken for someone new
      for (const set of this.seen.values()) if (set.delete(old)) set.add(f.path);
    }));
  }

  /** The person notes among `targets`, by path. */
  private peopleIn(file: TFile, targets: string[]): Set<string> {
    const out = new Set<string>();
    for (const t of targets) {
      const f = this.plugin.app.metadataCache.getFirstLinkpathDest(t, file.path);
      if (f && this.isPerson(f)) out.add(f.path);
    }
    return out;
  }

  private isPerson(f: TFile): boolean {
    const s = this.plugin.store.schema;
    for (let t: string | null | undefined = this.plugin.store.typeOf(f), d = 0; t && d < 10; d++) { if (t === 'person') return true; t = s.types[t]?.extends; }
    return false;
  }

  private flush() {
    const jobs = [...this.pending];
    this.pending.clear();
    for (const [path, editor] of jobs) this.fill(path, editor);
  }

  private fill(path: string, editor: Editor) {
    const { app } = this.plugin;
    const file = app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return;
    // the editor still shows this note (a tab may have moved on: the next change there looks again)
    const view = app.workspace.getLeavesOfType('markdown').map((l) => l.view).find((v): v is MarkdownView => v instanceof MarkdownView && v.editor === editor);
    if (!view || view.file?.path !== path) return;
    const field = peopleField(this.plugin.store.schema, this.plugin.store.typeOf(file));
    if (!field) return;
    const text = editor.getValue();
    const now = this.peopleIn(file, bodyLinkTargets(text));
    const before = this.seen.get(path) ?? new Set<string>();
    this.seen.set(path, now);
    const fresh = [...now].filter((p) => !before.has(p));
    if (!fresh.length) return;
    // already in the field (by any name it is written with): nothing to add
    const fm = app.metadataCache.getFileCache(file)?.frontmatter?.[field] as unknown;
    const inField = new Set<string>();
    for (const v of Array.isArray(fm) ? fm : fm ? [fm] : []) {
      const name = typeof v === 'string' ? v.replace(/^"?!?\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]"?$/, '$1').trim() : '';
      const f = name ? app.metadataCache.getFirstLinkpathDest(name, path) : null;
      if (f) inField.add(f.path);
    }
    const add = fresh.filter((p) => !inField.has(p)).map((p) => app.vault.getAbstractFileByPath(p)).filter((f): f is TFile => f instanceof TFile);
    if (!add.length) return;
    const change = addToListField(text, field, add.map((f) => `[[${app.metadataCache.fileToLinktext(f, path, true)}]]`));
    if (!change) return;
    const cm = (editor as unknown as { cm?: EditorView }).cm;
    if (cm) {
      // one step of its own on ⌘Z, never merged with the typing around it
      cm.dispatch({ changes: change, annotations: [isolateHistory.of('full'), Transaction.userEvent.of('icor.people')] });
    } else {
      editor.replaceRange(change.insert, editor.offsetToPos(change.from), editor.offsetToPos(change.to), 'icor.people');
    }
  }
}
