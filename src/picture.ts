import { FuzzySuggestModal, Menu, Notice, TFile, normalizePath, type App, type FuzzyMatch } from 'obsidian';
import type ObjectsPlugin from './main';
import { extOfMime, imagesFolder, pictureName, type Schema } from './core';
import { AVATAR_EXTENSIONS, IMAGE_FIELD, avatarFile, avatarShapeIn, objectAvatar, type KitSchema } from './icor-kit';
import { objectsPicker } from './ui';

/* A person's photo, a company's logo (1.22.0, 6 Dec 2026: "For person we should add a profile image property that
   gets used across the app"). The note's `image` links to a picture in 10 Files/Images; Context's Photo (or Logo) row
   sets it: pick a picture that is in the vault, paste one, or drop one on the row. A pasted or dropped picture is saved
   in 10 Files/Images under the note's name ("Beth Collins.png"), never over another file. */

/** The largest picture saved as a photo or a logo (bytes). */
const MAX_PICTURE = 20 * 1024 * 1024;

/** The row's words for the field: a person's Photo, a company's Logo, else Image. */
export function pictureLabel(s: Schema, type: string): string {
  const shape = avatarShapeIn(s as unknown as KitSchema, type);
  return shape === 'round' ? 'Photo' : shape === 'square' ? 'Logo' : 'Image';
}

/** Writes `image` on the note: a link to the picture, by the shortest name that finds it. Null clears it. */
export async function setPicture(plugin: ObjectsPlugin, note: TFile, picture: TFile | null) {
  const { app } = plugin;
  await app.fileManager.processFrontMatter(note, (fm: Record<string, unknown>) => {
    fm[IMAGE_FIELD] = picture ? `[[${app.metadataCache.fileToLinktext(picture, note.path, false)}]]` : '';
  });
}

/** Saves picture bytes in 10 Files/Images under the note's name (a number added when the name is taken) and links it. */
export async function savePicture(plugin: ObjectsPlugin, note: TFile, data: ArrayBuffer, ext: string): Promise<TFile | null> {
  const { app } = plugin;
  // a photo or a logo, not a camera's raw file: a picture over 20 MB is not saved
  if (data.byteLength > MAX_PICTURE) { new Notice('That picture is too large (over 20 megabytes): save a smaller one.'); return null; }
  const folder = normalizePath(imagesFolder(plugin.store.schema));
  let at = '';
  for (const part of folder.split('/')) {
    at = at ? `${at}/${part}` : part;
    if (!app.vault.getAbstractFileByPath(at)) await app.vault.createFolder(at);
  }
  const name = pictureName(note.basename, ext);
  const dot = name.lastIndexOf('.');
  let path = normalizePath(`${folder}/${name}`);
  for (let n = 2; app.vault.getAbstractFileByPath(path); n++) path = normalizePath(`${folder}/${name.slice(0, dot)} ${n}${name.slice(dot)}`);
  const f = await app.vault.createBinary(path, data);
  await setPicture(plugin, note, f);
  return f;
}

/** The pictures in the vault, those in 10 Files/Images first. */
function pictures(app: App, folder: string): TFile[] {
  const all = app.vault.getFiles().filter((f) => AVATAR_EXTENSIONS.includes(f.extension.toLowerCase()));
  const inside = (f: TFile) => (f.path.startsWith(`${folder}/`) ? 0 : 1);
  return all.sort((a, b) => inside(a) - inside(b) || b.stat.mtime - a.stat.mtime);
}

class PicturePicker extends FuzzySuggestModal<TFile> {
  constructor(app: App, private files: TFile[], private chosen: (f: TFile) => void) {
    super(app);
    this.setPlaceholder('Find a picture…');
    objectsPicker(this, 'choose');
    this.emptyStateText = 'No picture in the vault yet. Paste one, or drop one on the row.';
  }
  getItems() { return this.files; }
  getItemText(f: TFile) { return f.path; }
  override renderSuggestion(m: FuzzyMatch<TFile>, el: HTMLElement) {
    el.addClass('ico-pic-row');
    const img = el.createEl('img', { cls: 'ico-pic-row__img', attr: { alt: '', loading: 'lazy' } });
    img.src = this.app.vault.getResourcePath(m.item);
    const t = el.createDiv({ cls: 'ico-pic-row__text' });
    t.createDiv({ cls: 'ico-pic-row__name', text: m.item.name });
    if (m.item.parent?.path && m.item.parent.path !== '/') t.createDiv({ cls: 'ico-pic-row__meta', text: m.item.parent.path });
  }
  onChooseItem(f: TFile) { this.chosen(f); }
}

/** A picture from the clipboard (a screenshot, a copied image), as bytes and extension; null when it holds none. */
async function clipboardPicture(): Promise<{ data: ArrayBuffer; ext: string } | null> {
  try {
    for (const item of await navigator.clipboard.read()) {
      for (const t of item.types) {
        const ext = extOfMime(t);
        if (ext) return { data: await (await item.getType(t)).arrayBuffer(), ext };
      }
    }
  } catch { /* no access: Electron's clipboard below */ }
  try {
    const { clipboard } = (window as unknown as { require: (m: string) => { clipboard: { readImage(): { isEmpty(): boolean; toPNG(): Uint8Array } } } }).require('electron');
    const img = clipboard.readImage();
    if (!img.isEmpty()) { const png = img.toPNG(); return { data: png.buffer.slice(png.byteOffset, png.byteOffset + png.byteLength) as ArrayBuffer, ext: 'png' }; }
  } catch { /* not on desktop */ }
  return null;
}

/** The Photo / Logo row of Context: the picture (or the type's badge) and its name, or "Add a photo"; a click opens a
 *  menu (choose, paste, remove); a picture pasted (⌘V) or dropped on the row is saved and linked. */
export function pictureRow(plugin: ObjectsPlugin, out: HTMLElement, note: TFile, type: string) {
  const { app } = plugin, store = plugin.store;
  const label = pictureLabel(store.schema, type);
  const pic = avatarFile(app, note) as TFile | null;
  const row = out.createDiv({ cls: 'ik-prop is-clickable ico-prop ico-prop--picture', attr: { tabindex: '0', role: 'button', 'data-field': IMAGE_FIELD, 'aria-haspopup': 'menu', 'aria-label': `${label}: ${pic ? pic.name : 'none'}. Change, or paste or drop a picture here` } });
  row.createSpan({ cls: 'ik-prop__k', text: label });
  const vals = row.createDiv({ cls: 'ik-prop__vals' });
  const v = vals.createDiv({ cls: `ik-prop__v${pic ? '' : ' is-empty'}` });
  if (pic) {
    objectAvatar(v.createSpan({ cls: 'ico-prop__badge' }), { app, file: note, type, size: 20, schema: store.schema as unknown as KitSchema, label: false });
    v.createSpan({ cls: 'ico-prop__name', text: pic.basename });
  } else {
    v.setText(`Add a ${label.toLowerCase()}`);
    row.dataset.empty = '1';
  }
  const paste = async () => {
    const got = await clipboardPicture();
    if (!got) { new Notice('There is no picture on the clipboard.'); return; }
    await savePicture(plugin, note, got.data, got.ext);
  };
  const open = () => {
    const menu = new Menu();
    menu.addItem((i) => i.setTitle('Choose a picture…').setIcon('image').onClick(() => new PicturePicker(app, pictures(app, imagesFolder(store.schema)), (f) => { void setPicture(plugin, note, f); }).open()));
    menu.addItem((i) => i.setTitle('Paste a picture').setIcon('clipboard-paste').onClick(() => { void paste(); }));
    if (pic) {
      menu.addItem((i) => i.setTitle('Show the picture').setIcon('eye').onClick(() => { void app.workspace.getLeaf('tab').openFile(pic); }));
      menu.addSeparator();
      menu.addItem((i) => i.setTitle(`Remove the ${label.toLowerCase()}`).setIcon('x').onClick(() => { void setPicture(plugin, note, null); }));
    }
    const r = row.getBoundingClientRect();
    menu.showAtPosition({ x: r.left + 80, y: r.bottom + 2 }, row.doc);
  };
  row.addEventListener('click', open);
  row.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); open(); } });
  row.addEventListener('paste', (ev) => {
    const file = Array.from(ev.clipboardData?.files ?? []).find((f) => extOfMime(f.type));
    if (!file) return;
    ev.preventDefault();
    void file.arrayBuffer().then((data) => savePicture(plugin, note, data, extOfMime(file.type) ?? 'png'));
  });
  // only a file (from the computer or the file tree) lights the row and may land on it
  const carriesFile = (ev: DragEvent) => !!ev.dataTransfer && (Array.from(ev.dataTransfer.types).includes('Files') || !!(app as unknown as { dragManager?: { draggable?: { file?: unknown } } }).dragManager?.draggable?.file);
  row.addEventListener('dragover', (ev) => { if (!carriesFile(ev)) return; ev.preventDefault(); row.addClass('is-drop'); });
  row.addEventListener('dragleave', () => row.removeClass('is-drop'));
  row.addEventListener('drop', (ev) => {
    ev.preventDefault();
    row.removeClass('is-drop');
    const file = Array.from(ev.dataTransfer?.files ?? []).find((f) => extOfMime(f.type));
    if (file) { void file.arrayBuffer().then((data) => savePicture(plugin, note, data, extOfMime(file.type) ?? 'png')); return; }
    // a picture dragged from the file tree
    const dragged = (app as unknown as { dragManager?: { draggable?: { file?: unknown } } }).dragManager?.draggable?.file;
    if (dragged instanceof TFile && AVATAR_EXTENSIONS.includes(dragged.extension.toLowerCase())) void setPicture(plugin, note, dragged);
  });
  return row;
}
