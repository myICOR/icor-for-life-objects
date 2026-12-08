import { setIcon, type SuggestModal, type TFile } from 'obsidian';
import { chordText, pickerKeys, roomNeeded, scrollFor } from './core';
import { avatarShapeIn, avatarSrc, keyHints, objectAvatar, typeBadge, type BadgeSize, type KitSchema } from './icor-kit';
import type { SchemaStore } from './vaultschema';

/* INKLINE's plugin kit (vendor/ik-kit.css, bundled first in styles.css): the markup Objects writes for it. Every dialog,
   panel and float of Objects is a root with data-ink-plugin, so the theme leaves its buttons and fields to the kit. No
   orange button (INKLINER, 2 Dec 2026): the primary action is a calm button that shows its key; keys drawn as keys,
   selected as a fill. */

export const INK_PLUGIN = 'icor-for-life-objects';

/** Marks a view's root as the kit's: the theme then leaves its buttons and fields alone. */
export function inkRoot<T extends HTMLElement>(el: T): T {
  el.setAttr('data-ink-plugin', INK_PLUGIN);
  return el;
}

/** A type's icon as the kit's type badge (kit 1.2.0, 3 Dec 2026: the boxes of the attention map, the same in every
 *  plugin), drawn into the icon slot `slot` in place of a bare icon. The slot drops its own look (.has-badge). */
export function badgeIn(slot: HTMLElement, store: SchemaStore, type: string, size: BadgeSize, file?: TFile | null): HTMLElement {
  slot.empty();
  slot.addClass('has-badge');
  // 1.22.0: a person's or a company's picture (its `image`) in the badge's place (ICOR kit 1.11.0, avatar.ts)
  if (avatarInto(slot, store, file, type, size)) return slot.firstElementChild as HTMLElement;
  return typeBadge(slot, { type, size, schema: store.schema as unknown as KitSchema });
}

/** A note's picture as its avatar in `slot` (emptied first), when its type wears one (a person round, a company in a
 *  rounded square) and its `image` names a picture that is there: true when drawn, false (the slot untouched) else. */
export function avatarInto(slot: HTMLElement, store: SchemaStore, file: TFile | null | undefined, type: string | null, size: number): boolean {
  if (!file || !type || !avatarShapeIn(store.schema as unknown as KitSchema, type) || !avatarSrc(store.app, file)) return false;
  slot.empty();
  slot.addClass('ico-has-avatar');
  objectAvatar(slot, { app: store.app, file, type, size, schema: store.schema as unknown as KitSchema, label: false });
  return true;
}

/** What a note's avatar shows now, for a drawn element's signature: its picture's URL, or '' (the type's icon). */
export function avatarSig(store: SchemaStore, file: TFile | null | undefined, type: string | null): string {
  return file && type && avatarShapeIn(store.schema as unknown as KitSchema, type) ? avatarSrc(store.app, file) ?? '' : '';
}

/** A chord as one of INKLINE's lit keys: ['⌘', '↵'] is one cap, "⌘↵" (run 3, #12: one cap per chord, radius 5). */
export function keyCaps(parent: HTMLElement, keys: string[]): HTMLElement {
  const k = parent.createSpan({ cls: 'ik-keys', attr: { 'aria-hidden': 'true' } });
  k.createSpan({ cls: 'ik-key', text: chordText(keys) });
  return k;
}

/** What a key does: its keys, then the word. */
export type Hint = [string[], string];

/** The quiet key hints (the ICOR kit's keyHints, 1.3.0: at most three small muted caps, right-aligned), each chord
 *  drawn as one cap: [[['↵'], 'next'], [['↑', '↓'], 'choose']]. A key the primary button shows is not repeated here
 *  (run 3, #12). */
export function hints(parent: HTMLElement, items: Hint[], bar = false): HTMLElement {
  return keyHints(parent, { hints: items.map(([keys, what]) => [chordText(keys), what] as [string, string]), bar, cls: 'ico-hints' });
}

export interface ButtonLook {
  /** `primary`: the one thing to do in the dialog, a calm button that shows its key (INKLINER: no orange buttons; the key
   *  makes it primary, not the colour); `ghost`: quiet; `danger`: it removes something */
  kind?: 'primary' | 'ghost' | 'danger';
  small?: boolean;
  /** its key, drawn inside the button */
  keys?: string[];
  icon?: string;
  cls?: string;
  label?: string;
}

/** The kit's button. Text only, unless it has an icon or keys (then the text is its own span). */
export function button(parent: HTMLElement, text: string, look: ButtonLook = {}): HTMLButtonElement {
  const cls = ['ik-btn', look.kind === 'primary' ? 'ico-btn-primary' : '', look.kind === 'ghost' ? 'ik-btn--ghost' : '', look.kind === 'danger' ? 'ico-btn-danger' : '', look.small ? 'ik-btn--sm' : '', look.cls ?? ''];
  const b = parent.createEl('button', { cls: cls.filter(Boolean).join(' '), attr: { type: 'button', ...(look.label ? { 'aria-label': look.label } : {}) } });
  if (!look.icon && !look.keys) { b.setText(text); return b; }
  if (look.icon) setIcon(b.createSpan({ cls: 'ico-btn__icon' }), look.icon);
  if (text) b.createSpan({ text });
  if (look.keys) keyCaps(b, look.keys);
  return b;
}

/** A dialog's foot as the kit's action bar: the quiet keys, then the buttons (returned), on the right. */
export function actionBar(parent: HTMLElement, keys: Hint[] = []): HTMLElement {
  const bar = parent.createDiv({ cls: 'ik-actionbar ico-foot' });
  const end = bar.createSpan({ cls: 'ik-actionbar__end' });
  if (keys.length) hints(end, keys); // the keys sit quietly at the bottom right, just before the buttons (ICOR-33)
  return end;
}

/** The kit's field: a well with the input inside, an icon before it when given. Returns the input. */
export function field(parent: HTMLElement, attr: Record<string, string>, look: { icon?: string; cls?: string } = {}): HTMLInputElement {
  const well = parent.createEl('label', { cls: ['ik-field', look.cls ?? ''].filter(Boolean).join(' ') });
  if (look.icon) setIcon(well.createSpan({ cls: 'ico-field__icon' }), look.icon);
  return well.createEl('input', { cls: 'ico-input', attr });
}

/** The kit's empty state: an icon, one line, one dim line. */
export function empty(parent: HTMLElement, icon: string, title: string, line?: string): HTMLElement {
  const el = parent.createDiv({ cls: 'ik-empty' });
  setIcon(el.createDiv({ cls: 'ik-empty__icon' }), icon);
  el.createDiv({ cls: 'ik-empty__title', text: title });
  if (line) el.createDiv({ text: line });
  return el;
}

/** One of Objects' pickers (run 3, #10 and #11): its rows as line icons in their type's colour, no tiles; the key footer the
 *  @ menu has (↑↓ choose · ↵ `enter` · esc close); and Obsidian's own close button in the search line drawn as a plain X
 *  at 70% grey. The look is scoped to `.ico-pick-modal`, so Obsidian's other pickers keep theirs. */
export function objectsPicker(modal: Pick<SuggestModal<unknown>, 'modalEl' | 'setInstructions'>, enter = 'pick'): void {
  modal.modalEl.addClass('ico-pick-modal');
  modal.setInstructions(pickerKeys(enter));
  modal.modalEl.querySelector('.search-input-clear-button')?.setAttr('aria-label', 'Close');
}

/** A dropdown under a field in a dialog stays under the field and never covers the dialog's foot (run 3, #3 and round 2,
 *  N3): when the list would run over the keys and buttons, the dialog's body gains the room it needs above the foot (the
 *  dialog grows; when it is as tall as the window allows, its body scrolls, the foot staying in view, but never so far
 *  that the field's label leaves the top); only when even that is not enough is the list cut to the room there is.
 *  Obsidian places the list (an AbstractInputSuggest) under the field each time it shows or scrolls; this follows. The
 *  room goes when the list closes. */
export function keepFootClear(suggest: object, input: HTMLElement): void {
  const s = suggest as { reposition?: (r: DOMRect) => void; close?: () => void; suggestEl?: HTMLElement };
  const base = s.reposition, close = s.close, el = s.suggestEl;
  if (typeof base !== 'function' || typeof close !== 'function' || !el) return;
  s.reposition = (r: DOMRect) => { base.call(suggest, r); underField(el, input); };
  s.close = () => { close.call(suggest); dropRoom(input); };
  // Obsidian also closes the list on blur, through its own bound close
  input.addEventListener('blur', () => window.setTimeout(() => { if (!el.isConnected) dropRoom(input); }, 0));
}

/** The foot of the dialog `el` is in, or the open Objects dialog's: its top, or null outside a dialog. */
export function footTop(within: Element | null): number | null {
  const foot = within?.closest('.modal')?.querySelector('.ico-foot') ?? null;
  return foot ? foot.getBoundingClientRect().top : null;
}

/** The room a dropdown made in its dialog, before the foot: gone. */
function dropRoom(input: HTMLElement) {
  input.closest('.modal')?.querySelector('.ico-drop-room')?.remove();
}

function underField(el: HTMLElement, input: HTMLElement) {
  el.removeClass('ico-drop-moved', 'ico-drop-capped');
  const modal = input.closest<HTMLElement>('.modal'), foot = modal?.querySelector<HTMLElement>('.ico-foot');
  if (!modal || !foot) return;
  const gap = 5, height = el.getBoundingClientRect().height;
  let need = roomNeeded(input.getBoundingClientRect().bottom, height, foot.getBoundingClientRect().top, gap);
  if (need > 0) {
    // room before the foot: the dialog grows by it (it is centred, so the field rises and the foot falls)
    let room = modal.querySelector<HTMLElement>('.ico-drop-room');
    if (!room) { room = createDiv({ cls: 'ico-drop-room', attr: { 'aria-hidden': 'true' } }); foot.before(room); }
    const had = room.offsetHeight;
    room.setCssProps({ '--ico-room': `${had + need}px` });
    // a dialog as tall as the window allows scrolls instead, its label kept in view
    need = roomNeeded(input.getBoundingClientRect().bottom, height, foot.getBoundingClientRect().top, gap);
    const label = input.closest('.ico-field-row')?.querySelector('.ico-field-row__label') ?? input;
    const by = scrollFor(need, label.getBoundingClientRect().top, modal.getBoundingClientRect().top);
    if (by > 0) modal.scrollTop += by;
  }
  const r = input.getBoundingClientRect(), box = el.getBoundingClientRect();
  const fits = foot.getBoundingClientRect().top - gap - (r.bottom + gap);
  if (fits < height) { el.setCssProps({ '--ico-drop-max': `${Math.max(0, fits)}px` }); el.addClass('ico-drop-capped'); }
  const want = r.bottom + gap;
  if (Math.abs(want - box.top) > 0.5) { el.setCssProps({ '--ico-drop-shift': `${want - box.top}px` }); el.addClass('ico-drop-moved'); }
}
