import { Notice, TAbstractFile, TFile, TFolder, normalizePath } from 'obsidian';
import type ObjectsPlugin from './main';
import { homeFor } from './core';

/** The top folder stays clear. A file that lands there (from you, an app or an AI agent) goes to its room through
 *  Obsidian's own file manager, so every link to it follows: pictures, videos, sound and documents into Assets, notes
 *  and anything else into the Inbox. Once at start-up for what came while Obsidian was closed, then as files arrive.
 *  The folder's own pages (README, AGENTS, LICENSE, SECURITY, CLAUDE) and dot files stay. */
export class TopFolderGuard {
  private queue = new Set<TFile>();
  private moved: string[] = [];
  private timer: number | null = null;
  private tellTimer: number | null = null;

  constructor(private plugin: ObjectsPlugin) {}

  /** After the layout is ready (Obsidian reports every file as created while it loads the vault). */
  start() {
    this.plugin.registerEvent(this.plugin.app.vault.on('create', (f) => this.seen(f)));
    this.plugin.registerEvent(this.plugin.app.vault.on('rename', (f) => this.seen(f)));
    this.plugin.register(() => { if (this.timer) window.clearTimeout(this.timer); if (this.tellTimer) window.clearTimeout(this.tellTimer); });
    for (const f of this.plugin.app.vault.getRoot().children) this.seen(f);
  }

  private seen(f: TAbstractFile) {
    if (!this.plugin.options.keepTopClear || !(f instanceof TFile) || f.parent?.path !== '/') return;
    if (!homeFor(f.name, this.plugin.store.schema)) return;
    this.queue.add(f);
    // a moment's grace: an app may still be writing the file, and several arrive together
    if (this.timer) window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => { this.timer = null; void this.flush(); }, 1500);
  }

  private async flush() {
    const files = [...this.queue];
    this.queue.clear();
    for (const f of files) {
      if (f.parent?.path !== '/' || !this.plugin.app.vault.getAbstractFileByPath(f.path)) continue;
      const room = homeFor(f.name, this.plugin.store.schema);
      if (!room) continue;
      try {
        await this.ensureFolder(room);
        const to = this.freePath(room, f);
        await this.plugin.app.fileManager.renameFile(f, to);
        this.moved.push(`${f.name} → ${room}`);
      } catch (e) {
        console.error(`ICOR Objects: could not move ${f.path}`, e);
      }
    }
    if (this.moved.length) this.tell();
  }

  /** One quiet notice for everything moved together. */
  private tell() {
    if (this.tellTimer) window.clearTimeout(this.tellTimer);
    this.tellTimer = window.setTimeout(() => {
      this.tellTimer = null;
      const list = this.moved.splice(0);
      const head = list.length === 1 ? 'Moved out of the top folder' : `Moved ${list.length} files out of the top folder`;
      new Notice(`${head}:\n${list.slice(0, 6).join('\n')}${list.length > 6 ? `\n… and ${list.length - 6} more` : ''}`, 7000);
    }, 400);
  }

  private async ensureFolder(path: string) {
    let at = '';
    for (const part of normalizePath(path).split('/')) {
      at = at ? `${at}/${part}` : part;
      const have = this.plugin.app.vault.getAbstractFileByPath(at);
      if (!have) await this.plugin.app.vault.createFolder(at);
      else if (!(have instanceof TFolder)) throw new Error(`${at} is a file, not a folder`);
    }
  }

  /** The room's path for the file, with " 2", " 3"… when that name is taken there. */
  private freePath(room: string, f: TFile): string {
    const ext = f.extension ? `.${f.extension}` : '';
    let to = normalizePath(`${room}/${f.name}`);
    for (let n = 2; this.plugin.app.vault.getAbstractFileByPath(to); n++) to = normalizePath(`${room}/${f.basename} ${n}${ext}`);
    return to;
  }
}
