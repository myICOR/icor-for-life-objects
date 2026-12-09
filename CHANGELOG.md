# Changelog

All notable changes to ICOR Objects. Versions follow [Semantic Versioning](https://semver.org/).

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
