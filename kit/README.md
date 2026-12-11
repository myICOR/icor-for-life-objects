# The ICOR kit

One kit for every ICOR for Life plugin, kept here in ICOR Objects and **copied** into each plugin, so every plugin stays standalone (its public repository builds on its own). Nothing in it imports another package, not even `obsidian`.

| File | What it is |
| --- | --- |
| `index.ts` | how a plugin reads the vault's structure: `schemaOf`, `typeOf`, `folderOf`, `stageOfFolder`, `typeColor`, `dailyFolder`, `kitFor`. It re-exports `settings.ts` |
| `default-schema.ts` | the ICOR for Life 3.0 schema the kit falls back on: made from `scaffold-schema.json` by `tools/schema-from-scaffold.mjs`, never edited by hand |
| `scaffold-schema.json` | the ICOR for Life scaffold's `_System/schema.json`, copied byte for byte (since kit 1.16.0) |
| `tools/schema-from-scaffold.mjs` | refreshes both from the scaffold, and `--check` says whether the scaffold has moved on (since kit 1.16.0, see below) |
| `settings.ts` | the settings page every plugin draws, the INKLINER way (since kit 1.1.0) |
| `index.ts` → `typeBadge` | the type badge every plugin draws the same way (since kit 1.2.0, see below) |
| `context.ts` | Context (since kit 1.7.0, see below): the right sidebar's tab that follows the tab in front, its one host and its parts |
| `controls.ts` | the one segmented control (`segmentedControl`, and the settings page's `segmented`) and the work-state glyphs (`statusGlyph`), since kit 1.8.0 (see below) |
| `nav.ts` | the nav contract (since kit 1.6.0; sessions, rooms and faces since 1.6.1): what each plugin shows in ICOR Interface's App navigation, `api.navItem(place?)`, checked by `navItemOk` / `navItemOf`, with `navChanged`, `appNavOpen`, `NAV_VIEW_TYPE` and `NAV_CHANGED`. A file of its own, re-exported by `index.ts` |
| `update-guard.ts` | the update guard (since kit 1.12.0, see below): a breaking update tells what changes, backs up and waits for the person's OK |
| `settings.css` | its look: the `ik-set-*` classes, on INKLINE's plugin kit (`ik-btn`, `ik-field`, `ik-key`, `ik-chip`, `ik-seg`, `ik-empty`) and its `--ik-*` tokens |
| `../vendor/ik-kit.css` | INKLINE's plugin kit itself, as Objects vendors it (copied from icor-for-life-inkline, never edited here). Since kit 1.1.2 it goes with the kit into every plugin and is recorded with each kit version |
| `build.mjs` | builds `dist/icor-kit.js`, the plain-JavaScript kit for plugins with a hand-written `main.js` |
| `sync.mjs` | copies the kit into a plugin |
| `plugins.mjs` | the table of plugins: each one's manifest id, worktree and where its kit goes (`{ ts: 'src/icor-kit' }` or `{ js: 'main.js' }`), read by `sync.mjs` and `roll.mjs` |
| `roll.mjs` | rolls a kit change out to every plugin in one command: sync, version, changelog, kit pins in tests, gate, commit, push |
| `verify.mjs` | the check each plugin runs on its copy (sync writes it into the plugin's tests, with every version's fingerprints) |
| `versions.json` | the fingerprints (sha256) of every kit version's files and its plain-JavaScript build |

## Kit 1.16.0: the default schema is made from the scaffold's

The default schema had drifted from the scaffold's `_System/schema.json` (9 Dec 2026): the journal's `source` link, the conversation's `session`, `parent` and `bots` (and its description) were missing. Since 1.16.0 one command makes it, and a test keeps the two in step:

```sh
node kit/tools/schema-from-scaffold.mjs ~/projects/_w/scaffold-main/_System/schema.json           # refresh: kit/scaffold-schema.json and kit/default-schema.ts
node kit/tools/schema-from-scaffold.mjs --check ~/projects/_w/scaffold-main/_System/schema.json   # check: fails when the scaffold has moved on
```

- `kit/scaffold-schema.json` is the scaffold's file as it is. `kit/default-schema.ts` is that schema value for value, plus what the kit keeps on purpose (`KIT_KEEPS` in the tool): `planner-item.done_here`, which ICOR Planner writes (kit 1.4.1) and the scaffold does not list. A keep the scaffold has too changes nothing.
- `--check` without a path checks only that `default-schema.ts` is what the committed copy makes; with the scaffold's path it also compares the scaffold, value for value (a change of layout alone is not a change).
- `test/kit-schema.test.mjs` (in Objects' `npm test`) fails when `default-schema.ts` or the schema Objects ships is anything else.
- `node kit/sync.mjs --schema-from <schema.json>` does the same as the refresh.
- After a refresh that changed something: raise the kit version and record it (see "Changing the kit"). Only the schema data changed in 1.16.0; the kit's code is the same. Synced into Objects only; the other plugins get it at their next roll.

## Kit 1.15.1: artifacts are made in the Workbench and kept in 10 Files/Artifacts

The default schema follows the scaffold of 9 Dec 2026 (copied value for value from its `_System/schema.json`): the `artifact` type is made in a Workbench folder of its own (`made_in: "08 Workbench"`, `08 Workbench/<YYYY-MM-DD> <Title>/<Title>.md`) and kept in `10 Files/Artifacts` (`folder`, was `04 Notes/Artifacts`), its `artifact_type` has `app` (a mini app), and the files map has `Artifacts` (`extensions: []`, `notes: true`, `any_file: true`): any file and notes may sit in an artifact's folder, and no extension routes there. Only the schema data changed; the kit's code is the same. Rolled with ICOR Objects 2.0.3; the other plugins get it at the next roll.

## Kit 1.15.0: clean for the directory's source and CSS scan

The community directory's review of every plugin (8 Dec 2026) listed the kit's own findings in each of them: 22 `obsidianmd/prefer-create-el`, up to 16 "This assertion is unnecessary", and in `settings.css` and `vendor/ik-kit.css` CSS the directory's lint flags (`text-decoration-color`/`-thickness`, `column-gap`, `clip-path`, `:has`). Since 1.15.0 the kit carries none of them, and nothing behaves differently:

- **`newEl(near, tag)`** (settings.ts) makes every element the kit draws: Obsidian's `createEl` on the window `near` lives in (a pop-out window has its own), else the DOM's own `createElement` (the tests' fake DOMs, where Obsidian is not loaded). Nothing in the kit calls `document.createElement` any more.
- **No type assertions that some plugin's settings find unnecessary**: the kit compiles clean with and without `noUncheckedIndexedAccess` (`?? ''`, `.at(-1)` with a check, `for … of`). `crc32` walks the bytes with `for … of`; the update guard's notice gets the change it shows from its caller.
- **CSS**: the settings link and Context's "Try again" draw their line as a 1 px `border-bottom` in the same colour, not with `text-decoration-color`; the visually hidden helpers (`.icor-context__live`, `.ik-seg__label` when icon-only) use `opacity: 0` instead of `clip-path`; the folded meta line uses `gap` for both gaps; the shortcut field and a list row with a subline get a class (`is-bad` on the wrapper, `has-sub` on the row) instead of a `:has()` selector.

## Kit 1.14.0: ICOR Holista AI is now ICOR Agents

Decision, 8 Dec 2026: the chat plugin (`icor-for-life-chat`, its id unchanged) is called **ICOR Agents**: "AI" suggested an LLM of our own, "Agents" says it runs the person's own Claude Code and Codex agents. Holista stays the name of the lead bot. The default schema's descriptions (the `09 AI` stage, `bot`, `conversation`, `bot-journal`, `routine`) and the nav contract's comments say ICOR Agents. Nothing behaves differently.

## Kit 1.13.0: Context says what is in front

Feedback, 8 Dec 2026, on a Planner task page: the right sidebar read "Connections · No note open", so Context looked like the old Connections sidebar. A part claims the tabs it serves; when none claims the tab in front:

- **The bar names the tab in front**: its own name, as its tab header says it ("Focus", "send the invoice to Priya Raman"; `subjectName`), never a part's name. An empty tab shows nothing there.
- **The empty state says what it is**: "Nothing to show for a Planner task", "… for Focus", "… for a chat" (`EMPTY_WORDS` now knows the suite's own views). A view may name itself with `icorContextKind` (a string or a function; `viewKindOf`), which wins over the table.
- Parts, the registry and the contract are unchanged (`CONTEXT_API` stays 1); a plugin that does not set `icorContextKind` gets the table's words, else "this tab", as before.

## Kit 1.12.4: no personal names in comments or examples

The kit's comments and its settings look go into every plugin's `main.js` and `styles.css`. Since 1.12.4 a quoted remark reads "(feedback, 4 Dec 2026: …)" with its date and words, never a person's name, and the settings page's example status line is "Connected as Alex Rivera (alex@example.com)". `vendor/ik-kit.css` is copied again from INKLINE's plugin kit, which already reads that way. Nothing behaves differently.

## Kit 1.12.3: clean for the directory's scanner

The community directory scans each plugin's built `main.js` with `eslint-plugin-obsidianmd`'s recommended rules. Kit 1.12.2 gave every plugin about 14 empty catch blocks, 18 `globalThis`, 2 bare timers and some 30 unused catch bindings there. Since 1.12.3 the kit's block has none, and nothing behaves differently in Obsidian:

- **No empty catch.** esbuild drops the comment that said why a failure may pass, so every such catch calls `kitQuiet(e)` (settings.ts): quiet, or a `console.debug` line after `kitDebug(true)`. A catch that has a better answer returns it (`asWritten` in avatar.ts).
- **`window`, never `globalThis`.** `mainWin()` (context.ts) is Obsidian's main window, or null where there is none (Node); `kitHome()` is where the copies share things (Context's registry, the update guard's queue, the daily undo): the main window, else one stand-in object. In Obsidian `window` is the global object, so it is the same object as before. A test that needs a window sets `globalThis.window = globalThis`.
- **Timers on a window**: `mainWin()?.setTimeout`, `winOf(el).setTimeout`, never a bare `setTimeout`.
- **The plain-JavaScript build is ES2022**, the target of Objects' own build (it was ES2018, which gave each `catch { }` an unused binding and turned `??=` into bare expressions). Obsidian already runs ES2022 in Objects, Journal, Canvases, PDF Annotation, Handwriting, Connect, Interface and SQLite Viewer. `test/icor-kit.test.mjs` checks the build for all four.

## Kit 1.12.2: a daily section draws alone; the guard's record survives every save

ICOR-83 (the scale test at 20,000 notes) and a review follow-up, 7 Dec 2026.

- **`section.refresh()` draws that section only.** It fires `icor-context:refresh` with `{ part: 'day', section: '<id>' }`. The host gathers what is asked for until the next animation frame (`RefreshQueue`) and draws each thing once: everything, a part, or one section (only its `render` runs, into a new element that replaces its old one). A section's draw gives way to a newer draw of the same section and to a whole draw since; a section that asks while a whole draw is under way is drawn again after it; a section not on screen yet, another day, or a part that is not the Day part draws the part. A hidden Context draws nothing (`dirty`, drawn when it shows). The press hold keeps a section's draw as it keeps a part's (`PressHold.owe(view, part, section)`); the click carry of 1.11.2 is untouched.
- **Mixed versions.** A host from before 1.12.2 reads `part` only and draws the Day part; a sender from before sends no `section` and gets the Day part drawn, once per frame.
- **The update guard.** `withRecord(own, state)` is what goes into data.json for whatever the plugin saved: a plain object with the record beside it, the record alone for nothing (`saveData(null)`), the data whole under `icorUpdateGuardData` for an array, a text or a number. The plugin's `loadData` gives back what it saved (`ownData`). A save before `check()` is through waits for the record.

## The update guard (kit 1.12.0)

Feedback, 7 Dec 2026: before ICOR for Life 3.0 goes public, every plugin gets an update guard. Obsidian may install an update on its own and the directory forbids a plugin that updates itself, so the guard acts after the new version has loaded, before it changes anything.

```ts
export const BREAKING_CHANGES: BreakingChange[] = [];   // empty until a release breaks something
// first thing in onload, before the plugin reads or writes its data:
this.guard = updateGuard(this, { name: 'ICOR Planner', changes: BREAKING_CHANGES, views: [BOARD_VIEW_TYPE] });
await this.guard.check();
if (this.guard.waiting) { /* compatibility mode: the old behaviour, never the new format */ }
```

```js
this.guard = IcorKit.updateGuard(this, { name: 'ICOR Focus', changes: BREAKING_CHANGES, views: [VIEW_TYPE_FOCUS] });   // a hand-written main.js
```

A change: `{ version, title: 'how tasks are stored', changes: ['plain words', …], touches: (app) => [vault paths], migrate: async (app) => {…} | null, compatible: true }`.

- **Where it keeps what ran**: the plugin's data, key `icorUpdateGuard` (`lastRunVersion`, `done` per migration). The guard wraps the plugin's `saveData`, so a plugin that saves its own settings object never drops the key.
- **Silent** on a fresh install (no data at all: the version is recorded), a normal update, the same version, a downgrade. Data from before the guard (no record) counts as older than every declared change.
- **A breaking change** between the version that last ran (exclusive) and this one (inclusive): nothing migrates. Once the layout is ready and no other dialog is open (one notice at a time across every ICOR plugin: `window.icorUpdateGuard`), one notice: the title "<Plugin> <version> changes how …", the plain list, "A backup of the affected notes was made in `.icor-for-life/backups/<plugin>/<version>-<date>.zip`" (only the files `touches` names, through the vault's adapter, never over an existing file, read back and checked), "What's new" (`https://github.com/myICOR/<id>/releases/tag/<version>`), **Not now** (ghost, first, focused) and **Continue** (the marker). Without a backup there is no Continue.
- **Not now** (or Esc): compatibility mode until the next start; a quiet line under the settings header (drawn by `header()`) and "Update waiting: review" in the headers of the plugin's `views`. The command "Review pending update" (shown only while one waits) opens it again.
- **Continue**: backs up again if the files changed since the notice opened, runs the migrations oldest first, records each as it finishes (never twice), then the version. A migration that throws stops there; the rest waits for "Try again".
- **Undo** (Obsidian has no rollback, and the directory forbids code that downloads or updates itself): after Continue ran a migration, the settings line and the command "Review pending update" offer **Undo this update's changes to my notes**. One confirmation in plain words: how many notes go back, which were edited after the update (named; **Skip the edited notes** leaves them), which the update made (they stay). It backs up the notes as they are now (`undo-<version>-<date>.zip`), puts back exactly the files in that update's backups (checked by CRC-32, only the files each backup lists, never a path outside the vault), marks the migrations as not applied and returns to compatibility mode until Continue again. `unzipStore` reads only the guard's own (stored) zips. It puts back from the backup made before the update's first try (never a retry's half-changed copy), checks each path once against what the newest change left (no false "edited"), stops and names a note edited while the dialog is open, takes back what it already put back when a write fails (an `undoing` record says so if Obsidian stops mid-way), writes through the Vault API for indexed notes, and only reads backup paths under the plugin's own backups folder. `onUndone` tells the plugin to go back to compatibility mode; without it the dialog asks the person to restart Obsidian.
- **Fresh install**: no data at all is a fresh install and is never asked, even with the notes a vault ships; a change may give `present(app)` to recognise notes in its old format from before the guard. Migrations must be safe to run twice (a retry, an undo that skipped an edited note, two devices over Sync).
- **One writer for data.json**: the plugin's saves and the guard's record go through one writer, one write at a time, the newest folded into the next write, so the last write is always the newest; data.json that could not be read is not written over until the plugin saves settings of its own.
- Needs `Modal` in `useObsidian`. Reaches no network. Pure helpers for tests: `compareVersions`, `pendingChanges`, `guardDecision`, `backupPathFor`, `safeVaultPath`, `crc32`, `zipStore`, `guardHeading`, `releaseNotesUrl`.

## The type badge (kit 1.2.0)

One badge for a type in every plugin (feedback, 3 Dec 2026: "the style of the icons in the boxes"): the type's Lucide icon at
the full type colour in a rounded square with a 16 % fill of the colour and a 1 px edge of it at 40 %, inside the box. Light, never a
filled block; the icon carries the meaning, so two green types (a person, a note) differ by shape.

```ts
typeBadge(row, { type: 'project', size: 28, app: this.app });   // or { schema } instead of { app }; { state: 'lit' | 'quiet' }
```

```js
IcorKit.typeBadge(row, { type: node.type, size: 20, app: this.app });   // a hand-written main.js
```

- The icon is the schema's `types[x].icon` (else the type it `extends`), the colour `types[x].color` through `palette`
  (else its parent's, else its folder's stage), as `typeColor` reads it. A type the schema does not know is neutral grey
  with `file-text`.
- Sizes 20 (lists, pickers), 24 (heads, rows, a hover card), 28 (cells, the default), 40 (a detail, an empty state):
  radius 5 / 6 / 7 / 10, icon 12 / 14 / 16 / 22, stroke 1.5. The numbers are the attention-map spec's final measurements
  (3 Dec 2026).
- States: `state: 'lit'` (the most attended: edge 64 % and an inner glow of 24 %, inside the box) and `state: 'quiet'`
  (the least: fill 10 %, edge 26 %, the icon at 88 %; never the whole badge dimmed). A badge with no type, or one the
  schema does not know, is neutral (the text-2 grey, same fill and edge); `icon` gives it another icon, `dashed` a
  dashed edge ("n more").
- On ink the colour is `var(--ik-place-<key>, <palette hex>)`, on paper `var(--ik-place-<key>, <INKLINE's paper shade>)`
  (`PAPER_PALETTE`), so it reads with or without the INKLINE theme. The icon on its fill stays at 3:1 or more (AA for a
  graphic) for every palette colour on ink's and paper's background and surfaces.
- Its look is `.ik-badge` in `settings.css`, which every plugin already bundles; it is not scoped to the settings page.
- The type's label is its tooltip and its accessible name (`role="img"`); `label: false` makes it decoration beside
  words that already say the type. It is never focusable. Drawn through the element's own document (pop-out windows). Needs `useObsidian` for `setIcon`.
- `typeBadgeLook(schema, type, size)` gives the same as data, for tests.

## Key hints (kit 1.3.0)

One quiet way to show keys in every plugin (feedback, 4 Dec 2026: hints were "too much in your face for just keyboard shortcuts"; INKLINER x Raycast).

```ts
keyHints(footEl, { hints: [['↑↓', 'choose'], ['↵', 'open'], ['esc', 'close']], bar: true });   // a picker's or a menu's foot
setHints(footEl, [['⌘↵', 'open'], ['esc', 'back']]);                                          // what the keys mean changed
```

```js
IcorKit.keyHints(foot, { hints: [['Mod+Enter', 'create'], ['esc', 'close']] });   // a hand-written main.js
```

The rule (every plugin, the theme too):

- **One quiet place.** Hints sit in a thin footer (`bar: true`: a 28 px foot with one hairline above) or at the bottom right of the element they belong to. Never in a header, never as a row of big keys across the top, never one per row except the focused row's.
- **At most three**, the most used first; the rest is in the command palette (every action is a command people can rebind) or behind one "more". `keyHints` drops anything past three.
- **Small and muted.** `.ik-key--quiet`: a 16 px cap, radius 5, 11 px, the faint text colour on no fill with a 1 px ring; the label 11 px in the same faint colour. One cap per chord (`⌘↵`, `↑↓`), the platform's signs (`chordCaps`).
- **Right-aligned, and it gives way.** Too narrow, the last hints drop out (they wrap onto a hidden line, CSS only, no observer); the first stays.
- **Obsidian's keys stay Obsidian's.** A hint shows a key the plugin already handles; it never claims a key Obsidian uses for something else, and adds no default hotkey.
- **The key on a button stays the button's** (`.ik-btn .ik-key`, INKLINE): a primary action may show its one key inside it. That is not a hint row.
- Obsidian's own suggester foot (`setInstructions`) is the same pattern and stays as it is; the INKLINE theme draws it quiet.

`hintsOf(hints, mac)` is the pure part, for tests.

## Kit 1.6.1: a bot's sessions in the App navigation

The nav contract grows (ICOR-72): a bot (a child) may carry its `sessions` and its own face (`faceIcon`, `faceSrc`), the item its `rooms`, and the kit has the pure helpers both sides use to order them, cut them at five, find the one marker and the session in front (see "Sessions, rooms and faces" below). Nothing else changed; every plugin may stay on 1.6.0 until it uses them.

## Context (kit 1.7.0)

The right sidebar's tab that follows the tab you work in (spec: "design - Agenda and Context sidebar", 5 Dec 2026, ICOR-71). `kit/context.ts`; its look is the `icor-context` block at the end of `settings.css`. It carries kit 1.6.1's nav contract unchanged.

```ts
contextHost(this);                                   // onload, after useObsidian({ …, ItemView, Scope })
const part = contextPart(this, { id: 'planner-leftover', label: 'Left over', views: ['icor-for-life-planner-board'], order: 10,
  render(el, ctx) { kitGroup(el, { id: 'leftover', title: 'Left over' }); }, label2: () => 'Left over' });
part.show({ open: true, title });                    // a selecting click or ↵; show({ open: false }) for an arrow
```

- **One host.** Only one copy registers the view type `icor-context`: ICOR Objects, at once; any other only when no copy holds it, after the layout is ready, in the order Planner, Focus, Journal, ICOR Agents, and again when the holder unloads (`icor-context:release`).
- **One registry** on the main window, `window.icorContext` (`api: 1`, `parts`, `part(spec)`), with `window.icorContextQueue` for a copy that comes first. A part names the view types it serves, may test `applies(ctx)`, and draws into a `role=tree`. A part that needs a newer `api` is not drawn.
- **Follows** the main area's active tab (pop-out windows too, never a sidebar); segments for two parts or more, a quiet label for one, the pin ("Keep this context", P), the empty block with words by view type.
- **Selecting opens it** (expands a folded sidebar, brings Context to the front, keeps focus in the main view, announces once); arrows never open it; the shared setting "Open the sidebar when I select something" (`contextSettingRow`, per device) turns it off. On a phone only an item with no page of its own opens the drawer.
- **Keys** only while focus is in it (an Obsidian `Scope`): ↑↓ Home End, ←→ fold, [ ] parts, ↵, . menu, ⌘↵, P, Esc back to where you were. Commands: "Context: go to (and back)", "Context: keep this context or follow again", "Context: show in the sidebar".
- **Migration**, once, by the host: the old Connections tab becomes Context, placed after the Agenda; a part's `replaces` closes an old sidebar tab once the part is there.
- **The shim.** `dailySide(plugin).section({ part: 'focus' | 'journal' })` draws into Context's Day part; `part: 'agenda'` is ignored. The in-pane side (column, folded line, dock, sheets) is gone; the rows stay (`kitRow`, `kitGroup`, `kitNote`, `kitSkeleton`, `kitMenu`, `kitToast`, `kitStatus` for work states by shape).

## Kit 1.6.0: the two 1.5.0 lines in one

Kit 1.5.0 was written twice at once (5 Dec 2026): the daily page's side (`daily.ts`) and the nav contract (`nav.ts`), each as 1.5.0 in its own branch. Kit 1.6.0 carries both files; `versions.json` keeps the daily side's fingerprints under 1.5.0 (the nav line's 1.5.0 never shipped). Every plugin syncs 1.6.0.

## The daily page's side (kit 1.5.0)

The Agenda, the Focus and the Journal beside the daily note, in the note's own pane (spec: "design - Daily page side section", 5 Dec 2026). `kit/daily.ts`; its look is the `ids-*` block at the end of `settings.css`.

```ts
const side = dailySide(this);                     // in onload, after useObsidian({ …, Scope })
side.section({ id: 'agenda-today', part: 'agenda', order: 10, owner: this.manifest.id,
  render(el, ctx) { const g = sideGroup(el, { id: 'morning', title: 'Morning', ctx }); sideRow(g.rows, { id, title, sub }); },
  summary() { return [{ text: '4h 10m of 6h', role: 'load', priority: 1 }]; } });   // → { refresh(), dispose() }
```

- **A DOM contract, not a shared object.** Every copy can make the host (`aside.icor-daily-side` in the MarkdownView's `contentEl`, which becomes a two-column grid) and its three parts; each plugin adds only its own sections (`div[data-icor-section][data-owner][data-part]`, `data-summary` JSON). A row's keys reach its owner as the bubbling event `icor-daily:key` on the row. Window events: `icor-daily:toggle`, `icor-daily:fold`, `icor-daily:enter`.
- **One copy runs the frame** (modes by width, the toggle, the folded line, the dock, the hint foot, the keys, the two commands): the highest kit version, claimed through `window.icorDaily`; on a tie Objects, Planner, Focus, Journal in that order. When its plugin turns off the next claims it.
- **Builders**, one look for every plugin: `sideRow`, `sideGroup` (folds kept through the owner's store; an automatic group folds by the time of day and keeps the person's fold until the day changes, never under the pointer), `sideNote`, `sideSkeleton`, `sideMenu` (keys bare on the right), `sideToast` (Undo; ⌘Z in the side).
- **Keys** only while focus is in the side, through an Obsidian `Scope` (pass `Scope` to `useObsidian`); no default hotkey. Shown or hidden is per device (`app.saveLocalStorage`).
- Pure, for the tests: `sideModeFor`, `foldedLine`, `partSummary`, `foldOpen`, `landingRow`, `stepIndex`, `isDailyName`, `outranks`, `hintsFor`.

## Kit 1.4.1

The built-in schema's task (`planner-item`) carries `done_here`, which ICOR Planner 1.14.0 writes beside `done_local` when a tick says done. Nothing else changed.

## INKLINERL, the dense app layer (kit 1.4.0)

INKLINER plus what Linear does better in the small floating things (INKLINE DESIGN.md §51; feedback, 4 Dec 2026: "upgrade the INKLINER to INKLINERL … and make it a standard quality UI/UX check"). The pieces are CSS in `settings.css`, so every plugin has them once it syncs; each reads an INKLINE token with Obsidian's variable behind it. No new colour, and none of them wears the marker.

| Class | What it is |
| --- | --- |
| `.ik-picker` (`__filter` with `input.ik-picker__input`, `__list`, `__item`, `__icon`, `__label`, `__count`, `__check`, `__sep`, `__label-row`, `__empty`) | one picker for every property: a 36 px filter field with a rule under it, 32 px rows (glyph, label, count, a check on the chosen one); `.is-sel` is the keyboard's row, `.is-quiet` a "No goal" or "New goal…" row |
| `.ik-props`, `.ik-props__label`, `.ik-prop` (`__k`, `__v`, `__vals`), `.ik-prop__v.is-empty` | the properties column: 30 px rows of label (96 px) and value; an empty value is a verb in text-3 ("Set goal"), never an error; `.is-clickable` and `.is-open` for a row that opens its picker |
| `.ik-group` (`__caret`, `__count`, `__add`, `.is-folded`), `.ik-group--head`, `.ik-group__rows` | a group head: caret, name, count, a + on hover; `--head` is the 34 px sticky list head with its 4 % fill |
| `.ik-row__meta` | a row's right cluster (chips, a date) in tabular figures |
| `.ik-status` (`--waiting`, `--dropped`) | state by shape, 14 px |
| `.ik-propchips`, `.ik-propchip` (`.is-set`) | 26 px pill buttons that each open a picker |
| `.ik-key--bare`, `.ik-keys__then` | bare keys inside menus and rows; chords ("G then P") |
| `.ik-toast--quiet` | a surface card bottom right, one line, Undo in the text colour |
| `.ik-empty--done` | a 64 px line drawing and one line |

- Dense under a mouse (32 px rows), 44 px under `(pointer: coarse)`.
- Floating things open on `--ik-quick` with no overshoot (`@keyframes ik-float-in`), none under reduced motion.
- **The keyboard ring is the text colour, never the marker** (kit 1.4.0): the kit's ring rule comes after INKLINE's plugin kit in every plugin's `styles.css`, so it also wins over the plugin kit's orange ring for `ik-btn`, `ik-icon-btn`, `ik-seg`, `ik-row`, `ik-card` and `ik-chip`.

## Changing the kit

A recorded version never changes. Always work from the Objects repository's root (the build's output names its paths relative to it, and the fingerprint is taken of that output):

```sh
# 0. the schema: is the scaffold's still the one the kit carries? (else refresh it, see kit 1.16.0)
node kit/tools/schema-from-scaffold.mjs --check ~/projects/_w/scaffold-main/_System/schema.json
# 1. change kit/…, then raise kitVersion in kit/index.ts (1.1.0 → 1.1.1, or 1.2.0 for something new)
node kit/build.mjs            # writes kit/dist/icor-kit.js
node kit/sync.mjs --record    # records the new version's fingerprints in kit/versions.json
node kit/sync.mjs .           # Objects' own copy (src/icor-kit/) and test/icor-kit.verify.mjs
npm run gate                  # typecheck, build, lint, tests
node kit/roll.mjs --dry-run   # then every plugin, Objects too: its kit change, uncommitted, goes into its commit (see "Rolling a kit change out")
```

## Syncing a plugin

Every plugin bundles what it draws with into its own `styles.css`: INKLINE's plugin kit first (the base styles of `ik-btn`, `ik-field`, `ik-chip`, `ik-key`, `ik-seg`, `ik-empty` and the `--ik-*` tokens, each with Obsidian's variable behind it), then the kit's settings look, then the plugin's own. So no plugin's settings or views depend on ICOR Objects, the INKLINE theme or any other plugin being on (since kit 1.1.2; before it, a plugin without `vendor/ik-kit.css` drew unstyled buttons whenever Objects was off).

```sh
node kit/sync.mjs ../icor-for-life-planner --dry-run   # says what it would write, writes nothing
node kit/sync.mjs ../icor-for-life-planner             # then for real
```

- **A plugin built from TypeScript** (it has `tsconfig.json` or `src/main.ts`): the kit goes to `src/icor-kit/` (`index.ts`, `default-schema.ts`, `settings.ts`, `settings.css`, `kit.json`), and INKLINE's plugin kit to `vendor/ik-kit.css`. Import from `./icor-kit`. Its styles build puts `vendor/ik-kit.css` first and `src/icor-kit/settings.css` right after it, as Objects' `esbuild.config.mjs` does:

  ```js
  writeFileSync('styles.css', `${kit.trimEnd()}\n\n${settings.trimEnd()}\n\n${own}`); // ik-kit, then src/icor-kit/settings.css, then the plugin's own
  ```

- **A plugin with a hand-written `main.js`**: the plain-JavaScript kit goes into `main.js` between `/* ICOR kit: BEGIN … */` and `/* ICOR kit: END */` (it defines `var IcorKit`). When the plugin builds its `styles.css` from parts (it has `vendor/ik-kit.css`), sync refreshes `vendor/ik-kit.css` and writes the look to `vendor/icor-kit-settings.css`; its build puts the two first, in that order. Any other plugin gets both in `styles.css`: INKLINE's plugin kit between `/* INKLINE plugin kit: BEGIN … */` and `/* INKLINE plugin kit: END */`, then the look between `/* ICOR kit settings: BEGIN … */` and `/* ICOR kit settings: END */` (the first time at its end; a plugin synced before 1.1.2 gets the plugin kit right before its look). Sync rewrites both blocks in place; never edit them.
- Both: `test/icor-kit.verify.mjs`. Call `verifyKit()` from a test; it fails on a copy edited by hand. Since kit 1.1.2 it also reads the plugin's built `styles.css` and fails when INKLINE's plugin kit or the settings look is missing from it, or edited, or the plugin kit comes after the look. A plugin with a styles build runs it before its tests (as Objects' `npm run gate` does).
- Never edit a copy: change `kit/` here, record a new version, sync again.
- **Where the kit goes is one table**, `kit/plugins.mjs`: a plugin whose manifest id is there gets its row's paths (`kit: { ts: '<folder>' }` or `kit: { js: '<file>' }`, and `tests`); any other repository is detected as above. `--dest`, `--test-dir`, `--ts` and `--js` still win. When a plugin moves its kit (a hand-written `main.js` split into `src/` modules), change its row and nothing else. `node kit/sync.mjs --plugin planner` syncs a plugin of the table by name.

## Rolling a kit change out

One command instead of the eleven steps per plugin (ICOR-82). After the kit change is recorded (see "Changing the kit"), and after the schema check says the scaffold has not moved on:

```sh
node kit/tools/schema-from-scaffold.mjs --check ~/projects/_w/scaffold-main/_System/schema.json   # FAIL: refresh, record a new kit version first
node kit/roll.mjs --dry-run                                     # what it would do in every plugin; writes nothing
node kit/roll.mjs --message "a click on Context lands on the new row"
node kit/roll.mjs --only planner,focus --message "…"            # some plugins (names, aliases or manifest ids)
node kit/roll.mjs --no-push                                     # commit, leave pushing to you
```

For each plugin of `kit/plugins.mjs`, in its order, in its worktree (`~/projects/_w/final-<plugin>`; `--root <folder>` or `ICOR_WORKTREES` for another folder):

1. **Skips** it, and says why, when the worktree is missing, has uncommitted changes (an untracked `node_modules` aside; in Objects itself the kit's own files, `kit/`, `vendor/ik-kit.css`, `src/icor-kit/` and `test/icor-kit.verify.mjs`, may be uncommitted and go into its commit), or is not on the branch its row asks for (ICOR Agents: its newest `feat/*` branch).
2. **Syncs** the kit where its row says, and copies the `styles.css` blocks a plugin keeps by hand again (`bundled`: ICOR Agents' INKLINE plugin kit and ICOR KIT SETTINGS blocks, from `vendor/ik-kit.css` and `src/icor-kit/settings.css`). Nothing changed and the same kit: "up to date", nothing else happens.
3. **Raises the version**: the patch in `manifest.json`, `package.json`, `package-lock.json` (both places) and `versions.json` (with the manifest's `minAppVersion`), a CHANGELOG section `## [x.y.z] - YYYY-MM-DD` with the line, and `docs/releases/<x.y.z>.md` when the plugin has that folder (its closing "Needs Obsidian …" paragraph as the newest earlier note has it). A test-build plugin (`version: 'test-build'`, ICOR Agents) keeps its release (`manifest.json` 1.8.0) and gets the next test build, `1.8.0-test.N`: a `### Changed (1.8.0-test.N) — ICOR kit x.y.z (7 Dec 2026)` section under its release's heading, and after the gate `dist-test/1.8.0-test.N/` (`main.js`, `manifest.json` with that version, `styles.css`, `SHA256SUMS`).
4. **Updates the kit pins** in its tests: a quoted old kit version (`'1.12.0'`) on a line that mentions the kit (`kit.kitVersion`, `verifyKit()`), never in a comment, never another version that happens to match. It names each file it changed.
5. **Runs the gate**: the row's `gate`, else `npm run gate`, else `npm test`. A red gate stops that plugin only: its changes stay uncommitted for you to look at, the output's last lines are printed, and the others go on.
6. **Commits** what it changed and what the gate rebuilt (tracked files only, plus the files it wrote), as `<Plugin> x.y.z: ICOR kit a.b.c: <line>` (a test build: `1.8.0-test.N: ICOR kit …`), and **pushes** the branch to `origin` (never `public`).

Then a table: plugin, branch, kit (old → new), version (old → new) and what happened. The exit code is 1 when a gate failed or a plugin could not be rolled. `--message` is the changelog line, prefixed `ICOR kit a.b.c: ` unless it names the kit; without it the line says which kit the plugin moved to. `--date YYYY-MM-DD` sets the changelog's date. It never tags, releases or opens a pull request.

A row of the table:

```js
{ name: 'planner', id: 'icor-for-life-planner', dir: 'final-planner', kit: { js: 'main.js' }, tests: 'test' }
// optional: aliases, gate: '<command>', branch: 'feat/*', version: 'test-build', bundled: [{ file, from, begin, end, header }]
```

`test/kit-roll.test.mjs` runs it against throwaway plugin repositories (git init in a temporary folder, each with a bare origin), never the real worktrees.

## The settings page

### Page order (every plugin)

1. **Header** (`header`): the plugin's short name, one lede line (at most 60 characters), the version · "How it works ↗" · "What's new ↗", and the plugins it uses (`deps`).
2. **Banner** (`banner`), only while something blocks the plugin, with one small button that fixes it.
3. **Start here** (`group`): the connection blocks (`connectBlock`), or the 1 to 3 choices that change what the member sees.
4. **Preferences**: groups named after what the member sees ("Today", "Writing", "Board"), in the order of the plugin's own view.
5. **Shortcuts**, if any: `keyTable` (never Setting rows), folded after 8.
6. **Advanced** (`advanced`), folded and last: folder and file paths, where keys are kept (`keysRow`), program paths, server details, intervals, formats, then "Debug logging" and "Reset …" (each with `confirmInPlace`).

### Rules the page keeps

- A label is 2 to 4 words; a subline one line of at most 70 characters, saying what the setting does. Longer help goes in the "i" (`info`), at most 240 characters and one "How it works ↗" link. Never hide a warning in the "i": cost, data leaving the device and what cannot be undone stay in the subline.
- No marker button on a settings page. One neutral `ik-btn` per block, everything else `ik-btn--ghost` or `--sm`. A destructive action is a ghost button that asks in place.
- Nobody types a path: `folderPicker`, `folderChips`. Times are `timeRange`, numbers `numberField` with the unit inside, shortcuts `hotkeyField`.
- Instructions are links or buttons that go there: `link`, `obsidianTabButton` ("Open Editor settings"), `openSettings(app, otherPluginId)`.
- `jargonIn(text)` lists the words that never appear outside Advanced or an "i" (env, data.json, PATH, schema, JSON, IMAP, …). Keep the page's words in one table and test them, as Objects does (`COPY` in `src/settings.ts`, checked in `test/kit-settings.test.mjs`).
- Every control ends at the row's right padding (16 px), so the controls line up down the page: text fields, folder pickers and selects fill the 240 px column, toggles, buttons and links sit at its right edge. Below a 520 px pane (`--ik-set-narrow`) a row stacks by the control column's own flex-basis (since kit 1.1.1). No container query and no ResizeObserver on a settings page: either can make Obsidian log "ResizeObserver loop completed with undelivered notifications". A plugin's own additions that must measure read sizes in the observer, write in a `requestAnimationFrame`, and only when something changed.
- Hide with the `hidden` attribute. Since kit 1.1.2 `settings.css` keeps anything with it hidden inside the page, and since 1.1.4 any element with an `ik-` class wherever it sits (a row outside the page is also Obsidian's `.setting-item`), although the plugin kit gives buttons, fields and chips a display of their own (a confirm-in-place's button, "↺ Default", a reset button). A plugin's own additions hide the same way.
- Draw through the element (`el.doc`, `el.win`), never `document` or `window`: Obsidian 1.16 draws phone settings in their own document. The kit does; so must a plugin's own additions.

### API

Call `useObsidian` once, then draw in `display()`.

| Function | What it does |
| --- | --- |
| `useObsidian({ Setting, setIcon, setTooltip, FuzzySuggestModal, Menu, Platform })` | hands the kit Obsidian's classes (the kit imports nothing) |
| `settingsPage(containerEl, pluginId)` | the tab's root: the `ik-set` scope, 720 px wide |
| `header(page, { title, lede, icon, place, version, links, deps })` | the page header |
| `banner(page, { text, action })` | a blocker, with its fix |
| `group(page, { name, lede?, info?, id? })` → `{ el, head, body }` | a heading outside one card; rows go in `body` |
| `setRow(body, { name, sub?, info?, link?, stack? })` → Setting | a row on Obsidian's `Setting`; add the control to what it returns |
| `toggleRow(body, { name, sub, info?, value, onChange })` | a toggle row whose label toggles too |
| `info(after, { label, text, link? })` / `tip(...)` | the "i": focusable, tooltip after 300 ms hover or at once on focus, Escape closes, tap-to-expand on touch |
| `connectBlock(page, { service, name, logo, state, status, action, token?, foot? })` → `{ el, body, button, secret, setState }` | a service: states `off`, `checking`, `on`, `error`, `partial`; anchor `connect-<service>` |
| `secretField(host, { saved, label, onSave })` | a pasted key; once saved, "•••• saved on this device" and Replace, never the value |
| `advanced(page, { pluginId, sub?, title?, open? })` → `{ el, body }` | the fold, its open state per plugin and device (localStorage) |
| `select`, `segmented`, `numberField`, `timeRange`, `folderPicker`, `folderChips`, `hotkeyField`, `dayPicker`, `list`, `keyTable`, `empty` | the controls (pass a Setting to put one in its control column) |
| `link(host, { text, href })` | a link; "↗" marks an outside page |
| `openObsidianTab(app, tabId, filter?)`, `obsidianTabButton(host, { app, tab, label })` | Obsidian's own settings tabs ("editor", "hotkeys" filtered) |
| `openSettings(app, pluginId, anchor?)` | another (or this) plugin's tab, scrolled to `anchor` with the focus on its first field |
| `confirmInPlace(button, { ask, confirm, run })` | asks in place, not in a modal |
| `readKeyStore(app, fallback?)`, `writeKeyStore(app, ks)`, `onKeyStoreChange(app, plugin, cb)`, `keysRow(body, { app, current })` | where keys are kept: one suite setting in `.icor-for-life/suite.json`, shown in each plugin's Advanced |
| `searchableSettings(tab, { name, draw, rows })`, `searchDefinition(row)`, `searchRowsOnce(rows)`, `settingKey(def, i)`, `duplicateSettingKeys(defs)` | Obsidian 1.13+'s settings search: the page as one definition and every setting beside it (see below, kit 1.1.4) |
| `parseTime`, `chordOf`, `chordCaps`, `segFits`, `tipPlace`, `numberIn`, `rangeText`, `jargonIn` | the pure parts, for tests |

### Example (TypeScript)

```ts
import { FuzzySuggestModal, Menu, Platform, PluginSettingTab, Setting, setIcon, setTooltip } from 'obsidian';
import { advanced, connectBlock, folderPicker, group, header, keysRow, readKeyStore, setRow, settingsPage, toggleRow, useObsidian, type KitObsidian } from './icor-kit';

useObsidian({ Setting, setIcon, setTooltip, Menu, Platform, FuzzySuggestModal: FuzzySuggestModal as unknown as KitObsidian['FuzzySuggestModal'] });

class PlannerSettings extends PluginSettingTab {
  display() {
    const s = this.plugin.settings;
    this.containerEl.empty();
    const page = settingsPage(this.containerEl, this.plugin.manifest.id);
    header(page, { title: 'Planner', lede: 'Plan your week on one board.', icon: 'calendar-days', version: this.plugin.manifest.version,
      links: [{ label: 'How it works', href: 'https://myicor.com/obsidian' }] });

    const start = group(page, { name: 'Connections' });
    const todoist = connectBlock(start.body, {
      service: 'todoist', name: 'Todoist', logo: 'check-circle', state: 'off', status: 'Not connected',
      token: { label: 'Todoist API token', connect: (t) => this.plugin.connectTodoist(t),
        steps: [{ text: 'Open Todoist\'s developer page', href: 'https://app.todoist.com/app/settings/integrations/developer' }, 'Copy your API token', 'Paste it here'] },
      foot: { disconnect: { ask: 'Disconnect Todoist? Tasks already here stay.', run: () => this.plugin.disconnectTodoist() } },
    });
    // later: todoist.setState({ state: 'on', status: 'Connected as Alex Rivera · synced 2 min ago', action: { label: 'Sync now', run: () => this.plugin.sync() } });
    toggleRow<Setting>(todoist.body, { name: 'Two-way sync', sub: 'Ticking a task here also completes it in Todoist.', value: s.twoWay, onChange: (v) => this.plugin.set({ twoWay: v }) });

    const board = group(page, { name: 'Board' });
    toggleRow<Setting>(board.body, { name: 'Show weekend', sub: 'Saturday and Sunday as columns.', value: s.weekend, onChange: (v) => this.plugin.set({ weekend: v }) });

    const adv = advanced(page, { pluginId: this.plugin.manifest.id });
    const paths = group(adv.body, { name: 'Folders and keys' });
    folderPicker(setRow<Setting>(paths.body, { name: 'Planner folder', sub: 'Where the board keeps its notes.' }),
      { app: this.app, value: s.folder, defaultValue: '07 Planner', onChange: (p) => this.plugin.set({ folder: p }) });
    void readKeyStore(this.app, { where: s.secretsBackend, envFile: s.envFilePath }).then((ks) => keysRow<Setting>(paths.body, { app: this.app, current: ks }));
  }
}
```

### Example (plain JavaScript, hand-written `main.js`)

```js
const obsidian = require('obsidian');
IcorKit.useObsidian(obsidian);

class FocusSettings extends obsidian.PluginSettingTab {
  display() {
    this.containerEl.empty();
    const page = IcorKit.settingsPage(this.containerEl, this.plugin.manifest.id);
    IcorKit.header(page, { title: 'Focus', lede: 'See where your attention goes.', icon: 'target', version: this.plugin.manifest.version });
    const start = IcorKit.group(page, { name: 'Start here' });
    IcorKit.select(IcorKit.setRow(start.body, { name: 'How far back', sub: 'The days your attention is counted over.' }),
      { options: [['7', 'A week'], ['30', 'A month']], value: String(this.plugin.settings.days), onChange: (v) => this.plugin.set({ days: Number(v) }) });
    const adv = IcorKit.advanced(page, { pluginId: this.plugin.manifest.id });
    IcorKit.folderChips(IcorKit.setRow(adv.body, { name: 'Excluded folders', stack: true }),
      { app: this.app, values: this.plugin.settings.excluded, onChange: (v) => this.plugin.set({ excluded: v }) });
  }
}
```

### A view that asks at the moment of need

```ts
empty(viewEl, { title: 'Connect Todoist to see your tasks', action: { label: 'Connect Todoist', run: () => openSettings(this.app, 'icor-for-life-planner', 'connect-todoist') } });
```

### Obsidian's settings search

Obsidian 1.13 and newer index a settings tab for its search from `getSettingDefinitions()` only, and draw the tab from it (`display()` is not called while it returns definitions). Rows drawn in `display()` are not searchable there, however they are built. Since kit 1.1.4, `searchableSettings(tab, { name, draw, rows })` gives a tab both at once (the way Canvases 1.3.1, PDF Annotation 1.3.1 and Scratchpad 1.3.0 first did it by hand):

- first one definition that draws the kit's page (`draw`, not listed by the search),
- then every setting as an ordinary definition with the same name and subline as on the page, its search words (`aliases`), and the control Obsidian draws in a search result (`{ type: 'toggle', key }`, `{ type: 'dropdown', key, options }`, `{ type: 'text', key, validate }`, …), read and written through the tab's `getControlValue` and `setControlValue`. A row without a control is still listed by name.

In the tab only the page shows (`settings.css` hides Obsidian's rows through `.ik-set-tab--search`); in the search results Obsidian's rows show and work as they are.

How a plugin adopts it:

1. Move the page out of `display()` into `drawPage(containerEl)`, which must **not** empty the container (Obsidian's rows for the search are in it). `display()` stays for Obsidian before 1.13: `containerEl.empty(); this.drawPage(containerEl)`. To redraw the page later, remove the tab's `.ik-set` child and call `drawPage` again (never `display()` on 1.13+).
2. List the rows once: a COPY entry fits as it is (`{ name, sub }`; its `info`, `stack` and `adv` are ignored), plus `control` where Obsidian has one. Hide what does not apply with `visible`.
3. Return them: `getSettingDefinitions() { return searchableSettings(this, { name: 'Focus', draw: (el) => this.drawPage(el), rows }); }` (in TypeScript, cast to `ReturnType<PluginSettingTab['getSettingDefinitions']>`).
4. Override `getControlValue(key)` / `setControlValue(key, value)` when the settings are not `this.plugin.settings[key]`, or a change must do more than save. Route the page's own controls through the same setter, so a change behaves the same from either place.

Every definition has its own key (since kit 1.1.5). Obsidian keys a definition by its `id`, else `ctrl:<control key>`, else `name:<name>`, and logs every key it meets twice as an error ("duplicate setting key … may cause unexpected behavior when re-rendering"). So `searchableSettings` gives each row an `id`: the row's own `id`, else its `group` and name (`group: 'Todoist'` on a Token row gives "Todoist · Token"), else its name, numbered if it still repeats. Rows whose control is the same setting (one switch shown in every service's block, a format shown twice) are listed once: the row marked `primary: true`, else the first, with the others' names as its search words. Give rows of one name in different blocks a `group`. A plugin's test checks its definitions with `verifySettingKeys(tab.getSettingDefinitions())` from `test/icor-kit.verify.mjs` (or the kit's `duplicateSettingKeys`), which fails on any key Obsidian would meet twice.

Objects' tab (`src/settings.ts`, `searchRows` and `setToggle`) is the working example.

## The nav contract (kit 1.6.0)

ICOR Interface 1.8.0 draws the App navigation, a tab in the left sidebar beside Files (ICOR-67). A plugin with a place there may expose `api.navItem(place?)` and say when its answer changes:

```ts
api.navItem = (place?: string) => ({ meta: '4 bots', state: null, children: [{ id: 'scout', label: 'Scout', face: 'S', state: 'working', open() {} }], open(newTab) {} });
IcorKit.navChanged(app, 'icor-for-life-chat');            // fires 'icor:nav-changed' with the plugin id
IcorKit.appNavOpen(app);                                    // an App navigation tab is open (Connect drops its band)
```

- `meta` is quiet text on the right (a count is a string of digits; 0 shows nothing); `metaLabel` says it in words.
- `state`: `working` (a thin ring), `needs-you` (the view's one marker dot), `stopped` (a ×), or none. `dot` (an account row): `filled`, `ring`, `marker`.
- Interface checks the shape (`navItemOf` returns null for a missing method, an error or another shape) and falls back to the plugin's ribbon item, so every pairing of versions keeps working.

### Sessions, rooms and faces (kit 1.6.1, ICOR-72)

Feedback, 5 Dec 2026: "I like that AI shows up in the navigation. but then we should show the nested sessions too". A child (a bot) may carry its sessions, and the item its rooms:

```ts
api.navItem = () => ({
  meta: '4 bots', viewType: ['icor-chat-view', 'icor-chat-group-view'],
  children: [{
    id: 'Scout', label: 'Scout', face: 'S', faceIcon: 'aic-bot-face-1x2y3z', lead: false, state: 'working',
    sessions: [
      { id: 'Scout', name: 'Main', kind: 'main', state: null, updatedAt: 1796316000000,
        match: { viewType: 'icor-chat-view', state: { bot: 'Scout', nested: null, group: null } }, open(newTab) {} },
      { id: 'Scout#garden-shed-plan', name: 'Garden shed plan', kind: 'nested', state: 'working', updatedAt: 1796317000000,
        match: { viewType: 'icor-chat-view', state: { bot: 'Scout', nested: 'garden-shed-plan' } }, open(newTab) {} },
    ],
    open(newTab) {},
  }],
  rooms: [{ id: 'group:garden-shed-build', name: 'Garden shed build', kind: 'room', bots: ['Holista', 'Scout'], state: 'needs-you',
    match: { viewType: 'icor-chat-group-view', state: { group: 'garden-shed-build' } }, open(newTab) {} }],
  open(newTab) {},
});
```

- **`faceIcon`**: the bot's own face as an icon id the plugin registered with Obsidian (`addIcon`): a still drawing in its own colours, drawn 18 px and never animated. `faceSrc`: a picture's resource URL. `face` (letters) stays the fallback for an older plugin, and an older Interface ignores both. A shape in the marker colour carries `is-marker` in its SVG; Interface draws it in the text colour, because the navigation's one marker is a state, not a face.
- **`sessions`**: `id` unique among every session and room of the item, `name`, `kind` (`main`, `nested`, `room`), `state` (`working`, `needs-you`, `stopped`, `failed`, or none), `updatedAt` (ms), `bots` (a room's members, by child id), `match` (the view type and the state values that mean this session is in front; `null` means the key must be absent), `open(newTab)`.
- **Order and "N more"**: `navSessionsOrdered` puts the main chat first, then the most recent; `navSessionsShown(list, { max: 5, keep })` shows the first five others and any of `keep` further down (the session in front, the one with the marker), the rest under "N more".
- **One marker**: `navMarkerSession(item)` is the first session that needs you in the order the navigation lists them (the children's sessions, then the rooms). Only that row, or the folded row that holds it, wears the marker; the others that need you show the dot in the text colour.
- **In front**: `navSessionOf(item, viewType, state)` names the session whose `match` fits the view in front, so its row lights. `navStateOfAll(states)` is what a folded row says for its sessions (needs-you, else working).
- `navItemOk` checks `sessions` and `rooms` like `children`: a session in another shape fails the item, and Interface falls back to the plugin's ribbon item. An older Interface ignores both fields and keeps its bot rows.

## The segmented control and the work states (kit 1.8.0)

One segmented control for every plugin (ICOR-70, feedback, 5 Dec 2026: "tabs like this are not properly INKLINERL designed yet ... ensure that all the designs are properly refactored and uses common tokens"). The look is INKLINE's plugin kit `.ik-seg` (plugin kit 2.2.0, `vendor/ik-kit.css`), so it reads the same with or without the theme.

```ts
const seg = segmentedControl(bar, {
  id: 'planner-pages', label: 'Planner views', value: 'week',
  options: [{ value: 'week', label: 'Week', key: 'W' }, { value: 'day', label: 'Day', key: 'D' }],
  onChange: (v) => this.go(v),
});                                // seg.set('day') without onChange; seg.value(); seg.focus()
```

- **Look (our own, rule 21):** a hairline track, the chosen segment a flat soft fill (`--ik-fill-2`; no raised shadow, rule 18), the others in text-2, hover `--ik-fill`. 32 px under a mouse, 44 px on touch (`--ik-touch`, rule 11); `size: 'sm'` is 28 px for a bar inside a panel head; `fill` shares the width; `scroll` scrolls sideways.
- **Keys are quiet hints (rule 10):** `key` goes into `aria-keyshortcuts` and the segment's tooltip ("Week · W"), never a digit glued to the label. The plugin handles the key; the kit claims none.
- **Keyboard:** one Tab stop (the chosen segment, roving tabindex); ← → ↑ ↓ move and choose (`manual: true`: move only, Enter or Space chooses), Home and End, disabled segments skipped. A redraw after a keyboard choice puts the focus back (`id`).
- **Roles:** `role: 'tablist'` (views: tabs, `aria-selected`, `aria-controls` from `controls`) or `'radiogroup'` (filters and settings: radios, `aria-checked`). The settings page's `segmented()` is a radiogroup.
- **Icon-only:** `icons: true` (or an option's `iconOnly`): square segments; the label is the aria-label (Obsidian's tooltip shows it) and a hidden span for screen readers.
- **Counts:** `count` is a quiet tabular figure after the label.
- Context's segment bar is this control (`size: 'sm'`).

`statusGlyph(el, state, { title })` draws a work state (status-glyphs.js's seven, INKLINE feat/inklinerl 4b95a80): captured, open (Planned), started, paused, done, logged (Done and reviewed), dropped; `waiting` draws paused. The shape says the state; only done has a colour (`--ik-state-done`, green), the rest are the text greys (rules 21-22). The `--ik-state-*` tokens are the theme's (INKLINE 2.6.0) with fallbacks to Obsidian's variables. `segStep`, `segKeyTip` and `workStateOf` are the pure parts, for tests.

