import { TFile, setIcon, type View } from 'obsidian';
import type ObjectsPlugin from './main';
import { CHANGE_TYPE_TITLE, CHOICE_ICON, countWords, fieldIcon, objectName, optionLabel, pickerFor, workStateOf } from './core';
import { dayLabel } from './daylabel';
import { kitStatus } from './icor-kit';
import { openNotePicker } from './pickers';
import { dressLinkPills } from './typebadge';
import { markSaid, originalText, restoreSaid } from './said';
import { typeVars } from './typed-links';
import { avatarInto, avatarSig } from './ui';

/* A base's table reads like the objects it lists (2026-11-29: "are objects represented in Obsidian bases too?").
   Obsidian draws a base's cells with the same pills and link fields as a note's properties; Objects dresses them the
   same way: each row's name with its type's icon in its colour, each link as its object's pill (by the note's name,
   not a folder path), each column of links or options with that icon in its header, and a click on a cell that holds
   a list or links opens Objects' picker for that row's note. Nothing is written to the base or to a note until you
   pick; Alt-click keeps Obsidian's own editor. Obsidian draws the rows as you scroll, so each view is watched while open. */

const BODY_ROW = '.bases-tbody .bases-tr';
/** What Objects draws into a base: its own marks never count as Obsidian redrawing. */
const OURS = '.ico-base-name-icon, .ico-base-head-icon, .ico-base-type, .ico-base-val, .ico-base-date, .ico-group-val, .ico-count, .ico-card-name, .ico-card-val';
/** Words Obsidian rewrites in place (the count, a group's value, the view's name): a change there dresses the view again. */
const WORDS = '.bases-toolbar-result-count .text-button-label, .bases-group-value, .bases-toolbar-views-menu .text-button-label';

/* 1.15.0 (ICOR-69, "Bases in the INKLINERL look"): the values read as words. A status is its work state's shape and its
   label ("Started", "Open"), a date reads "Fri 4 Dec" (the year only when it is not this year), a name is the note's name
   without "(Key Element)", a group head says "Started" for "active", and the count says "13 goals". Each is laid over
   Obsidian's own editor, never in its place: the input stays in the cell, hidden while it has no focus, so a click, a key
   or Alt-click still edits the value; the words go the moment it has the focus. Feedback (5 Dec 2026): "the icon with color is
   enough and the titles don't need to have the same color": names are in the text colour, the icon wears the type's. */

export class BaseCells {
  private watched = new Map<HTMLElement, () => void>();
  private views = new WeakMap<HTMLElement, View>();
  private pending = new Set<HTMLElement>();
  private frame = 0;

  constructor(private plugin: ObjectsPlugin) {}

  start() {
    const { app } = this.plugin;
    this.plugin.registerEvent(app.workspace.on('layout-change', () => this.scan()));
    this.plugin.registerEvent(app.workspace.on('active-leaf-change', () => this.scan()));
    // a note changed (its type, a link): the cells that show it are dressed again
    this.plugin.registerEvent(app.metadataCache.on('changed', () => { for (const el of this.watched.keys()) this.later(el); }));
    this.plugin.register(() => this.stop());
    this.scan();
  }

  /** Every view's watcher off, everything drawn taken back. */
  stop() {
    // every base Objects watched, in any window (a pop-out has its own document), and any still open
    const roots = new Set<HTMLElement>(this.watched.keys());
    this.plugin.app.workspace.iterateAllLeaves((leaf) => { if (leaf.view.getViewType() === 'bases') roots.add(leaf.view.containerEl); });
    for (const off of this.watched.values()) off();
    this.watched.clear();
    if (this.frame) window.cancelAnimationFrame(this.frame);
    this.pending.clear();
    this.frame = 0;
    const all = (sel: string) => [...roots].flatMap((r) => Array.from(r.querySelectorAll<HTMLElement>(sel)));
    // only inside bases: a note's own chips are the type badges' (TypeBadges takes those back)
    for (const r of roots) restoreSaid(r);
    for (const el of all('.ico-typed-pill, .ico-card-chip, .bases-cards-line[data-ico-type]')) {
      el.removeClasses(['ico-typed-pill', 'ico-card-chip', 'is-unresolved']);
      for (const a of ['data-ico-pill', 'data-ico-type']) el.removeAttribute(a);
      for (const v of ['--ico-i', '--place', '--place-text']) el.style.removeProperty(v);
    }
    for (const el of all(OURS)) el.remove();
    for (const el of all('.ico-has-val, .ico-has-date, .ico-group-dressed, .ico-has-count')) el.removeClasses(['ico-has-val', 'ico-has-date', 'ico-group-dressed', 'ico-has-count']);
    for (const el of all('.ico-has-type')) el.removeClass('ico-has-type');
    for (const el of all('.bases-td[data-ico-pick]')) el.removeAttribute('data-ico-pick');
    for (const el of all('.ico-base-name')) { el.removeClass('ico-base-name'); el.removeAttribute('data-ico-type'); }
    for (const el of all('.bases-table-header-icon[data-ico-field]')) el.removeAttribute('data-ico-field');
  }

  scan() {
    for (const [el, off] of this.watched) if (!el.isConnected) { off(); this.watched.delete(el); }
    this.plugin.app.workspace.iterateAllLeaves((leaf) => {
      if (leaf.view.getViewType() !== 'bases') return;
      const el = leaf.view.containerEl;
      this.views.set(el, leaf.view);
      if (!this.watched.has(el)) this.watched.set(el, this.watch(el, leaf.view));
      this.later(el);
    });
  }

  /** Dress a view on the next frame, once, however many rows Obsidian drew in between. */
  private later(el: HTMLElement) {
    this.pending.add(el);
    if (this.frame) return;
    this.frame = window.requestAnimationFrame(() => {
      this.frame = 0;
      const views = [...this.pending];
      this.pending.clear();
      for (const v of views) if (v.isConnected) this.dress(v);
    });
  }

  private watch(el: HTMLElement, view: View): () => void {
    // our own marks change the DOM too: only rows and cells Obsidian added count, and the words it rewrites in place
    // typing in a cell is not a redraw: nothing inside an editor counts
    const counts = (n: Node) => !n.parentElement?.closest('[contenteditable="true"]') && (n.instanceOf(HTMLElement) ? !n.matches(OURS) : !!n.parentElement?.closest(WORDS));
    const o = new MutationObserver((records) => {
      // …and our words when Obsidian took them away (it redraws a cell's value in place after an edit)
      const gone = (n: Node) => n.instanceOf(HTMLElement) && n.matches(OURS);
      if (records.some((r) => (r.type === 'characterData' ? !!r.target.parentElement?.closest(WORDS) : Array.from(r.addedNodes).some(counts) || Array.from(r.removedNodes).some(gone)))) this.later(el);
    });
    o.observe(el, { childList: true, subtree: true, characterData: true });
    const down = (ev: MouseEvent) => {
      if (ev.button !== 0 || ev.altKey) return;
      const h = this.hit(ev.target, view);
      if (!h) return;
      ev.preventDefault();
      ev.stopPropagation();
      openNotePicker(this.plugin, h.file, h.key, h.cell.getBoundingClientRect());
    };
    const click = (ev: MouseEvent) => {
      if (ev.button !== 0 || ev.altKey || !this.hit(ev.target, view)) return;
      ev.preventDefault();
      ev.stopPropagation();
    };
    el.addEventListener('mousedown', down, true);
    el.addEventListener('click', click, true);
    return () => { o.disconnect(); el.removeEventListener('mousedown', down, true); el.removeEventListener('click', click, true); };
  }

  /** The note a row shows: its Name cell links the note by its path. Null when the view hides the name. */
  private rowFile(row: Element): TFile | null {
    const link = row.querySelector('.bases-td[data-property="file.name"] .internal-link, .bases-td[data-property="file.path"] .internal-link');
    const href = link?.getAttribute('data-href');
    if (!href) return null;
    const f = this.plugin.app.vault.getAbstractFileByPath(href) ?? this.plugin.app.metadataCache.getFirstLinkpathDest(href, '');
    return f instanceof TFile ? f : null;
  }

  /** A cell that holds a list or links of its row's note, when the plugin should take the click. */
  private hit(target: EventTarget | null, view: View): { file: TFile; key: string; cell: HTMLElement } | null {
    const node = target as Node | null;
    if (!node || typeof node.instanceOf !== 'function' || !this.plugin.options.optionPickers) return null;
    const el = node.instanceOf(Element) ? node : node.parentElement;
    const cell = el?.closest<HTMLElement>('.bases-td[data-ico-pick]');
    const row = cell?.closest(BODY_ROW);
    // links stay links (a click opens the note), a pill's × still removes it
    if (!cell || !row || !view.containerEl.contains(cell) || el?.closest('a, .internal-link, .multi-select-pill-remove-button, .clickable-icon')) return null;
    const key = (cell.getAttribute('data-property') ?? '').replace(/^note\./, '');
    const file = this.rowFile(row);
    return file && key ? { file, key, cell } : null;
  }

  private dress(el: HTMLElement) {
    const store = this.plugin.store, { app } = this.plugin;
    if (!this.plugin.options.baseViewLook) return;
    // links in a cell resolve from the row's note, or else from the base itself
    const base = (this.views.get(el) as { file?: TFile | null } | undefined)?.file?.path ?? '';
    const columns = new Map<string, string>();   // a column's left edge → its property
    for (const row of Array.from(el.querySelectorAll(BODY_ROW))) {
      const file = this.rowFile(row);
      const type = file ? store.typeOf(file) : null;
      for (const cell of Array.from(row.querySelectorAll<HTMLElement>(':scope > .bases-td[data-property]'))) {
        const prop = cell.getAttribute('data-property') ?? '';
        const left = cell.style.getPropertyValue('inset-inline-start');
        if (left) columns.set(left, prop);
        // the name: its type's icon in its colour before it
        if (prop === 'file.name') {
          const name = cell.querySelector<HTMLElement>('.internal-link');
          const have = cell.querySelector<HTMLElement>('.ico-base-name-icon');
          if (!name || !type || !file) { have?.remove(); name?.removeClass('ico-base-name'); continue; }
          // the note's name, as a person reads it: its name property, else its file name without "(Key Element)"
          const said = objectName(app.metadataCache.getFileCache(file)?.frontmatter, file.basename, store.schema);
          if (name.textContent !== said) { markSaid(name, said, originalText(name)); name.setText(said); }
          const av = avatarSig(store, file, type);
          if (have?.getAttribute('data-ico-type') === type && (have.getAttribute('data-ico-avatar') ?? '') === av) continue;
          have?.remove();
          // the name in its type's colour, as a link to it reads in a note
          name.addClass('ico-base-name');
          name.setAttribute('data-ico-type', type);
          name.setCssProps(typeVars(store, type));
          const icon = createSpan({ cls: 'ico-base-name-icon', attr: { 'data-ico-type': type, 'aria-hidden': 'true', 'data-ico-avatar': av } });
          icon.setCssProps(typeVars(store, type));
          // 1.22.0: a person's or a company's picture, when it has one
          if (!avatarInto(icon, store, file, type, 16)) setIcon(icon, store.icon(type));
          name.before(icon);
          continue;
        }
        if (!prop.startsWith('note.')) continue;
        const key = prop.slice(5);
        if (key === 'type') { this.typeCell(cell, file, type); continue; }
        this.valueCell(cell, type, key);
        this.dateCell(cell);
        // a list or links of an object: Objects' picker
        const pick = this.plugin.options.optionPickers && file && type ? pickerFor(store.schema, type, key, app.metadataCache.getFileCache(file)?.frontmatter?.[key]) : null;
        if (pick) { if (cell.getAttribute('data-ico-pick') !== pick.kind) cell.setAttribute('data-ico-pick', pick.kind); }
        else if (cell.hasAttribute('data-ico-pick')) cell.removeAttribute('data-ico-pick');
      }
      // each link as its object's pill
      dressLinkPills(this.plugin, row as HTMLElement, file?.path ?? base);
    }
    this.headers(el, columns);
    this.cards(el, base);
    const info = this.viewInfo(el);
    this.groupHeads(el, info);
    this.count(el, info);
  }

  /** Cards: Obsidian draws their values as text, not as editors (a card opens its note). Each card's title gets its type's
   *  icon and the note's name, a date its words, an option its label (and a status its shape), a link the chip's look. */
  private cards(el: HTMLElement, base: string) {
    const store = this.plugin.store, { app } = this.plugin;
    for (const item of Array.from(el.querySelectorAll<HTMLElement>('.bases-cards-item'))) {
      const title = item.querySelector<HTMLElement>(':scope > .bases-cards-property[data-property="file.name"] > .bases-cards-line');
      if (!title) continue;
      const raw = originalText(title);
      const file = raw ? app.metadataCache.getFirstLinkpathDest(raw, base) : null;
      const type = file ? store.typeOf(file) : null;
      if (!file || !type) continue;
      const fm = app.metadataCache.getFileCache(file)?.frontmatter;
      const said = objectName(fm, file.basename, store.schema);
      const shown = title.querySelector(':scope > .ico-card-name');
      if (!(shown && shown.textContent === said && title.getAttribute('data-ico-type') === type)) {
        title.empty();
        markSaid(title, said, raw);
        title.setAttribute('data-ico-type', type);
        const icon = title.createSpan({ cls: 'ico-base-name-icon', attr: { 'data-ico-type': type, 'aria-hidden': 'true' } });
        icon.setCssProps(typeVars(store, type));
        if (!avatarInto(icon, store, file, type, 16)) setIcon(icon, store.icon(type));
        title.createSpan({ cls: 'ico-card-name', text: said });
      }
      for (const prop of Array.from(item.querySelectorAll<HTMLElement>(':scope > .bases-cards-property[data-property^="note."]'))) {
        const key = (prop.getAttribute('data-property') ?? '').slice(5);
        const line = prop.querySelector<HTMLElement>(':scope > .bases-cards-line');
        if (!line) continue;
        const v: unknown = fm?.[key];
        const kind = line.getAttribute('data-property-type');
        if (kind === 'date' && (typeof v === 'string' || v instanceof Date)) {
          const label = dayLabel(v);
          if (label && line.textContent !== label) { markSaid(line, label, originalText(line)); line.setText(label); }
          continue;
        }
        const choice = typeof v === 'string' && v.trim() ? pickerFor(store.schema, type, key, v) : null;
        if (choice?.kind === 'choice' && typeof v === 'string' && choice.options.includes(v.trim())) {
          const label = optionLabel(store.schema, type, key, v), state = workStateOf(store.schema, type, key, v);
          const sig = `${state ?? ''}|${label}`;
          if (line.querySelector(':scope > .ico-card-val')?.getAttribute('data-ico-sig') === sig) continue;
          const before = originalText(line);
          line.empty();
          drawValue(line, 'ico-card-val', label, state, sig).removeAttribute('aria-hidden');
          markSaid(line, label, before);
          continue;
        }
        // links: the chip's look, the linked note's name
        for (const a of Array.from(line.querySelectorAll<HTMLElement>('.internal-link[data-href]'))) {
          const href = a.getAttribute('data-href') ?? '';
          const f = app.metadataCache.getFirstLinkpathDest(href.split('#')[0] ?? href, file.path);
          const t = f ? store.typeOf(f) : null;
          if (!f || !t) continue;
          if (a.getAttribute('data-ico-type') !== t) { a.addClass('ico-card-chip'); a.setAttribute('data-ico-type', t); a.setCssProps(typeVars(store, t)); }
          const name = objectName(app.metadataCache.getFileCache(f)?.frontmatter, f.basename, store.schema);
          const own = originalText(a);
          if (!href.includes('#') && own.trim() === href.trim() && a.textContent !== name) { markSaid(a, name, own); a.setText(name); }
        }
      }
    }
  }

  /** The base and view shown in `el`: the view's one type and its group field, once the base file is read. */
  private viewInfo(el: HTMLElement): { type: string | null; group: string | null } | null {
    const file = (this.views.get(el) as { file?: TFile | null } | undefined)?.file;
    const name = el.querySelector('.bases-toolbar-views-menu:not(.menu) .text-button-label')?.textContent?.trim();
    if (!file || file.extension !== 'base' || !name) return null;
    return this.plugin.baseLook?.viewOf(file, name) ?? null;
  }

  /** A cell of one option (a status, a relation): its label, and for a status its work state's shape, over the value. A
   *  value the schema does not list stays as written, so a slip shows. */
  private valueCell(cell: HTMLElement, type: string | null, key: string) {
    const store = this.plugin.store;
    const holder = cell.querySelector<HTMLElement>(':scope > .bases-table-cell');
    const input = holder?.querySelector<HTMLElement>(':scope > .metadata-input-longtext');
    const raw = input?.textContent?.trim() ?? '';
    const choice = type && raw ? pickerFor(store.schema, type, key, raw) : null;
    let have = holder?.querySelector<HTMLElement>(':scope > .ico-base-val') ?? null;
    if (!holder || !input || choice?.kind !== 'choice' || !choice.options.includes(raw)) {
      have?.remove(); holder?.removeClass('ico-has-val');
      // a cell reused for another row, or a value no longer one of the options: the words' name goes with the words
      if (input?.hasAttribute('data-ico-said')) { input.removeAttribute('aria-label'); input.removeAttribute('data-ico-said'); }
      return;
    }
    const label = optionLabel(store.schema, type, key, raw), state = workStateOf(store.schema, type, key, raw);
    input.setAttribute('aria-label', label);
    input.setAttribute('data-ico-said', '');
    const sig = `${state ?? ''}|${label}`;
    if (have?.getAttribute('data-ico-sig') === sig) return;
    have?.remove();
    have = drawValue(holder, 'ico-base-val', label, state, sig);
    holder.addClass('ico-has-val');
    // 1.20.0: the field stays Obsidian's for editing; its name is the words (set above, before the same-words check,
    // so a reused cell is named again), so a screen reader says "Open" first
  }

  /** A date reads as words ("Fri 4 Dec", "11 Feb 2027" in another year) over Obsidian's date field, which stays for editing. */
  private dateCell(cell: HTMLElement) {
    const holder = cell.querySelector<HTMLElement>(':scope > .bases-table-cell');
    const input = holder?.querySelector<HTMLInputElement>(':scope > input.mod-date');
    const label = input ? dayLabel(input.value) : '';
    const have = holder?.querySelector<HTMLElement>(':scope > .ico-base-date') ?? null;
    if (!holder || !label) { have?.remove(); holder?.removeClass('ico-has-date'); return; }
    if (have?.getAttribute('data-ico-sig') === label) return;
    have?.remove();
    drawValue(holder, 'ico-base-date', label, null, label);
    holder.addClass('ico-has-date');
  }

  /** A group head says its value's label ("Started" for active), with the work state's shape for a status. */
  private groupHeads(el: HTMLElement, info: { type: string | null; group: string | null } | null) {
    const store = this.plugin.store;
    for (const head of Array.from(el.querySelectorAll<HTMLElement>('.bases-group-heading'))) {
      const value = head.querySelector<HTMLElement>(':scope > .bases-group-value');
      const raw = value?.textContent?.trim() ?? '';
      const field = info?.group && !/^(file|formula)\./.test(info.group) ? info.group : null;
      let type = info?.type ?? null;
      if (!type) { const row = head.parentElement?.querySelector(BODY_ROW); const f = row ? this.rowFile(row) : null; type = f ? store.typeOf(f) : null; }
      const choice = type && field && raw ? pickerFor(store.schema, type, field, raw) : null;
      let have = head.querySelector<HTMLElement>(':scope > .ico-group-val');
      if (!value || !field || choice?.kind !== 'choice' || !choice.options.includes(raw)) { have?.remove(); head.removeClass('ico-group-dressed'); value?.removeAttribute('aria-hidden'); continue; }
      const label = optionLabel(store.schema, type, field, raw), state = workStateOf(store.schema, type, field, raw);
      const sig = `${state ?? ''}|${label}`;
      if (have?.getAttribute('data-ico-sig') === sig) continue;
      have?.remove();
      have = drawValue(head, 'ico-group-val', label, state, sig);
      // 1.20.0: a group head is not edited, so a screen reader hears the words ("Open"), never the stored key
      // ("not-achieved"): Obsidian's raw value is hidden from it and the words are not
      have.removeAttribute('aria-hidden');
      value.setAttribute('aria-hidden', 'true');
      value.after(have);
      head.addClass('ico-group-dressed');
    }
  }

  /** The toolbar's count in the type's words ("13 goals"): Obsidian's own number, only the word changes. */
  private count(el: HTMLElement, info: { type: string | null; group: string | null } | null) {
    const label = el.querySelector<HTMLElement>('.bases-toolbar-result-count .text-button-label');
    const button = label?.parentElement;
    const words = label ? countWords(label.textContent ?? '', info?.type ?? null, this.plugin.store.schema) : null;
    let have = button?.querySelector<HTMLElement>(':scope > .ico-count') ?? null;
    if (!label || !button || !words) { have?.remove(); button?.removeClass('ico-has-count'); return; }
    if (have?.textContent === words) return;
    have?.remove();
    have = createSpan({ cls: 'ico-count', text: words });
    label.after(have);
    button.addClass('ico-has-count');
  }

  /** The Type column reads as the type's badge (its icon, its name, its colour), as above an object's title; a click
   *  opens the same menu: change this note's type the safe way, or edit the type. The raw value stays underneath. */
  private typeCell(cell: HTMLElement, file: TFile | null, type: string | null) {
    const holder = cell.querySelector<HTMLElement>('.bases-table-cell');
    const have = holder?.querySelector<HTMLElement>(':scope > .ico-base-type');
    const known = !!type && !!this.plugin.store.schema.types[type];
    if (!holder || !file || !type || !known) { have?.remove(); cell.removeClass('ico-has-type'); return; }
    if (have?.getAttribute('data-ico-type') === type) return;
    have?.remove();
    const store = this.plugin.store;
    const b = createEl('button', { cls: 'ik-chip ik-chip--place ico-type-badge ico-base-type', attr: { type: 'button', 'data-ico-type': type, 'aria-label': `${store.label(type)}. ${CHANGE_TYPE_TITLE}` } });
    b.setCssProps(typeVars(store, type));
    setIcon(b.createSpan({ cls: 'ico-type-badge__icon' }), store.icon(type));
    b.createSpan({ text: store.label(type) });
    b.addEventListener('mousedown', (ev) => { ev.preventDefault(); ev.stopPropagation(); });
    b.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); this.plugin.typeMenu(ev, file, type); });
    holder.prepend(b);
    cell.addClass('ico-has-type');
  }

  /** A column of links shows the type it links to in its header, a column of options a list to pick from; the type is
   *  read from the first row's note that has a picker for it. */
  private headers(el: HTMLElement, columns: Map<string, string>) {
    const store = this.plugin.store;
    const types = new Set<string>();
    for (const row of Array.from(el.querySelectorAll(BODY_ROW))) { const f = this.rowFile(row); const t = f ? store.typeOf(f) : null; if (t) types.add(t); }
    for (const head of Array.from(el.querySelectorAll<HTMLElement>('.bases-thead .bases-td'))) {
      const holder = head.querySelector<HTMLElement>('.bases-table-header-icon');
      const prop = columns.get(head.style.getPropertyValue('inset-inline-start')) ?? '';
      if (!holder) continue;
      let what: ReturnType<typeof fieldIcon> = null;
      if (prop.startsWith('note.')) for (const t of types) { what = fieldIcon(store.schema, t, prop.slice(5)); if (what) break; }
      const icon = !what ? null : what.kind === 'link' ? store.icon(what.to) : CHOICE_ICON;
      const sig = !what || !icon ? '' : what.kind === 'link' ? `link|${what.to}|${icon}|${store.schema.types[what.to]?.color ?? ''}` : `choice|${icon}`;
      const have = holder.querySelector<HTMLElement>(':scope > .ico-base-head-icon');
      if (!sig) { have?.remove(); holder.removeAttribute('data-ico-field'); continue; }
      if (have && holder.getAttribute('data-ico-field') === sig) continue;
      have?.remove();
      holder.setAttribute('data-ico-field', sig);
      const span = holder.createSpan({ cls: 'ico-base-head-icon ico-field-icon', attr: { 'aria-hidden': 'true' } });
      if (what?.kind === 'link') { span.setAttribute('data-ico-type', what.to); span.setCssProps(typeVars(store, what.to)); }
      setIcon(span, icon ?? 'list');
    }
  }
}

/** The words (and a status's shape) Objects lays over a value. Hidden from screen readers where the field under them is
 *  named with the same words (an editable cell, a property); a group head shows them to screen readers instead. */
function drawValue(parent: HTMLElement, cls: string, label: string, state: ReturnType<typeof workStateOf>, sig: string): HTMLElement {
  const span = parent.createSpan({ cls, attr: { 'data-ico-sig': sig, 'aria-hidden': 'true' } });
  if (state) kitStatus(span, state);
  span.createSpan({ cls: `${cls}__t`, text: label });
  return span;
}

