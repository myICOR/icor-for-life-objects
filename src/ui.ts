import { setIcon } from 'obsidian';

/* INKLINE's plugin kit (vendor/ik-kit.css, bundled first in styles.css): the markup Objects writes for it. Every dialog,
   panel and float of Objects is a root with data-ink-plugin, so the theme leaves its buttons and fields to the kit. One
   marker button per view, keys drawn as keys, selected as a fill. */

export const INK_PLUGIN = 'icor-for-life-objects';

/** Marks a view's root as the kit's: the theme then leaves its buttons and fields alone. */
export function inkRoot<T extends HTMLElement>(el: T): T {
  el.setAttr('data-ink-plugin', INK_PLUGIN);
  return el;
}

/** Keys as INKLINE's lit keys: ['⌘', '↵']. */
export function keyCaps(parent: HTMLElement, keys: string[]): HTMLElement {
  const k = parent.createSpan({ cls: 'ik-keys', attr: { 'aria-hidden': 'true' } });
  for (const x of keys) k.createSpan({ cls: 'ik-key', text: x });
  return k;
}

/** What a key does: its keys, then the word. */
export type Hint = [string[], string];

/** A line of hints, each key drawn as a key: [[['↵'], 'next'], [['⌘', '↵'], 'create']]. */
export function hints(parent: HTMLElement, items: Hint[]): HTMLElement {
  const el = parent.createSpan({ cls: 'ico-hints' });
  for (const [keys, what] of items) {
    const h = el.createSpan({ cls: 'ico-hint' });
    keyCaps(h, keys);
    h.createSpan({ text: what });
  }
  return el;
}

export interface ButtonLook {
  /** `marker`: the one thing to do in the view (one per view); `ghost`: quiet; `danger`: it removes something */
  kind?: 'marker' | 'ghost' | 'danger';
  small?: boolean;
  /** its key, drawn inside the button */
  keys?: string[];
  icon?: string;
  cls?: string;
  label?: string;
}

/** The kit's button. Text only, unless it has an icon or keys (then the text is its own span). */
export function button(parent: HTMLElement, text: string, look: ButtonLook = {}): HTMLButtonElement {
  const cls = ['ik-btn', look.kind === 'marker' ? 'ik-btn--marker' : '', look.kind === 'ghost' ? 'ik-btn--ghost' : '', look.kind === 'danger' ? 'ico-btn-danger' : '', look.small ? 'ik-btn--sm' : '', look.cls ?? ''];
  const b = parent.createEl('button', { cls: cls.filter(Boolean).join(' '), attr: { type: 'button', ...(look.label ? { 'aria-label': look.label } : {}) } });
  if (!look.icon && !look.keys) { b.setText(text); return b; }
  if (look.icon) setIcon(b.createSpan({ cls: 'ico-btn__icon' }), look.icon);
  if (text) b.createSpan({ text });
  if (look.keys) keyCaps(b, look.keys);
  return b;
}

/** A dialog's foot as the kit's action bar: the keys on the left, the buttons (returned) on the right. */
export function actionBar(parent: HTMLElement, keys: Hint[] = []): HTMLElement {
  const bar = parent.createDiv({ cls: 'ik-actionbar ico-foot' });
  if (keys.length) hints(bar, keys);
  return bar.createSpan({ cls: 'ik-actionbar__end' });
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
