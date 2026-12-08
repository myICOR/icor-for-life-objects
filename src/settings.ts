/* Objects' settings tab, on the ICOR kit's settings page (kit 1.1.0): the first plugin that draws it, so the others
 * can follow one working example. Page order: the header, "Start here" (your types), the groups in the order a member
 * meets them (Writing, Look, Properties, Files), and the folded Advanced last (the schema, the folders, the skill
 * copies). Every word a member reads is in COPY, so the tests can hold it to the INKLINER rules: a subline of one line
 * (at most 70 characters), an "i" of at most 240, and no jargon outside Advanced. */
import { App, FuzzySuggestModal, Menu, Notice, Platform, PluginSettingTab, Setting, setIcon, setTooltip, Scope, ItemView, Modal } from 'obsidian';
import type ObjectsPlugin from './main';
import type { ObjectsOptions } from './main';
import { SHIPPED } from './vaultschema';
import { objectCount, removeType } from './newtype';
import { creatableTypes, isAddedType, noun, parentChoices } from './core';
import { advanced, contextSettingRow, folderPicker, group, header, openSettings, searchableSettings, setRow, settingsPage, toggleRow, useObsidian, type KitObsidian, type RowOptions, type SearchRow } from './icor-kit';

export const PLUGIN_ID = 'icor-for-life-objects';
export const INTERFACE_ID = 'icor-for-life-interface';

/** Every word of the page. `adv` marks a row inside Advanced, where paths and technical words may stand. */
type Copy = RowOptions & { adv?: boolean };
export const COPY = {
  head: { title: 'Objects', lede: 'Your notes as connected objects.' },
  types: {
    name: 'Your types',
    sub: 'Add a kind of object of your own, like a tool or a recipe.',
    info: 'A new type gets a template, a folder and a table, and your AI learns it from there. Edit a type to change its name, icon, colour, folder and properties.',
  },
  mentions: {
    name: '@ to link and create',
    sub: 'Type @ to find an object or make a new one.',
    info: 'While you write, @ finds an object or makes one on the spot: @person/Maren Okafor, @project/…. A word that is no type yet, like @tool, offers to add it as a new type.',
  },
  inline: {
    name: 'Inline objects',
    sub: 'On a daily note, type #type at the end of a line to make it one.',
    info: 'The line stays your words and becomes the object\'s title; the lines under it become its text, right where you write. Right-click words for Make this an object…. Off: every object stays a plain embed or link.',
  },
  markLines: { name: 'Link a line to what it became', sub: 'The line keeps its words and links to the new note.' },
  hideDaily: {
    name: 'Hide properties in daily notes',
    sub: 'A daily note stays a blank page.',
    info: 'When a line becomes an object, the daily note records it in its properties, out of sight. Obsidian\'s Show file properties still shows them.',
  },
  mentionsBlock: {
    name: 'Linked mentions under a note',
    sub: 'Titles and sentences, grouped. Off: Obsidian\'s own come back.',
    info: 'Under a note, what links to it: the notes that name it in their words, each with its sentence, and the ones that link it in a property, by the property\'s name. On a daily note, what the page made folds into one line.',
  },
  typedLinks: { name: 'Colour links by type', sub: 'A link shows in its type\'s colour, with its icon.' },
  baseLook: {
    name: 'Type icons in Bases',
    sub: 'Each table view shows its type\'s icon and colour.',
    info: 'Bases are Obsidian\'s tables of your notes. Goals get a target, people a person; the types you add get theirs too.',
  },
  typeProperty: {
    name: 'Show the type property',
    sub: 'Also show the type itself in a note\'s properties.',
    info: 'An object\'s type shows as a badge above its title; click it to change the type the safe way. Turn this on to see the type in the properties too.',
  },
  previewCards: {
    name: 'Typed preview cards',
    sub: 'Hovering a link to an object shows its card, not the whole note.',
    info: 'The card shows the type, the first words and when it last changed. Its Full preview button, or ⌘ / Ctrl while you hover, shows the whole note as before. Notes without a type keep the usual preview.',
  },
  moreLook: { name: 'More of the look', sub: 'The file tree, the colours and where properties show.' },
  optionPickers: {
    name: 'Pick from the options',
    sub: 'Click a property to choose from its options or notes.',
    info: 'Type to find one, add an option or make a note on the spot. A value that is not in the list stays, marked. Alt-click a property, or press Escape in the list, to type freely.',
  },
  fillPeople: {
    name: 'People from what you write',
    sub: 'A person you link in a note\'s words joins its People.',
    info: 'Mention someone with @ or a link in a journal entry, a meeting or any note with People, and they are added there. It only adds: a person you take out stays out, and ⌘Z takes an addition back.',
  },
  keepTopClear: {
    name: 'Keep files where they belong',
    sub: 'Files that land in the top folder move to their place.',
    info: 'Pictures, videos, sound and documents go to their folders in Files; everything else to the inbox. A video or document pasted among your images moves too. Links follow.',
  },
  schema: { name: 'Schema', sub: 'The file that describes every type of note.', adv: true },
  templates: { name: 'Templates folder', sub: 'One template per type.', adv: true },
  daily: { name: 'Daily notes folder', sub: 'Empty: Obsidian\'s Daily notes setting decides.', adv: true },
  skills: { name: 'Skills folder', sub: 'The skills your AI tools use in this vault.', adv: true },
  skillCopies: { name: 'Keep skill copies for AI tools', sub: 'Copies the skills to .agents/skills and .claude/skills.', adv: true },
} satisfies Record<string, Copy | { title: string; lede: string }>;

const LINKS = [
  { label: 'How it works', href: 'https://myicor.com/obsidian' },
  { label: 'What\'s new', href: 'https://github.com/myICOR/icor-for-life-objects/releases' },
];

/** The toggles, by the option they keep: the page's rows and Obsidian's settings search write them the same way. */
export const TOGGLES = {
  inlineObjects: COPY.inline,
  mentions: COPY.mentions,
  markLines: COPY.markLines,
  hideDailyProperties: COPY.hideDaily,
  mentionsBlock: COPY.mentionsBlock,
  typedLinks: COPY.typedLinks,
  baseViewLook: COPY.baseLook,
  showTypeProperty: COPY.typeProperty,
  typedPreviewCards: COPY.previewCards,
  optionPickers: COPY.optionPickers,
  fillPeople: COPY.fillPeople,
  keepTopClear: COPY.keepTopClear,
  keepSkillCopies: COPY.skillCopies,
} as const;
export type ToggleKey = keyof typeof TOGGLES;

/** Every setting as Obsidian 1.13+'s settings search lists it (kit 1.1.4, searchableSettings): the same names and
 *  sublines as the page, the toggles with their control. The paths stay on the page (Advanced). */
export function searchRows(interfaceInstalled: boolean): SearchRow[] {
  const toggle = (key: ToggleKey): SearchRow => ({ ...TOGGLES[key], control: { type: 'toggle', key } });
  return [
    COPY.types,
    toggle('inlineObjects'), toggle('mentions'), toggle('markLines'), toggle('hideDailyProperties'),
    toggle('mentionsBlock'), toggle('typedLinks'), toggle('baseViewLook'), toggle('showTypeProperty'), toggle('typedPreviewCards'),
    { ...COPY.moreLook, visible: interfaceInstalled },
    toggle('optionPickers'), toggle('fillPeople'), toggle('keepTopClear'),
    COPY.schema, COPY.templates, COPY.daily, COPY.skills, toggle('keepSkillCopies'),
  ];
}

/** Obsidian's FuzzySuggestModal is abstract in its types; the kit sets the three methods it needs on the instance. */
useObsidian({ Setting, setIcon, setTooltip, Menu, Platform, ItemView, Modal, Scope: Scope as unknown as KitObsidian['Scope'], FuzzySuggestModal: FuzzySuggestModal as unknown as KitObsidian['FuzzySuggestModal'] });

export class ObjectsSettings extends PluginSettingTab {
  constructor(app: App, private plugin: ObjectsPlugin, private defaults: ObjectsOptions) { super(app, plugin); }

  private installed(id: string): boolean {
    const plugins = (this.app as App & { plugins?: { manifests?: Record<string, unknown> } }).plugins;
    return !!plugins?.manifests?.[id];
  }

  /** Obsidian 1.13 and newer: the page, and every setting for the settings search (kit 1.1.4). */
  override getSettingDefinitions(): ReturnType<PluginSettingTab['getSettingDefinitions']> {
    return searchableSettings(this, { name: COPY.head.title, draw: (el: HTMLElement) => this.drawPage(el), rows: searchRows(this.installed(INTERFACE_ID)) }) as ReturnType<PluginSettingTab['getSettingDefinitions']>;
  }

  override getControlValue(key: string): unknown {
    return (this.plugin.options as unknown as Record<string, unknown>)[key];
  }

  override async setControlValue(key: string, value: unknown): Promise<void> {
    if (key in TOGGLES) await this.setToggle(key as ToggleKey, value === true);
  }

  /** A toggle, from the page or a search result: the option, what it changes at once, saved. */
  async setToggle(key: ToggleKey, v: boolean): Promise<void> {
    const p = this.plugin, o = p.options;
    if (key === 'hideDailyProperties') { await p.setHideDailyProperties(v); return; }
    o[key] = v;
    if (key === 'inlineObjects') p.setInline(v);
    if (key === 'mentionsBlock') { p.mentionsBlock?.set(v); p.refreshConnections(); }
    if (key === 'typedLinks' || key === 'showTypeProperty') p.applyLook();
    if (key === 'baseViewLook') { p.baseLook?.refresh(); if (v) p.baseCells?.scan(); else p.baseCells?.stop(); }
    await p.save();
    if (key === 'optionPickers') { p.optionPickers?.scan(); p.propertyMarks?.markAll(); p.baseCells?.scan(); }
  }

  /** The page again (a type added, changed or removed), in place: Obsidian's rows for the search stay. */
  redraw() {
    Array.from(this.containerEl.children).find((c) => c.classList.contains('ik-set'))?.remove();
    this.drawPage(this.containerEl);
  }

  /** Obsidian before 1.13: the page alone. */
  override display() {
    this.containerEl.empty();
    this.drawPage(this.containerEl);
  }

  /** The page, into the tab (never emptying it: on Obsidian 1.13+ its own rows for the search are there too). */
  drawPage(containerEl: HTMLElement) {
    const page = settingsPage(containerEl, PLUGIN_ID);
    const p = this.plugin, o = p.options, schema = p.store.schema;
    const save = () => p.save();
    const flip = (key: ToggleKey, into: HTMLElement) => toggleRow<Setting>(into, { ...TOGGLES[key], value: o[key], onChange: async (v) => { await this.setToggle(key, v); } });

    header(page, { ...COPY.head, icon: 'shapes', place: 'var(--ik-place-control, var(--color-green))', version: p.manifest.version, links: LINKS });

    // Start here: your types, the one thing a member may come here to do
    const start = group(page, { name: 'Start here' });
    const types = setRow<Setting>(start.body, { ...COPY.types, name: `${COPY.types.name} · ${creatableTypes(schema).length}` });
    types.addButton((b) => { b.setButtonText('Edit a type'); b.buttonEl.addClass('ik-btn', 'ik-btn--ghost'); b.onClick(() => p.editType('')); });
    types.addButton((b) => { b.setButtonText('New type'); b.buttonEl.addClass('ik-btn'); b.onClick(() => p.askNewType('', () => this.redraw())); });
    for (const [id, spec] of Object.entries(schema.types).filter(([id]) => isAddedType(schema, id, SHIPPED))) {
      const n = objectCount(p, id);
      const folder = (spec.folder ?? '').split('/').filter(Boolean).pop() ?? '';
      const sub = `${n} ${n === 1 ? 'object' : 'objects'}${folder ? ` in ${folder}` : ''}${spec.extends ? ` · a kind of ${p.store.label(spec.extends).toLowerCase()}` : ''}`;
      setRow<Setting>(start.body, { name: spec.label, sub, cls: 'ico-type-row' })
        .addDropdown((d) => {
          d.addOption('', 'Its own type');
          for (const t of parentChoices(schema, id)) d.addOption(t, `A kind of ${noun(t, p.store.label(t))}`);
          d.setValue(spec.extends ?? '').onChange(async (v) => {
            try { await p.setKind(id, v || null); new Notice(v ? `${spec.label} is now a kind of ${p.store.label(v).toLowerCase()}` : `${spec.label} is its own type again`); this.redraw(); }
            catch (e) { new Notice((e as Error).message); }
          });
        })
        .addExtraButton((b) => b.setIcon('pencil').setTooltip('Edit the type').onClick(() => p.editType(id)))
        .addExtraButton((b) => b.setIcon('table').setTooltip('Show the table').onClick(() => { void p.openBase(id); }))
        .addExtraButton((b) => b.setIcon('trash-2').setTooltip(n ? 'Delete or retype its objects first' : 'Remove this type').setDisabled(n > 0).onClick(() => {
          void removeType(p, id).then(() => { new Notice(`Type removed: ${spec.label}`); this.redraw(); }, (e: Error) => new Notice(e.message));
        }));
    }

    const writing = group(page, { name: 'Writing' });
    flip('inlineObjects', writing.body);
    flip('mentions', writing.body);
    flip('markLines', writing.body);
    flip('hideDailyProperties', writing.body);

    const look = group(page, { name: 'Look' });
    flip('mentionsBlock', look.body);
    flip('typedLinks', look.body);
    flip('baseViewLook', look.body);
    flip('showTypeProperty', look.body);
    flip('typedPreviewCards', look.body);
    if (this.installed(INTERFACE_ID)) {
      setRow<Setting>(look.body, COPY.moreLook).addButton((b) => {
        b.setButtonText('Open Interface settings');
        b.buttonEl.addClass('ik-btn', 'ik-btn--ghost', 'ik-btn--sm');
        b.onClick(() => { void openSettings(this.app, INTERFACE_ID); });
      });
    }

    // the right sidebar's Context (1.14.0): one shared value for every ICOR plugin, per device
    const side = group(page, { name: 'Sidebar' });
    contextSettingRow(side.body, this.app, (c, o) => toggleRow(c, o));

    const props = group(page, { name: 'Properties' });
    flip('optionPickers', props.body);
    flip('fillPeople', props.body);

    const files = group(page, { name: 'Files' });
    flip('keepTopClear', files.body);

    // Advanced, folded and last: the schema, the folders and the copies for AI tools
    const adv = advanced(page, { pluginId: PLUGIN_ID, sub: 'The schema, folders and copies for AI tools' });
    const where = group(adv.body, { name: 'Structure', lede: `Read from ${p.store.from}.` });
    setRow<Setting>(where.body, COPY.schema).addText((t) => t.setPlaceholder(this.defaults.schemaPath).setValue(o.schemaPath).onChange(async (v) => {
      o.schemaPath = v.trim() || this.defaults.schemaPath; await save(); await p.store.load();
    }));
    const folder = (row: Copy, key: 'templatesFolder' | 'skillsFolder' | 'dailyFolder', emptyText?: string) =>
      folderPicker(setRow<Setting>(where.body, row), {
        app: this.app, value: o[key], defaultValue: this.defaults[key], ...(emptyText ? { emptyText } : {}),
        // the templates folder says which notes are forms, not objects: the vault index is read again (1.24.0)
        onChange: async (v) => { o[key] = v || this.defaults[key]; await save(); if (key === 'templatesFolder') p.indexAgain(); },
      });
    folder(COPY.templates, 'templatesFolder');
    folder(COPY.daily, 'dailyFolder', `Follows Daily notes: ${p.dailyFolder}`);
    folder(COPY.skills, 'skillsFolder');
    const ai = group(adv.body, { name: 'AI tools' });
    flip('keepSkillCopies', ai.body);
  }
}
