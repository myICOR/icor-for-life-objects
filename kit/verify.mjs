/* ICOR kit: the check that a plugin's copy of the kit is exactly the kit version it says it is.
 *
 * kit/sync.mjs writes this file into a plugin's tests (with the hashes of every kit version filled in below) and the
 * kit itself into the plugin's source (src/icor-kit/), or, for a plugin with no build step, the plain-JavaScript kit
 * into its main.js (between "ICOR kit: BEGIN" and "ICOR kit: END"). A test calls verifyKit(); it throws when a copied
 * file was edited by hand, a file is missing, or the copy claims a kit version that does not exist. From kit 1.1.2 it
 * also checks the plugin's built styles.css: it must carry INKLINE's plugin kit (the base styles the kit's controls
 * and the plugin's views stand on) and the settings look, the plugin kit first, so nothing the plugin draws depends on
 * ICOR Objects, or any other plugin, being on. Run by itself:
 *   node <this file> [kit folder | main.js]
 * Plain Node, no packages. */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Every kit version, file → sha256 of the file as the kit has it (the copy adds one header line above it). */
export const KNOWN = /* KNOWN */ {} /* END KNOWN */;
/** Where this plugin keeps its kit and its built styles.css, from its repository, as kit/plugins.mjs says (kit 1.12.1;
 *  sync fills it in). Empty: the kit is found where it always was, and styles.css is at the top. */
export const WHERE = /* WHERE */ {} /* END WHERE */;

/** The files a copy of the kit holds, besides kit.json (kit 1.0: the first two; 1.1 on: the settings page too). */
export const KIT_FILES = ['index.ts', 'default-schema.ts', 'settings.ts', 'settings.css', 'daily.ts', 'nav.ts', 'context.ts', 'controls.ts', 'fresh.ts', 'avatar.ts', 'update-guard.ts'];
/** The files kit `version` has, as KNOWN records them. */
const filesOf = (version) => KIT_FILES.filter((f) => KNOWN[version]?.[f]);

/** The plain-JavaScript kit, as KNOWN records it, and where it sits in a hand-written main.js. */
export const KIT_JS = 'icor-kit.js';
const BLOCK = /\/\* ICOR kit: BEGIN[^\n]*\*\/\n([\s\S]*?)\/\* ICOR kit: END \*\//;
/** The settings page's look, where it sits in a hand-written plugin's styles.css. */
const CSS_BLOCK = /\/\* ICOR kit settings: BEGIN[^\n]*\*\/\n([\s\S]*?)\/\* ICOR kit settings: END \*\//;

/** INKLINE's plugin kit (kit 1.1.2 on): vendor/ik-kit.css, or its block in a hand-written plugin's styles.css. */
export const BASE_NAME = 'ik-kit.css';
const BASE_BLOCK = /\/\* INKLINE plugin kit: BEGIN[^\n]*\*\/\n([\s\S]*?)\/\* INKLINE plugin kit: END \*\//;

const HEADER = /^\/\* ICOR kit (\d+\.\d+\.\d+), copied from icor-for-life-objects\/kit by kit\/sync\.mjs\..*\*\/\n/;

const sha = (text) => createHash('sha256').update(text, 'utf8').digest('hex');

/** The kit next to a plugin's tests: src/icor-kit, else icor-kit, in the folder above this one; else that folder's
 *  main.js when the kit is in it. */
export function findKit(from = dirname(fileURLToPath(import.meta.url))) {
  if (WHERE.kit) {
    const at = join(rootOf(from), WHERE.kit);
    if (at.endsWith('.js') ? existsSync(at) : existsSync(join(at, 'kit.json'))) return resolve(at);
  }
  for (const c of [join(from, '..', 'src', 'icor-kit'), join(from, '..', 'icor-kit')]) if (existsSync(join(c, 'kit.json'))) return resolve(c);
  const main = join(from, '..', 'main.js');
  if (existsSync(main) && BLOCK.test(readFileSync(main, 'utf8'))) return resolve(main);
  throw new Error(`ICOR kit: no copy of the kit (src/icor-kit/kit.json, or the kit in main.js) next to ${from}`);
}

/** The plugin's repository: the nearest folder at or above `from` with a manifest.json. */
function rootOf(from) {
  for (let d = resolve(from); ; d = dirname(d)) {
    if (existsSync(join(d, 'manifest.json'))) return d;
    if (dirname(d) === d) return resolve(from);
  }
}

/** Checks that the plugin's built styles.css carries INKLINE's plugin kit and the settings look (`look`: the look's
 *  text without its kit header), the plugin kit first. Kit 1.1.2 on. */
function verifyStyles(root, version, look) {
  const known = KNOWN[version]?.[BASE_NAME];
  if (!known) return;
  const stylesPath = join(root, WHERE.styles || 'styles.css');
  if (!existsSync(stylesPath)) throw new Error(`ICOR kit: ${stylesPath} is missing. Build the plugin's styles first: they must carry INKLINE's plugin kit and the kit's settings look`);
  const styles = readFileSync(stylesPath, 'utf8');
  const vendored = join(root, 'vendor', BASE_NAME);
  let base;
  if (existsSync(vendored)) {
    base = readFileSync(vendored, 'utf8');
    if (sha(base) !== known) throw new Error(`ICOR kit: ${vendored} is not the INKLINE plugin kit of kit ${version}. Never edit it: node kit/sync.mjs <plugin repo>`);
    if (!styles.includes(base.trimEnd())) throw new Error(`ICOR kit: ${stylesPath} lacks INKLINE's plugin kit (the base styles of ik-btn, ik-field, ik-chip, ik-key and their tokens). Put vendor/${BASE_NAME} first in the plugin's styles build, then build`);
  } else {
    const m = BASE_BLOCK.exec(styles);
    if (!m) throw new Error(`ICOR kit: ${stylesPath} lacks INKLINE's plugin kit (INKLINE plugin kit: BEGIN … END), the base styles of ik-btn, ik-field, ik-chip, ik-key and their tokens. Sync it: node kit/sync.mjs <plugin repo>`);
    base = m[1];
    if (sha(base) !== known) throw new Error(`ICOR kit: INKLINE's plugin kit in ${stylesPath} differs from kit ${version}. Never edit the copy: node kit/sync.mjs <plugin repo>`);
  }
  if (look !== undefined) {
    const at = styles.indexOf(look.trimEnd());
    if (at < 0) throw new Error(`ICOR kit: ${stylesPath} lacks the kit's settings look (kit ${version}). Put it after INKLINE's plugin kit in the plugin's styles build, then build`);
    if (styles.indexOf(base.trimEnd()) > at) throw new Error(`ICOR kit: in ${stylesPath} INKLINE's plugin kit comes after the settings look; it goes first`);
  }
}

/** Checks the plain-JavaScript kit in a hand-written main.js. */
function verifyKitJs(main) {
  const m = BLOCK.exec(readFileSync(main, 'utf8'));
  if (!m) throw new Error(`ICOR kit: ${main} has no kit in it (ICOR kit: BEGIN … ICOR kit: END). Sync it: node kit/sync.mjs <plugin repo>`);
  const h = HEADER.exec(m[1]);
  if (!h) throw new Error(`ICOR kit: the kit in ${main} has no kit header. Never edit the copy: node kit/sync.mjs <plugin repo>`);
  const version = h[1];
  const known = KNOWN[version]?.[KIT_JS];
  if (!known) throw new Error(`ICOR kit: the kit in ${main} says it is kit ${version}, a plain-JavaScript build this check does not know. Sync it again: node kit/sync.mjs <plugin repo>`);
  const body = m[1].slice(h[0].length);
  if (!body.startsWith(`/* ICOR kit ${version},`)) throw new Error(`ICOR kit: the kit in ${main} says kit ${version} but is another build. Never edit the copy: node kit/sync.mjs <plugin repo>`);
  if (sha(body) !== known) throw new Error(`ICOR kit: the kit in ${main} differs from kit ${version}. Never edit the copy: change kit/ in ICOR Objects, then node kit/sync.mjs <plugin repo>.`);
  const css = KNOWN[version]?.['settings.css'];
  if (css) {
    // vendor/icor-kit-settings.css for a plugin that builds its styles.css from parts, else a block in styles.css; both
    // from the plugin's repository, wherever the kit's file is (src/icor-kit.js, kit 1.12.1)
    const root = rootOf(dirname(main));
    const vendored = join(root, 'vendor', 'icor-kit-settings.css');
    const stylesPath = existsSync(vendored) ? vendored : join(root, WHERE.styles || 'styles.css');
    const text = existsSync(stylesPath) ? readFileSync(stylesPath, 'utf8') : '';
    const body = stylesPath === vendored ? text : CSS_BLOCK.exec(text)?.[1];
    if (body === undefined) throw new Error(`ICOR kit: ${stylesPath} has no settings look in it (ICOR kit settings: BEGIN … END). Sync it: node kit/sync.mjs <plugin repo>`);
    const sh = HEADER.exec(body);
    if (!sh || sh[1] !== version) throw new Error(`ICOR kit: the settings look in ${stylesPath} is not kit ${version}. Sync it again: node kit/sync.mjs <plugin repo>`);
    if (sha(body.slice(sh[0].length)) !== css) throw new Error(`ICOR kit: the settings look in ${stylesPath} differs from kit ${version}. Never edit the copy: change kit/settings.css in ICOR Objects, then node kit/sync.mjs <plugin repo>.`);
    verifyStyles(root, version, body.slice(sh[0].length));
  }
  return version;
}

/** The key Obsidian gives a setting definition when it draws a tab (kit 1.1.5): a page by its name, else id:, ctrl:,
 *  name:, or the item's place. */
function settingKey(d, index) {
  if (d.type === 'page') return `page:${d.name ?? index}`;
  if (d.id) return `id:${d.id}`;
  if (d.control) return `ctrl:${d.control.key}`;
  if (d.name) return `name:${d.name}`;
  return `item#${index}`;
}

/** Checks a tab's setting definitions (what getSettingDefinitions() returns) for keys Obsidian would meet twice, at
 *  the top level and inside each group: Obsidian logs each as an error ("duplicate setting key"). Throws, naming them;
 *  returns the number of definitions checked. A plugin's test: verifySettingKeys(tab.getSettingDefinitions()). */
export function verifySettingKeys(defs, where = 'the settings tab') {
  const dup = [];
  let count = 0;
  const walk = (list) => {
    const seen = new Set();
    list.forEach((d, i) => {
      count++;
      const k = d.type === 'group' || d.type === 'list' ? `${d.type}:${d.id ?? d.heading ?? `#${i}`}` : settingKey(d, i);
      if (seen.has(k)) { if (!dup.includes(k)) dup.push(k); } else seen.add(k);
      if (Array.isArray(d.items)) walk(d.items);
    });
  };
  walk(defs);
  if (dup.length) throw new Error(`ICOR kit: ${where} has setting definitions Obsidian would key twice: ${dup.map((k) => `"${k}"`).join(', ')}. Give each row its own group or id (searchableSettings), or list a shared setting once`);
  return count;
}

/** Checks a copy of the kit (a kit folder, or a main.js with the kit in it). Returns the version it is; throws, saying
 *  what differs, when it is not that version. */
export function verifyKit(dir = findKit()) {
  if (dir.endsWith('.js')) return verifyKitJs(dir);
  const meta = JSON.parse(readFileSync(join(dir, 'kit.json'), 'utf8'));
  const version = meta?.kit;
  const known = KNOWN[version];
  if (!known) throw new Error(`ICOR kit: ${dir} says it is kit ${version}, a version this check does not know. Sync it again: node kit/sync.mjs <plugin repo>`);
  const wrong = [];
  for (const name of filesOf(version)) {
    const path = join(dir, name);
    if (!existsSync(path)) { wrong.push(`${name} is missing`); continue; }
    const text = readFileSync(path, 'utf8');
    const m = HEADER.exec(text);
    if (!m) { wrong.push(`${name} has no kit header`); continue; }
    if (m[1] !== version) { wrong.push(`${name} says kit ${m[1]}, kit.json says ${version}`); continue; }
    if (sha(text.slice(m[0].length)) !== known[name]) wrong.push(`${name} differs from kit ${version}`);
  }
  const index = existsSync(join(dir, 'index.ts')) ? readFileSync(join(dir, 'index.ts'), 'utf8') : '';
  const said = /export const kitVersion = '([^']+)';/.exec(index)?.[1];
  if (said && said !== version) wrong.push(`index.ts is kit ${said}, kit.json says ${version}`);
  if (wrong.length) throw new Error(`ICOR kit: the copy in ${dir} is not kit ${version}: ${wrong.join('; ')}. Never edit the copy: change kit/ in ICOR Objects, then node kit/sync.mjs <plugin repo>.`);
  const look = existsSync(join(dir, 'settings.css')) ? readFileSync(join(dir, 'settings.css'), 'utf8').replace(HEADER, '') : undefined;
  verifyStyles(rootOf(join(dir, '..')), version, look);
  return version;
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    const v = verifyKit(process.argv[2] ? resolve(process.argv[2]) : undefined);
    console.log(`OK ICOR kit ${v}`);
  } catch (e) {
    console.error(`FAIL ${e.message}`);
    process.exit(1);
  }
}
