import { App, TFile, setIcon } from 'obsidian';
import type { SchemaStore } from './vaultschema';
import { typeVars } from './typed-links';
import { badgeIn } from './ui';
import { noteTitle } from './titles';

/* The picker row (2026-11-29: pickers show content, not bare paths). INKLINE 1.14.5 draws `.ink-pick`; Objects
   writes its markup: a picture as its thumbnail, an object as its type's icon in its colour, any other file as an icon
   for what it is; then its name as a person reads it, the folder it lives in, and its kind as a badge (Person, PDF). */

const PICTURE = /^(png|jpe?g|gif|webp|svg|avif|bmp)$/i;

/** The icon of a file that is not a note, by what it holds. */
export function fileIcon(ext: string): string {
  const e = ext.toLowerCase();
  if (PICTURE.test(e)) return 'image';
  if (e === 'pdf') return 'file-text';
  if (/^(mp3|m4a|wav|ogg|flac|webm|aac)$/.test(e)) return 'file-audio';
  if (/^(mp4|mov|mkv|avi)$/.test(e)) return 'file-video';
  if (/^(csv|xlsx?|numbers|sqlite|db)$/.test(e)) return 'file-spreadsheet';
  if (e === 'canvas') return 'layout-dashboard';
  if (e === 'base') return 'table';
  return 'file';
}

/** What a row shows. `icon` and `type` stand in for a file's own look (a field, a type). */
export interface PickLook { name: string; path?: string; badge?: string; type?: string | null; icon?: string; picture?: string }

/** A file's look: a note of a type, a picture, or another file. */
export function fileLook(app: App, store: SchemaStore, file: TFile): PickLook {
  const path = file.parent && file.parent.path !== '/' ? file.parent.path : '';
  if (file.extension === 'md') {
    const type = store.typeOf(file);
    // its title, not its file name (R3-31): a journal entry's words, a PDF highlight's quote
    const name = noteTitle(app, store, file);
    return type ? { name, path, badge: store.label(type), type } : { name, path, icon: 'file-text' };
  }
  const look: PickLook = { name: file.basename, path, badge: file.extension.toUpperCase(), icon: fileIcon(file.extension) };
  if (PICTURE.test(file.extension)) look.picture = app.vault.getResourcePath(file);
  return look;
}

/** Draws one row into `el` (a suggestion's element). `compact`: a smaller icon, for a dropdown under a field. */
export function pickRow(el: HTMLElement, store: SchemaStore, look: PickLook, compact = false): HTMLElement {
  const row = el.createDiv({ cls: compact ? 'ink-pick ico-pick-compact' : 'ink-pick' });
  if (look.picture) {
    row.createDiv({ cls: 'ink-pick__thumb' }).createEl('img', { attr: { src: look.picture, alt: '', loading: 'lazy', decoding: 'async' } });
  } else {
    const icon = row.createDiv({ cls: 'ink-pick__icon' });
    // an object as the kit's type badge (kit 1.2.0); a field or another file as its icon
    if (look.type && !look.icon && store.schema.types[look.type]) badgeIn(icon, store, look.type, 20);
    else {
      if (look.type) { icon.setAttribute('data-ico-type', look.type); icon.setCssProps(typeVars(store, look.type)); }
      setIcon(icon, look.icon ?? store.icon(look.type ?? null));
    }
  }
  const text = row.createDiv({ cls: 'ink-pick__text' });
  text.createDiv({ cls: 'ink-pick__name', text: look.name });
  if (look.path) text.createDiv({ cls: 'ink-pick__path', text: look.path });
  if (look.badge) row.createSpan({ cls: 'ink-pick__badge', text: look.badge });
  return row;
}

/** A note under a link field that links to `to`: quieter than a picker of its own, since the field says the kind already.
 *  The folder shows only when it is not the type's own, the type only when it is another (a kind of `to`). */
export function linkLook(app: App, store: SchemaStore, file: TFile, to: string): PickLook {
  const look = fileLook(app, store, file);
  if (!look.type) return look;
  if (look.path === (store.schema.types[look.type]?.folder ?? '')) delete look.path;
  if (look.type === to) delete look.badge;
  return look;
}
