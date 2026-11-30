import { App, Editor, EditorPosition, EditorSuggest, EditorSuggestContext, EditorSuggestTriggerInfo, Notice, TFile, prepareFuzzySearch, setIcon } from 'obsidian';
import type ObjectsPlugin from './main';
import { createObject, TypePicker } from './create';
import { isA, mentionTrigger, parseMention, typeAliases, type TypeAlias } from './core';
import { dayChoices } from './dates';
import { typeVars } from './typed-links';
import { dayWords } from './days';

type Item =
  | { kind: 'day'; day: string; hint: string }
  | { kind: 'type'; key: string; alias: TypeAlias }
  | { kind: 'file'; file: TFile; type: string | null }
  | { kind: 'create'; alias: TypeAlias; name: string }
  | { kind: 'create-ask'; name: string }
  | { kind: 'create-empty'; alias: TypeAlias }
  | { kind: 'new-type'; name: string; rest: string };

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
      (this as unknown as { suggestions: { useSelectedItem(e: KeyboardEvent): void } }).suggestions.useSelectedItem(evt);
      return false;
    });
  }

  onTrigger(cursor: EditorPosition, editor: Editor, _file: TFile | null): EditorSuggestTriggerInfo | null {
    if (!this.plugin.options.mentions) return null;
    const before = editor.getLine(cursor.line).slice(0, cursor.ch);
    const t = mentionTrigger(before);
    if (!t) return null;
    return { start: { line: cursor.line, ch: t.start }, end: cursor, query: t.query };
  }

  getSuggestions(ctx: EditorSuggestContext): Item[] {
    const store = this.plugin.store, s = store.schema;
    const aliases = typeAliases(s);
    const { typeKey, q } = parseMention(ctx.query);
    const objects = (type: string | null) => this.app.vault.getMarkdownFiles().filter((f) => {
      const t = store.typeOf(f);
      return t && t !== 'journal' && s.types[t]?.owner === 'you' && (type === null || isA(s, t, type));
    });
    const search = (files: TFile[], query: string, n: number) => {
      if (!query) return [...files].sort((a, b) => b.stat.mtime - a.stat.mtime).slice(0, n);
      const match = prepareFuzzySearch(query);
      return files.map((f) => ({ f, r: match(f.basename) })).filter((x) => x.r)
        .sort((a, b) => (b.r?.score ?? 0) - (a.r?.score ?? 0)).slice(0, n).map((x) => x.f);
    };
    const fileItems = (files: TFile[]): Item[] => files.map((file) => ({ kind: 'file', file, type: store.typeOf(file) }));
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
      const found = search(objects(alias.type), q, 10);
      const out: Item[] = fileItems(found);
      const exact = found.some((f) => f.basename.toLowerCase() === q.trim().toLowerCase());
      if (q.trim() && !exact) out.push({ kind: 'create', alias, name: q.trim() });
      if (!q.trim()) out.push({ kind: 'create-empty', alias });
      return out;
    }
    // @ or @word: the types it could be, Enter or Tab completes one; linking a page you already have is [[
    // a day in words comes first ("@yesterday", "@next thursday", "@3.12."): it links that day's daily note
    const days: Item[] = dayChoices(q).map((d) => ({ kind: 'day', day: d.day, hint: d.hint }));
    if (/\s|\./.test(q.trim())) return days;
    const types = typeItems(q);
    if (!q) return types;
    // the objects you already have, of any type, by name: "@maren" finds Maren Okafor at once, no type first (2026-11-29)
    const found = fileItems(search(objects(null), q, 8));
    const word = q.trim().toLowerCase();
    const exactObject = found.some((i) => i.kind === 'file' && i.file.basename.toLowerCase() === word);
    if (days.length) return [...days, ...found, ...types];
    // a word that is no type yet can become one (@tool → a new type "Tool"), or a note of a type you have
    const exact = aliases.has(word.replace(/\s+/g, '-'));
    const newType: Item[] = !exact && !found.length && q.trim().length >= 3 && !/\s/.test(q.trim()) ? [{ kind: 'new-type', name: q.trim(), rest: '' }] : [];
    const create: Item[] = exactObject ? [] : [{ kind: 'create-ask', name: q }];
    // a type's own word ("@project") still opens its type first
    if (exact) return [...types, ...found, ...create];
    return [...found, ...types, ...newType, ...create];
  }

  renderSuggestion(item: Item, el: HTMLElement) {
    const store = this.plugin.store;
    el.addClass('ico-mention');
    const icon = el.createSpan({ cls: 'ico-mention__icon' });
    const text = el.createSpan({ cls: 'ico-mention__text' });
    const badge = el.createSpan({ cls: 'ico-mention__badge' });
    // a type and its objects wear the type's colour, as they do in the note (Tom, 2026-11-29)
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
      setIcon(icon, store.icon(item.alias.type));
      text.setText(item.alias.label.charAt(0).toUpperCase() + item.alias.label.slice(1));
      badge.setText('›');
    } else if (item.kind === 'file') {
      tint(item.type);
      setIcon(icon, store.icon(item.type));
      text.setText(item.file.basename);
      badge.setText(store.label(item.type));
    } else if (item.kind === 'create') {
      el.addClass('is-create');
      setIcon(icon, 'plus');
      text.setText(`Create “${item.name}”`);
      badge.setText(item.alias.label);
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

  selectSuggestion(item: Item, _evt: MouseEvent | KeyboardEvent) {
    const ctx = this.context;
    if (!ctx) return;
    const { editor, start, end } = ctx;
    const insert = (name: string) => {
      editor.replaceRange(`[[${name}]] `, start, end);
      editor.setCursor({ line: start.line, ch: start.ch + name.length + 5 });
    };
    if (item.kind === 'type') {
      // scope to the type and keep the list open
      editor.replaceRange(`@${item.key}/`, start, end);
      editor.setCursor({ line: start.line, ch: start.ch + item.key.length + 2 });
      return;
    }
    if (item.kind === 'file') { insert(item.file.basename); this.close(); return; }
    if (item.kind === 'day') { insert(item.day); this.close(); return; }
    const make = async (alias: TypeAlias, name: string) => {
      try {
        const f = await createObject(this.app, this.plugin.store, this.plugin.options.templatesFolder,
          { type: alias.type, title: name, values: { ...(alias.preset ?? {}) }, links: {} });
        insert(f.basename);
        new Notice(`${this.plugin.store.label(alias.type)} created: ${f.basename}`);
      } catch (e) { new Notice(`It could not be created: ${(e as Error).message}`); }
    };
    this.close();
    if (item.kind === 'new-type') {
      // define the type, then carry on where the @ was: @tool/ and the list of tools opens
      const pos = { ...start }, endPos = { ...end };
      this.plugin.askNewType(item.name, (id) => {
        const key = `@${id}/${item.rest}`;
        editor.replaceRange(key, pos, endPos);
        editor.focus();
        editor.setCursor({ line: pos.line, ch: pos.ch + key.length });
      });
      return;
    }
    if (item.kind === 'create') { void make(item.alias, item.name); return; }
    if (item.kind === 'create-ask') {
      new TypePicker(this.app, this.plugin.store, (type) => {
        const spec = this.plugin.store.schema.types[type];
        if (type === 'journal' || !spec) return;
        void make({ type, label: spec.label }, item.name);
      }, `Make “${item.name}” a…`, (name, done) => this.plugin.askNewType(name, done)).open();
      return;
    }
    // no name yet: the form, then the link where the @ was
    const pos = { ...start }, endPos = { ...end };
    this.plugin.newObject(item.alias.type, '', null, async (f) => {
      editor.replaceRange(`[[${f.basename}]] `, pos, endPos);
    });
  }
}
