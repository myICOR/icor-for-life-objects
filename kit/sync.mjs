#!/usr/bin/env node
/* ICOR kit: copy the kit into a plugin, so the plugin stays standalone (its public repository builds on its own).
 *
 *   node kit/sync.mjs <plugin repo> [--dest <folder>] [--test-dir <folder>] [--ts | --js] [--dry-run]
 *       Every plugin (kit 1.1.2 on): INKLINE's plugin kit, the base styles the kit's controls and a plugin's views stand
 *       on (ik-btn, ik-field, ik-chip, ik-key, ik-seg, ik-empty, … and their --ik-* tokens with Obsidian's variables
 *       behind them), as ICOR Objects vendors it (vendor/ik-kit.css, recorded with each kit version). A plugin bundles
 *       it into its own styles.css, so nothing it draws depends on ICOR Objects, or any other plugin, being on.
 *       A plugin with a build step (TypeScript: a tsconfig.json or src/main.ts): writes <repo>/src/icor-kit/ (index.ts,
 *       default-schema.ts, settings.ts, settings.css, kit.json; <repo>/icor-kit/ when the repo has no src/), each file
 *       with a header that names the kit version, and <repo>/vendor/ik-kit.css. The plugin's own styles build puts
 *       vendor/ik-kit.css first in its styles.css, then settings.css, then its own.
 *       A plugin with no build step (a hand-written main.js): writes the plain-JavaScript kit (kit/dist/icor-kit.js,
 *       made by node kit/build.mjs) into <repo>/main.js, between the lines
 *           /* ICOR kit: BEGIN … *\/   and   /* ICOR kit: END *\/
 *       replacing what was there; the first time, right after main.js's 'use strict'; line. main.js then has
 *       `var IcorKit` (the kit's exports) and calls IcorKit.kitFor(app, plugin) and the rest. And the settings page's
 *       look (kit/settings.css) and INKLINE's plugin kit: a plugin that builds its styles.css from parts (it has
 *       vendor/ik-kit.css) gets <repo>/vendor/ik-kit.css and <repo>/vendor/icor-kit-settings.css, for its styles build
 *       to put first, in that order; any other gets both in <repo>/styles.css, between
 *           /* INKLINE plugin kit: BEGIN … *\/   and   /* INKLINE plugin kit: END *\/
 *           /* ICOR kit settings: BEGIN … *\/   and   /* ICOR kit settings: END *\/
 *       (the first time at its end, the plugin kit before the settings look).
 *       Both: the check <repo>/test/icor-kit.verify.mjs (the repo's test folder: test/, tests/ or __tests__/, else
 *       scripts/). A test in the plugin calls verifyKit() from it; from kit 1.1.2 it also fails when the plugin's built
 *       styles.css lacks INKLINE's plugin kit or the settings look.
 *       --dry-run: says what it would write, and writes nothing.
 *   node kit/sync.mjs --record
 *       records this kit version's files (and its plain-JavaScript build) in kit/versions.json (once per version: a
 *       version never changes after).
 *   node kit/sync.mjs --schema-from <schema.json>
 *       makes kit/default-schema.ts (the schema the kit falls back on) from a vault's _System/schema.json.
 *
 *   node kit/sync.mjs --plugin <name> [--dry-run]
 *       the same, for a plugin of kit/plugins.mjs (its worktree from the table).
 *
 * Where the kit goes in a plugin is the table in kit/plugins.mjs (one row per plugin, by manifest id): a plugin listed
 * there gets its row's paths ({ ts: '<folder>' } or { js: '<file>' }, and its tests folder); any other is detected as
 * above. --dest, --test-dir, --ts and --js still win over both.
 *
 * Refuses to copy a kit whose files differ from what kit/versions.json records for its version: change the kit, raise
 * kitVersion in kit/index.ts, then --record. Plain Node, no packages. Prints OK … or FAIL …. */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pluginById, pluginByName, stylesOf, worktreeOf } from './plugins.mjs';

const KIT = dirname(fileURLToPath(import.meta.url));
const FILES = ['index.ts', 'default-schema.ts', 'settings.ts', 'settings.css', 'daily.ts', 'nav.ts', 'context.ts', 'controls.ts', 'fresh.ts', 'avatar.ts', 'update-guard.ts'];
/** INKLINE's plugin kit (kit 1.1.2 on): the base styles every plugin bundles, as ICOR Objects vendors it, copied as it
 *  is (no kit header: it is INKLINE's file), recorded with each kit version under this name. */
export const BASE_NAME = 'ik-kit.css';
const BASE = join(KIT, '..', 'vendor', BASE_NAME);
const RECORDED = [...FILES, BASE_NAME];
/** The settings page's look, as it goes into a hand-written plugin's styles.css. */
const CSS = 'settings.css';
/** The plain-JavaScript build, as versions.json records it. */
const JS = 'icor-kit.js';
const DIST = join(KIT, 'dist', JS);
export const BEGIN = '/* ICOR kit: BEGIN. Written by node kit/sync.mjs from ICOR Objects; never edit between BEGIN and END: change kit/ in ICOR Objects, then sync. */';
export const END = '/* ICOR kit: END */';
const BLOCK = /\/\* ICOR kit: BEGIN[^\n]*\*\/\n[\s\S]*?\/\* ICOR kit: END \*\//;
export const CSS_BEGIN = '/* ICOR kit settings: BEGIN. Written by node kit/sync.mjs from ICOR Objects; never edit between BEGIN and END: change kit/settings.css in ICOR Objects, then sync. */';
export const CSS_END = '/* ICOR kit settings: END */';
const CSS_BLOCK = /\/\* ICOR kit settings: BEGIN[^\n]*\*\/\n[\s\S]*?\/\* ICOR kit settings: END \*\//;
export const BASE_BEGIN = '/* INKLINE plugin kit: BEGIN. Written by node kit/sync.mjs from ICOR Objects (vendor/ik-kit.css, INKLINE\'s plugin kit); never edit between BEGIN and END. */';
export const BASE_END = '/* INKLINE plugin kit: END */';
const BASE_BLOCK = /\/\* INKLINE plugin kit: BEGIN[^\n]*\*\/\n[\s\S]*?\/\* INKLINE plugin kit: END \*\//;
/** Writes a file, or (a dry run) only says it would. Every write is noted, with whether it changes the file, for
 *  kit/roll.mjs (takeWrites). */
let dry = false;
let writes = [];
/** A dry run writes nothing (kit/roll.mjs --dry-run). */
export const setDryRun = (on) => { dry = !!on; };
/** The writes since the last call: [{ path, changed, text }]. */
export const takeWrites = () => { const w = writes; writes = []; return w; };
const put = (path, text) => {
  writes.push({ path, text, changed: !existsSync(path) || readFileSync(path, 'utf8') !== text });
  if (!dry) writeFileSync(path, text);
};
const makeDir = (path) => { if (!dry) mkdirSync(path, { recursive: true }); };
const sha = (text) => createHash('sha256').update(text, 'utf8').digest('hex');
const read = (name) => readFileSync(join(KIT, name), 'utf8');
const fail = (msg) => { console.error(`FAIL ${msg}`); process.exit(1); };

export function kitVersion() {
  const v = /export const kitVersion = '(\d+\.\d+\.\d+)';/.exec(read('index.ts'))?.[1];
  if (!v) throw new Error('kit/index.ts has no kitVersion');
  return v;
}
/** INKLINE's plugin kit as ICOR Objects vendors it (text). */
export const baseText = () => readFileSync(BASE, 'utf8');
export const hashes = () => ({ ...Object.fromEntries(FILES.map((f) => [f, sha(read(f))])), [BASE_NAME]: sha(baseText()) });
const distText = () => (existsSync(DIST) ? readFileSync(DIST, 'utf8') : null);
export const registry = () => JSON.parse(read('versions.json'));
export const header = (version) => `/* ICOR kit ${version}, copied from icor-for-life-objects/kit by kit/sync.mjs. Do not edit this copy: change kit/ in ICOR Objects, then sync. */\n`;

/** The kit as recorded, or the reason it may not be copied. */
export function checkRecorded() {
  const v = kitVersion(), rec = registry()[v], now = hashes();
  if (!rec) return { ok: false, why: `kit ${v} is not recorded in kit/versions.json: run node kit/sync.mjs --record` };
  const off = RECORDED.filter((f) => rec[f] !== now[f]).map((f) => (f === BASE_NAME ? `vendor/${BASE_NAME}` : `kit/${f}`));
  if (off.length) return { ok: false, why: `${off.join(', ')} changed after kit ${v} was recorded: raise kitVersion in kit/index.ts, then node kit/sync.mjs --record` };
  return { ok: true, version: v };
}

/** The plain-JavaScript kit as recorded, or the reason it may not be copied. */
export function checkRecordedJs() {
  const c = checkRecorded();
  if (!c.ok) return c;
  const text = distText(), rec = registry()[c.version][JS];
  if (text === null) return { ok: false, why: 'kit/dist/icor-kit.js is missing: run node kit/build.mjs' };
  if (!text.startsWith(`/* ICOR kit ${c.version},`)) return { ok: false, why: `kit/dist/icor-kit.js is not kit ${c.version}: run node kit/build.mjs` };
  if (!rec) return { ok: false, why: `the plain-JavaScript build of kit ${c.version} is not recorded: run node kit/build.mjs, then node kit/sync.mjs --record` };
  if (rec !== sha(text)) return { ok: false, why: `kit/dist/icor-kit.js differs from the build recorded for kit ${c.version}: run node kit/build.mjs (a new build of the same kit needs a new kit version)` };
  return { ok: true, version: c.version, text };
}

/** main.js with the plain-JavaScript kit in it: between BEGIN and END when they are there, else right after its
 *  'use strict'; line. Throws when there is neither. */
export function spliceKit(main, version, text) {
  const block = `${BEGIN}\n${header(version)}${text.endsWith('\n') ? text : `${text}\n`}${END}`;
  if (BLOCK.test(main)) return main.replace(BLOCK, () => block);
  const strict = /^(['"])use strict\1;[^\n]*\n/m.exec(main);
  if (!strict) throw new Error(`main.js has no place for the kit: put the two lines\n${BEGIN}\n${END}\nwhere it goes (before the first use of IcorKit), then sync again`);
  const at = strict.index + strict[0].length;
  return `${main.slice(0, at)}\n${block}\n${main.slice(at)}`;
}

/** styles.css with the settings page's look in it: between its BEGIN and END when they are there, else at its end. */
export function spliceCss(styles, version, css) {
  const block = `${CSS_BEGIN}\n${header(version)}${css.endsWith('\n') ? css : `${css}\n`}${CSS_END}`;
  if (CSS_BLOCK.test(styles)) return styles.replace(CSS_BLOCK, () => block);
  return `${styles.trimEnd()}${styles.trim() ? '\n\n' : ''}${block}\n`;
}

/** styles.css with INKLINE's plugin kit in it: between its BEGIN and END when they are there, else right before the
 *  settings look's block, else at its end. */
export function spliceBase(styles, base) {
  const block = `${BASE_BEGIN}\n${base.endsWith('\n') ? base : `${base}\n`}${BASE_END}`;
  if (BASE_BLOCK.test(styles)) return styles.replace(BASE_BLOCK, () => block);
  const at = styles.search(CSS_BLOCK);
  if (at >= 0) return `${styles.slice(0, at).trimEnd()}${styles.slice(0, at).trim() ? '\n\n' : ''}${block}\n\n${styles.slice(at)}`;
  return `${styles.trimEnd()}${styles.trim() ? '\n\n' : ''}${block}\n`;
}

/** Writes INKLINE's plugin kit, as it is, to <root>/vendor/ik-kit.css. */
function putBase(root) {
  makeDir(join(root, 'vendor'));
  const path = join(root, 'vendor', BASE_NAME);
  put(path, baseText());
  return path;
}

/** Where a hand-written plugin's styles build takes the settings look from, when it builds styles.css from parts. */
export const VENDOR_CSS = join('vendor', 'icor-kit-settings.css');

/** Writes the plain-JavaScript kit into `mainPath` (a plugin's main.js, or src/icor-kit.js), the settings page's look
 *  (vendor/icor-kit-settings.css for a plugin that builds its styles.css from vendor/ik-kit.css, else into its
 *  styles.css: `styles`, from `root`, the repository) and the check into `testDir`. */
export function syncJsInto(mainPath, testDir, root = rootOf(dirname(mainPath)), styles = 'styles.css') {
  const c = checkRecordedJs();
  if (!c.ok) throw new Error(c.why);
  put(mainPath, spliceKit(readFileSync(mainPath, 'utf8'), c.version, c.text));
  let cssPath;
  const written = [mainPath];
  if (existsSync(join(root, 'vendor', BASE_NAME))) {
    written.push(putBase(root));
    cssPath = join(root, VENDOR_CSS);
    put(cssPath, header(c.version) + read(CSS));
  } else {
    cssPath = join(root, styles);
    const text = existsSync(cssPath) ? readFileSync(cssPath, 'utf8') : '';
    put(cssPath, spliceCss(spliceBase(text, baseText()), c.version, read(CSS)));
  }
  written.push(cssPath);
  writeVerify(testDir, root, { kit: relative(root, mainPath), styles });
  return { version: c.version, css: cssPath, files: [...written, join(testDir, 'icor-kit.verify.mjs')], target: { js: mainPath } };
}

/** Writes the check into `testDir`, with every kit version's hashes and where this plugin keeps its kit and its built
 *  styles.css (paths from its repository, `root`; kit 1.12.1), so the check finds them wherever they are. */
function writeVerify(testDir, root, where) {
  makeDir(testDir);
  const at = { kit: posix(where.kit), styles: posix(where.styles ?? 'styles.css') };
  const verify = read('verify.mjs')
    .replace(/\/\* KNOWN \*\/ \{\} \/\* END KNOWN \*\//, () => `/* KNOWN */ ${JSON.stringify(registry(), null, 2)} /* END KNOWN */`)
    .replace(/\/\* WHERE \*\/ \{\} \/\* END WHERE \*\//, () => `/* WHERE */ ${JSON.stringify(at)} /* END WHERE */`);
  put(join(testDir, 'icor-kit.verify.mjs'), verify);
}
const posix = (p) => String(p).split(sep).join('/');

/** A plugin's repository: the nearest folder at or above `from` with a manifest.json (else `from`). */
export function rootOf(from) {
  for (let d = resolve(from); ; d = dirname(d)) {
    if (existsSync(join(d, 'manifest.json'))) return d;
    if (dirname(d) === d) return resolve(from);
  }
}

/** Writes the kit into `dest`, INKLINE's plugin kit into <root>/vendor/ik-kit.css and the check into `testDir`.
 *  Returns what was written. */
export function syncInto(dest, testDir, root = dirname(testDir), styles = 'styles.css') {
  const c = checkRecorded();
  if (!c.ok) throw new Error(c.why);
  makeDir(dest);
  for (const f of FILES) put(join(dest, f), header(c.version) + read(f));
  put(join(dest, 'kit.json'), `${JSON.stringify({ kit: c.version, from: 'icor-for-life-objects/kit', files: FILES }, null, 2)}\n`);
  const base = putBase(root);
  writeVerify(testDir, root, { kit: relative(root, dest), styles });
  return { version: c.version, files: [...FILES.map((f) => join(dest, f)), join(dest, 'kit.json'), base, join(testDir, 'icor-kit.verify.mjs')], target: { ts: dest } };
}

const isDir = (p) => existsSync(p) && statSync(p).isDirectory();
/** A plugin built from TypeScript (its main.js is made); one without is a hand-written main.js. */
export const hasBuildStep = (root) => existsSync(join(root, 'tsconfig.json')) || existsSync(join(root, 'src', 'main.ts'));

/** Where the kit goes in the plugin at `root`: its row in kit/plugins.mjs (by manifest id), else what the repo looks
 *  like (a build step: <src/>icor-kit/; none: main.js); `opts` (--dest, --test-dir, --ts, --js) win over both.
 *  { js: <main.js path> } or { ts: <folder> }, with tests: <folder> (absolute paths) and row: the table's row. */
export function targetOf(root, opts = {}) {
  let id = null;
  try { id = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8')).id; } catch { /* no manifest: detected */ }
  const row = opts.row ?? (id ? pluginById(id) : null);
  const tests = opts.testDir ? resolve(root, opts.testDir)
    : row?.tests ? join(root, row.tests)
      : join(root, ['test', 'tests', '__tests__'].find((d) => isDir(join(root, d))) ?? 'scripts');
  const styles = stylesOf(row);
  const js = opts.js || (!opts.ts && (row?.kit ? !!row.kit.js : !hasBuildStep(root)));
  if (js) return { js: join(root, row?.kit?.js ?? 'main.js'), tests, styles, row };
  const dest = opts.dest ? resolve(root, opts.dest)
    : row?.kit?.ts ? join(root, row.kit.ts)
      : join(root, isDir(join(root, 'src')) ? 'src' : '', 'icor-kit');
  return { ts: dest, tests, styles, row };
}

/** Copies the kit into the plugin at `root`, where targetOf says. */
export function syncPlugin(root, opts = {}) {
  const t = targetOf(root, opts);
  if (t.js) {
    if (!existsSync(t.js)) throw new Error(`${root} has no ${relative(root, t.js)} to put the kit in`);
    return syncJsInto(t.js, t.tests, root, t.styles);
  }
  return syncInto(t.ts, t.tests, root, t.styles);
}

function main(argv) {
  const arg = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  dry = argv.includes('--dry-run');
  const said = (r) => (dry ? `\n  would write:\n    ${r.files.map((f) => relative(process.cwd(), f) || f).join('\n    ')}\n  (dry run: nothing written)` : '');
  if (argv.includes('--record')) {
    const v = kitVersion(), reg = registry(), now = hashes(), text = distText();
    if (reg[v] && RECORDED.some((f) => reg[v][f] !== now[f])) fail(`kit ${v} is recorded with other files: a recorded version never changes. Raise kitVersion in kit/index.ts.`);
    if (text === null || !text.startsWith(`/* ICOR kit ${v},`)) fail(`kit/dist/icor-kit.js is not kit ${v}: run node kit/build.mjs first`);
    if (reg[v]?.[JS] && reg[v][JS] !== sha(text)) fail(`the plain-JavaScript build of kit ${v} is recorded as another file: a recorded version never changes. Raise kitVersion in kit/index.ts.`);
    reg[v] = { ...now, [JS]: sha(text) };
    writeFileSync(join(KIT, 'versions.json'), `${JSON.stringify(reg, null, 2)}\n`);
    console.log(`OK kit ${v} recorded`);
    return;
  }
  const from = arg('--schema-from');
  if (from) {
    const s = JSON.parse(readFileSync(resolve(from), 'utf8'));
    if (!s || typeof s !== 'object' || !s.types) fail(`${from} is not a schema`);
    writeFileSync(join(KIT, 'default-schema.ts'), `/* The schema the ICOR kit falls back on when a vault has none: _System/schema.json of ICOR for Life 3.0, made by
 * node kit/sync.mjs --schema-from <schema.json>. Data only; read it through defaultSchema(). */
export const DEFAULT_SCHEMA: unknown = ${JSON.stringify(s, null, 2)};
`);
    console.log(`OK kit/default-schema.ts from ${from}`);
    return;
  }
  const name = arg('--plugin');
  const repo = name ? (pluginByName(name) ? worktreeOf(pluginByName(name)) : fail(`${name} is not a plugin of kit/plugins.mjs`))
    : argv.find((a, i) => !a.startsWith('--') && !['--dest', '--test-dir', '--plugin'].includes(argv[i - 1] ?? ''));
  if (!repo) fail('usage: node kit/sync.mjs <plugin repo> | --plugin <name> [--dest <folder>] [--test-dir <folder>] [--ts | --js] [--dry-run] | --record | --schema-from <schema.json>');
  const root = resolve(repo);
  if (!existsSync(join(root, 'manifest.json'))) fail(`${root} is not a plugin repository (no manifest.json)`);
  const opts = { dest: arg('--dest'), testDir: arg('--test-dir'), ts: argv.includes('--ts'), js: argv.includes('--js') };
  try {
    const r = syncPlugin(root, opts);
    const check = relative(process.cwd(), r.files[r.files.length - 1]);
    if (r.target.js) console.log(`OK ICOR kit ${r.version} (plain JavaScript) → ${relative(process.cwd(), r.target.js)} and ${relative(process.cwd(), r.css)}, check in ${check}${said(r)}`);
    else console.log(`OK ICOR kit ${r.version} → ${relative(process.cwd(), r.target.ts) || r.target.ts}, check in ${check}${said(r)}`);
  } catch (e) {
    fail(e.message);
  }
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) main(process.argv.slice(2));
