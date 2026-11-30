import { App, Editor, MarkdownView, Notice, Platform, Plugin, PluginSettingTab, Setting, TFile, normalizePath, FuzzySuggestModal, type FuzzyMatch } from 'obsidian';
import { SchemaStore } from './vaultschema';
import { ConnectionsView, VIEW_TYPE } from './connections';
import { DeleteObjectModal, NewObjectModal, NotePicker, TypePicker, createObject } from './create';
import { syncSkills } from './skills';
import { MentionSuggest } from './mention';
import { NewTypeModal, objectCount, objectsBaseFile, removeType } from './newtype';
import { TopFolderGuard } from './tidy';
import { BaseViewLook } from './baselook';
import { BaseCells } from './basecells';
import { PropertyMarks, TypeBadges, TypeGuard, showTypeMenu } from './typebadge';
import { OptionPickers } from './pickers';
import { EditTypeModal } from './edittype';
import { ChangeTypeModal } from './retype';
import { typedLinkEditor, typedLinkIcons, typedLinkPostProcessor } from './typed-links';
import { Days } from './days';
import { pickRow } from './pickrow';
import { CHANGE_TYPE_TITLE, OBJECTS_BASE, aNoun, addLink, dailyFolderFor, fieldLabel, nounPlural, skillsFolderFor, lookClasses, creatableTypes, lineTitle, noun, parentChoices, pluralLabel, withParent } from './core';

export interface ObjectsOptions {
  schemaPath: string;
  templatesFolder: string;
  skillsFolder: string;
  dailyFolder: string;
  keepSkillCopies: boolean;
  markLines: boolean;
  mentions: boolean;
  typedLinks: boolean;
  /** a file that lands in the vault's top folder goes to its place (Assets or the Inbox) */
  keepTopClear: boolean;
  /** bases show each view with its type's icon and colour */
  baseViewLook: boolean;
  /** the raw `type` row in Properties, hidden by default: the badge above the title stands in for it */
  showTypeProperty: boolean;
  /** a property with a list of options, or links to a type, opens a picker in Properties */
  optionPickers: boolean;
}
const DEFAULTS: ObjectsOptions = {
  schemaPath: '_System/schema.json',
  templatesFolder: '_System/Templates',
  skillsFolder: '09 AI/Skills',
  dailyFolder: '00 Daily Notes',
  keepSkillCopies: true,
  markLines: true,
  mentions: true,
  typedLinks: true,
  keepTopClear: true,
  baseViewLook: true,
  showTypeProperty: false,
  optionPickers: true,
};

export default class ObjectsPlugin extends Plugin {
  options: ObjectsOptions = { ...DEFAULTS };
  baseLook: BaseViewLook | null = null;
  typeBadges: TypeBadges | null = null;
  typeGuard: TypeGuard | null = null;
  propertyMarks: PropertyMarks | null = null;
  baseCells: BaseCells | null = null;
  optionPickers: OptionPickers | null = null;
  store!: SchemaStore;
  days!: Days;

  override async onload() {
    this.options = { ...DEFAULTS, ...((await this.loadData()) as Partial<ObjectsOptions> | null) };
    this.store = new SchemaStore(this.app, () => this.options.schemaPath, () => this.options.templatesFolder);
    this.registerView(VIEW_TYPE, (leaf) => new ConnectionsView(leaf, this));
    // the Look, _System in the file tree and where properties show live in ICOR Interface (0.9.0);
    // their old values stay in this plugin's data, where Interface reads them once
    this.applyLook();
    this.register(() => document.body.removeClass('ico-typed-on', 'ico-hide-type'));

    this.addRibbonIcon('shapes', 'New object', () => this.newObject());
    this.addCommand({ id: 'new-object', name: 'New object', callback: () => this.newObject() });
    this.addCommand({ id: 'show-connections', name: 'Show connections', callback: () => { void this.showConnections(); } });
    this.addCommand({
      id: 'add-link', name: 'Add a link to this note',
      checkCallback: (checking) => {
        const f = this.app.workspace.getActiveFile();
        const t = f ? this.store.typeOf(f) : null;
        const ok = !!(f && t && Object.keys(this.store.schema.types[t]?.links ?? {}).length);
        if (ok && !checking && f) this.addTypedLink(f);
        return ok;
      },
    });
    this.addCommand({
      id: 'line-to-object', name: 'Make this line an object',
      editorCallback: (editor: Editor, view) => { if (view.file) this.lineToObject(view.file, editor.getCursor().line, editor.getLine(editor.getCursor().line)); },
    });
    // one command per type, so writing a line and typing /project, /person, /journal… turns it into that object
    // (Obsidian's slash commands list commands by name); on an empty line it simply starts a new one
    for (const type of creatableTypes(this.store.schema)) this.addLineCommand(type);
    this.addCommand({ id: 'show-objects', name: 'Show all objects (a table per type)', icon: 'table', callback: () => {
      new TypePicker(this.app, this.store, (t) => { void this.openBase(t); }, 'Show all of which type?').open();
    } });
    this.addCommand({
      id: 'delete-object', name: 'Delete this object',
      checkCallback: (checking) => {
        const f = this.app.workspace.getActiveFile();
        const t = f ? this.store.typeOf(f) : null;
        if (!f || !t) return false;
        if (!checking) this.deleteObject(f);
        return true;
      },
    });
    // change a note's type (or make a plain note an object): the palette, the note's menu, the Connections panel
    this.addCommand({
      id: 'change-type', name: CHANGE_TYPE_TITLE, icon: 'shapes',
      checkCallback: (checking) => {
        const f = this.app.workspace.getActiveFile();
        if (!f || f.extension !== 'md' || this.store.typeOf(f) === 'journal') return false;
        if (!checking) this.retype(f);
        return true;
      },
    });
    this.registerEvent(this.app.workspace.on('file-menu', (menu, file) => {
      if (!(file instanceof TFile) || file.extension !== 'md' || this.store.typeOf(file) === 'journal') return;
      if (file.path.startsWith('_System/') || file.path.startsWith(normalizePath(this.options.templatesFolder) + '/')) return;
      menu.addItem((i) => i.setTitle(this.store.typeOf(file) ? CHANGE_TYPE_TITLE : 'Make it an object…').setIcon('shapes').onClick(() => this.retype(file)));
    }));
    this.addCommand({ id: 'new-type', name: 'New object type', icon: 'shapes', callback: () => this.askNewType('', () => {}) });
    // edit a type itself (its name, icon, colour, folder, properties): the open object's, or one you pick
    this.addCommand({ id: 'edit-type', name: 'Edit object type…', icon: 'pencil', callback: () => this.editType() });
    this.registerEvent(this.app.workspace.on('editor-menu', (menu, editor, view) => {
      const file = view.file;
      const line = editor.getCursor().line, text = editor.getLine(line);
      if (!file || !text.trim()) return;
      menu.addItem((i) => i.setTitle('Make this line an object').setIcon('sparkles').onClick(() => this.lineToObject(file, line, text)));
    }));
    this.registerEditorSuggest(new MentionSuggest(this.app, this));
    // typed links: the colour and icon of what a link points to
    this.days = new Days(this);
    this.registerMarkdownPostProcessor(typedLinkPostProcessor(this.app, this.store, this.days));
    this.registerEditorExtension(typedLinkEditor(this.app, this.store, this.days));
    this.addSettingTab(new ObjectsSettings(this.app, this));

    // the schema changed (a type added here, by your AI or by hand): colours, icons and commands follow
    this.registerEvent(this.app.vault.on('modify', (f) => {
      if (f.path !== normalizePath(this.options.schemaPath)) return;
      void this.store.load().then(() => { this.refreshTypedLinks(); this.baseLook?.refresh(); for (const t of creatableTypes(this.store.schema)) this.addLineCommand(t); });
    }));
    this.app.workspace.onLayoutReady(() => { void this.ready(); });
  }

  private lineCommands = new Set<string>();
  /** "Turn this line into a tool": one command per type, also for types added while the plugin runs. */
  addLineCommand(type: string) {
    const spec = this.store.schema.types[type];
    if (!spec || this.lineCommands.has(type)) return;
    this.lineCommands.add(type);
    const what = noun(type, spec.label);
    this.addCommand({
      id: `line-to-${type}`, name: `Turn this line into ${/^[aeiou]/i.test(what) ? 'an' : 'a'} ${what}`,
      icon: spec.icon ?? 'shapes',
      editorCallback: (editor: Editor, view) => {
        const line = editor.getCursor().line, text = editor.getLine(line);
        if (view.file && text.trim()) this.lineToObject(view.file, line, text, type);
        else this.newObject(type);
      },
    });
  }

  /** A removed type takes its line command along. */
  removeLineCommand(type: string) {
    if (!this.lineCommands.delete(type)) return;
    (this as unknown as { removeCommand?: (id: string) => void }).removeCommand?.(`line-to-${type}`);
  }

  private async ready() {
    await this.store.load();
    // the daily folder was renamed with the ICOR stages (00 Daily Scratchpad → 00 Daily Notes): a saved old default follows
    const daily = dailyFolderFor(this.options.dailyFolder, (p) => !!this.app.vault.getAbstractFileByPath(p));
    if (daily !== this.options.dailyFolder) { this.options.dailyFolder = daily; await this.save(); }
    // the skills moved into the AI's folder (_System/Skills → 09 AI/Skills): a saved old default follows
    const skills = skillsFolderFor(this.options.skillsFolder, (p) => !!this.app.vault.getAbstractFileByPath(p));
    if (skills !== this.options.skillsFolder) { this.options.skillsFolder = skills; await this.save(); }
    this.refreshTypedLinks();
    // a vault opened for the first time lays out its panels before its plugins are trusted: the Connections panel it
    // restored is then an empty stand-in, and Obsidian does not fill it once the plugin runs. Fill it here.
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
      if (!(leaf.view instanceof ConnectionsView)) await leaf.setViewState({ type: VIEW_TYPE, active: false });
    }
    // the vault's schema may hold types the built-in one does not (types someone added)
    for (const type of creatableTypes(this.store.schema)) this.addLineCommand(type);
    if (this.options.keepSkillCopies && Platform.isDesktopApp) {
      try { await syncSkills(this.app, this.options.skillsFolder); } catch (e) { console.error('ICOR Objects: skill copies', e); }
    }
    new TopFolderGuard(this).start();
    this.baseLook = new BaseViewLook(this);
    this.baseLook.start();
    this.typeGuard = new TypeGuard(this);
    this.typeGuard.start();
    this.typeBadges = new TypeBadges(this);
    this.typeBadges.start();
    this.days.watchBacklinks();
    // before the marks: they attach the pickers to each note's properties as they draw
    this.optionPickers = new OptionPickers(this);
    this.optionPickers.start();
    this.propertyMarks = new PropertyMarks(this);
    this.propertyMarks.start();
    this.baseCells = new BaseCells(this);
    this.baseCells.start();
  }

  async save() { await this.saveData(this.options); }

  /** Typed links: the colour and icon of what a link points to. */
  applyLook() {
    for (const [cls, on] of Object.entries(lookClasses(this.options))) document.body.toggleClass(cls, on);
  }

  /** The per-type icons as CSS variables on <body>, set again when the schema is (re)read. */
  private iconVars = new Set<string>();
  refreshTypedLinks() {
    const props = typedLinkIcons(this.store);
    document.body.setCssProps(props);
    if (!this.iconVars.size) this.register(() => { for (const k of this.iconVars) document.body.style.removeProperty(k); });
    for (const k of Object.keys(props)) this.iconVars.add(k);
  }

  async showConnections() {
    const have = this.app.workspace.getLeavesOfType(VIEW_TYPE)[0];
    const leaf = have ?? this.app.workspace.getRightLeaf(false);
    if (!leaf) return;
    if (!have || !(have.view instanceof ConnectionsView)) await leaf.setViewState({ type: VIEW_TYPE, active: false });
    await this.app.workspace.revealLeaf(leaf);
  }

  /** New type, from anywhere a type is chosen: the form, then on with the type it made. */
  readonly askNewType = (name: string, done: (type: string) => void) => new NewTypeModal(this, name, done).open();

  /** The menu of a type badge or a base view. */
  typeMenu(ev: MouseEvent, file: TFile | null, type: string | null) { showTypeMenu(this, ev, file, type); }

  /** Edit a type: the open object's, or one picked from the list. */
  editType(type?: string) {
    const open = this.app.workspace.getActiveFile();
    const t = type ?? (open ? this.store.typeOf(open) : null);
    const editable = creatableTypes(this.store.schema).filter((x) => x !== 'journal');
    if (t && editable.includes(t)) { new EditTypeModal(this, t).open(); return; }
    new TypePicker(this.app, this.store, (to) => new EditTypeModal(this, to).open(), 'Edit which type?', this.askNewType, ['journal']).open();
  }

  /** Pick the type a note should be, see what changes, change it. */
  retype(file: TFile) {
    const from = this.store.typeOf(file);
    new TypePicker(this.app, this.store, (to) => new ChangeTypeModal(this.app, this, file, to, () => { this.refreshTypedLinks(); }).open(),
      from ? `Change “${file.basename}” to…` : `Make “${file.basename}” a…`, this.askNewType, ['journal', ...(from ? [from] : [])]).open();
  }

  /** Makes a type you added a kind of another (or no longer), in _System/schema.json: it gains the parent's fields and
   *  links it lacks; taking the kind away removes only the kind, never a field. */
  async setKind(type: string, parent: string | null) {
    const f = this.app.vault.getAbstractFileByPath(normalizePath(this.options.schemaPath));
    if (!(f instanceof TFile)) throw new Error('no _System/schema.json');
    await this.app.vault.process(f, (text) => {
      const s = JSON.parse(text) as { types: Record<string, unknown> };
      const spec = this.store.schema.types[type];
      if (!spec) throw new Error(`there is no type ${type}`);
      s.types[type] = withParent(this.store.schema, spec, parent);
      return JSON.stringify(s, null, 2) + '\n';
    });
    await this.store.load();
  }

  /** The table of one type: the base in its folder (Projects.base, People.base, Tools.base…), else Objects.base. */
  async openBase(type: string | null) {
    const spec = type ? this.store.schema.types[type] : undefined;
    const own = spec?.folder && type ? this.app.vault.getAbstractFileByPath(normalizePath(`${spec.folder}/${pluralLabel(type, spec)}.base`)) : null;
    const f = own instanceof TFile ? own : objectsBaseFile(this.app);
    if (!f) { new Notice(`No table for ${spec?.label ?? 'objects'} yet: ${OBJECTS_BASE} is missing.`); return; }
    await this.app.workspace.getLeaf(false).openFile(f);
  }

  /** Deletes an object after saying what links to it. */
  deleteObject(f: TFile) {
    const links = this.app.metadataCache.resolvedLinks;
    const n = Object.keys(links).filter((src) => src !== f.path && links[src]?.[f.path]).length;
    new DeleteObjectModal(this.app, f, this.store.label(this.store.typeOf(f)), n, () => {
      void this.app.fileManager.trashFile(f).then(() => new Notice(`Deleted: ${f.basename}`));
    }).open();
  }

  /** `links`: what the new object is linked to already (a habit started from its Goal has that Goal). */
  newObject(type?: string, title = '', original: string | null = null, after?: (f: TFile) => Promise<void>, links: Record<string, string[]> = {}) {
    const go = (t: string) => new NewObjectModal(this.app, this.store, t, title, original, async (d) => {
      const f = await createObject(this.app, this.store, this.options.templatesFolder, d);
      if (after) await after(f);
      // from a line you keep writing where you are; otherwise the new note opens
      if (!after) await this.app.workspace.getLeaf(false).openFile(f);
      new Notice(`${this.store.label(d.type)} created: ${f.basename}`);
    }, (type, name) => createObject(this.app, this.store, this.options.templatesFolder, { type, title: name, values: {}, links: {} }), links).open();
    if (type) go(type); else new TypePicker(this.app, this.store, go, undefined, this.askNewType).open();
  }

  /** A line of writing becomes an object. The line keeps its words and gains a link to what it became; a daily
   *  note also records it in `processed_into`. */
  lineToObject(file: TFile, line: number, text: string, preset?: string) {
    const words = text.replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, '').trim();
    const title = lineTitle(text);
    const go = (type: string) => {
      this.newObject(type, title, type === 'journal' ? words : null, async (created) => {
        if (!this.options.markLines) return;
        const link = `[[${created.basename}]]`;
        await this.app.vault.process(file, (data) => {
          const lines = data.split('\n');
          let at = lines[line] === text ? line : lines.indexOf(text);
          if (at < 0) return data;
          lines[at] = `${lines[at]} → ${link}`;
          return lines.join('\n');
        });
        if (file.path.startsWith(this.options.dailyFolder + '/')) {
          await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => { fm.processed_into = addLink(fm.processed_into, created.basename, true); });
        }
      });
    };
    if (preset) go(preset); else new TypePicker(this.app, this.store, go, 'Make this line into…', this.askNewType).open();
  }

  /** Adds a link to the open note, in a field its type has, to a note of the type that field points to. */
  addTypedLink(file: TFile) {
    const type = this.store.typeOf(file);
    const spec = type ? this.store.schema.types[type] : undefined;
    if (!spec) { new Notice('This note has no type the schema knows.'); return; }
    const fields = Object.keys(spec.links);
    const pickNote = (field: string) => {
      const link = spec.links[field];
      if (!link) return;
      new NotePicker(this.app, this.store, this.store.notesOfKind(link.to), (target) => {
        void this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => { fm[field] = addLink(fm[field], target.basename, link.many); })
          .then(() => new Notice(`Linked ${target.basename} in ${fieldLabel(field)}`));
      }, `Find ${aNoun(link.to, this.store.label(link.to))} for ${fieldLabel(field)}`).open();
    };
    if (fields.length === 1 && fields[0]) { pickNote(fields[0]); return; }
    new FieldPicker(this.app, this.store, fields.map((f) => ({ field: f, label: fieldLabel(f), to: spec.links[f]?.to ?? '', many: !!spec.links[f]?.many })), pickNote).open();
  }

  /** For tests and other plugins: the active markdown view. */
  activeView() { return this.app.workspace.getActiveViewOfType(MarkdownView); }
}

type LinkField = { field: string; label: string; to: string; many: boolean };

/** Which link to add: each field as INKLINE's picker row, with the icon of the type it links to in its colour, its name
 *  in words, what it links to, and that type as its badge. */
class FieldPicker extends FuzzySuggestModal<LinkField> {
  constructor(app: App, private store: SchemaStore, private items: LinkField[], private chosen: (f: string) => void) {
    super(app);
    this.setPlaceholder('Which link?');
    this.modalEl.addClass('ink-pick-modal');
  }
  getItems() { return this.items; }
  getItemText(i: LinkField) { return `${i.label} ${this.store.label(i.to)}`; }
  override renderSuggestion(m: FuzzyMatch<LinkField>, el: HTMLElement) {
    const { to, many } = m.item, what = this.store.label(to);
    const path = many ? `Links to several ${nounPlural(to, what)}` : `Links to one ${noun(to, what)}`;
    pickRow(el, this.store, { name: m.item.label, path, badge: what, type: to });
  }
  onChooseItem(i: LinkField) { this.chosen(i.field); }
}

class ObjectsSettings extends PluginSettingTab {
  constructor(app: App, private plugin: ObjectsPlugin) { super(app, plugin); }
  override display() {
    const { containerEl } = this;
    containerEl.empty();
    const o = this.plugin.options;
    containerEl.createEl('p', { text: `The structure is read from ${this.plugin.store.from}. The look, _System in the file tree and where properties show are in ICOR Interface.`, cls: 'setting-item-description' });
    const text = (name: string, desc: string, key: 'schemaPath' | 'templatesFolder' | 'skillsFolder' | 'dailyFolder') =>
      new Setting(containerEl).setName(name).setDesc(desc).addText((t) => t.setPlaceholder(DEFAULTS[key]).setValue(o[key]).onChange(async (v) => {
        o[key] = v.trim() || DEFAULTS[key]; await this.plugin.save(); if (key === 'schemaPath') await this.plugin.store.load();
      }));
    text('Schema', 'The file that describes every type of note.', 'schemaPath');
    text('Templates folder', 'One template per type.', 'templatesFolder');
    text('Daily notes folder', 'Where your daily notes are; the Connections panel shows such a note as the day\'s page.', 'dailyFolder');
    text('Skills folder', 'The skills AI tools use in this folder.', 'skillsFolder');
    new Setting(containerEl).setName('Keep files where they belong')
      .setDesc('A file that lands in the top folder of your vault (a screenshot, a download, a note an AI wrote there) goes where it belongs: pictures, videos, sound and documents to their folders in Files, everything else to the inbox. A new video or document that lands among your images, where Obsidian puts what you paste, moves to its own folder. Links to it follow. The folder\'s own pages stay.')
      .addToggle((t) => t.setValue(o.keepTopClear).onChange(async (v) => { o.keepTopClear = v; await this.plugin.save(); }));
    new Setting(containerEl).setName('Keep skill copies for AI tools').setDesc('Copies the skills to .agents/skills and .claude/skills on this computer, where AI tools look for them.')
      .addToggle((t) => t.setValue(o.keepSkillCopies).onChange(async (v) => { o.keepSkillCopies = v; await this.plugin.save(); }));
    new Setting(containerEl).setName('@ to link and create objects').setDesc('While you write, @ finds an object or creates a new one on the spot: @person/Maren Okafor, @project/…, @book/…. A word that is no type yet, like @tool, offers to add it as a new type.')
      .addToggle((t) => t.setValue(o.mentions).onChange(async (v) => { o.mentions = v; await this.plugin.save(); }));
    new Setting(containerEl).setName('Colour links by type').setDesc('A link to a person, project, topic or book shows in its type\'s colour, with its icon in front.')
      .addToggle((t) => t.setValue(o.typedLinks).onChange(async (v) => { o.typedLinks = v; this.plugin.applyLook(); await this.plugin.save(); }));
    new Setting(containerEl).setName('Show the type property').setDesc('An object\'s type shows as a badge above its title; click it to change the type the safe way. Turn this on to see the raw type field in the note properties as well.')
      .addToggle((t) => t.setValue(o.showTypeProperty).onChange(async (v) => { o.showTypeProperty = v; this.plugin.applyLook(); await this.plugin.save(); }));
    new Setting(containerEl).setName('Pick from the options in properties')
      .setDesc('Clicking a property whose type gives it a list of options, or links to a type, opens a list to choose from. Type to find one, add a new option, or create a new note on the spot. A value that is not in the list stays as it is, marked. Alt-click a property, or close the list with the escape key, to type in it freely.')
      .addToggle((t) => t.setValue(o.optionPickers).onChange(async (v) => {
        o.optionPickers = v; await this.plugin.save(); this.plugin.optionPickers?.scan(); this.plugin.propertyMarks?.markAll(); this.plugin.baseCells?.scan();
      }));
    new Setting(containerEl).setName('Type icons and colours in bases').setDesc('Each view of a base shows its type\'s icon in its colour: a target for goals, a person for people. Types you add get theirs too.')
      .addToggle((t) => t.setValue(o.baseViewLook).onChange(async (v) => { o.baseViewLook = v; this.plugin.baseLook?.refresh(); if (v) this.plugin.baseCells?.scan(); else this.plugin.baseCells?.stop(); await this.plugin.save(); }));
    new Setting(containerEl).setName('Object types').setDesc('Add a kind of object of your own, like a tool, a recipe or a trip: it goes into the schema with a template, a folder and a table, and your AI learns it from there. Edit any type: its name, icon, colour, folder and properties.')
      .addButton((b) => b.setButtonText('Edit a type').onClick(() => this.plugin.editType('')))
      .addButton((b) => b.setButtonText('New type').onClick(() => this.plugin.askNewType('', () => this.display())));
    for (const [id, spec] of Object.entries(this.plugin.store.schema.types).filter(([, t]) => t.color)) {
      const n = objectCount(this.plugin, id);
      new Setting(containerEl).setName(spec.label).setDesc(`${spec.folder ?? ''} · ${n} ${n === 1 ? 'object' : 'objects'}${spec.extends ? ` · a kind of ${this.plugin.store.label(spec.extends).toLowerCase()}` : ''}`).setClass('ico-type-row')
        .addDropdown((d) => {
          d.addOption('', 'Its own type');
          for (const t of parentChoices(this.plugin.store.schema, id)) d.addOption(t, `A kind of ${noun(t, this.plugin.store.label(t))}`);
          d.setValue(spec.extends ?? '').onChange(async (v) => {
            try { await this.plugin.setKind(id, v || null); new Notice(v ? `${spec.label} is now a kind of ${this.plugin.store.label(v).toLowerCase()}` : `${spec.label} is its own type again`); this.display(); }
            catch (e) { new Notice((e as Error).message); }
          });
        })
        .addExtraButton((b) => b.setIcon('pencil').setTooltip('Edit the type').onClick(() => this.plugin.editType(id)))
        .addExtraButton((b) => b.setIcon('table').setTooltip('Show the table').onClick(() => { void this.plugin.openBase(id); }))
        .addExtraButton((b) => b.setIcon('trash-2').setTooltip(n ? 'Delete or retype its objects first' : 'Remove this type').setDisabled(n > 0).onClick(() => {
          void removeType(this.plugin, id).then(() => { new Notice(`Type removed: ${spec.label}`); this.display(); }, (e: Error) => new Notice(e.message));
        }));
    }
    new Setting(containerEl).setName('Link a line to what it became').setDesc('When a line becomes an object, the line keeps its words and gets a link to the new note.')
      .addToggle((t) => t.setValue(o.markLines).onChange(async (v) => { o.markLines = v; await this.plugin.save(); }));
  }
}
