# ICOR Objects

Your notes as connected objects, the ICOR way. It reads the structure of the vault from `_System/schema.json`:
every type of note, its folder, its template, its fields, the values a field allows, and the type each link points to.

- **@ while you write**: `@maren` lists Maren Okafor and every object whose name fits, of any type; `@person/Maren Okafor`, `@project/…`, `@book/…` narrow it to a type, and link an object or create it on the spot;
  Enter or Tab completes the type. A word that is no type yet (`@tool`) offers to add it as a new type.
- **Days**: a day in words after @ (`@yesterday`, `@next thursday`, `@in 3 days`, `@3.12.`, `@gestern`) links that
  day's daily note, `[[2026-12-03]]`. A day link reads as the day (a calendar and "Thu, 3 Dec 2026") and opens it. A
  daily note shows its week above the title and the date in words; its backlinks list every block that mentions it.
- **New object**: pick a type (journal entry, Key Element, goal, project, topic, habit, person, company, note,
  document, source, or one you added), give it a title, fill only what the schema requires (closed values as a
  choice, links picked from notes of the right type), and it is created from its template in its folder. All by
  keyboard: Enter moves on, ⌘↵ creates.
- **New object type**: name, Inner or Outer World, folder, icon and a few fields. It is written to the schema with a
  template and a folder, gets a colour, and the scripts and your AI take it from there.
- **Tables**: `05 Databases/Objects.base` holds every object, with a view per type; a type you add gets its view there and a base
  in its folder. Show all objects (a table per type) opens one; the panel's All … button opens the open note's.
- **Delete this object**: says how many notes link to it, then moves it to the trash (Obsidian's trash setting). A
  type you added can be removed in the settings while it has no objects.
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
- **Bases that read like objects**: in every base, each row's name has its type's icon and colour, links are their objects'
  pills, a column of links shows its type in the header, and the Type column is the type's badge (a click changes the type).
- **Goals and what carries them**: after the ICOR method, a Goal is carried by Projects and Habits. A Goal's badge row
  shows each Project and Habit that links to it; with none yet, + Project and + Habit start one already linked.
  A Habit shows its rhythm, its streak and the last day it was done, from the Planner's log.
- **Typed links**: a link shows the colour and icon of the type it points to, while you write and in reading view.
- **Readable properties**: a property's name reads as words ("Key Elements"), with an icon for what it holds: a link,
  the icon of the type it points to in its colour; one of a list, a list to pick from. A link in a property is its
  object's pill, by the note's name even when the link was written with its folder path. Nothing in the note changes.
- **Add a link**: links the open note to a note of the type that field points to.
- **Make this line an object** (command, editor menu, or the sparkle in the panel): a line of writing becomes an
  object. The line keeps its words and gains `→ [[the new note]]`; a daily note records it in `processed_into`.
- **Connections**: a panel with what the open note links to, field by field, and what links to it, grouped by type
  (journal entries, My Life, notes, sources with their unread count, people).
- **The day's page**: on a daily note (Obsidian's own Daily notes opens it) the panel shows every line, ready to
  become an object, what you made that day, and what is planned.
- **Skills for AI tools**: keeps `.agents/skills` and `.claude/skills` in step with `09 AI/Skills` on every computer.

Without `_System/schema.json` it uses the schema it was built with.

## What it touches

- **Notes you create or change through it**: a new object from its template
  in its type's folder (creating the folder if needed), the fields you fill,
  a link added to a line you turned into an object (and `processed_into` on
  that day's note), a note moved to its type's folder when you change its
  type. Deleting an object moves it to the trash your Obsidian settings name.
- **`_System/schema.json`, `_System/Templates` and the bases** in
  `05 Databases` when you add, edit or remove an object type, and the schema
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

**It makes no network connection and starts no process.**

## Development

`npm run gate` runs the typecheck, the build, the lint and the tests.

## Part of the ICOR for Life suite

ICOR Objects is one of the plugins of ICOR for Life: your life and work in Obsidian as plain markdown, organised by ICOR (Input, Control, Output, Refine). Each plugin works on its own. Together they work best, because they share one structure for your notes, one look and one place for your AI.

- **ICOR Objects** (this plugin): your notes as connected objects, each of the right type in its folder.
- [ICOR Journal](https://github.com/myICOR/icor-for-life-journal): your journal entries as a calm journal you can browse.
- [ICOR Planner](https://community.obsidian.md/plugins/icor-for-life-planner): your week on one board, with tasks, starred email and calendars.
- [ICOR AI Chat](https://community.obsidian.md/plugins/icor-for-life-chat): a chat panel and bots that work from your vault.
- [ICOR Connect](https://community.obsidian.md/plugins/icor-for-life-connect): your myICOR membership inside your vault.
- [ICOR Canvases](https://community.obsidian.md/plugins/icor-for-life-canvases): ink, nested canvases, and where every note sits on them.
- [ICOR Focus](https://community.obsidian.md/plugins/icor-for-life-focus): a map of where your attention goes.
- [ICOR Outliner](https://community.obsidian.md/plugins/icor-for-life-outliner): lists that behave like an outline.
- [ICOR PDF Annotation](https://community.obsidian.md/plugins/icor-for-life-pdf-annotation): highlights on a PDF as notes in your vault.
- [ICOR Scratchpad](https://community.obsidian.md/plugins/icor-for-life-scratchpad): a floating scratchpad behind a shortcut you pick.
- [ICOR SQLite Viewer](https://github.com/myICOR/icor-for-life-sqlite-viewer): the SQLite databases in your vault, read-only, with dashboards.
- [ICOR Terminal](https://community.obsidian.md/plugins/icor-for-life-terminal): a real terminal inside your vault.
- [ICOR Interface](https://community.obsidian.md/plugins/icor-for-life-interface): the vault's look in one place, drawn by the INKLINE theme.

They are made for the ICOR for Life vault, which sets up the folders, the note types and the AI they share. Get it, and learn the ICOR way, at [myicor.com](https://myicor.com).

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
