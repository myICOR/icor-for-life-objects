/* What Objects says in place of Obsidian's words (1.15.0): a base's names, dates and labels, a chip's name. Obsidian's own
   words are kept beside them (data-ico-name) with Objects' (data-ico-said), so they come back when the look is off or
   Objects unloads, and an element Obsidian reused for another row starts afresh. Pure DOM: the tests run it as it is. */
/** The words Obsidian wrote in `el` before Objects said its own: kept only while `el` still says what Objects wrote, so an
 *  element Obsidian reused for another row or file starts afresh. */
export function originalText(el: HTMLElement): string {
  const said = el.getAttribute('data-ico-said');
  const before = el.getAttribute('data-ico-name');
  return before !== null && said !== null && el.textContent === said ? before : el.textContent ?? '';
}

/** Remember Obsidian's words in `el` and the ones Objects puts there (`said`), for originalText and restoreSaid. */
export function markSaid(el: HTMLElement, said: string, before: string) {
  el.setAttribute('data-ico-name', before);
  el.setAttribute('data-ico-said', said);
}

/** Obsidian's words back wherever Objects said its own and the element still shows them. */
export function restoreSaid(root: ParentNode) {
  for (const el of Array.from(root.querySelectorAll<HTMLElement>('[data-ico-said]'))) {
    if (el.textContent === el.getAttribute('data-ico-said')) el.textContent = el.getAttribute('data-ico-name') ?? el.textContent ?? '';
    el.removeAttribute('data-ico-name');
    el.removeAttribute('data-ico-said');
  }
}
