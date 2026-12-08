import { Menu, setIcon } from 'obsidian';
export { choiceDefault } from './core';

/* One value with a menu (1.22.0, 6 Dec 2026: "that we provide the properties of 'format' and 'type' to journal makes
   no sense out of the box"): a closed list (a journal entry's type, a mood, a relation) reads as its one value, quietly,
   with a small chevron; a click, ↵ or space opens a menu of the values with the chosen one checked. Never a row of chips
   that takes two lines. An empty field reads as its default when the field has one (a journal entry is a Note until you
   choose), in the quiet colour, and nothing is written until a value is picked. */

export interface ChoiceSpec {
  /** the field in words, for the menu button's name ("Type") */
  label: string;
  /** the value now, '' for none */
  value: string;
  /** the values to choose from, in the schema's order */
  options: string[];
  /** how a value reads ("interaction" → "Interaction") */
  word: (v: string) => string;
  /** shown (quietly) while the field is empty: the default ("note"), or none */
  fallback?: string;
  /** what an empty field without a default says ("Choose…") */
  empty?: string;
  /** called with the value picked; nothing is called when the same value is picked again */
  pick: (v: string) => void;
  /** extra classes on the button */
  cls?: string;
}

/** Draws the value button into `parent` and returns it. */
export function choiceButton(parent: HTMLElement, o: ChoiceSpec): HTMLButtonElement {
  // a value not in the list (a hand-written one) still reads as itself
  const shownValue = o.value || o.fallback || '';
  const text = shownValue ? o.word(shownValue) : o.empty ?? 'Choose…';
  const b = parent.createEl('button', {
    cls: `ik-choice ico-choice${o.cls ? ` ${o.cls}` : ''}${o.value ? '' : ' is-default'}`,
    attr: { type: 'button', 'aria-haspopup': 'menu', 'aria-label': `${o.label}: ${text}${o.value ? '' : o.fallback ? ' (not chosen yet)' : ''}. Change` },
  });
  b.createSpan({ cls: 'ico-choice__t', text });
  setIcon(b.createSpan({ cls: 'ico-choice__chev', attr: { 'aria-hidden': 'true' } }), 'chevron-down');
  const open = () => {
    const menu = new Menu();
    for (const v of o.options) {
      menu.addItem((i) => i.setTitle(o.word(v)).setChecked(v === o.value).onClick(() => { if (v !== o.value) o.pick(v); }));
    }
    const r = b.getBoundingClientRect();
    b.addClass('is-open');
    menu.onHide(() => { b.removeClass('is-open'); if (b.isConnected) b.focus(); });
    menu.showAtPosition({ x: r.left, y: r.bottom + 4, width: r.width, left: true }, b.doc);
  };
  b.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); open(); });
  b.addEventListener('mousedown', (ev) => ev.stopPropagation());
  b.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowDown' && !ev.metaKey && !ev.altKey) { ev.preventDefault(); open(); }
  });
  return b;
}
