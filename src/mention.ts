import { App, Editor, EditorPosition, EditorSuggest, EditorSuggestContext, EditorSuggestTriggerInfo, Notice, TFile, prepareFuzzySearch, setIcon } from 'obsidian';
import type ObjectsPlugin from './main';
import { createObject, TypePicker } from './create';
import { isA, looksLikeName, mentionName, mentionTrigger, parseMention, typeAliases, type Schema, type TypeAlias } from './core';
import { dayChoices } from './dates';
import { typeVars } from './typed-links';
import { badgeIn } from './ui';
import { noteTitle } from './titles';
import { dayWords } from './days';
import type { IndexEntry } from './vault-index';
import type { EditorView } from '@codemirror/view';
import { toast } from './inline/toast';
import { typeMenuOpen } from './inline/menu-state';

type Item =
  | { kind: 'day'; day: string; hint: string }
  | { kind: 'type'; key: string; alias: TypeAlias }
  | { kind: 'file'; file: TFile; type: string | null }
  | { kind: 'create'; alias: TypeAlias; name: string }
  | { kind: 'create-ask'; name: string }
  | { kind: 'create-empty'; alias: TypeAlias }
  | { kind: 'new-type'; name: string; rest: string };

/** The parts of Obsidian's suggestion list this file reaches (not in obsidian.d.ts; the same calls Obsidian's own [[ list
 *  makes): which entry is chosen (-1: none), choosing none, and using the chosen one. */
interface Chooser { selectedItem: number; forceSetSelectedItem?(index: number, evt: Event | null): void; useSelectedItem(evt: KeyboardEvent): boolean }
interface ScopeKey { key: string | null; modifiers: string | null; func: (evt: KeyboardEvent, ctx: unknown) => boolean | void }

/** @ while you write: days, your objects by name and types as you type, Enter links an existing one or creates a new one on
 *  the spot, and you keep writing. `@person/Maren Okafor`, `@project/…`, `@book/…`, `@org/…`. */
export class MentionSuggest extends EditorSuggest<Item> {
  constructor(app: App, private plugin: ObjectsPlugin) {
    super(app);
    this.limit = 14;
    this.setInstructions([
      { command: '↑↓', purpose: 'choose' },
      { command: '↵', purpose: 'link or create' },
      { command: 'tab', purpose: 'complete' },
      { command: 'esc', purpose: 'keep the @' },
    ]);
    this.scope.register([], 'Tab', (evt) => {
      // the list's own selection; Enter does the same
      this.chooser()?.useSelectedItem(evt);
      return false;
    });
    // 1.24.4: Enter with no entry chosen (words that match nothing and do not look like a name) closes the list and is
    // the editor's again: a new line, nothing made. Obsidian's own Enter (first in the scope) would keep it and do nothing
    const keys = (this.scope as unknown as { keys?: ScopeKey[] }).keys;
    const enter = keys?.find((k) => k.key === 'Enter' && !k.modifiers);
    if (enter) {
      const own = enter.func;
      enter.func = (evt, ctx) => {
        if (!evt.isComposing && this.nothingChosen()) { this.close(); return undefined; }
        return own(evt, ctx);
      };
    }
  }

  /** Obsidian's list of entries, while it is there. */
  private chooser(): Chooser | null {
    return (this as unknown as { suggestions?: Chooser }).suggestions ?? null;
  }
  /** Whether the list has no entry chosen (1.24.4). */
  private nothingChosen(): boolean {
    const c = this.chooser();
    return !!c && c.selectedItem < 0;
  }

  /** 1.24.4: whether the first entry may be chosen as the list opens. Not when nothing matches and the words do not look
   *  like a name (`@Mike said hi`, `@sara kim`): "New person" is still there for ↓ and Enter or a click, but Enter alone
   *  makes nobody. Set by getSuggestions, used as the list is shown. */
  private chooseFirst = true;
  /** Obsidian shows the list and chooses its first entry; with `chooseFirst` off, none is chosen (as Obsidian's own [[
   *  list does for an empty query). */
  showSuggestions(items: Item[]): void {
    (EditorSuggest.prototype as unknown as { showSuggestions?: (this: unknown, v: Item[]) => void }).showSuggestions?.call(this, items);
    if (!this.chooseFirst) this.chooser()?.forceSetSelectedItem?.(-1, null);
  }
  /** The list as it opens: its first entry is chosen unless it only offers to make something of words that are no name. */
  private offer(items: Item[], q: string): Item[] {
    const first = items[0];
    this.chooseFirst = !(first && (first.kind === 'create' || first.kind === 'create-ask')) || looksLikeName(q);
    return items;
  }

  onTrigger(cursor: EditorPosition, editor: Editor, _file: TFile | null): EditorSuggestTriggerInfo | null {
    if (!this.plugin.options.mentions) return null;
    // 2.1.0: never while the `#` type menu is open in this editor (one list at a time: the menu closes the @ list too)
    const cm = (editor as unknown as { cm?: EditorView }).cm;
    if (cm && typeMenuOpen(cm.state)) return null;
    const before = editor.getLine(cursor.line).slice(0, cursor.ch);
    this.baseDay = this.dayOfNote(_file);
    const t = mentionTrigger(before, (query) => this.namesSomething(query));
    if (!t || this.dismissed(_file, cursor.line, before, t)) return null;
    return { start: { line: cursor.line, ch: t.start }, end: cursor, query: t.query };
  }

  /** 1.24.3: the list stays open while a name is being written ("@Sara Kim"), so Esc has to stay meant: the @ it was
   *  pressed on keeps its list closed while you write on ("@Sara Kim said hi"). Only that @: the same note, line and
   *  place, the text before it unchanged. Deleting back to the bare @, or another @, opens it again. */
  private escaped: { path: string; line: number; head: string } | null = null;
  private dismissed(file: TFile | null, line: number, before: string, t: { start: number; query: string }): boolean {
    const e = this.escaped;
    if (!e) return false;
    if (e.path === (file?.path ?? '') && e.line === line && e.head === before.slice(0, t.start + 1) && t.query !== '') return true;
    this.escaped = null;
    return false;
  }
  /** Esc (Obsidian's own key for every list, PopoverSuggest.onEscapeKey): remember the @, then close as before. */
  onEscapeKey(_evt?: KeyboardEvent): void {
    const ctx = this.context;
    if (ctx) this.escaped = { path: ctx.file?.path ?? '', line: ctx.start.line, head: ctx.editor.getLine(ctx.start.line).slice(0, ctx.start.ch + 1) };
    this.close();
  }

  /** The day "@tomorrow" counts from (1.9.0): a daily note's own day, else today. */
  private baseDay = new Date();
  private dayOfNote(file: TFile | null): Date {
    const day = file ? this.plugin.days.dayOf(file) : null;
    if (!day) return new Date();
    const [y, m, d] = day.split('-').map(Number);
    return new Date(y ?? 0, (m ?? 1) - 1, d ?? 1);
  }

  /** The types @ can link: your own, no journal entries; one type (and its kinds) when given. Worked out once per
   *  schema and type (1.24.0): the list asks on every key. */
  private linkableFor: { schema: Schema; by: Map<string, { types: string[]; scope: string }> } | null = null;
  private linkable(type: string | null): { types: string[]; scope: string } {
    const s = this.plugin.store.schema;
    if (this.linkableFor?.schema !== s) { this.linkableFor = { schema: s, by: new Map() }; this.schemaNo++; }
    const key = type ?? '';
    let hit = this.linkableFor.by.get(key);
    if (!hit) {
      const types = Object.keys(s.types).filter((t) => t !== 'journal' && s.types[t]?.owner === 'you' && (type === null || isA(s, t, type)));
      this.linkableFor.by.set(key, (hit = { types, scope: `${this.schemaNo}:${key}` }));
    }
    return hit;
  }
  private schemaNo = 0;

  /** Every word that names a type, once per schema (1.24.0). */
  private aliasesFor: { schema: Schema; aliases: Map<string, TypeAlias> } | null = null;
  private aliases(): Map<string, TypeAlias> {
    const s = this.plugin.store.schema;
    if (this.aliasesFor?.schema !== s) this.aliasesFor = { schema: s, aliases: typeAliases(s) };
    return this.aliasesFor.aliases;
  }

  /** Whether the words typed after @ still name something: a day, a type, or one of your objects (word by word).
   *  1.24.0: asked of the vault index (a note's names are folded once, when it is read; no walk of the vault), and what
   *  it finds is what the list then narrows. */
  private namesSomething(query: string): boolean {
    const { typeKey, q } = parseMention(query);
    if (!q.trim()) return true;
    if (dayChoices(q, this.baseDay).length) return true;
    const aliases = this.aliases();
    let type: string | null = null;
    if (typeKey !== null) {
      const alias = aliases.get(typeKey);
      if (!alias) return false;
      type = alias.type;
    } else {
      const key = q.trim().toLowerCase().replace(/\s+/g, '-');
      for (const k of aliases.keys()) if (k.startsWith(key)) return true;
    }
    const { types, scope } = this.linkable(type);
    return this.plugin.mentionSearch.any(q, types, scope);
  }

  getSuggestions(ctx: EditorSuggestContext): Item[] {
    this.chooseFirst = true;
    const store = this.plugin.store, s = store.schema;
    const aliases = this.aliases();
    const { typeKey, q } = parseMention(ctx.query);
    const index = this.plugin.index;
    // 1.24.0 (ICOR-83): from the vault index. Nothing typed: the ones changed last; else the list's order (mention-search.ts)
    const search = (type: string | null, query: string, n: number): IndexEntry[] => {
      const { types, scope } = this.linkable(type);
      if (!query.trim()) return index.ofTypes(types).sort((a, b) => b.file.stat.mtime - a.file.stat.mtime).slice(0, n);
      return this.plugin.mentionSearch.top(query.trim(), n, types, scope, prepareFuzzySearch);
    };
    const named = (e: IndexEntry, query: string) => e.names.some((n) => n.toLowerCase() === query.trim().toLowerCase());
    // "New person “X”": made at once with that name (Maren okafor → Maren Okafor), when the schema has people
    const person = aliases.get('person');
    const company = aliases.get('company');
    const contacts = (query: string): Item[] => {
      const afterPerson = this.contactBefore(ctx);
      const choices = afterPerson ? [company, person] : [person, company];
      const out: Item[] = [];
      for (const alias of choices) {
        if (alias && !alias.preset && s.types[alias.type]) out.push({ kind: 'create', alias, name: mentionName(alias.type, query) });
      }
      return out;
    };
    const fileItems = (found: IndexEntry[]): Item[] => found.map((e) => ({ kind: 'file', file: e.file, type: e.type }));
    // each type once, by its own word (project, person, key-element, book…), shown when any of its names fits
    const typeItems = (prefix: string): Item[] => {
      const p = prefix.toLowerCase();
      const byId = new Map<string, Item & { kind: 'type' }>();
      for (const [key, alias] of aliases) {
        const id = alias.type + JSON.stringify(alias.preset ?? {});
        if (byId.has(id) || (p && !key.startsWith(p)) || (!p && alias.preset)) continue;
        byId.set(id, { kind: 'type', key: alias.preset?.source_type ?? alias.type, alias });
      }
      return [...byId.values()].sort((x, y) => Number(!x.key.startsWith(p)) - Number(!y.key.startsWith(p)) || x.key.length - y.key.length || x.key.localeCompare(y.key));
    };

    // @type/… : the ones that exist, narrowed as you type; creating a new one is the last row
    if (typeKey !== null) {
      const alias = aliases.get(typeKey);
      if (!alias) {
        const near = typeItems(typeKey);
        return typeKey.length >= 2 ? [...near, { kind: 'new-type', name: typeKey, rest: q }] : near;
      }
      const found = search(alias.type, q, 10);
      const out: Item[] = fileItems(found);
      const exact = found.some((f) => named(f, q));
      if (q.trim() && !exact) out.push({ kind: 'create', alias, name: mentionName(alias.type, q) });
      // 1.18.0: no create without a name (a link needs one); "New <type>" shows once a name is typed
      return out;
    }
    // @ or @word: the types it could be, Enter or Tab completes one; linking a page you already have is [[
    // a day in words comes first ("@yesterday", "@next thursday", "@3.12."): it links that day's daily note
    const days: Item[] = dayChoices(q, this.baseDay).map((d) => ({ kind: 'day', day: d.day, hint: d.hint }));
    if (/\s|\./.test(q.trim())) {
      // words with spaces: a day, the objects they name word by word ("@nadia br" → Nadia Brooks), a type of two words
      // ("@key el"), and a new one of that name as the last row (2026-12-04)
      const manyFound = search(null, q, 8);
      const many = fileItems(manyFound);
      const twoWordTypes = typeItems(q.trim().replace(/\s+/g, '-')).filter((i) => i.kind === 'type' && i.alias.label.includes(' '));
      const had = manyFound.some((e) => named(e, q));
      const make: Item[] = had || days.length || /^[\d.\s/-]+$/.test(q) ? [] : [...contacts(q), { kind: 'create-ask', name: q.trim() }];
      return this.offer([...days, ...many, ...twoWordTypes, ...make], q);
    }
    const types = typeItems(q);
    if (!q) return types;
    // the objects you already have, of any type, by name: "@maren" finds Maren Okafor at once, no type first (2026-11-29)
    const foundNotes = search(null, q, 8);
    const found = fileItems(foundNotes);
    const word = q.trim().toLowerCase();
    const exactObject = foundNotes.some((e) => named(e, q));
    if (days.length) return [...days, ...found, ...types];
    // 1.22.4 (m4): what it names first, then a new person of that name (the likeliest wish after @: Enter on a name that
    // matches nobody makes the person at once, no dialog), then "New “X” as…" for another type. A new type is a change
    // to the structure: never offered here for a plain word (it stays in the type list, and as @word/ for a type key)
    const exact = aliases.has(word.replace(/\s+/g, '-'));
    const create: Item[] = exactObject ? [] : [...contacts(q), { kind: 'create-ask', name: q.trim() }];
    // a type's own word ("@project") still opens its type first, and is no person's name
    if (exact) return [...types, ...found, ...create.filter((i) => i.kind !== 'create')];
    return this.offer([...found, ...types, ...create], q);
  }

  renderSuggestion(item: Item, el: HTMLElement) {
    const store = this.plugin.store;
    el.addClass('ico-mention');
    const icon = el.createSpan({ cls: 'ico-mention__icon' });
    const text = el.createSpan({ cls: 'ico-mention__text' });
    const badge = el.createSpan({ cls: 'ico-mention__badge' });
    // a type and its objects wear the type's colour, as they do in the note (2026-11-29)
    const tint = (type: string | null | undefined) => {
      if (!type || !store.schema.types[type]) return;
      el.setAttribute('data-ico-type', type);
      el.setCssProps(typeVars(store, type));
      el.addClass('is-typed');
    };
    if (item.kind === 'day') {
      el.addClass('is-day');
      setIcon(icon, 'calendar');
      text.setText(dayWords(item.day).date);
      badge.setText(item.hint);
    } else if (item.kind === 'type') {
      tint(item.alias.type);
      if (store.schema.types[item.alias.type]) badgeIn(icon, store, item.alias.type, 20);
      else setIcon(icon, store.icon(item.alias.type));
      text.setText(item.alias.label.charAt(0).toUpperCase() + item.alias.label.slice(1));
      badge.setText('›');
    } else if (item.kind === 'file') {
      tint(item.type);
      if (item.type && store.schema.types[item.type]) badgeIn(icon, store, item.type, 20, item.file);
      else setIcon(icon, store.icon(item.type));
      text.setText(noteTitle(this.app, store, item.file));
      badge.setText(store.label(item.type));
    } else if (item.kind === 'create') {
      el.addClass('is-create');
      setIcon(icon, 'plus');
      // 1.22.4: "New person “Maren Okafor”", as "New “X” as…" below it
      text.setText(`New ${item.alias.label.toLowerCase()} “${item.name}”`);
    } else if (item.kind === 'new-type') {
      el.addClass('is-create');
      setIcon(icon, 'shapes');
      text.setText(`New type “${item.name.charAt(0).toUpperCase() + item.name.slice(1)}”…`);
      badge.setText('Type');
    } else if (item.kind === 'create-ask') {
      el.addClass('is-create');
      setIcon(icon, 'plus');
      text.setText(`New “${item.name}” as…`);
    } else {
      el.addClass('is-create');
      setIcon(icon, 'plus');
      text.setText(`Create a ${item.alias.label}`);
      badge.setText('Form');
    }
  }

  // Only a specific, adjacent person can prompt a relationship. A co-mention alone says nothing.
  private contactBefore(ctx: EditorSuggestContext): TFile | null {
    if (!ctx.editor || !ctx.start || !ctx.file) return null;
    const prefix = ctx.editor.getLine(ctx.start.line).slice(0, ctx.start.ch);
    return this.personBefore(prefix, ctx.file.path);
  }

  personBefore(prefix: string, sourcePath: string): TFile | null {
    const match = /(?:^|[^!])\[\[([^\]|#]+)(?:\|[^\]]*)?\]\]\s+(?:at|from|works for)\s+$/i.exec(prefix);
    if (!match?.[1]) return null;
    const file = this.app.metadataCache.getFirstLinkpathDest(match[1], sourcePath);
    return file && this.plugin.store.typeOf(file) === 'person' ? file : null;
  }

  suggestCompany(person: TFile, company: TFile): void {
    const { store } = this.plugin;
    const links = store.schema.types;
    if (links.person?.links?.companies?.to !== 'company' || !links.person.links.companies.many ||
        links.company?.links?.people?.to !== 'person' || !links.company.links.people.many) return;
    const linked = (f: TFile, field: string, dest: TFile) => {
      const value: unknown = this.app.metadataCache.getFileCache(f)?.frontmatter?.[field];
      return (Array.isArray(value) ? value : [value]).some((v: unknown) => {
        if (typeof v !== 'string') return false;
        const path = /^\[\[([^\]|#]+)/.exec(v)?.[1];
        return !!path && this.app.metadataCache.getFirstLinkpathDest(path, f.path) === dest;
      });
    };
    if (linked(person, 'companies', company) && linked(company, 'people', person)) return;
    const connect = async () => {
      const check = () => {
        if (this.app.vault.getAbstractFileByPath(person.path) !== person || this.app.vault.getAbstractFileByPath(company.path) !== company ||
            store.typeOf(person) !== 'person' || store.typeOf(company) !== 'company') throw new Error('Check both contacts and try again.');
      };
      check();
      if (!linked(person, 'companies', company)) await this.plugin.writeLink(person, 'companies', this.app.metadataCache.fileToLinktext(company, person.path, true));
      check();
      if (!linked(company, 'people', person)) await this.plugin.writeLink(company, 'people', this.app.metadataCache.fileToLinktext(person, company.path, true));
      new Notice(`Linked ${person.basename} and ${company.basename}.`);
    };
    toast(`Link ${person.basename} to ${company.basename}?`, { label: 'Link both', linkBoth: true, run: () => {
      void connect().catch(() => new Notice('Could not finish linking. Check both contact pages.'));
    } }, 15000);
  }

  /** Both editors use the same explicit type choice for an unrecognised title. */
  chooseType(name: string, chosen: (type: string) => void): void {
    new TypePicker(this.app, this.plugin.store, (type) => {
      if (type !== 'journal' && this.plugin.store.schema.types[type]) chosen(type);
    }, `Make “${name}” a…`, (title, done) => this.plugin.askNewType(title, done), ['journal']).enterSays('make it').open();
  }

  selectSuggestion(item: Item, _evt: MouseEvent | KeyboardEvent) {
    const ctx = this.context;
    if (!ctx) return;
    const { editor, start, end } = ctx;
    const person = this.contactBefore(ctx);
    // the whole query, its spaces too, becomes the link and one space; never two when a space already follows
    const insert = (name: string) => {
      const link = `[[${name}]]`;
      const spaced = editor.getRange(end, { line: end.line, ch: end.ch + 1 }) === ' ';
      editor.replaceRange(spaced ? link : `${link} `, start, end, 'input.complete');
      editor.setCursor({ line: start.line, ch: start.ch + link.length + 1 });
    };
    if (item.kind === 'type') {
      // scope to the type and keep the list open
      editor.replaceRange(`@${item.key}/`, start, end, 'input.complete');
      editor.setCursor({ line: start.line, ch: start.ch + item.key.length + 2 });
      return;
    }
    if (item.kind === 'file') {
      insert(item.file.basename);
      this.close();
      if (person && item.type === 'company') this.suggestCompany(person, item.file);
      return;
    }
    if (item.kind === 'day') { insert(item.day); this.close(); return; }
    const make = async (alias: TypeAlias, name: string) => {
      try {
        const f = await createObject(this.app, this.plugin.store, this.plugin.options.templatesFolder,
          { type: alias.type, title: name, values: { ...(alias.preset ?? {}) }, links: {} });
        insert(f.basename);
        if (person && alias.type === 'company') { this.suggestCompany(person, f); return; }
        new Notice(`${this.plugin.store.label(alias.type)} created: ${f.basename}`);
      } catch (e) { new Notice(`It could not be created: ${(e as Error).message}`); }
    };
    this.close();
    if (item.kind === 'new-type') {
      // define the type, then carry on where the @ was: @tool/ and the list of tools opens
      const pos = { ...start }, endPos = { ...end };
      this.plugin.askNewType(item.name, (id) => {
        const key = `@${id}/${item.rest}`;
        editor.replaceRange(key, pos, endPos, 'input.complete');
        editor.focus();
        editor.setCursor({ line: pos.line, ch: pos.ch + key.length });
      });
      return;
    }
    if (item.kind === 'create') { void make(item.alias, item.name); return; }
    if (item.kind === 'create-ask') {
      this.chooseType(item.name, (type) => {
        void make({ type, label: this.plugin.store.label(type) }, mentionName(type, item.name));
      });
      return;
    }
  }
}
