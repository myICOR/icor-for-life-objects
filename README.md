# ICOR Objects

**Beta.** ICOR for Life 3.0 is in beta: it shows how the ICOR methodology works in Obsidian, and it will change as we learn. An update can bring breaking changes; before a breaking update touches your notes, ICOR for Life tells you what changes, makes a backup and waits for your OK.

**Works best with the ICOR for Life folder.** ICOR Objects is part of the ICOR for Life suite, and it is built for the free ICOR for Life folder: the scaffold with the folders, the schema, the templates and the AI instructions the plugins share. Get it at [myicor.com/obsidian](https://myicor.com/obsidian). In a vault without that folder, some features won't find what they expect, and things may not work as this README describes.

Your notes as connected objects, the ICOR way. It reads the structure of the vault from `_System/schema.json`:
every type of note, its folder, its template, its fields, the values a field allows, and the type each link points to.

- **@ while you write**: `@maren` lists Maren Okafor and every object whose name fits, of any type; `@person/Maren Okafor`, `@project/…`, `@book/…` narrow it to a type, and link an object or create it on the spot;
  Enter or Tab completes the type. A word that is no type yet (`@tool`) offers to add it as a new type.
- **Days**: a day in words after @ (`@yesterday`, `@next thursday`, `@in 3 days`, `@3.12.`, `@gestern`) links that
  day's daily note, `[[2026-12-03]]`. A day link reads as the day (a calendar and "Thu, 3 Dec 2026") and opens it. A
  daily note shows its week above the title and the date in words; its backlinks list every block that mentions it.
- **New object, no dialog** (1.18.0): pick a type (the three you make most come first), and the note opens at once
  from its template in its folder as "Untitled <type>", the cursor in its title. Type a title and press ↵ (or just
  leave the title): it is renamed. Under the title only the fields the type needs and uses most, a closed list as
  quiet words with a default (a note is an Idea, a project a Draft); every field in Context. Esc right away, or
  closing it untouched, sends it to the trash. "New project", "New person", … skip the picker; no default hotkeys
  (⌘⇧N suits New object). A line made into an object, or a task, is made at once with a toast (Open or Edit, Undo).
- **New object type**: name, Inner or Outer World, folder, icon and a few fields. It is written to the schema with a
  template and a folder, gets a colour, and the scripts and your AI take it from there.
- **Tables**: `11 Databases/Objects.base` holds every object, with a view per type; a type you add gets its view there and a base
  in its folder. Show all objects (a table per type) opens one; the panel's All … button opens the open note's.
- **Delete this object**: says how many notes link to it, then moves it to the trash (Obsidian's trash setting). A
  type you added can be removed in the settings while it has no objects.
- **Merge into…**: merges one object into another of the same type (or a kind of it), from the command palette, the
  note's menu or the Connections panel. A preview lists every link that changes, note by note, before anything is
  written. The target takes the other's note word for word under "Merged in: <name> (<date>)", its headings one level
  down; list fields are combined, the target's own values stay, and the old name becomes one of its aliases. Every
  link follows: `[[Old]]` becomes `[[New|Old]]`, so it reads as before, and `[[Old|x]]` becomes `[[New|x]]`; path
  forms, Markdown links, links in properties and canvas cards too. Daily notes are never changed: their links stay as
  they are, and the preview says so. The merged object goes to the trash; Undo the last merge puts everything back.
- **Type badge**: every object shows its type above its title, its icon in its colour. Click it, or use Change object
  type… (command palette, the note's menu), to change it: the note moves to its type's folder and gains its fields.
  The raw `type` property is hidden in Properties (a setting shows it); typing over it opens the same change, and a
  value that is no type is put back.
- **Edit a type**: its name, icon, colour, folder and properties (text, one of a list, links), from the badge's menu,
  a right-click on its view in a base, the command Edit object type…, or the settings. A property renamed or taken out
  shows how many notes it touches and asks first; nothing is deleted from a note.
- **Option pickers**: click a property whose type gives it a list (Type, Status, Kind, Format…) or links to a type
  (People, Key Element, Companies…) and a list opens under it: every option with the current one ticked, searchable,
  ↑↓ and Enter, ticks for several values; each note in a link list shows its type's icon in its colour (INKLINE's picker row, as in every Objects picker). Type a new word to add it as an option (written into the type in
  `_System/schema.json`), or a new name to create that note on the spot. A value outside the list stays as it is,
  marked, with Add to options and Replace…. The same pickers are in the badge's menu and, for the fields a note gains,
  in Change object type…. They work in a note's properties and in the File properties side pane. Alt-click, or Esc in the list, types freely; a setting turns them off. Properties stay plain
  YAML. In a base, a cell with a list or links opens the same picker for its row's note (the view needs its Name column).
- **Bases that read like objects**: in every base, each row's name has its type's icon in its colour and reads as the note's
  name ("Company", not "Company (Key Element)"), links are chips with their type's icon, a status is its shape and a word
  ("Started", "Open"), a date reads "Fri 4 Dec", group heads and the count say words ("13 goals"), cards the same, a column
  of links shows its type in the header, and the Type column is the type's badge (a click changes the type). Editing works
  as before: the words lie over Obsidian's own editor.
- **Goals and what carries them**: after the ICOR method, a Goal is carried by Projects and Habits. A Goal's badge row
  shows each Project and Habit that links to it; with none yet, + Project and + Habit start one already linked.
  A Habit shows its rhythm, and, from ICOR Planner, its streak and the last day it was done.
- **Typed links**: a link shows the colour and icon of the type it points to, while you write and in reading view.
- **Typed preview cards**: when Obsidian's Page preview would show a note whose type is in the schema, you see the
  object's card instead: its type badge, its title, its type, its `description` (when its type has one) or its first
  words (three lines at most), then when it last changed ("Today", "Yesterday", "2 Dec") and by whom ("· AI" when that
  day's AI log names the note after the change, else "· You"; a note a plugin keeps, like a synced task, shows the day
  alone), and "↵ open". Click the card to open the note (⌘ / Ctrl-click: a new tab); Escape closes it. Its "Full
  preview" button, or ⌘ / Ctrl while you hover (when Page preview does not already ask for that key), shows Obsidian's
  usual preview. Page preview's own settings still decide when a preview shows. Untyped notes, PDFs, pictures, and
  links to a heading or a block keep Obsidian's preview; the setting "Typed preview cards" (Look) turns the cards off,
  and with Objects off Obsidian's preview is back as it was.
- **One type badge**: a type's icon in its colour in a rounded square (the ICOR kit's, which the other plugins draw too once they carry kit 1.2.0, and the
  other plugins): in the Connections panel, the @ suggestions, New object's list of types, the note pickers and the
  preview card.
- **A colour per type, from the schema**: a type wears its `color` from `_System/schema.json` (a key of its `palette`:
  goals and projects purple, habits and the Planner's notes pink, the journal and the daily notes blue, notes and
  contacts green, the AI's notes orange), else the stage of the folder it lives in. Icons, chips, the badge, the
  Connections panel, "Made today", the New object and "Make this line into…" lists and the @ suggestions all show it.
- **Folders from the vault**: the daily notes folder is Obsidian's Daily notes setting (or the schema's), every type's
  folder is the schema's; the plugin writes no folder name in. Settings can name another daily notes folder.
- **Readable properties**: a property's name reads as words ("Key Elements"), with an icon for what it holds: a link,
  the icon of the type it points to in its colour; one of a list, a list to pick from. A link in a property is its
  object's pill, by the note's name even when the link was written with its folder path. Nothing in the note changes.
- **Add a link**: links the open note to a note of the type that field points to.
- **Make this line an object** (command, editor menu, or the sparkle in the panel): a line of writing becomes an
  object. The new object starts with what the line already links, each in the field for its type: the people,
  projects and topics, and the Key Element. A journal entry about a person starts as an Interaction, any other as a
  Thought. Only the line itself is carried, with its own links. The line keeps its words and gains
  `→ [[the new note]]`; a daily note records it in `processed_into`. A journal entry's file is named by its day and
  up to eight words of what it is about, never ending on a small word like "the" or "about"; the line's link shows
  the words themselves (`→ [[2026-12-02_coffee-with-alex|Coffee with Alex]]`), and so do the panel's chips.
- **Inline objects in every note** (1.21.0): in any Markdown note (a daily note, a journal entry, a note, a project, a
  person, a meeting), ` #type` at the end of a line or the command turns the line into an object shown open in place;
  an embedded object reads as its box in editing and reading view, ⌘. folds the innermost object the cursor's line
  belongs to, and objects nest inside objects up to four levels (an object never opens inside itself: a quiet "Already
  open above" row instead). Not in the templates and system folders, the Planner's own task files, canvas or bases.
- **Make this line a task** (with ICOR Planner): Task is second in the list, after Journal entry, and in the editor
  menu and the command palette. A small dialog holds what to do, when ("tomorrow morning", "friday", "15.12.") and how
  long, read from the line by the Planner's own parser ("Order roof felt tomorrow morning 30m" becomes the task
  "Order roof felt", tomorrow morning, 30 min), each editable. It shows what the task links to: the first project the
  line links, else its goal or Key Element, else the note; click it to choose another. With a Planner that keeps
  Tasks and Speedies, a small **Task · Speedy** switch says which it is (a Speedy takes under 15 minutes and is done
  with the others in a batch): set from the line ("speedy", or a time under 15 minutes), it follows how long you say
  it takes until you pick one yourself, by a click, the arrow keys, T or S. Enter creates it in your Planner. The line
  gains `→ [[the task]]`.
- **New journal entry**: ICOR Journal's, at once (1.18.0): Objects hands it what a line knows (its words, its people,
  topics, projects, Key Element; an entry about a person is an interaction).
- **Daily notes stay blank**: a daily note shows no Properties box, while editing or reading, even after a line was
  carried on. The record stays in the file. Obsidian's "Show file properties" shows it, as does the command "Show or
  hide the properties of daily notes" and the setting "Hide properties in daily notes".
- **Connections**: a panel in the right sidebar (it places itself there when the vault has none; "Show connections" brings it back) with what the open note links to, field by field in words ("People", "Key Element"),
  and what links to it, grouped by type (journal entries, My Life, notes, sources with their unread count, people).
- **The day's page**: on a daily note (Obsidian's own Daily notes opens it) the panel shows every line, ready to
  become an object (its chips under its words once it links somewhere), what you made that day (by each note's
  `created` day, without folder pages), and what is planned.
- **Skills for AI tools**: keeps `.agents/skills` and `.claude/skills` in step with `09 AI/Skills` on every computer.

Without `_System/schema.json` it uses the schema it was built with.

## What it touches

- **Notes you create or change through it**: a new object from its template
  in its type's folder (creating the folder if needed), the fields you fill,
  a link added to a line you turned into an object or a task (and
  `processed_into` on that day's note), a note moved to its type's folder when you change its
  type. Deleting an object moves it to the trash your Obsidian settings name. Merging one object into
  another changes the target, every note that links to the merged one (never a daily note) and the canvases that
  show it, then moves it to the trash; the plugin keeps the last merge in `merge-undo.json` in its folder for Undo.
- **`_System/schema.json`, `_System/Templates` and the bases** in
  `11 Databases` when you add, edit or remove an object type, and the schema
  when you add an option to a property from its list. A property you
  rename or take out says how many notes it touches and asks first; nothing
  is deleted from a note.
- **Files that land in the top folder of your vault** (a screenshot, a
  download, a note an AI wrote there) are moved where they belong: pictures to
  `10 Files/Images`, videos to `10 Files/Videos`, sound to `10 Files/Audio`,
  documents to `10 Files/Documents` (as `files` in the schema says),
  everything else to the inbox, and links follow. A new video or document
  that lands among your images, where Obsidian puts what you paste, moves to
  its own folder too; files already there are left alone. On by default;
  switch off "Keep files where they belong" in the settings.
- **`.agents/skills` and `.claude/skills`** at the top of your vault, copies of
  `09 AI/Skills` for AI tools that look there. Only files that differ are
  written, nothing else in those folders is touched. On by default; switch
  off "Keep skill copies for AI tools".
- **Its own settings**, in the plugin's folder.

- **ICOR Planner**, when you make a line a task or a habit: Objects asks the Planner to
  create it (the Planner writes the task or habit note).
- **ICOR Journal**, when you make a line a journal entry: Objects opens the Journal's own
  dialog (the Journal writes the entry), then puts the line's words under Original Text.

**It makes no network connection and starts no process.**

## For other plugins

`app.plugins.plugins["icor-for-life-objects"].api` (`version` is the plugin's, `"1.4.0"`). Look for each method before
you use it; nothing you write may need Objects to stay readable.

- `schema()`: the vault's `_System/schema.json`, parsed; read again when it changes; the built-in one when the vault has
  none.
- `typeColor(type)`: `{ key, hex, textVar, color, text }`: `key` the palette key (`"teams"`, or `null` for a colour of
  the person's own), `hex` the colour, `textVar` the CSS value for its words (`var(--ik-place-teams, #8863F3)`), `color`
  and `text` with the theme's light and its text shade for dark and light mode; `null` for a type with no colour.
- `typeOf(file | path)`: the note's `type`, or `null` (templates are not objects).
- `createObject(type, { title, fields?, links?, body? })`: makes the object in its type's folder from its template, the
  same way New object does, and resolves to its path. `links` by field, as paths or names (`{ goal: ["03 My Life/Goals/Ride 4,000 miles.md"] }`);
  `body` goes under Original Text when the note has that section.
- `chooseAndCreate({ title?, allowedTypes?, context? })`: the "Make this line into…" list, then that type's dialog,
  filled in; resolves to `{ type, path }` or `null`. `allowedTypes` narrows the list (`"task"` for a Planner task;
  one type goes straight to its dialog). `context` is `{ path, text, links }` (the note and the words it comes from:
  their links prefill the dialog), or a word that only says where you are (`"canvas"`).
- `pickNote({ type, title? })`: the list of that type's notes with "New …" at the bottom; resolves to a path or `null`.
- `addLink(path, field, targetPath)`: writes a link into one of the note's link fields, as Add a link does (a list
  gains it once, a single field holds it alone); rejects for a field its type does not link with.
- `open("connections" | "table", { type? })`, `openConnections()`, `openTable(type?)`: Objects' own views.

Objects asks the other plugins the same way, and only through their `api`: a journal entry is ICOR Journal's
(`newEntry`: its own dialog, with what the line links and its words under Original Text), a habit and a task are ICOR
Planner's (`newHabit`, `addTask`); a habit's streak shows only when the Planner answers `habit(path)`, and a badge
opens the Planner or the Journal only through their `open`. Without them, Objects' own form makes a journal entry or
a habit from the schema, and the task choice, the streak and those badges' links are left out.

## The ICOR kit

`kit/` is the one place the ICOR for Life plugins read the vault's structure from: `schemaOf(app)`, `typeOf(app, file)`,
`folderOf(app, type)`, `stageOfFolder(app, path)`, `typeColor(app, type)`, `dailyFolder(app)` (Obsidian's Daily notes
setting, then the schema, then the earlier names), `kitFor(app, plugin)` for all of them bound to one vault, the
earlier folder names (`LEGACY_FOLDERS`, the only place they are written), `kitVersion`, and since kit 1.2.0 one type
badge for every plugin (`typeBadge(el, { type, size, app })`, sizes 20, 24, 28 and 40; its look `.ik-badge` in
`kit/settings.css`). It imports nothing, not
even `obsidian`. Each plugin carries a copy, so it stays standalone:

```sh
node kit/sync.mjs ~/projects/icor-for-life-<plugin>      # writes src/icor-kit/ and test/icor-kit.verify.mjs
```

A plugin with no build step (a hand-written `main.js`, no `tsconfig.json`: ICOR Planner, Interface, Connect) gets the
plain-JavaScript kit instead: `kit/dist/icor-kit.js` (ES2018, no imports, made by `node kit/build.mjs`), written into
its `main.js` between `/* ICOR kit: BEGIN … */` and `/* ICOR kit: END */` (the first time, right after
`'use strict';`). Its code then calls `IcorKit.kitFor(this.app, this)` and the other functions on `IcorKit`. The same
command does it; `--js` or `--ts` chooses by hand.

The copy's files start with a line naming the kit version; `verifyKit()` from `test/icor-kit.verify.mjs` (or running
that file) fails when the copy is not exactly that version. Never edit a copy: change `kit/`, raise `kitVersion`, run
`node kit/build.mjs` and `node kit/sync.mjs --record`, then sync. `node kit/sync.mjs --schema-from <schema.json>` makes the built-in schema
from a vault's. Objects uses its own copy in `src/icor-kit/`.

## Development

`npm run gate` runs the typecheck, the build, the lint and the tests.

## Part of the ICOR for Life suite

ICOR Objects is one of the plugins of [ICOR for Life](https://myicor.com/obsidian): your life and work in Obsidian as plain markdown, organised by ICOR (Input, Control, Output, Refine). Each plugin works on its own. Together they work best, because they share one structure for your notes, one look and one place for your AI.

- **ICOR Objects** (this plugin): your notes as connected objects, each of the right type in its folder.
- [ICOR Journal](https://github.com/myICOR/icor-for-life-journal): your journal entries as a calm journal you can browse.
- [ICOR Planner](https://community.obsidian.md/plugins/icor-for-life-planner): your week on one board, with tasks, starred email and calendars.
- [ICOR Agents](https://community.obsidian.md/plugins/icor-for-life-chat): a chat panel and bots that work from your vault.
- [ICOR Connect](https://community.obsidian.md/plugins/icor-for-life-connect): your myICOR membership inside your vault.
- [ICOR Canvases](https://community.obsidian.md/plugins/icor-for-life-canvases): ink, nested canvases, and where every note sits on them.
- [ICOR Focus](https://community.obsidian.md/plugins/icor-for-life-focus): a map of where your attention goes.
- [ICOR Outliner](https://community.obsidian.md/plugins/icor-for-life-outliner): lists that behave like an outline.
- [ICOR PDF Annotation](https://community.obsidian.md/plugins/icor-for-life-pdf-annotation): highlights on a PDF as notes in your vault.
- [ICOR Scratchpad](https://community.obsidian.md/plugins/icor-for-life-scratchpad): a floating scratchpad behind a shortcut you pick.
- [ICOR SQLite Viewer](https://github.com/myICOR/icor-for-life-sqlite-viewer): the SQLite databases in your vault, read-only, with dashboards.
- [ICOR Terminal](https://community.obsidian.md/plugins/icor-for-life-terminal): a real terminal inside your vault.
- [ICOR Interface](https://community.obsidian.md/plugins/icor-for-life-interface): the vault's look in one place, drawn by the INKLINE theme.

They are made for the ICOR for Life vault, which sets up the folders, the note types and the AI they share. Get it, and learn the ICOR way, at [myicor.com/obsidian](https://myicor.com/obsidian).

## Licence

Source available, not open source: this plugin is under the [PolyForm Shield License 1.0.0](LICENSE), held by Paperless Movement, S.L. (myICOR).

In plain words:

- **Use it for anything**: privately, at work, in your business, free of charge.
- **Change it** for your own use, and share your changes with the people you help.
- **Don't build a competing product or service on it**: no plugin, app, suite, course or coaching service, free or paid, that does what ICOR for Life or myICOR does. Coaching and setting up ICOR for Life for others is part of the myICOR membership.

Versions released before 0.26.1 stay under the MIT License, as they were published.

The licence covers the code only. "ICOR", "ICOR for Life", "myICOR" and "Paperless
Movement" are trademarks of Paperless Movement, S.L.; a fork needs its own
plugin id and name.

Contributions come in under the same terms as the project, the PolyForm Shield License 1.0.0, with a DCO sign-off on every commit.
