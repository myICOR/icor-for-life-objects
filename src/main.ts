import { App, Editor, MarkdownView, Notice, Platform, Plugin, TFile, TFolder, normalizePath, FuzzySuggestModal, type FuzzyMatch } from 'obsidian';
import { VaultIndex } from './vault-index';
import { MentionSearch } from './mention-search';
import { SchemaStore } from './vaultschema';
import { ConnectionsAliasView, ConnectionsBody, VIEW_TYPE } from './connections';
import { startDailySide } from './daily-side';
import { DeleteObjectModal, NotePicker, PickOrCreate, TypePicker, createObject, type DialogExtra, type Draft, type PickAction } from './create';
import { countMade, mostUsed, nudgeAll, toast } from './instant';
import { PLANNER_ITEM, plannerApi, taskDraft, taskLinkTarget, type TaskLink } from './task';
import { syncSkills } from './skills';
import { linkBothPending } from './inline/toast';
import { MentionSuggest } from './mention';
import { NewTypeModal, objectsBaseFile } from './newtype';
import { TopFolderGuard } from './tidy';
import { BaseViewLook } from './baselook';
import { BaseCells } from './basecells';
import { PropertyMarks, TypeBadges, TypeGuard, showTypeMenu } from './typebadge';
import { OptionPickers } from './pickers';
import { PeopleFill } from './people-fill';
import { EditTypeModal } from './edittype';
import { ChangeTypeModal } from './retype';
import { Merger } from './merge';
import { applyTypeTo, placeDatedEntry } from './apply-type';
import { placeVars, typedLinkEditor, typedLinkIcons, typedLinkPostProcessor } from './typed-links';
import { Days } from './days';
import { MentionsBlock } from './mentions';
import { pickRow } from './pickrow';
import { drawReading } from './inline/reading';
import { objectsPicker } from './ui';
import { watchTitles } from './titles';
import { journalNewEntry, plannerNewHabit, type NewEntry, type NewHabit } from './suite';
import { Prec, type Extension } from '@codemirror/state';
import InlineObjects, { type InlineData } from './inline/inline';
import { plannerApi as inlinePlannerApi } from './inline/planner';
import { ObjectsSettings } from './settings';
import { TypedCards } from './hovercard';
import { updateGuard, type BreakingChange, type UpdateGuard } from './icor-kit';
import { DAILY_TYPE, isTemporaryName, closedDefaults, contextHost, coreDailyFolder, folderIn, freshNotes, nameSleepingTabs, typeColorIn, untitledName, type ContextPartHandle, type FreshHandle, type KitSchema } from './icor-kit';
import { startContextParts } from './context-parts';
import { CHANGE_TYPE_TITLE, OBJECTS_BASE, dayKey, inboxFolder, lineCommandName, linkPrompt, linkedInField, PLACES, aNoun, addLink, dailyFolderFor, defaultJournalType, UNTYPED_NOTE_COMMAND, newTypeCommandId, OWN_LINE_COMMANDS, bodyLinkTargets, entryTitle, goalFields, withOriginal, inDailyFolder, isA, lineLinks, linkLabel, prefillLinks, withoutCarried, nounPlural, skillsFolderFor, lookClasses, creatableTypes, lineTitle, madeInFolderAfter, madeInPath, noun, pluralLabel, typeLight, withParent } from './core';
import { editorKit, type EditorKitRequest } from './editor-kit';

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
  /** a person linked in a note's words joins its People field (1.22.0): only adds, one undo step */
  fillPeople: boolean;
  /** a daily note shows no Properties box (carrying a line on records it in `processed_into`; the note stays blank) */
  hideDailyProperties: boolean;
  /** linked mentions under a note (1.11.0): Objects' own block, grouped, with titles and sentences; off: Obsidian's
   *  own "Backlinks in document" again */
  mentionsBlock: boolean;
  /** hovering a link to an object shows its typed card instead of Obsidian's full page preview (1.8.0) */
  typedPreviewCards: boolean;
  /** inline objects (1.9.0): on a daily note, ` #type` at the end of a line, ⌘⇧O or "Make this an object…" turns the
   *  line into an object right where you write; off: Objects works as before, every object a plain embed or link */
  inlineObjects: boolean;
  /** what inline objects keep between restarts (what they made, the last conversions, closed objects) */
  inlineState?: Partial<InlineData>;
}

/** What the other ICOR for Life plugins may ask of Objects: `app.plugins.plugins["icor-for-life-objects"].api` (the suite
 *  contract of 2 Dec 2026). Callers look for each method before they use it. */
export interface ObjectsApi {
  /** this plugin's version, "1.4.0" */
  version: string;
  /** The vault's `_System/schema.json`, parsed (read again when it changes; the built-in one when the vault has none). */
  schema(): Schema;
  /** A type's colour, from the schema (its `color` from the palette, else its folder's stage): `key` the palette key
   *  ("teams") or null for a colour of the person's own, `hex` the colour itself, `textVar` the CSS value for its words
   *  (`var(--ik-place-teams, #8863F3)`), and `color` and `text` as CSS values with the theme's light and its text shade
   *  for ink and paper. Null for a type that has no colour (it lives outside the stages). */
  typeColor(type: string): TypeColour | null;
  /** A note's type, from its `type` property (a file or a path); null for none, and for templates. */
  typeOf(file: TFile | string): string | null;
  /** Makes an object in its type's folder from its template, the same way New object does: `fields` as its properties,
   *  `links` by field (paths or names), `body` under Original Text when it has that section, else at its end.
   *  Resolves to its path. */
  createObject(type: string, o: CreateRequest): Promise<string>;
  /** The "Make this line into…" type list, then that type's dialog, filled in. Resolves to what was made, or null. */
  chooseAndCreate(o?: ChooseRequest): Promise<{ type: string; path: string } | null>;
  /** Writes a link to `target` (a path) into the note at `path`, in its link field `field` (one of the fields its type
   *  links with, in the schema): added to a list, or in place of the one link a single field holds. The same code as
   *  "Add a link to this note". Rejects, in words, for a field its type has no link in. */
  addLink(path: string, field: string, target: string): Promise<void>;
  /** The fuzzy list of one type's notes with "New <type>…" at the bottom. Resolves to the path, or null. A new one
   *  opens no tab (1.18.0): the caller keeps the focus. */
  pickNote(o: { type: string; title?: string }): Promise<string | null>;
  /** 1.18.0 (ICOR-77): makes an object at once and (by default) opens it with the cursor in its title; no dialog.
   *  `open`: 'tab' a new tab, 'here' the active tab, false none ('auto' when left out: the active tab when it is an
   *  empty new tab, else a new tab). Without a title it is "Untitled <type>"; only such a plain one, opened, is trashed
   *  when left untouched. Resolves to its path as soon as the file exists. */
  createInstant(type: string, o?: InstantRequest): Promise<string>;
  /** Objects' own views: the Connections panel, and the table of one type (or of every object). */
  open(view?: 'connections' | 'table', o?: { type?: string }): Promise<void>;
  openConnections(): Promise<void>;
  openTable(type?: string): Promise<void>;
  /** 2.4.1: Objects' editor kit for an editor another plugin puts in its own page (ICOR Planner's task description). An
   *  editor made from Obsidian's own markdown editor already has everything Objects registers (`@`, `#` and "Make this an
   *  object…", typed links, hover cards, open objects); add these to it too: today quiet block ids. Feature-detect it and
   *  check `version`; without Objects the editor works as Obsidian draws it. */
  editorExtensions(o?: EditorKitRequest): Extension[];
}
export interface TypeColour { key: string | null; hex: string; textVar: string; color: string; text: string }
export interface InstantRequest { title?: string; links?: Record<string, string[]>; values?: Record<string, string>; body?: string; open?: 'tab' | 'here' | 'auto' | false }
export interface CreateRequest { title: string; fields?: Record<string, unknown>; links?: Record<string, string[]>; body?: string }
export interface ChooseRequest {
  /** the title the dialog starts with (else the context's words, as a line's title) */
  title?: string;
  /** the types to offer ("task" for a Planner task); every type a person makes when left out */
  allowedTypes?: string[];
  /** `path`: the note it comes from; `text`: the words it is made from (their links prefill the dialog); `links`: by field.
   *  A word instead ("canvas") only says where the caller is, and prefills nothing. */
  context?: string | { path?: string; text?: string; links?: Record<string, string[]> };
}
type Schema = import('./core').Schema;
/** The one right-click item and command that makes an object of words (1.9.0). */
export const MAKE_OBJECT = 'Make this an object…';
const DEFAULTS: ObjectsOptions = {
  schemaPath: '_System/schema.json',
  templatesFolder: '_System/Templates',
  skillsFolder: '09 AI/Skills',
  /** empty: follow the vault (Obsidian's Daily notes setting, then the schema) */
  dailyFolder: '',
  keepSkillCopies: true,
  markLines: true,
  mentions: true,
  typedLinks: true,
  keepTopClear: true,
  baseViewLook: true,
  showTypeProperty: false,
  optionPickers: true,
  fillPeople: true,
  hideDailyProperties: true,
  typedPreviewCards: true,
  inlineObjects: true,
  mentionsBlock: true,
};

/** Breaking changes, oldest first (kit 1.12.0, the update guard): each tells what changes in plain words, names the
 *  files its migration touches (only those are backed up) and migrates only after the person's Continue. Empty: no
 *  release has broken anything yet. */
export const BREAKING_CHANGES: BreakingChange[] = [];

/** The vault index's safety net: the first comparison with the vault a minute after the start, then every five minutes. */
const RECONCILE_FIRST_MS = 60_000;
const RECONCILE_EVERY_MS = 5 * 60_000;
/** How many notes one idle slice reads (about 2 ms). */
const IDLE_NOTES = 250;

export default class ObjectsPlugin extends Plugin {
  mentions!: MentionSuggest;
  options: ObjectsOptions = { ...DEFAULTS };
  /** the update guard: while it is `waiting`, keep the old behaviour and never write the new format */
  guard!: UpdateGuard;
  baseLook: BaseViewLook | null = null;
  typeBadges: TypeBadges | null = null;
  typeGuard: TypeGuard | null = null;
  propertyMarks: PropertyMarks | null = null;
  baseCells: BaseCells | null = null;
  optionPickers: OptionPickers | null = null;
  store!: SchemaStore;
  /** the vault index (1.24.0, ICOR-83): notes by type and name, what links to a note, kept by Obsidian's events */
  index!: VaultIndex;
  /** Merge into… (2.4.0) */
  merger!: Merger;
  mentionSearch!: MentionSearch;
  days!: Days;
  /** Objects' linked mentions under a note (1.11.0) */
  mentionsBlock: MentionsBlock | null = null;
  /** inline objects while they are on (the setting), else null */
  inline: InlineObjects | null = null;
  /** the editor extensions of inline objects: filled while they are on, empty while they are off */
  private inlineExt: Extension[] = [];
  /** the per-device list of notes made instantly (kit 1.9.0) */
  fresh!: FreshHandle;
  /** for the other ICOR for Life plugins (Focus, Planner, Canvases, Journal, Ink…) */
  api: ObjectsApi = {
    version: this.manifest.version,
    schema: () => this.store.schema,
    typeColor: (t) => this.typeColour(t),
    typeOf: (f) => this.typeOfAny(f),
    createObject: (type, o) => this.createFor(type, o),
    chooseAndCreate: (o) => this.chooseAndCreate(o),
    pickNote: (o) => this.pickNote(o),
    createInstant: (type, o) => this.createInstant(type, o ?? {}),
    addLink: (path, field, target) => this.addLinkFor(path, field, target),
    open: (view, o) => (view === 'table' ? this.openBase(o?.type ?? null) : this.showConnections()),
    openConnections: () => this.showConnections(),
    openTable: (type) => this.openBase(type ?? null),
    editorExtensions: (o) => editorKit(o ?? {}),
  };

  /** The daily notes folder: the one typed in the settings, else the vault's (Obsidian's Daily notes setting, then the
   *  schema's daily-note type); the folder's earlier names only when neither says (dailyFolderFor). */
  get dailyFolder(): string {
    // 1.24.0: asked for every note of every list and on every key (which notes are daily notes); worked out once while
    // nothing it depends on changes: the setting, Obsidian's Daily notes folder, the schema, the vault's folders
    const schema = this.store?.schema ?? null;
    const core = coreDailyFolder(this.app);
    const m = this.dailyFolderMemo;
    if (m && m.saved === this.options.dailyFolder && m.core === core && m.schema === schema && m.folders === this.folderChanges) return m.value;
    const fromSchema = schema ? folderIn(schema as unknown as KitSchema, DAILY_TYPE) : null;
    const value = dailyFolderFor(this.options.dailyFolder, (p) => !!this.app.vault.getAbstractFileByPath(p), { core, schema: fromSchema });
    this.dailyFolderMemo = { saved: this.options.dailyFolder, core, schema, folders: this.folderChanges, value };
    return value;
  }
  private dailyFolderMemo: { saved: string; core: string | null; schema: unknown; folders: number; value: string } | null = null;
  /** moves when a folder comes, goes or is renamed (the daily folder is the first of its names that exists) */
  private folderChanges = 0;

  /** Reads the vault index in idle time, a slice at a time, so the first @ or the first draw finds it ready and no
   *  frame is held up; a question that comes first finishes the read itself. */
  private warming = false;
  private alive = false;
  /** Idle time, a slice at a time: `work` does a little (a few hundred notes) and says whether it is done; it is called
   *  again while the frame has time to spare, then at the next idle moment. No slice holds a key up. */
  private idle = (work: () => boolean) => {
    const w = window as Window & { requestIdleCallback?: (cb: (d: { timeRemaining(): number }) => void, o?: { timeout: number }) => number };
    const run = (d?: { timeRemaining(): number }) => {
      if (!this.alive) return;
      let done = work();
      while (!done && d && d.timeRemaining() > 4) done = work();
      if (!done) ask();
    };
    // without requestIdleCallback (iOS): a timer, one slice at a time, and never within a moment of a key or a touch
    const later = () => window.setTimeout(() => { if (!this.alive) return; if (Date.now() - this.lastInput < 1500) later(); else run(); }, 80);
    const ask = () => { if (typeof w.requestIdleCallback === 'function') w.requestIdleCallback(run, { timeout: 2000 }); else later(); };
    ask();
  };

  /** The index's safety net (1.24.0): a minute after the start and then every five minutes, in idle time and a slice
   *  at a time, the vault is read into a second index and compared with the live one; when they differ the live one is
   *  replaced, silently (`index.drifts` counts it, `index.lastDrift` says what differed). A missed event, or events in
   *  an order the index does not expect, heal on their own. A read an event overtakes starts again a little later. */
  private reconciling = false;
  private lastInput = 0;
  /** A folder was renamed or deleted, or a setting the index reads changed: compared with the vault in a moment. */
  private reconcileSoon = () => {
    window.clearTimeout(this.soon);
    this.soon = window.setTimeout(() => this.reconcileIndex(), 1500);
  };
  private soon = 0;
  /** The templates folder changed (the setting): what counts as an object changed with it. */
  indexAgain() {
    this.index.reset();
    this.warmIndex();
  }
  private reconcileIndex() {
    if (this.reconciling || !this.alive) return;
    this.reconciling = true;
    let tries = 0;
    const round = () => this.idle(() => {
      const r = this.index.reconcileStep(IDLE_NOTES);
      if (r === 'more') return false;
      // an event overtook the read (a save while you write): again in a few seconds, a few times
      if (r === 'later' && this.index.ready && ++tries < 6) { window.setTimeout(() => { if (this.alive) round(); else this.reconciling = false; }, 4000); return true; }
      this.reconciling = false;
      // what is worked out from the vault's folders is worked out again too (a folder event missed)
      this.folderChanges++;
      return true;
    });
    round();
  }
  private warmIndex() {
    if (this.warming || this.index.ready) return;
    this.warming = true;
    this.idle(() => {
      if (!this.index.step(IDLE_NOTES)) return false;
      this.warming = false;
      this.idle(() => { this.index.warmLinks(); return true; });
      return true;
    });
  }

  /** A type's colour for other plugins (api.typeColor). */
  typeColour(type: string): TypeColour | null {
    const s = this.store?.schema;
    if (!s) return null;
    const c = typeColorIn(s as unknown as KitSchema, type, PLACES);
    if (!c) return null;
    const vars = placeVars(typeLight(s, type));
    return { key: c.key, hex: c.hex, textVar: c.textVar, color: vars['--place'] ?? c.hex, text: vars['--place-text'] ?? c.hex };
  }

  /** A note's type for other plugins: a file or a path. */
  typeOfAny(f: TFile | string): string | null {
    const file = typeof f === 'string' ? this.app.vault.getAbstractFileByPath(normalizePath(f)) : f;
    return file instanceof TFile ? this.store.typeOf(file) : null;
  }

  /** 1.12.0: a load that fails partway leaves nothing behind. Obsidian never unloads a plugin whose onload threw, so
   *  whatever it had registered (views, events, the mentions under a note, the daily side) would go on drawing until
   *  Obsidian restarts; Objects unloads itself first, then reports the failure. */
  override async onload() {
    try {
      await this.loadAll();
    } catch (e) {
      console.error('ICOR Objects: loading failed; everything it had started is taken down again', e);
      this.unload();
      throw e;
    }
  }

  private async loadAll(): Promise<void> {
    // 1.23.0: the update guard (kit 1.12.0), first: a breaking update tells what changes, backs up and waits for an OK
    // before it touches a note. BREAKING_CHANGES is empty until a release breaks something.
    this.guard = updateGuard(this, { changes: BREAKING_CHANGES, views: [VIEW_TYPE] });
    await this.guard.check();
    this.options = { ...DEFAULTS, ...((await this.loadData()) as Partial<ObjectsOptions> | null) };
    delete (this.options as Partial<ObjectsOptions> & { icorUpdateGuard?: unknown }).icorUpdateGuard;   // the guard's own record
    this.store = new SchemaStore(this.app, () => this.options.schemaPath, () => this.options.templatesFolder);
    // 1.24.0 (ICOR-83): the vault index, before anything that asks it. Its listeners come first, so whoever hears the
    // same event after (Context's parts, the mentions under a note, the type guard) finds the index already current.
    const mc = this.app.metadataCache as typeof this.app.metadataCache & { initialized?: boolean };
    let sawResolved = false;
    this.index = new VaultIndex({
      files: () => this.app.vault.getFiles(),
      has: (f) => this.app.vault.getAbstractFileByPath(f.path) === f,
      cache: (f) => this.app.metadataCache.getFileCache(f),
      typeOf: (f) => this.store.typeOf(f),
      links: () => this.app.metadataCache.resolvedLinks,
      // before Obsidian has loaded its metadata cache (a plugin that loads early): what is built then is built again
      // at the first `resolved`. (On a first open of a vault each note's own `changed` fills in its type as it is read.)
      ready: () => (typeof mc.initialized === 'boolean' ? mc.initialized : sawResolved),
    });
    this.store.index = this.index;
    this.alive = true;
    this.register(() => { this.alive = false; });
    this.mentionSearch = new MentionSearch(this.index);
    const isFolder = (f: unknown) => f instanceof TFolder;
    // a folder renamed or deleted: each file in it gets its own event from Obsidian; the comparison a moment later is
    // the net under that (should a file's event not come), in idle time, never a read of the whole vault at once
    this.registerEvent(this.app.vault.on('create', (f) => { if (isFolder(f)) this.folderChanges++; this.index.created(f); }));
    this.registerEvent(this.app.vault.on('delete', (f) => { if (isFolder(f)) { this.folderChanges++; this.reconcileSoon(); } this.index.deleted(f); }));
    this.registerEvent(this.app.vault.on('rename', (f, old) => { if (isFolder(f)) { this.folderChanges++; this.reconcileSoon(); } this.index.renamed(f, old); }));
    this.registerDomEvent(document, 'keydown', () => { this.lastInput = Date.now(); }, { capture: true, passive: true });
    this.registerDomEvent(document, 'pointerdown', () => { this.lastInput = Date.now(); }, { capture: true, passive: true });
    this.register(() => window.clearTimeout(this.soon));
    this.registerEvent(this.app.metadataCache.on('changed', (f) => this.index.changed(f)));
    this.registerEvent(this.app.metadataCache.on('resolve', (f) => this.index.resolve(f)));
    this.registerEvent(this.app.metadataCache.on('resolved', () => { sawResolved = true; this.index.resolved(); if (this.app.workspace.layoutReady) this.warmIndex(); }));
    this.app.workspace.onLayoutReady(() => this.warmIndex());
    const first = window.setTimeout(() => this.reconcileIndex(), RECONCILE_FIRST_MS);
    this.register(() => window.clearTimeout(first));
    this.registerInterval(window.setInterval(() => this.reconcileIndex(), RECONCILE_EVERY_MS));
    // before Context's parts: Context draws Connections as soon as it is hosted, and Connections asks Days which notes
    // are daily notes (a reload with a note in front logged "Context part objects-connections failed to draw")
    this.days = new Days(this);
    // 1.18.0 (ICOR-77): notes made instantly on this device, trashed when left untouched (kit 1.9.0)
    this.fresh = freshNotes(this, { owner: this.manifest.id, onRenamed: (f: TFile) => this.afterFreshRename(f) });
    // 1.14.0: Context, the right sidebar's tab that follows the tab in front (kit 1.7.0): Objects hosts it, and draws
    // Connections there for every note and the selected row for a base. The old Connections tab is an alias for one
    // version: a saved leaf of it turns itself into Context.
    this.registerView(VIEW_TYPE, (leaf) => new ConnectionsAliasView(leaf));
    contextHost(this);
    this.connectionsPart = startContextParts(this);
    // the twin light between a note's task and its plan row in the Agenda or Context
    startDailySide(this);
    // ICOR Journal's titles are asked again after a note changes (R3-31)
    watchTitles(this);
    // the Look, _System in the file tree and where properties show live in ICOR Interface (0.9.0);
    // their old values stay in this plugin's data, where Interface reads them once
    this.applyLook();
    this.register(() => document.body.removeClass('ico-typed-on', 'ico-hide-type', 'ico-hide-daily-props'));

    this.addRibbonIcon('shapes', 'New object', () => this.newObject());
    this.addCommand({ id: 'new-object', name: 'New object', callback: () => this.newObject() });
    // its own id (1.22.2): `new-note` is the per-type New note (type note), which replaced this one
    this.addCommand({ id: UNTYPED_NOTE_COMMAND, name: 'New note (choose its type later)', icon: 'file-plus', callback: () => { void this.newNote().catch((e: Error) => new Notice(`The note could not be made: ${e.message}`)); } });
    this.addCommand({ id: 'show-connections', name: 'Show connections in Context', callback: () => { void this.showConnections(); } });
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
    // one way to make an object of words (1.9.0): in a daily note with inline objects on, the type list right where you
    // write (the line, or the selected words); elsewhere the type list and its dialog, as before. The id is the one
    // "Make this line an object" had, so a hotkey set for it keeps working.
    this.addCommand({
      id: 'line-to-object', name: MAKE_OBJECT, icon: 'shapes',
      editorCheckCallback: (checking, editor: Editor, view) => {
        if (!view.file || (!editor.getLine(editor.getCursor().line).trim() && !editor.getSelection().trim())) return false;
        if (!checking) this.makeObjectHere(editor, view.file);
        return true;
      },
    });
    // a line as a Planner task: only while ICOR Planner offers its API (kept for hotkeys set for it)
    this.addCommand({
      id: 'line-to-task', name: 'Make this line a task', icon: 'square-check-big',
      editorCheckCallback: (checking, editor: Editor, view) => {
        const text = editor.getLine(editor.getCursor().line);
        if (!view.file || !text.trim() || !plannerApi(this.app)) return false;
        if (checking) return true;
        if (this.inline?.handles(editor, view.file) && inlinePlannerApi(this.app)) this.inline.convertLineTo(editor, view.file, 'task');
        else this.lineToTask(view.file, editor.getCursor().line, text);
        return true;
      },
    });
    // inline objects' own commands (no default keys: set them in Settings → Hotkeys)
    this.addCommand({
      id: 'toggle-object-here', name: 'Close or open the object here', icon: 'chevrons-down-up',
      editorCheckCallback: (checking, editor: Editor, view) => !!this.inline?.toggleHere(editor, view.file, checking),
    });
    this.addCommand({
      id: 'undo-last-conversion', name: 'Turn the last object made in this note back into text', icon: 'undo-2',
      editorCheckCallback: (checking, editor: Editor, view) => !!this.inline?.undoLastHere(editor, view.file, checking),
    });
    this.addCommand({
      id: 'back-to-note', name: 'Back to the note this object was opened from', icon: 'arrow-left',
      checkCallback: (checking) => !!this.inline?.backToNote(checking),
    });
    this.addCommand({
      id: 'toggle-key-hints', name: 'Show or hide the key hints under objects', icon: 'keyboard',
      checkCallback: (checking) => {
        if (!this.inline) return false;
        if (!checking) document.body.toggleClass('iio-keys', !document.body.hasClass('iio-keys'));
        return true;
      },
    });
    this.addCommand({
      id: 'mark-made-here', name: 'Show the objects made in this daily note in place',
      checkCallback: (checking) => !!this.inline?.markMadeHereCommand(checking),
    });
    this.addCommand({
      id: 'toggle-daily-properties', name: 'Show or hide the properties of daily notes', icon: 'list',
      callback: () => { void this.setHideDailyProperties(!this.options.hideDailyProperties); },
    });
    // one command per type, so writing a line and typing /project, /person, /journal… turns it into that object
    // (Obsidian's slash commands list commands by name); on an empty line it simply starts a new one
    for (const type of creatableTypes(this.store.schema)) { this.addLineCommand(type); this.addNewCommand(type); }
    this.addCommand({ id: 'show-objects', name: 'Show all objects (a table per type)', icon: 'table', callback: () => {
      new TypePicker(this.app, this.store, (t) => { void this.openBase(t); }, 'Show all of which type?').enterSays('show').open();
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
    // Merge into… (2.4.0): one object into another, every link to it moved; the palette, the note's menu, Connections
    this.merger = new Merger(this);
    void this.merger.lastMerge();
    this.addCommand({
      id: 'merge-into', name: 'Merge into…', icon: 'merge',
      checkCallback: (checking) => {
        const f = this.app.workspace.getActiveFile();
        if (!this.merger.canMerge(f)) return false;
        if (!checking) this.merger.start(f);
        return true;
      },
    });
    this.addCommand({
      id: 'undo-merge', name: 'Undo the last merge', icon: 'undo-2',
      checkCallback: (checking) => {
        if (!this.merger.hasUndo()) return false;
        if (!checking) void this.merger.undo();
        return true;
      },
    });
    this.registerEvent(this.app.workspace.on('file-menu', (menu, file) => {
      if (!(file instanceof TFile) || !this.merger.canMerge(file)) return;
      menu.addItem((i) => i.setTitle('Merge into…').setIcon('merge').setSection('action').onClick(() => this.merger.start(file)));
    }));
    this.addCommand({ id: 'new-type', name: 'New object type', icon: 'shapes', callback: () => this.askNewType('', () => {}) });
    // edit a type itself (its name, icon, colour, folder, properties): the open object's, or one you pick
    this.addCommand({ id: 'edit-type', name: 'Edit object type…', icon: 'pencil', callback: () => this.editType() });
    // right-click: one "Make this an object…" (1.9.0) where "Make this line an object / a task" were; its type list
    // offers the task too (while ICOR Planner is on). First in the menu while words are selected.
    this.registerEvent(this.app.workspace.on('editor-menu', (menu, editor, view) => {
      // 2.4.1: a canvas text card has no file of its own: its canvas is the note
      const file = view.file ?? (view as unknown as { node?: { canvas?: { view?: { file?: TFile | null } } } }).node?.canvas?.view?.file ?? null;
      if (!file || (!editor.getLine(editor.getCursor().line).trim() && !editor.getSelection().trim())) return;
      menu.addItem((i) => {
        i.setTitle(MAKE_OBJECT).setIcon('shapes').onClick(() => window.setTimeout(() => this.makeObjectHere(editor, file), 0));
        if (editor.somethingSelected()) i.setSection('title');
      });
    }));
    this.registerEditorExtension(this.inlineExt);
    // a daily note keeps no Properties box: its markdown view is marked, and styles.css hides the box there
    const mark = () => this.markDailyViews();
    this.registerEvent(this.app.workspace.on('file-open', mark));
    this.registerEvent(this.app.workspace.on('layout-change', mark));
    this.registerEvent(this.app.workspace.on('active-leaf-change', mark));
    this.registerEvent(this.app.vault.on('rename', mark));
    // 1.22.4 (m5): an entry made at once without ICOR Journal keeps its dated name when its title is typed
    this.registerEvent(this.app.vault.on('rename', (f, old) => { if (f instanceof TFile) this.keepDatedName(f, old); }));
    // 2.0.3: an artifact made at once in its work folder takes its title along, folder and page name, when it is named
    this.registerEvent(this.app.vault.on('rename', (f, old) => { if (f instanceof TFile) this.keepMadeInFolder(f, old); }));
    this.registerEvent(this.app.vault.on('rename', (f, old) => this.connections.renamed(old, f.path)));
    this.register(() => { for (const el of Array.from(document.querySelectorAll('.ico-daily-note'))) el.removeClass('ico-daily-note'); });
    this.mentions = new MentionSuggest(this.app, this);
    this.registerEditorSuggest(this.mentions);
    this.addCommand({ id: 'link-both-contacts', name: 'Link both contacts', checkCallback: linkBothPending });
    // typed links: the colour and icon of what a link points to (Days is made at the start of loadAll)
    this.registerMarkdownPostProcessor(typedLinkPostProcessor(this.app, this.store, this.days));
    // reading view of a daily note: a line that became an object reads as its box, as in editing view (1.11.1); after
    // the typed links, so the box's title keeps their look
    this.registerMarkdownPostProcessor((el, ctx) => { if (this.inline) drawReading(this.inline, el, ctx); }, 10);
    // highest: a day's pill replaces the whole [[2026-12-05]]; under Live Preview's own link marks (which hide the [[ ]])
    // the pill was cut to an empty span and the day went missing (1.11.1)
    this.registerEditorExtension(Prec.highest(typedLinkEditor(this.app, this.store, this.days)));
    this.addSettingTab(new ObjectsSettings(this.app, this, DEFAULTS));

    // the schema changed (a type added here, by your AI or by hand): colours, icons and commands follow
    this.registerEvent(this.app.vault.on('modify', (f) => {
      if (f.path !== normalizePath(this.options.schemaPath)) return;
      void this.store.load().then(() => { this.refreshTypedLinks(); this.baseLook?.refresh(); this.inline?.schemaChanged(); for (const t of creatableTypes(this.store.schema)) { this.addLineCommand(t); this.addNewCommand(t); } });
    }));
    this.app.workspace.onLayoutReady(() => { void this.ready(); });
    // 1.13.0: the Connections tab asleep after a reload or an update says "Connections", not its view type
    this.app.workspace.onLayoutReady(() => { nameSleepingTabs(this.app, { [VIEW_TYPE]: { title: 'Context', icon: 'scan-text' }, 'icor-context': { title: 'Context', icon: 'scan-text' } }); });
  }

  private lineCommands = new Set<string>();
  /** "Make this line a tool": one command per type, also for types added while the plugin runs (one verb for all, R3-19). */
  addLineCommand(type: string) {
    const spec = this.store.schema.types[type];
    // a type named "object" or "task" never replaces Objects' own line-to-object / line-to-task
    if (!spec || this.lineCommands.has(type) || OWN_LINE_COMMANDS.has(`line-to-${type}`)) return;
    this.lineCommands.add(type);
    const what = noun(type, spec.label);
    this.addCommand({
      id: `line-to-${type}`, name: lineCommandName(what),
      icon: spec.icon ?? 'shapes',
      editorCallback: (editor: Editor, view) => {
        const line = editor.getCursor().line, text = editor.getLine(line);
        // in a daily note with inline objects on: the line becomes the object in place, no dialog
        if (view.file && text.trim() && this.inline?.handles(editor, view.file) && this.inline.store.objectType(type)) this.inline.convertLineTo(editor, view.file, type);
        else if (view.file && text.trim()) this.lineToObject(view.file, line, text, type);
        else this.newObject(type);
      },
    });
  }

  private newCommands = new Set<string>();
  /** "New project", "New person", … (1.18.0): one per type, the instant note without the type picker. A journal entry
   *  is ICOR Journal's own "New journal entry". No default hotkeys. */
  addNewCommand(type: string) {
    const spec = this.store.schema.types[type];
    const id = newTypeCommandId(type);
    if (!spec || !id || type === 'journal' || this.newCommands.has(type)) return;
    this.newCommands.add(type);
    const what = noun(type, spec.label);
    this.addCommand({ id, name: `New ${what}`, icon: spec.icon ?? 'shapes', callback: () => { void this.createInstant(type, {}); } });
  }

  /** A removed type takes its line command along. */
  removeLineCommand(type: string) {
    if (!this.lineCommands.delete(type)) return;
    (this as unknown as { removeCommand?: (id: string) => void }).removeCommand?.(`line-to-${type}`);
  }

  private async ready() {
    await this.store.load();
    // the skills moved into the AI's folder (_System/Skills → 09 AI/Skills): a saved old default follows
    const skills = skillsFolderFor(this.options.skillsFolder, (p) => !!this.app.vault.getAbstractFileByPath(p));
    if (skills !== this.options.skillsFolder) { this.options.skillsFolder = skills; await this.save(); }
    this.refreshTypedLinks();
    this.markDailyViews();
    // 1.14.0: Context's host places its tab (after the Agenda) on the first run; nothing to place here
    // the vault's schema may hold types the built-in one does not (types someone added)
    for (const type of creatableTypes(this.store.schema)) { this.addLineCommand(type); this.addNewCommand(type); }
    // the nudge under the properties follows the note (1.18.0)
    const nudge = () => { void nudgeAll(this); };
    this.registerEvent(this.app.metadataCache.on('changed', nudge));
    this.registerEvent(this.app.workspace.on('layout-change', nudge));
    this.registerEvent(this.app.workspace.on('file-open', nudge));
    this.registerEvent(this.app.vault.on('rename', nudge));
    this.register(() => { for (const el of Array.from(document.querySelectorAll('.ico-nudge'))) el.remove(); });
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
    this.mentionsBlock = new MentionsBlock(this);
    this.mentionsBlock.start();
    // before the marks: they attach the pickers to each note's properties as they draw
    this.optionPickers = new OptionPickers(this);
    this.optionPickers.start();
    const people = new PeopleFill(this);
    people.start();
    this.registerEditorExtension(people.extension());
    this.propertyMarks = new PropertyMarks(this);
    this.propertyMarks.start();
    this.baseCells = new BaseCells(this);
    this.baseCells.start();
    // the typed hover card: Page preview shows an object's card (the setting is read on each hover)
    new TypedCards(this).start();
    this.setInline(this.options.inlineObjects);
  }

  /** Reading views already open draw again (1.11.1): inline objects start after the layout is ready, so a daily note
   *  open in reading view drew its lines before its boxes could; and once they stop, the boxes go again. */
  redrawReading() {
    for (const leaf of this.app.workspace.getLeavesOfType('markdown')) if (leaf.view instanceof MarkdownView && leaf.view.getMode() === 'preview') leaf.view.previewMode.rerender(true);
  }

  /** Inline objects on or off (the setting): on, they draw and make objects in the daily notes; off, nothing of them
   *  runs and every object they made reads as a plain embed or link. */
  setInline(on: boolean) {
    if (on && !this.inline) this.inline = this.addChild(new InlineObjects(this, this.inlineExt));
    else if (!on && this.inline) { this.removeChild(this.inline); this.inline = null; }
  }

  /** "Make this an object…" (the command, the right-click menu): in a daily note with inline objects on, the type list
   *  where you write; elsewhere (or with them off) the type list and the type's dialog, for the cursor's line. */
  makeObjectHere(editor: Editor, file: TFile) {
    if (this.inline?.handles(editor, file) && this.inline.makeObject(editor)) return;
    const line = editor.getCursor().line, text = editor.getLine(line);
    if (text.trim()) this.lineToObject(file, line, text);
    else new Notice('Write a few words on the line first.');
  }

  /** A line of a note made into an object by mouse (the Connections panel's button on a line): what the keyboard does
   *  (ICOR-60). In a daily note with inline objects on and open in an editor, the cursor goes to the line and the type
   *  list opens there, as "Make this an object…" does; otherwise the type list and its dialog, as before. */
  makeLineObject(file: TFile, line: number, text: string) {
    for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
      const v = leaf.view;
      if (!(v instanceof MarkdownView) || v.file !== file || v.getMode() !== 'source') continue;
      const editor = v.editor;
      if (!this.inline?.handles(editor, file)) break;
      const at = editor.getLine(line) === text ? line : editor.getValue().split('\n').indexOf(text);
      if (at < 0) break;
      this.app.workspace.setActiveLeaf(leaf, { focus: true });
      editor.setCursor({ line: at, ch: editor.getLine(at).length });
      editor.focus();
      if (this.inline.makeObject(editor)) return;
      break;
    }
    this.lineToObject(file, line, text);
  }

  async save() { await this.saveData(this.options); }

  /** Marks every open markdown view of a daily note, so its Properties box can stay hidden (reading and editing). */
  markDailyViews() {
    for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
      const v = leaf.view;
      if (v instanceof MarkdownView) v.containerEl.toggleClass('ico-daily-note', !!v.file && inDailyFolder(v.file.path, this.dailyFolder));
    }
  }

  async setHideDailyProperties(on: boolean) {
    this.options.hideDailyProperties = on;
    this.applyLook();
    await this.save();
    new Notice(on ? 'Daily notes hide their properties again.' : 'Daily notes show their properties.');
  }

  /** Typed links: the colour and icon of what a link points to. */
  applyLook() {
    for (const [cls, on] of Object.entries(lookClasses(this.options))) document.body.toggleClass(cls, on);
  }

  /** The per-type icons as CSS variables on <body>, set again when the schema is (re)read. */
  private iconVars = new Set<string>();
  refreshTypedLinks() {
    const props = typedLinkIcons(this.store);
    // a day wears the daily note's colour (the scratchpad type's, from the schema; Input when it has none)
    const day = typeLight(this.store.schema, 'scratchpad');
    if (day.place || day.hex) { const v = placeVars(day); props['--ico-day'] = v['--place'] ?? ''; props['--ico-day-text'] = v['--place-text'] ?? ''; }
    document.body.setCssProps(props);
    if (!this.iconVars.size) this.register(() => { for (const k of this.iconVars) document.body.style.removeProperty(k); });
    for (const k of Object.keys(props)) this.iconVars.add(k);
  }

  /** The Connections panel drawn again (a setting changed what it shows). */
  refreshConnections() { this.connectionsPart?.refresh(); }
  /** Connections is Context's part for a note (1.14.0). */
  connectionsPart: ContextPartHandle | null = null;
  readonly connections = new ConnectionsBody(this);

  /** Shows Connections in Context (the right sidebar opens when folded; the note keeps the focus). */
  async showConnections() { this.connectionsPart?.show({ open: true }); }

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
    new TypePicker(this.app, this.store, (to) => new EditTypeModal(this, to).open(), 'Edit which type?', this.askNewType, ['journal']).enterSays('edit').open();
  }

  /** Pick the type a note should be, see what changes, change it. */
  retype(file: TFile) {
    const from = this.store.typeOf(file);
    new TypePicker(this.app, this.store, (to) => new ChangeTypeModal(this.app, this, file, to, () => { this.refreshTypedLinks(); }).open(),
      from ? `Change “${file.basename}” to…` : `Make “${file.basename}” a…`, this.askNewType, ['journal', ...(from ? [from] : [])]).enterSays('change').open();
  }

  /** A new note with no type yet (1.22.0, 6 Dec 2026: "start a new note as an empty object and there I can then
   *  apply the object on that notes property section"): an empty note in the Inbox, its `type` empty, opened at once
   *  with the cursor in its title. Its properties start with "Type · Choose…"; choosing a type makes it that object
   *  where it is (applyType). Left untouched, it goes to the trash like every fresh note. */
  async newNote(open: 'tab' | 'here' | 'auto' = 'auto'): Promise<TFile> {
    const inbox = inboxFolder(this.store.schema);
    if (!this.app.vault.getAbstractFileByPath(inbox)) await this.app.vault.createFolder(inbox);
    const name = untitledName('note', (n) => !!this.app.vault.getAbstractFileByPath(normalizePath(`${inbox}/${n}.md`)));
    const text = `---\ntype: \ncreated: ${dayKey(new Date())}\n---\n`;
    const f = await this.app.vault.create(normalizePath(`${inbox}/${name}.md`), text);
    this.fresh.remember(f, text);
    await this.fresh.open(f, { where: open, title: 'inline', noun: 'note' });
    window.setTimeout(() => this.typeBadges?.drawAll(), 60);
    return f;
  }

  /** The type picker for a note without a type, from its "Type · Choose…": the type is applied at once (AGENTS.md
   *  principle 4: `type` set, the type's missing fields added empty, the note moved to the type's folder, its title
   *  kept), the same as a line of the daily note made into an object, only for a whole note. A note that has a type
   *  goes through Change type (retype), which says first what changes. */
  chooseType(file: TFile) {
    if (this.store.typeOf(file)) { this.retype(file); return; }
    new TypePicker(this.app, this.store, (to) => { void this.applyType(file, to); }, `Make “${file.basename}” a…`, this.askNewType, []).enterSays('change').open();
  }

  /** Applies type `to` to a note without one (applyTypeTo): a journal entry's type by the people the note links, those
   *  people in its People, its date today and a free dated name; a `name` from the title; principle 4. Never deletes a field. */
  async applyType(file: TFile, to: string): Promise<TFile | null> {
    const spec = this.store.schema.types[to];
    if (!spec) return null;
    try {
      const { targets, text } = await this.noteTargets(file);
      const f = await applyTypeTo(this, file, to, { base: closedDefaults(spec), targets, text, titled: !isTemporaryName(file.basename), today: dayKey(new Date()), fillPeople: this.options.fillPeople });
      countMade(this, to);
      window.setTimeout(() => { this.propertyMarks?.markAll(); this.typeBadges?.drawAll(); }, 80);
      return f;
    } catch (e) { new Notice(`The type could not be applied: ${(e as Error).message}`); return null; }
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
    const n = this.index.backlinkCount(f.path);
    new DeleteObjectModal(this.app, f, this.store.label(this.store.typeOf(f)), n, () => {
      void this.app.fileManager.trashFile(f).then(() => new Notice(`Deleted: ${f.basename}`));
    }).open();
  }

  /** New object (1.18.0, ICOR-77): no dialog. Without a type, the one quick type picker (Most used first); then the
   *  object is made at once. `after` (a line carried on, a caller): made with the title, words and links it was given,
   *  opened nowhere (you keep writing where you are), then `after`; otherwise the instant note, cursor in its title. A
   *  journal entry is ICOR Journal's (api.newEntry) when it is on. */
  newObject(type?: string, title = '', original: string | null = null, after?: (f: TFile, d: Draft) => Promise<void>, links: Record<string, string[]> = {}, extra: DialogExtra & { only?: string[] | null } = {}) {
    const go = (t: string) => {
      if (!after) { void this.createInstant(t, { title, links, values: extra.values }).catch((e: Error) => { new Notice(`It could not be created: ${e.message}`); extra.cancelled?.(); }); return; }
      const entry = t === 'journal' ? journalNewEntry(this.app) : null;
      if (entry) { void this.viaJournal(entry, title, original, links, extra, after); return; }
      void (async () => {
        const spec = this.store.schema.types[t];
        const d: Draft = { type: t, title: title.trim() || this.tempName(t), values: { ...closedDefaults(spec), ...(t === 'journal' ? { journal_type: defaultJournalType(links) } : {}), ...(extra.values ?? {}) }, links, original };
        let f: TFile;
        try { f = await this.make(d); } catch (e) { new Notice(`It could not be created: ${(e as Error).message}`); extra.cancelled?.(); return; }
        countMade(this, t);
        await after(f, d);
        const shown = t === 'journal' ? d.title.trim() : f.basename;
        toast(`${this.store.label(t)} made: ${shown}`, [
          { label: 'Open', run: () => this.app.workspace.getLeaf('tab').openFile(f) },
          { label: 'Undo', run: () => this.undoMade(f, d) },
        ]);
      })();
    };
    if (type) go(type);
    else {
      // 1.22.0: a plain New object can also start as an empty note, its type chosen later in its properties
      const empty: PickAction[] = !after && !extra.only && !title.trim() ? [{ id: 'empty-note', name: 'Empty note', desc: 'Choose its type later, in its properties', icon: 'file-plus', at: 99, run: () => { void this.newNote(); } }] : [];
      this.typePicker(go, extra.only ?? null, extra.cancelled, empty);
    }
  }

  /** The one quick type picker of New object: Most used first (1.18.0). */
  typePicker(go: (t: string) => void, only: string[] | null = null, cancelled?: () => void, actions: PickAction[] = [], placeholder?: string) {
    const all = creatableTypes(this.store.schema).filter((t) => !only || only.includes(t));
    const picker = new TypePicker(this.app, this.store, go, placeholder, this.askNewType, [], actions, only, cancelled).enterSays('create');
    picker.mostUsed = mostUsed(this, all);
    picker.open();
  }

  /** "Untitled note", "Untitled project 2": the temporary name in the type's folder. A type made in a work folder first
   *  (`made_in`, the artifact): a name that is free both for today's work folder and among the kept ones. */
  tempName(type: string): string {
    const spec = this.store.schema.types[type];
    const home = this.store.folderOf(type) ?? '';
    const what = noun(type, spec?.label ?? type);
    const has = (p: string) => !!this.app.vault.getAbstractFileByPath(normalizePath(p));
    if (spec?.made_in) return untitledName(what, (n) => { const b = madeInPath(spec, dayKey(new Date()), n); return !!b && (has(b.folder) || (!!home && has(`${home}/${n}`))); });
    return untitledName(what, (n) => has(`${home}/${n}.md`));
  }

  /** Undo a line made into an object: the object to the trash and the line's "→ [[…]]" off again. */
  private undoMade(f: TFile, _d: Draft) {
    const name = f.basename;
    const carried = new RegExp(` → \\[\\[${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\|[^\\]]*)?\\]\\]`, 'g');
    // only the notes that carry the line's link to it (the note the line is in), never any other
    const from = this.index.backlinks(f.path);
    void this.app.fileManager.trashFile(f);
    for (const p of from) {
      const src = this.app.vault.getAbstractFileByPath(p);
      if (!(src instanceof TFile)) continue;
      void this.app.vault.cachedRead(src).then((md) => { if (carried.test(md)) { carried.lastIndex = 0; void this.app.vault.process(src, (t) => t.replace(carried, '')); } });
    }
  }

  /** api.createInstant and every New object (1.18.0, ICOR-77): the object at once from its type's template in its
   *  folder, the closed required fields at their first value (note type Idea, a project draft), opened with the cursor
   *  in its title. A plain one (no title, links or values from a caller) goes on the device's fresh list, so it goes to
   *  the trash when left untouched. A journal entry is ICOR Journal's when it is on. */
  async createInstant(type: string, o: InstantRequest = {}): Promise<string> {
    const spec = this.store.schema.types[type];
    if (!type || !spec) throw new Error(`ICOR Objects: the schema has no type “${type}”`);
    const links = this.linkNames(o.links);
    const caller = !!(o.title?.trim() || Object.keys(links).length || (o.values && Object.keys(o.values).length) || o.body?.trim());
    const open = o.open === undefined ? 'auto' : o.open;
    const entry = type === 'journal' ? journalNewEntry(this.app) : null;
    if (entry) {
      const path = await entry({ text: o.title ?? '', type: o.values?.journal_type ?? defaultJournalType(links), links, open: open !== false });
      if (!path) throw new Error('ICOR Journal made no entry');
      countMade(this, type);
      return path;
    }
    const folderShaped = /<Title>|<Name>/i.test(spec.path ?? '');
    // 2.0.3: made in a work folder first (the artifact): <made_in>/<YYYY-MM-DD> <Title>/<Title>.md, named like any New object
    const madeIn = !!spec.made_in?.trim();
    const values = { ...closedDefaults(spec), ...(o.values ?? {}) };
    // a journal entry's type is the caller's, else Interaction with a person, else Note (never the list's first value)
    if (type === 'journal' && !o.values?.journal_type) values.journal_type = defaultJournalType(links);
    const title = o.title?.trim() || (madeIn || !(folderShaped || spec.path) ? this.tempName(type) : '') || 'untitled';
    // a dated entry (journal) keeps its words in `title`: the caller's, or the ones typed into its inline title (m5)
    if (/<slug>/.test(spec.path ?? '') && spec.fields.includes('title') && o.title?.trim() && !values.title) values.title = o.title.trim();
    const f = await createObject(this.app, this.store, this.options.templatesFolder, { type, title, values, links, body: o.body ?? null });
    if (/<slug>/.test(spec.path ?? '')) this.datedWatch.set(f.path, type);
    if (madeIn) this.madeInWatch.set(f.path, type);
    // a name taken from the title (person, company, habit: `name: {{title}}`) stays empty while the name is temporary
    if (!o.title?.trim() && /\nname: Untitled /.test(await this.app.vault.read(f))) await this.app.fileManager.processFrontMatter(f, (fm: Record<string, unknown>) => { fm.name = ''; });
    countMade(this, type);
    if (!caller && !folderShaped && type !== 'handwriting' && open !== false) this.fresh.remember(f, await this.app.vault.read(f));
    if (open !== false) {
      await this.fresh.open(f, { where: open === 'here' ? 'here' : open === 'tab' ? 'tab' : 'auto', title: 'inline', noun: noun(type, spec.label) });
      window.setTimeout(() => this.propertyMarks?.markAll(), 60);
    }
    return f.path;
  }

  /** 1.22.4 (m5): dated entries Objects made at once this session (ICOR Journal off), by path. Obsidian's inline title
   *  renames such an entry to the words typed there; it goes back to YYYY/MM/YYYY-MM-DD_<slug>.md with the words in
   *  `title`, as ICOR Journal's own title line does (placeDatedEntry), for as long as Obsidian runs. */
  private datedWatch = new Map<string, string>();
  private keepDatedName(f: TFile, old: string) {
    const type = this.datedWatch.get(old);
    if (!type) return;
    this.datedWatch.delete(old);
    // made into another type since: not a dated entry any more
    const now = this.store.typeOf(f);
    if (now && now !== type) return;
    this.datedWatch.set(f.path, type);
    void placeDatedEntry(this, f, type, old, dayKey(new Date())).catch((e: Error) => { new Notice(`The entry could not be renamed: ${e.message}`); });
  }

  /** 2.0.3: notes of a type made in a work folder first (the artifact) that Objects made this session, by path. Named in
   *  their inline title ("Untitled artifact" → "Launch dashboard"), their work folder follows
   *  (`08 Workbench/2026-12-09 Launch dashboard/`) and `entry` too while it still names a page not made yet, for as
   *  long as Obsidian runs. A note moved out of its work folder, or renamed by hand later, is left alone. */
  private madeInWatch = new Map<string, string>();
  private keepMadeInFolder(f: TFile, old: string) {
    const type = this.madeInWatch.get(old);
    if (!type) return;
    this.madeInWatch.delete(old);
    const spec = this.store.schema.types[type], dir = f.parent;
    // only a rename in place, in a work folder named after the old title, to a work folder name that is free
    const to = spec && dir ? madeInFolderAfter(spec.made_in, old, f.path) : null;
    const now = this.store.typeOf(f);   // made into another type since: not an artifact any more
    if (!to || !dir || (now && now !== type) || this.app.vault.getAbstractFileByPath(normalizePath(to))) return;
    const before = old.slice(old.lastIndexOf('/') + 1).replace(/\.md$/, '');
    const has = (p: string) => !!this.app.vault.getAbstractFileByPath(normalizePath(p));
    void (async () => {
      // `entry` follows when it names the note itself, or the old title's page while that page is not made yet
      await this.app.fileManager.processFrontMatter(f, (fm: Record<string, unknown>) => {
        if (fm.entry === `${before}.md`) fm.entry = `${f.basename}.md`;
        else if (fm.entry === `${before}.html` && !has(`${dir.path}/${before}.html`)) fm.entry = `${f.basename}.html`;
      });
      await this.app.fileManager.renameFile(dir, normalizePath(to));
      this.madeInWatch.set(f.path, type);
    })().catch((e: Error) => { new Notice(`Its work folder could not be renamed: ${e.message}`); });
  }

  /** A fresh note got its name (Obsidian's inline title renamed it): a type whose template writes `name: {{title}}`
   *  (person, company, habit) gets its name; the marks follow. */
  private async afterFreshRename(f: TFile) {
    const type = this.store.typeOf(f);
    const spec = type ? this.store.schema.types[type] : undefined;
    if (spec?.fields.includes('name')) {
      await this.app.fileManager.processFrontMatter(f, (fm: Record<string, unknown>) => { if (!fm.name || (typeof fm.name === 'string' && /^Untitled /.test(fm.name))) fm.name = f.basename; });
    }
    window.setTimeout(() => { this.propertyMarks?.markAll(); void nudgeAll(this); }, 80);
  }

  /** Makes an object from a draft: a habit through ICOR Planner when it offers api.newHabit (the Planner owns habits:
   *  their note, their log, their streak), anything else from its type's template here. */
  private async make(d: Draft): Promise<TFile> {
    const newHabit = d.type === 'habit' ? plannerNewHabit(this.app) : null;
    if (newHabit) return this.habitViaPlanner(newHabit, d.title, d.links, d.values);
    return createObject(this.app, this.store, this.options.templatesFolder, d);
  }

  /** A habit made by ICOR Planner (api.newHabit) with its name, its rhythm and the goal it carries; the other links
   *  (more goals, Key Elements) and values the Planner does not take are added to its note after. */
  async habitViaPlanner(newHabit: NewHabit, title: string, links: Record<string, string[]>, values: Record<string, string> = {}): Promise<TFile> {
    const goalField = goalFields(this.store.schema, 'habit')[0] ?? 'goals';
    const goalName = links[goalField]?.[0];
    const goal = goalName ? this.app.metadataCache.getFirstLinkpathDest(goalName, '') : null;
    const { path } = await newHabit({ name: title.trim(), ...(values.cadence ? { cadence: values.cadence } : {}), goal: goal?.path ?? null });
    const f = this.app.vault.getAbstractFileByPath(path);
    if (!(f instanceof TFile)) throw new Error('the Planner made no habit note');
    const spec = this.store.schema.types.habit;
    const rest = Object.entries(links).map(([k, names]) => [k, k === goalField && goal ? names.slice(1) : names] as const).filter(([, n]) => n.length);
    const more = Object.entries(values).filter(([k, v]) => k !== 'cadence' && v !== '');
    if (rest.length || more.length) {
      await this.app.fileManager.processFrontMatter(f, (fm: Record<string, unknown>) => {
        for (const [k, v] of more) fm[k] = v;
        for (const [k, names] of rest) for (const n of names) fm[k] = addLink(fm[k], n, spec?.links[k]?.many ?? true);
      });
    }
    return f;
  }

  /** A journal entry through ICOR Journal's own dialog, filled in with what Objects knows (what it is about, its kind,
   *  its links); the person's words it was made from go under Original Text. */
  private async viaJournal(newEntry: NewEntry, title: string, original: string | null, links: Record<string, string[]>, extra: DialogExtra, after?: (f: TFile, d: Draft) => Promise<void>) {
    let path: string | null = null;
    try {
      path = await newEntry({ text: title, type: extra.values?.journal_type ?? defaultJournalType(links), links, open: !after });
    } catch (e) { new Notice(`The journal entry could not be created: ${(e as Error).message}`); }
    const f = path ? this.app.vault.getAbstractFileByPath(path) : null;
    if (!(f instanceof TFile)) { extra.cancelled?.(); return; }
    if (original?.trim()) await this.app.vault.process(f, (md) => withOriginal(md, original.trim()));
    const shown = entryTitle(f.basename, title, original, Object.values(links).flat());
    if (after) await after(f, { type: 'journal', title: shown, values: {}, links });
    new Notice(`${this.store.label('journal')} created: ${shown}`);
  }

  /** The notes a whole note links (each with its type): its words (as the editor has them, unsaved typing included) and
   *  its properties. An embed is no link (as in lineLinks); pictures and other files are no objects. */
  private async noteTargets(file: TFile): Promise<{ targets: { name: string; type: string | null }[]; text: string }> {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    const text = view?.file?.path === file.path ? view.editor.getValue() : await this.app.vault.cachedRead(file);
    const names = [...bodyLinkTargets(text.replace(/!\[\[[^\]\n]*\]\]/g, '')), ...(this.app.metadataCache.getFileCache(file)?.frontmatterLinks ?? []).map((l) => l.link)];
    const out: { name: string; type: string | null }[] = [];
    for (const n of names) {
      const t = this.app.metadataCache.getFirstLinkpathDest(n.split(/[#^|]/)[0]!.trim(), file.path);
      // the link as Obsidian writes it from here (its basename unless two notes share it), for the People field
      const name = t ? this.app.metadataCache.fileToLinktext(t, file.path, true) : '';
      if (t && t.extension === 'md' && !out.some((x) => x.name === name)) out.push({ name, type: this.store.typeOf(t) });
    }
    return { targets: out, text };
  }

  /** What the line already links to, each with its type (the notes it names that exist). */
  private lineTargets(file: TFile, text: string): { name: string; type: string | null }[] {
    const out: { name: string; type: string | null }[] = [];
    for (const n of lineLinks(text)) {
      const t = this.app.metadataCache.getFirstLinkpathDest(n, file.path);
      if (t && t.extension === 'md' && !out.some((x) => x.name === t.basename)) out.push({ name: t.basename, type: this.store.typeOf(t) });
    }
    return out;
  }

  /** The line keeps its words and gains "→ [[what it became]]"; a daily note also records it in `processed_into`. */
  private async markLine(file: TFile, line: number, text: string, target: string, shown?: string) {
    // 2.4.1: only a Markdown note is marked as text (a canvas is JSON)
    if (!this.options.markLines || file.extension !== 'md') return;
    const link = shown && shown !== target ? `[[${target}|${shown.replace(/[[\]|]/g, '')}]]` : `[[${target}]]`;
    await this.app.vault.process(file, (data) => {
      const lines = data.split('\n');
      const at = lines[line] === text ? line : lines.indexOf(text);
      if (at < 0) return data;
      lines[at] = `${lines[at]} → ${link}`;
      return lines.join('\n');
    });
    if (inDailyFolder(file.path, this.dailyFolder)) {
      await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => { fm.processed_into = addLink(fm.processed_into, target, true); });
    }
  }

  /** A line of writing becomes an object. The new object starts with what the line already links (its people,
   *  projects, topics, Key Element: each in the field for its type), and a journal entry about a person is an
   *  interaction. Only the line itself is carried, not the lines around it. A habit goes to ICOR Planner at once, with
   *  the goal the line names: no dialog. */
  lineToObject(file: TFile, line: number, text: string, preset?: string) {
    const words = withoutCarried(text).replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, '').trim();
    const title = lineTitle(text);
    const found = this.lineTargets(file, text);
    const go = (type: string) => {
      const links = prefillLinks(this.store.schema, type, found);
      const newHabit = type === 'habit' && title ? plannerNewHabit(this.app) : null;
      if (newHabit) {
        void this.habitViaPlanner(newHabit, title, links).then((f) => this.markLine(file, line, text, f.basename), (e: Error) => new Notice(`The habit could not be created: ${e.message}`));
        return;
      }
      const values: Record<string, string> = type === 'journal' ? { journal_type: defaultJournalType(links) } : {};
      this.newObject(type, title, type === 'journal' ? words : null, (created, d) =>
        // a journal entry's file name is its day and a slug: the line's link shows what the entry is about, as a task's does
        this.markLine(file, line, text, created.basename, d.type === 'journal' ? d.title.trim() : undefined), links, { values });
    };
    // a task sits right under the journal entry, the two things a line of the day most often becomes
    const actions: PickAction[] = plannerApi(this.app)
      ? [{ id: 'task', name: 'Task', desc: 'Something to do, in your Planner', icon: 'square-check-big', type: PLANNER_ITEM, at: 1, run: () => this.lineToTask(file, line, text) }]
      : [];
    if (preset) go(preset); else new TypePicker(this.app, this.store, go, 'Make this line into…', this.askNewType, [], actions).enterSays('make it').open();
  }

  /** A line becomes a Planner task (ICOR Planner's API). The line is stamped as carried on, pointing at the task's note. */
  lineToTask(file: TFile, line: number, text: string) {
    this.taskDialog(file, text, async (path, title, task) => {
      const target = task ? this.app.metadataCache.fileToLinktext(task, file.path, true) : path.replace(/\.md$/, '');
      // the task's note name carries the Planner's id ("… (manual-mx64…)"): the line shows the task's words
      await this.markLine(file, line, text, target, title);
    });
  }

  /** A line as a Planner task (1.18.0, ICOR-77: no dialog). The Planner's parser splits the words into the task's
   *  words, when and how long ("Order roof felt tomorrow 30m"); the task links to the first project the words link,
   *  else their goal or Key Element, else the note they are in. A toast offers Edit (the task's note) and Undo. Without
   *  the Planner nothing is made. */
  taskDialog(file: TFile | null, text: string, made: (path: string, title: string, task: TFile | null) => Promise<void>, cancelled?: () => void) {
    const api = plannerApi(this.app);
    if (!api) { cancelled?.(); return; }
    const here: TaskLink = file ? { name: inDailyFolder(file.path, this.dailyFolder) ? 'This daily note' : file.basename, path: file.path } : { name: 'No note', path: '' };
    const hit = file ? taskLinkTarget(this.lineTargets(file, text), (t, kind) => isA(this.store.schema, t, kind)) : null;
    const hitFile = hit && file ? this.app.metadataCache.getFirstLinkpathDest(hit.name, file.path) : null;
    const to: TaskLink = hitFile ? { name: hitFile.basename, path: hitFile.path } : here;
    const d = taskDraft(api, lineTitle(text));
    if (!d.title.trim()) { new Notice('Write a few words on the line first.'); cancelled?.(); return; }
    void (async () => {
      let path: string;
      try {
        ({ path } = await api.addTask({
          title: d.title, ...(d.when ? { when: d.when } : {}), ...(to.path ? { linkedNote: to.path } : {}), ...(d.durationMinutes ? { durationMinutes: d.durationMinutes } : {}), ...(d.kind ? { kind: d.kind } : {}), source: 'objects',
        }));
      } catch (e) { new Notice(`The task could not be made: ${(e as Error).message}`); cancelled?.(); return; }
      const task = this.app.vault.getAbstractFileByPath(path);
      const tf = task instanceof TFile ? task : null;
      await made(path, d.title, tf);
      toast(`${d.kind === 'speedy' ? 'Speedy' : 'Task'} made: ${d.title}${to.path && to.path !== file?.path ? `, linked to ${to.name}` : ''}`, [
        ...(tf ? [{ label: 'Edit', run: () => this.app.workspace.getLeaf('tab').openFile(tf) }] : []),
        ...(tf ? [{ label: 'Undo', run: () => this.undoMade(tf, { type: PLANNER_ITEM, title: d.title, values: {}, links: {} }) }] : []),
      ]);
    })();
  }

  /** api.createObject: an object from its template in its type's folder, through the same code as New object. */
  async createFor(type: string, o: CreateRequest): Promise<string> {
    if (!type || !this.store.schema.types[type]) throw new Error(`ICOR Objects: the schema has no type “${type}”`);
    const r: Partial<CreateRequest> = o && typeof o === 'object' ? o : {};
    const links = this.linkNames(r.links);
    // a journal entry's type: the caller's fields win, else Note (Interaction with a person), never an empty value (1.22.1)
    const values: Record<string, string> = type === 'journal' ? { journal_type: defaultJournalType(links) } : {};
    const f = await createObject(this.app, this.store, this.options.templatesFolder, {
      type, title: typeof r.title === 'string' ? r.title : '', values, fields: r.fields ?? {}, links, body: r.body ?? null,
    });
    return f.path;
  }

  /** Links another plugin hands over, by field ("05 Contacts/People/Alex Rivera.md", "[[Alex Rivera]]", "Alex Rivera"),
   *  as the names a link is written with. */
  private linkNames(links: Record<string, string[]> | undefined): Record<string, string[]> {
    const out: Record<string, string[]> = {};
    for (const [k, v] of Object.entries(links && typeof links === 'object' ? links : {})) {
      const names = (Array.isArray(v) ? v : [v]).filter((x): x is string => typeof x === 'string' && !!x.trim()).map((x) => {
        const bare = (x.trim().replace(/^\[\[|\]\]$/g, '').split('|')[0] ?? '').trim();
        const f = this.app.vault.getAbstractFileByPath(normalizePath(bare)) ?? this.app.vault.getAbstractFileByPath(normalizePath(`${bare}.md`));
        return f instanceof TFile ? this.app.metadataCache.fileToLinktext(f, '', true) : bare.replace(/\.md$/i, '');
      });
      if (names.length) out[k] = [...new Set(names)];
    }
    return out;
  }

  /** api.chooseAndCreate: the type list (only the allowed types; a Planner task too when the Planner is there), then that
   *  type's dialog, filled in from the context. One allowed type goes straight to its dialog. */
  chooseAndCreate(o: ChooseRequest = {}): Promise<{ type: string; path: string } | null> {
    return new Promise((resolve) => {
      let over = false;
      const finish = (v: { type: string; path: string } | null) => { if (!over) { over = true; resolve(v); } };
      const r: ChooseRequest = o && typeof o === 'object' ? o : {};
      const ctx = r.context && typeof r.context === 'object' ? r.context : {};
      const at = ctx.path ? this.app.vault.getAbstractFileByPath(normalizePath(ctx.path)) : null;
      const from = at instanceof TFile ? at : null;
      const text = typeof ctx.text === 'string' ? ctx.text : '';
      const found = from && text ? this.lineTargets(from, text) : [];
      const title = typeof r.title === 'string' ? r.title : text ? lineTitle(text) : '';
      const words = text ? withoutCarried(text).replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, '').trim() : '';
      const given = this.linkNames(ctx.links);
      const go = (type: string) => {
        const links = prefillLinks(this.store.schema, type, found);
        for (const [k, names] of Object.entries(given)) links[k] = [...new Set([...(links[k] ?? []), ...names])];
        const newHabit = type === 'habit' && title ? plannerNewHabit(this.app) : null;
        if (newHabit) {
          void this.habitViaPlanner(newHabit, title, links).then((f) => finish({ type, path: f.path }), (e: Error) => { new Notice(`The habit could not be created: ${e.message}`); finish(null); });
          return;
        }
        const values: Record<string, string> = type === 'journal' ? { journal_type: defaultJournalType(links) } : {};
        // 1.18.0: the instant note, resolved as soon as the file exists (no dialog to wait for)
        void this.createInstant(type, { title, links, values, body: type === 'journal' && words ? words : undefined, open: 'tab' })
          .then((path) => finish({ type, path }), (e: Error) => { new Notice(`It could not be created: ${e.message}`); finish(null); });
      };
      const allowed = Array.isArray(r.allowedTypes) && r.allowedTypes.length ? r.allowedTypes.filter((t) => typeof t === 'string') : null;
      const wantsTask = !allowed || allowed.includes('task') || allowed.includes('planner-item');
      const task = () => this.taskDialog(from, text || title, async (path) => finish({ type: 'planner-item', path }), () => finish(null));
      const types = allowed ? allowed.filter((t) => this.store.schema.types[t] && t !== 'planner-item') : null;
      if (types && types.length === 1 && !(wantsTask && plannerApi(this.app))) { go(types[0] as string); return; }
      if (types && !types.length && wantsTask && plannerApi(this.app)) { task(); return; }
      const actions: PickAction[] = wantsTask && plannerApi(this.app) ? [{ id: 'task', name: 'Task', desc: 'Something to do, in your Planner', icon: 'square-check-big', type: PLANNER_ITEM, at: 1, run: task }] : [];
      this.typePicker(go, types, () => finish(null), actions, 'Make this into…');
    });
  }

  /** api.pickNote: the fuzzy list of one type's notes, "New <type>…" at the bottom (what was typed is its title). */
  pickNote(o: { type: string; title?: string }): Promise<string | null> {
    return new Promise((resolve) => {
      let over = false;
      const finish = (v: string | null) => { if (!over) { over = true; resolve(v); } };
      const type = o && typeof o === 'object' ? o.type : '';
      if (!type || !this.store.schema.types[type]) { finish(null); return; }
      const what = this.store.label(type);
      new PickOrCreate(this.app, this.store, type, typeof o.title === 'string' && o.title.trim() ? o.title.trim() : `Find ${aNoun(type, what)}`, (f) => finish(f.path),
        (q) => { void this.createInstant(type, { title: q || undefined, open: false }).then((p) => finish(p), (e: Error) => { new Notice(`It could not be created: ${e.message}`); finish(null); }); }, () => finish(null)).open();
    });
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
      // what the field links already is left out (R3-21): picking it again would change nothing
      const linked = linkedInField(this.app.metadataCache.getFileCache(file)?.frontmatter?.[field]);
      const notes = this.store.notesOfKind(link.to).filter((f) => !linked.has(f.basename.toLowerCase()));
      new NotePicker(this.app, this.store, notes, (target) => {
        void this.writeLink(file, field, target.basename).then(() => new Notice(`Linked ${target.basename} in ${linkLabel(field, link)}`));
      }, linkPrompt(link.to, this.store.label(link.to), linkLabel(field, link)), linked.size ? `Every ${noun(link.to, this.store.label(link.to))} is linked already.` : undefined).open();
    };
    if (fields.length === 1 && fields[0]) { pickNote(fields[0]); return; }
    new FieldPicker(this.app, this.store, fields.map((f) => ({ field: f, label: linkLabel(f, spec.links[f]), to: spec.links[f]?.to ?? '', many: !!spec.links[f]?.many })), pickNote).open();
  }

  /** A link into one of a note's link fields, as its type says (a list gains it once; a single field holds it alone). */
  async writeLink(file: TFile, field: string, name: string) {
    // the type as the note says it now (a note made a moment ago is not in Obsidian's cache yet)
    await this.app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
      const type = typeof fm.type === 'string' ? fm.type.trim() : this.store.typeOf(file);
      const link = type ? this.store.schema.types[type]?.links[field] : undefined;
      if (!link) throw new Error(`a ${type ? this.store.label(type).toLowerCase() : 'note without a type'} has no link field “${field}”`);
      fm[field] = addLink(fm[field], name, link.many);
    });
  }

  /** api.addLink: `target` by its path (a note that is not there yet: by its name). */
  async addLinkFor(path: string, field: string, target: string): Promise<void> {
    const f = typeof path === 'string' ? this.app.vault.getAbstractFileByPath(normalizePath(path)) : null;
    if (!(f instanceof TFile)) throw new Error(`ICOR Objects: no note at ${String(path)}`);
    const name = this.linkNames({ [field]: [target] })[field]?.[0];
    if (!name) throw new Error('ICOR Objects: nothing to link to');
    try { await this.writeLink(f, field, name); }
    catch (e) { throw new Error(`ICOR Objects: ${(e as Error).message}`); }
  }

  /** For tests and other plugins: the active markdown view. */
  activeView() { return this.app.workspace.getActiveViewOfType(MarkdownView); }
}

type LinkField = { field: string; label: string; to: string; many: boolean };

/** Which link to add: each field as INKLINE's picker row, with the icon of the type it links to in its colour, its name
 *  in words and what it links to. No badge: the line names the type already (run 3, #11: no duplicate chip). */
class FieldPicker extends FuzzySuggestModal<LinkField> {
  constructor(app: App, private store: SchemaStore, private items: LinkField[], private chosen: (f: string) => void) {
    super(app);
    this.setPlaceholder('Which link?');
    this.modalEl.addClass('ink-pick-modal');
    objectsPicker(this);
  }
  getItems() { return this.items; }
  getItemText(i: LinkField) { return `${i.label} ${this.store.label(i.to)}`; }
  override renderSuggestion(m: FuzzyMatch<LinkField>, el: HTMLElement) {
    const { to, many } = m.item, what = this.store.label(to);
    const path = many ? `Links to several ${nounPlural(to, what)}` : `Links to one ${noun(to, what)}`;
    pickRow(el, this.store, { name: m.item.label, path, type: to });
  }
  onChooseItem(i: LinkField) { this.chosen(i.field); }
}
