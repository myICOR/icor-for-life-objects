/* The ICOR for Life plugins the kit goes into: one row per plugin, the one place their kit paths live.
 *
 * kit/sync.mjs reads it (a plugin whose manifest id is here gets its row's paths; any other repository is detected as
 * before), kit/roll.mjs walks it. When a plugin moves its kit (a hand-written main.js split into src/ modules, say),
 * change its row here and nothing else.
 *
 *   name     what --only and --plugin take (aliases: other names for the same)
 *   id       the manifest id
 *   dir      its worktree, inside the worktrees folder (ICOR_WORKTREES, default ~/projects/_w)
 *   kit      { ts: '<folder>' }  the TypeScript copy goes in that folder (src/icor-kit: index.ts, …, kit.json), or
 *            { js: '<file>' }    the plain-JavaScript kit goes between ICOR kit: BEGIN and END in that file
 *   styles   the plugin's built styles.css, from its repository (default: styles.css at the top): where a plain-
 *            JavaScript kit's settings look and INKLINE's plugin kit go, and what icor-kit.verify.mjs checks; a kit in
 *            src/ never moves it
 *   tests    the folder icor-kit.verify.mjs goes in (and the tests whose kit-version pins roll updates)
 *   gate     the command that must pass before a commit (default: npm run gate, or npm test without a gate script)
 *   branch   'feat/*': the worktree must be on its newest feat/* branch (default: whatever branch it is on)
 *   version  'patch' (default): x.y.z → x.y.(z+1) in manifest.json, package.json, package-lock.json, versions.json, a
 *            CHANGELOG section and docs/releases/<v>.md when that folder exists; 'test-build': the release stays
 *            (manifest x.y.z), the next test build x.y.z-test.N gets a "### Changed (x.y.z-test.N)" section under the
 *            release's CHANGELOG heading and its files in dist-test/<v>/ (main.js, manifest.json, styles.css, SHA256SUMS)
 *   bundled  blocks of a styles.css the plugin keeps by hand, copied from a synced file after each sync:
 *            { file, from, begin, end, header } (header: true drops the copy's one-line "ICOR kit x" header first)
 */
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

/** The folder the worktrees live in. */
export const worktrees = () => resolve(process.env.ICOR_WORKTREES || join(homedir(), 'projects', '_w'));

const HOLISTA_KIT = '/* ==== INKLINE PLUGIN KIT (vendor/ik-kit.css, copied as is; never edit here, test/kit.test.mjs checks it) ==== */';
const HOLISTA_KIT_END = '/* ==== END INKLINE PLUGIN KIT ==== */';
const HOLISTA_SETTINGS = '/* ==== ICOR KIT SETTINGS (src/icor-kit/settings.css, copied as is; never edit here, test/kit.test.mjs and verifyKit() check it) ==== */';
const HOLISTA_SETTINGS_END = '/* ==== END ICOR KIT SETTINGS ==== */';

export const PLUGINS = [
  { name: 'objects', id: 'icor-for-life-objects', dir: 'final-objects', kit: { ts: 'src/icor-kit' }, tests: 'test' },
  { name: 'planner', id: 'icor-for-life-planner', dir: 'final-planner', kit: { ts: 'src/icor-kit' }, tests: 'test' },
  { name: 'focus', id: 'icor-for-life-focus', dir: 'final-focus', kit: { js: 'src/icor-kit.js' }, tests: 'test' },
  { name: 'journal', id: 'icor-for-life-journal', dir: 'final-journal', kit: { ts: 'src/icor-kit' }, tests: 'test' },
  { name: 'interface', id: 'icor-for-life-interface', dir: 'final-interface', kit: { js: 'src/icor-kit.js' }, tests: 'test' },
  { name: 'sqlite-viewer', aliases: ['sqlite'], id: 'icor-for-life-sqlite-viewer', dir: 'final-sqlite-viewer', kit: { js: 'src/icor-kit.js' }, tests: 'test' },
  { name: 'canvases', id: 'icor-for-life-canvases', dir: 'final-canvases', kit: { ts: 'src/icor-kit' }, tests: 'test' },
  { name: 'pdf-annotation', aliases: ['pdf'], id: 'icor-for-life-pdf-annotation', dir: 'final-pdf-annotation', kit: { ts: 'src/icor-kit' }, tests: 'test' },
  { name: 'connect', id: 'icor-for-life-connect', dir: 'final-connect', kit: { js: 'src/icor-kit.js' }, tests: 'test' },
  { name: 'handwriting', aliases: ['ink'], id: 'icor-for-life-ink', dir: 'final-handwriting', kit: { ts: 'src/icor-kit' }, tests: 'test' },
  { name: 'outliner', id: 'icor-for-life-outliner', dir: 'final-outliner', kit: { ts: 'src/icor-kit' }, tests: 'test' },
  { name: 'scratchpad', id: 'icor-for-life-scratchpad', dir: 'final-scratchpad', kit: { ts: 'src/icor-kit' }, tests: 'test' },
  { name: 'terminal', id: 'icor-for-life-terminal', dir: 'final-terminal', kit: { ts: 'src/icor-kit' }, tests: 'test' },
  {
    name: 'holista', aliases: ['chat', 'holista-ai'], id: 'icor-for-life-chat', dir: 'final-chat', kit: { ts: 'src/icor-kit' }, tests: 'test',
    branch: 'feat/*', version: 'test-build',
    bundled: [
      { file: 'styles.css', from: 'vendor/ik-kit.css', begin: HOLISTA_KIT, end: HOLISTA_KIT_END },
      { file: 'styles.css', from: 'src/icor-kit/settings.css', begin: HOLISTA_SETTINGS, end: HOLISTA_SETTINGS_END, header: true },
    ],
  },
];

const names = (p) => [p.name, p.id, p.dir, ...(p.aliases ?? [])];
/** A row by name, alias, manifest id or worktree folder. */
export const pluginByName = (name, table = PLUGINS) => table.find((p) => names(p).includes(name)) ?? null;
/** A row by manifest id. */
export const pluginById = (id, table = PLUGINS) => table.find((p) => p.id === id) ?? null;
/** A row's built styles.css, from its repository (kit 1.12.1: never next to a kit in src/). */
export const stylesOf = (p) => p?.styles ?? 'styles.css';
/** A row's worktree. */
export const worktreeOf = (p, root = worktrees()) => resolve(root, p.dir);
