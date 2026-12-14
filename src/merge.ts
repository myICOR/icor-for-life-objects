import { App, Modal, Notice, TFile, TFolder, normalizePath, getFrontMatterInfo, parseYaml, stringifyYaml } from 'obsidian';
import type ObjectsPlugin from './main';
import { NotePicker } from './create';
import { noteTitle } from './titles';
import { dayLabel } from './daylabel';
import { inDailyFolder, noun } from './core';
import { actionBar, button, inkRoot, objectsPicker } from './ui';
import {
  appendMerged, canMergeInto, combineFields, knownFields, mergedHeading, mergedIntro, retargetCanvas, retargetProp,
  linkWords, linkingNotes, retargetText, undoPlan, type LinkChange, type MergeRecord, type Retarget,
} from './merge-core';

/* Merge into… (2.4.0): one object merged into another. The rules are in merge-core.ts; here they meet the vault: the
 * target picked, a preview of every change, the merge itself, the source to Obsidian's trash, and one Undo. */

const UNDO_FILE = 'merge-undo.json';

interface NoteChange { file: TFile; changes: LinkChange[] }
interface Plan {
  sourceText: string; targetText: string; sourcePath: string; targetPath: string;
  source: TFile; target: TFile; date: string; heading: string;
  /** notes whose links change (not the source, not the target; daily notes too, since 2.4.3) */
  notes: NoteChange[];
  /** the target's own links to the source */
  inTarget: LinkChange[];
  canvases: { file: TFile; count: number }[];
  /** the target's properties after the merge, the ones that change, and the source's noted under the merged heading */
  fm: Record<string, unknown>; changed: string[]; noted: [string, unknown][];
}

const today = () => { const d = new Date(), z = (n: number) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`; };

export class Merger {
  private last: MergeRecord | null = null;
  constructor(private plugin: ObjectsPlugin) {}
  private get app(): App { return this.plugin.app; }

  /** Whether a note can be merged into another: an object of a type, outside the daily notes and the system folder. */
  canMerge(f: TFile | null): f is TFile {
    if (!f || f.extension !== 'md' || !this.plugin.store.typeOf(f)) return false;
    return !inDailyFolder(f.path, this.plugin.dailyFolder) && !f.path.startsWith('_System/');
  }

  /** The objects `source` may be merged into: its own type, or one a kind of the other. */
  targets(source: TFile): TFile[] {
    const s = this.plugin.store.schema, t = this.plugin.store.typeOf(source);
    const types = Object.keys(s.types).filter((x) => canMergeInto(s, t, x));
    return this.plugin.index.ofTypes(types).map((e) => e.file).filter((f) => f.path !== source.path && this.canMerge(f));
  }

  /** Merge into…: pick the target, see what changes, merge. */
  start(source: TFile) {
    if (!this.canMerge(source)) { new Notice('Only an object can be merged into another.'); return; }
    const what = this.plugin.store.label(this.plugin.store.typeOf(source)).toLowerCase();
    const picker = new NotePicker(this.app, this.plugin.store, this.targets(source), (target) => { void this.preview(source, target); },
      `Merge “${source.basename}” into which ${what}?`, `No other ${what} to merge it into.`);
    objectsPicker(picker, 'preview');
    picker.open();
  }

  private retarget(source: TFile, target: TFile, from: string): Retarget {
    const mc = this.app.metadataCache;
    return {
      name: source.basename,
      isSource: (p) => mc.getFirstLinkpathDest(p.replace(/\.md$/i, ''), from) === source || mc.getFirstLinkpathDest(p, from) === source,
      linkpath: (old) => {
        const md = /\.md$/i.test(old);
        if (old.includes('/')) return md ? target.path : target.path.replace(/\.md$/i, '');
        return mc.fileToLinktext(target, from, !md);
      },
    };
  }

  /** Every change the merge makes, read before anything is written. */
  async plan(source: TFile, target: TFile): Promise<Plan> {
    const { app } = this, store = this.plugin.store, s = store.schema;
    const [sourceText, targetText] = await Promise.all([app.vault.read(source), app.vault.read(target)]);
    const date = today(), heading = mergedHeading(source.basename, date);
    const notes: NoteChange[] = [], canvases: Plan['canvases'] = [];
    // Tom, 11 Dec 2026: a merge updates the daily notes too; it is the person's own change, shown in the preview first
    for (const path of linkingNotes(app.metadataCache.resolvedLinks, source.path, target.path)) {
      const f = app.vault.getAbstractFileByPath(path);
      if (!(f instanceof TFile)) continue;
      const { changes } = retargetText(await app.vault.cachedRead(f), this.retarget(source, target, path));
      if (changes.length) notes.push({ file: f, changes });
    }
    for (const f of app.vault.getFiles()) {
      if (f.extension !== 'canvas') continue;
      const text = await app.vault.cachedRead(f);
      if (!text.includes(source.path)) continue;
      const r = retargetCanvas(text, source.path, target.path);
      if (r) canvases.push({ file: f, count: r.count });
    }
    const inTarget = retargetText(targetText, this.retarget(source, target, target.path)).changes;
    // the fields, both read with their links to the source naming the target
    const properties = (text: string) => (parseYaml(getFrontMatterInfo(text).frontmatter || '{}') ?? {}) as Record<string, unknown>;
    const tFm = properties(targetText), sFm = properties(sourceText);
    const rt = this.retarget(source, target, target.path), rs = this.retarget(source, target, source.path);
    const map = (fm: Record<string, unknown>, r: Retarget) => Object.fromEntries(Object.entries(fm).map(([k, v]) => [k, retargetProp(v, r)]));
    const tType = store.typeOf(target), sType = store.typeOf(source);
    const { known, many } = knownFields(s, tType ?? '');
    const mc = app.metadataCache;
    const isSelf = (v: unknown) => {
      const m = typeof v === 'string' ? /^\s*\[\[([^|#\]]+)/.exec(v) : null;
      return !!m && mc.getFirstLinkpathDest((m[1] ?? "").trim(), target.path) === target;
    };
    const res = combineFields(map(tFm, rt), map(sFm, rs), { known, many, sourceName: source.basename, targetName: target.basename, isSelf, sourceType: sType, targetType: tType });
    notes.sort((a, b) => a.file.path.localeCompare(b.file.path));
    return { source, target, sourceText, targetText, sourcePath: source.path, targetPath: target.path, date, heading, notes, inTarget, canvases, ...res };
  }

  async preview(source: TFile, target: TFile) {
    try { new MergeModal(this.app, this.plugin, await this.plan(source, target), (p) => { void this.merge(p); }).open(); }
    catch (e) { new Notice(`The merge could not be prepared: ${(e as Error).message}`); }
  }

  private busy = false;

  async merge(p: Plan): Promise<MergeRecord | null> {
    if (this.busy) return null;
    this.busy = true;
    try { return await this.applyPlan(p); }
    catch (error) { new Notice('Merge stopped. ' + (error as Error).message); return null; }
    finally { this.busy = false; }
  }

  private async applyPlan(p: Plan): Promise<MergeRecord | null> {
    const { app } = this, { source, target, sourceText, targetText } = p;
    const vault = app.vault;
    const valid = async () => vault.getAbstractFileByPath(p.sourcePath) === source &&
      vault.getAbstractFileByPath(p.targetPath) === target &&
      await vault.read(source) === sourceText && await vault.read(target) === targetText;
    if (!await valid()) throw new Error('A note changed. Open the merge preview again.');
    const rec: MergeRecord = { at: new Date().toISOString(), source: { path: source.path, text: sourceText },
      target: { path: target.path, before: targetText, after: targetText }, files: [] };
    const what = noun(this.plugin.store.typeOf(source) ?? 'note', this.plugin.store.label(this.plugin.store.typeOf(source)));
    const intro = mergedIntro({ noun: 'the ' + what, link: '[[' + app.metadataCache.fileToLinktext(target, target.path, true) + '|' + source.basename + ']]', date: p.date, props: p.noted });
    const body = retargetText(sourceText, this.retarget(source, target, source.path)).text;
    let next = retargetText(targetText, this.retarget(source, target, target.path)).text;
    if (p.changed.length) {
      const info = getFrontMatterInfo(next);
      const fields = (parseYaml(info.frontmatter || '{}') ?? {}) as Record<string, unknown>;
      for (const k of p.changed) fields[k] = p.fm[k];
      next = '---\n' + stringifyYaml(fields).trimEnd() + '\n---\n' + next.slice(info.contentStart);
    }
    rec.target.after = appendMerged(next, body, p.heading, intro);
    for (const { file } of [...p.notes, ...p.canvases]) {
      const before = await vault.read(file);
      const after = file.extension === 'canvas' ? retargetCanvas(before, source.path, target.path)?.text :
        retargetText(before, this.retarget(source, target, file.path)).text;
      if (after != null && after !== before) rec.files.push({ path: file.path, before, after });
    }
    if (!await valid()) throw new Error('A note changed. Open the merge preview again.');
    // Write the complete recovery plan before changing even one file.
    await this.save(rec);
    this.last = rec;
    try {
      for (const change of [rec.target, ...rec.files]) {
        const f = vault.getAbstractFileByPath(change.path);
        if (!(f instanceof TFile)) throw new Error('A file moved.');
        await vault.process(f, (text) => {
          if (text !== change.before) throw new Error('A file changed during merge.');
          return change.after;
        });
      }
      if (source.path !== rec.source.path || target.path !== rec.target.path ||
          await vault.read(source) !== sourceText || await vault.read(target) !== rec.target.after) throw new Error('A note changed during merge.');
      await app.fileManager.trashFile(source);
    } catch {
      new Notice('Merge stopped. Use Undo the last merge to recover unchanged files.');
      return rec;
    }
    const n = rec.files.length;
    const t = new Notice('', 10000);
    t.messageEl.empty();
    t.messageEl.addClass('ico-toast');
    t.messageEl.createSpan({ cls: 'ico-toast__t', text: `Merged “${source.basename}” into “${target.basename}”${n ? `: ${n} ${n === 1 ? 'note' : 'notes'} now link to it` : ''}.` });
    const undo = t.messageEl.createEl('button', { cls: 'ik-btn ik-btn--ghost ik-btn--sm ico-toast__a', attr: { type: 'button' }, text: 'Undo' });
    undo.addEventListener('click', (ev) => { ev.stopPropagation(); t.hide(); void this.undo(); });
    return rec;
  }

  private get undoPath() { return normalizePath(`${this.plugin.manifest.dir ?? `${this.app.vault.configDir}/plugins/${this.plugin.manifest.id}`}/${UNDO_FILE}`); }

  private async save(rec: MergeRecord | null) {
    const a = this.app.vault.adapter;
    try {
      if (rec) await a.write(this.undoPath, JSON.stringify(rec));
      else if (await a.exists(this.undoPath)) await a.remove(this.undoPath);
    } catch { throw new Error('The recovery file could not be updated. Check access to the plugin folder.'); }
  }

  /** The last merge, kept across a restart. */
  async lastMerge(): Promise<MergeRecord | null> {
    if (this.last) return this.last;
    try {
      const a = this.app.vault.adapter;
      if (await a.exists(this.undoPath)) this.last = JSON.parse(await a.read(this.undoPath)) as MergeRecord;
    } catch { this.last = null; }
    return this.last;
  }
  hasUndo(): boolean { return !!this.last; }

  /** Undo the last merge: every note as it was, the source back where it was. A note changed since the merge is left as
   *  it is and named. */
  async undo() {
    if (this.busy) return;
    this.busy = true;
    try { await this.restore(); }
    catch (error) { new Notice('Recovery stopped. ' + (error as Error).message); }
    finally { this.busy = false; }
  }

  private async restore() {
    const rec = await this.lastMerge();
    if (!rec) { new Notice('There is no merge to undo.'); return; }
    const { vault } = this.app;
    const now = new Map<string, string | null>();
    for (const path of [rec.source.path, rec.target.path, ...rec.files.map((f) => f.path)]) {
      const f = vault.getAbstractFileByPath(path);
      now.set(path, f instanceof TFile ? await vault.read(f) : null);
    }
    const plan = undoPlan(rec, (p) => now.get(p) ?? null);
    if (plan.recreate) {
      const folder = rec.source.path.includes('/') ? rec.source.path.slice(0, rec.source.path.lastIndexOf('/')) : '';
      if (folder && !(vault.getAbstractFileByPath(folder) instanceof TFolder)) await vault.createFolder(folder);
      await vault.create(rec.source.path, rec.source.text);
    }
    for (const r of plan.restore) {
      const f = vault.getAbstractFileByPath(r.path);
      if (!(f instanceof TFile)) { plan.skipped.push(r.path); continue; }
      await vault.process(f, (cur) => {
        if (cur !== now.get(r.path)) { plan.skipped.push(r.path); return cur; }
        return r.text;
      });
    }
    if (!plan.skipped.length) {
      await this.save(null);
      this.last = null;
    }
    const name = rec.source.path.replace(/^.*\//, '').replace(/\.md$/, '');
    const left = plan.skipped.length ? ` ${plan.skipped.length} ${plan.skipped.length === 1 ? 'note was' : 'notes were'} changed since and stay as they are: ${plan.skipped.map((p) => p.replace(/^.*\//, '').replace(/\.md$/, '')).join(', ')}.` : '';
    const back = now.get(rec.source.path) === rec.source.text ? 'The original is still in place' : plan.recreate ? `“${name}” is back` : `“${name}” couldn’t come back: another note now has its name`;
    const restored = plan.restore.filter((r) => !plan.skipped.includes(r.path)).length;
    new Notice(`Merge undone. ${back}, and ${restored} ${restored === 1 ? 'note is' : 'notes are'} as before.${left}`, 10000);
  }
}

/** The preview: what the merge changes, note by note and link by link, before anything is written. */
class MergeModal extends Modal {
  private openedAt = 0;
  constructor(app: App, private plugin: ObjectsPlugin, private p: Plan, private go: (p: Plan) => void) { super(app); }

  override onOpen() {
    const { p } = this, src = p.source.basename, tgt = p.target.basename;
    this.modalEl.addClass('ico-modal', 'ico-merge');
    inkRoot(this.modalEl);
    this.setTitle(`Merge “${src}” into “${tgt}”`);
    const links = p.notes.reduce((n, x) => n + x.changes.length, 0) + p.inTarget.length;

    const list = this.contentEl.createEl('ul', { cls: 'ico-modal__desc ico-retype' });
    list.createEl('li', { text: 'Its text moves over word for word, under a heading of its own.' });
    const fields = p.changed.filter((k) => k !== 'aliases').map((k) => k.replace(/_/g, ' '));
    const and = (xs: string[]) => xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;
    list.createEl('li', { text: fields.length ? `It adds its ${and(fields)}; values already set stay.` : 'Values already set stay as they are.' });
    list.createEl('li', { text: 'Search still finds it by its old name.' });
    list.createEl('li', { text: 'The original goes to trash. Undo keeps a copy of the affected files in merge-undo.json in the plugin folder until you undo or merge again. Edited files are skipped.' });

    const sec = (title: string, count: string) => {
      const s = this.contentEl.createDiv({ cls: 'ico-merge__sec' });
      const h = s.createDiv({ cls: 'ico-merge__head' });
      h.createSpan({ text: title });
      h.createSpan({ cls: 'ico-merge__count', text: count });
      return s;
    };
    const notesN = p.notes.length + (p.inTarget.length ? 1 : 0) + p.canvases.length;
    const all = links + p.canvases.reduce((n, c) => n + c.count, 0);
    const changes = sec('Links that change', all ? `${all} ${all === 1 ? 'link' : 'links'} in ${notesN} ${notesN === 1 ? 'note' : 'notes'}` : 'none');
    if (all) changes.createDiv({ cls: 'ico-modal__desc', text: `Each keeps its words and opens “${tgt}”.` });
    const box = changes.createDiv({ cls: 'ico-merge__list' });
    if (!notesN) box.createDiv({ cls: 'ico-merge__none', text: `Nothing else links to “${src}”.` });
    const row = (name: string, sub: string, items: LinkChange[]) => {
      const r = box.createDiv({ cls: 'ico-merge__note' });
      const top = r.createDiv({ cls: 'ico-merge__name' });
      top.createSpan({ text: name });
      top.createSpan({ cls: 'ico-merge__count', text: sub });
      for (const c of items) {
        const w = linkWords(c);
        const l = r.createDiv({ cls: 'ico-merge__link', attr: { 'aria-label': `${c.before} → ${c.after}` } });
        l.createSpan({ cls: 'ico-merge__words', text: w.words });
        l.createSpan({ cls: 'ico-merge__kind', text: w.kind === 'embed' ? 'embedded' : w.kind });
      }
    };
    const count = (n: number) => `${n} ${n === 1 ? 'link' : 'links'}`;
    if (p.inTarget.length) row(`${tgt} (itself)`, count(p.inTarget.length), p.inTarget);
    const title = (f: TFile) => /^\d{4}-\d{2}-\d{2}$/.test(f.basename) ? dayLabel(f.basename) : noteTitle(this.app, this.plugin.store, f);
    for (const n of p.notes) row(title(n.file), count(n.changes.length), n.changes);
    for (const c of p.canvases) row(c.file.basename, `${c.count} ${c.count === 1 ? 'card' : 'cards'} on the canvas`, []);

    // Enter merges, but never the Enter that chose the target (still held, or its key repeat): the preview is read first
    this.openedAt = Date.now();
    this.scope.register([], 'Enter', (evt) => { if (!evt.repeat && Date.now() - this.openedAt > 400) this.run(); return false; });
    const foot = actionBar(this.contentEl, [[['esc'], 'cancel']]);
    button(foot, 'Cancel').addEventListener('click', () => this.close());
    button(foot, 'Merge', { kind: 'primary', keys: ['↵'] }).addEventListener('click', () => this.run());
    // no button holds the focus (a stray Enter would press it): the dialog does, and its keys say what they do
    this.modalEl.setAttr('tabindex', '-1');
    window.setTimeout(() => this.modalEl.focus(), 0);
  }

  private run() { this.close(); this.go(this.p); }
  override onClose() { this.contentEl.empty(); }
}
