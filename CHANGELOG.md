# Changelog

All notable changes to ICOR Objects. Versions follow [Semantic Versioning](https://semver.org/).

## [2.5.1] - 2026-12-14

- Keep typing after a space in an @ search, including full names and titles with numbers. Choose an existing match or use “New … as…” to create a linked object from the whole title. This also works inside an open inline object.

## [2.5.0] - 2026-12-14

- Create and link contacts inside a meeting, continue writing after a task and fold empty details with Esc or the task arrow. Merge checks both notes again before writing and keeps recovery text in the plugin folder. Undo checks for later edits. The shared update guard coordinates reviewed changes across plugins.

## [2.4.3] - 2026-12-11

- **Merge into… updates your daily notes too** (Tom's decision, 11 Dec 2026). Links in daily notes to the object you merge now point to the one you keep, the same way as everywhere else: `[[Old]]` becomes `[[New|Old]]` and still reads "Old". They are listed in the preview with the other notes, and Undo puts them back as they were. A merge you start is your own change.

## [2.4.2] - 2026-12-11

Follow-ups to objects in every editor.

- **A canvas text card you are not editing** shows a line that became an object as its box, as a note does, not as Obsidian's embed with the file name. A note on a canvas card too.
- **Undo stays in its own card**: with two text cards of one canvas open, ⌘Z or the toast's Undo puts the words back into the card the object was made in.
- **The toast** sits inside an open dialog (ICOR Planner's task), never across its edge, and above a canvas's zoom bar instead of over it.

## [2.4.1] - 2026-12-11

Objects in every editor, not only in a note's own tab.

- **In ICOR Planner's task description**, in the task dialog and in the tray: `#` at a line's end opens the type menu, "Make this an object…" and the per-type commands turn a line into an object, and the new object links the task in `from`, as one made from a daily note links that note. `@`, typed links and hover cards work there as in a note. A task's own note is no longer left out; the Planner's week notes and routines still are.
- **In canvas cards**: a text card or a note on a card works like a note (the type menu, lines into objects, open objects). Only Tab into an object stays the canvas's own key there.
- **In pop-out windows** (ICOR Scratchpad's window, a tab dragged out): the type menu, the link list, the toast and the key hints open in that window, not in the main one.
- **Over a dialog**: the type menu, the link list and a peek sit over it (the menu layer, as Obsidian's own suggestions do), with the dialog's room to open in.
- **For the other ICOR plugins**: `api.editorExtensions()`, Objects' editor kit for an editor a plugin puts in its own page. Today it makes block ids (`^mgneu9`) quiet: hidden, except on the line the cursor is on. ICOR Planner 2.0.6 uses it for the task description.

## [2.4.0] - 2026-12-11

Merge one object into another, and every link follows.

- **Merge into…** on any object: from the command palette, the note's menu (right-click) or the Connections panel. Pick the object to merge it into: one of the same type, or a kind of it (a restaurant into a company).
- **See everything before it happens.** A preview lists every note and every link that changes, the old link struck through above the new one, and the links in daily notes that stay as they are.
- **The note is kept word for word.** The target takes the merged object's note under "Merged in: <name> (<date>)", its headings one level down, with the properties it had noted there.
- **Fields are combined.** List fields (tags, Key Elements, projects…) are joined, the target's own values stay, an empty field of the target takes the merged one's value, and the merged object's name becomes one of the target's aliases, so a search for it still finds it.
- **Every link follows.** `[[Old]]` becomes `[[New|Old]]` and still reads "Old"; `[[Old|x]]` becomes `[[New|x]]`; a link to a heading or a block keeps its part; path forms, Markdown links, links in properties and canvas cards change too. Links in code stay as they are.
- **Daily notes are never changed.** Their links to the merged object stay as they are; the preview says so.
- **One Undo.** The merged object goes to the trash, and the toast's Undo (or the command "Undo the last merge", also after a restart) brings it back and puts every note back as it was; a note you changed since is left as it is and named.
- The Connections panel's actions wrap to a second row in a narrow sidebar instead of cutting the last ones off.
- In Objects' pickers, a row with a folder line has its icon on the name's line.

## [2.3.1] - 2026-12-11

- Every open object hangs from a straight line under its icon, never a curve (Tom's correction to 2.3.0)
- A task's circle keeps the task's own colour again.

## [2.3.0] - 2026-12-11

Objects on the daily page, round 3: one look for every object, one column for their glyphs, and a way to open an object that sits inside a sentence.

- **Every open object looks the same.** A journal entry, a Key Element, a person, a project and a task all hang their properties and words from their glyph the same way: a thin line in the type's colour with a small curve from under the glyph. Before, only tasks had the curve.
- **One column for the glyphs.** Every object line starts with its type's glyph at the start of the line, inside the text, never out in the margin and never after the words, so the words of every object start at the same place, a task's included (its glyph is its circle, which you can tick). Objects inside an object do the same, one step further in. A long title wraps under its own words, and the glyph stays on its first line.
- **No type word at the end of the line.** The glyph already says what an object is; point at it to see the type's name. Change the type from the right-click menu.
- **Click an object in a sentence to peek at it.** A click on a person, a project or any object inside a line (made from your words, or a plain link to it) shows it over the daily note: its properties and its words, which you can change right there. ⌘↵ or Open opens it in a new tab, Esc closes it and your cursor is back where it was; a click elsewhere closes it too. ⌘-click still opens it in a new tab, and a click on its glyph (or ⌘.) still unfolds it under the line.
- **Words you make an object inside a sentence open the same way.** Select a name or a few words in a sentence and make them a person, a company or any object: it opens in the peek over the note, with your cursor in its words, just as a click on it does later. What you type meanwhile goes into it. A whole line you make an object still opens under the line.
- **An empty open object says "Write…".** An open object with no words yet shows a quiet "Write…" on its one empty line, also when you are not in it, so it reads as open and ready, never as blank room.
- **Making an object inside an object works again.** `#journal` (or any type) on a line inside an open Key Element, project or other object writes the new object into it again; since 2.1.0 the note was made but its link never reached the object around it.
- **Every open object hangs from a curved line**, a task made from a line with a mention too, with 8 px of room between the line and its box; the icon of a two-line "made" message sits on its first line.

## [2.0.3] - 2026-12-09

- **An artifact is made in the Workbench.** A new artifact (a dashboard, a mini app, a page your AI builds) is made in a folder of its own, `08 Workbench/<YYYY-MM-DD> <Title>/<Title>.md`, with `entry: <Title>.html` naming the page beside it, and opens at once like every new object. Name it in its title and its work folder follows. Objects reads this from the schema's `made_in`, so any type made in a work folder first works the same way. It is never made where finished artifacts are kept (`10 Files/Artifacts`): your AI files it there when you say it should last.
- **Artifacts stay where they are.** Keep files where they belong leaves an artifact's note, its page and the files it uses alone in its Workbench folder and in `10 Files/Artifacts/<Title>/`, and never sends a file to `10 Files/Artifacts`: no file type belongs there by its extension, so an `.html` or a note in the top folder still goes to the Inbox.
- **Changing a note's type to artifact leaves it where it is**, so a note is never parted from its page or moved into `10 Files/Artifacts`. Inline objects still never make an artifact.
- ICOR kit 1.15.1: the default schema follows the ICOR for Life folder of 9 Dec 2026: artifacts are made in `08 Workbench` and kept in `10 Files/Artifacts`, an artifact can be an `app`, and `10 Files/Artifacts` takes any file and notes.

## [2.0.2] - 2026-12-08

- ICOR kit 1.15.0: clean for the directory's source and CSS scan (Obsidian's createEl, no unnecessary type assertions, no text-decoration-color, clip-path, column-gap or :has in the settings look); nothing behaves differently
- The CodeMirror packages the plugin imports are listed in its devDependencies, the instant notice uses its messageEl, and the typed-link icon is made with Obsidian's createSpan
- Underlines, columns and indents written so the directory's CSS scan passes; nothing looks different

## [2.0.1] - 2026-12-08

- **⌘B and ⌘I work as in a note inside an object.** They turn bold or italic on and off again around the selected words, line by line for a selection over several lines, instead of adding more asterisks each time.
- **A name you make a person or company stays one name.** Selecting a name and choosing Person with `#` makes it a link in the sentence, also when the name was the whole line, so writing on after it never shows the name twice. Lines made earlier this way ("Name ![[Name]] and more words") show the name once too.

## [2.0.0] - 2026-12-08

- **The ICOR for Life 3.0 launch version.** Objects is rebuilt for the ICOR kit and the INKLINERL design, and works with inline objects in every note and the Context sidebar across the suite. Nothing in your notes, settings or data changes.

## [1.0.2] - 2026-11-30

### Added
- Videos have their own folder: a video that lands in the top folder goes to `10 Files/Videos`, no longer to `10 Files/Images`. A new video or document that lands among your images, where Obsidian puts what you paste, moves to its own folder; files already there are left alone. Links follow.
- The `files` map in the schema says which extension goes in which folder of `10 Files`; the plugin follows it, and a schema without one gets the same four folders.
- A new type, `video`: a note in `04 Notes/Videos` for a video you keep, pointing at its file, like a document for a PDF.

### Changed
- The setting "Keep the top folder clear" is now "Keep files where they belong".

## [1.0.1] - 2026-11-30

### Changed
- The README has a section on the ICOR for Life suite: what each plugin does, where to get it, and that they work best together.

## [1.0.0] - 2026-11-30

The first public release, under the PolyForm Shield License 1.0.0 (see `LICENSE`).

ICOR Objects turns your notes into connected objects, the ICOR way: create any type from its template in its folder, link only to the right kind of note, turn a line into an object, and see what a note connects to. Part of the ICOR for Life suite.

It makes no network connection and starts no process.
