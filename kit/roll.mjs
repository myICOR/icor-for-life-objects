#!/usr/bin/env node
/* ICOR kit: roll a kit change out to every plugin in one command.
 *
 *   node kit/roll.mjs [--dry-run] [--only planner,focus] [--message "<changelog line>"] [--no-push] [--root <folder>]
 *
 * For each plugin of kit/plugins.mjs (its worktree in ~/projects/_w, or --root / ICOR_WORKTREES), in the table's order:
 *   1. skips it when its worktree is missing, has uncommitted changes (untracked node_modules aside; in ICOR Objects
 *      itself the kit's own files may be uncommitted: they go into its commit), or is not on the branch its row asks
 *      for (ICOR Agents: its newest feat/* branch);
 *   2. syncs the kit where its row says (kit/sync.mjs), and re-copies the styles.css blocks it keeps by hand (bundled);
 *      nothing changed and the same kit: "up to date", nothing else happens;
 *   3. raises its version: the patch (manifest.json, package.json, package-lock.json, versions.json), a CHANGELOG
 *      section "## [x.y.z] - YYYY-MM-DD" with the line, and docs/releases/<x.y.z>.md when the plugin has that folder;
 *      or, for a test-build plugin (ICOR Agents), the next x.y.z-test.N under its release's CHANGELOG heading;
 *   4. updates the tests that pin the old kit version (a quoted "1.12.0" on a line about the kit, never a comment);
 *   5. runs its gate (npm run gate, or npm test); a failing gate leaves the worktree uncommitted and says so, the
 *      other plugins go on;
 *   6. a test build: dist-test/<v>/ (main.js, manifest.json, styles.css from its row's styles path, SHA256SUMS);
 *   7. commits what it changed (and what the gate rebuilt) and pushes the branch to origin (never to public).
 * Then a summary table. --dry-run says all of it and writes nothing, runs no gate, commits nothing.
 * --message is the changelog line (prefixed "ICOR kit x.y.z: " unless it names the kit); without it the line says
 * which kit the plugin moved to. --date YYYY-MM-DD sets the changelog date (default today). Plain Node, no packages.
 * Exit code 1 when a gate failed or a plugin could not be rolled. */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PLUGINS, pluginByName, stylesOf, worktreeOf, worktrees } from './plugins.mjs';
import { checkRecordedJs, kitVersion, setDryRun, syncPlugin, takeWrites, targetOf } from './sync.mjs';

const KIT = dirname(fileURLToPath(import.meta.url));
/** ICOR Objects, where the kit lives: its own kit files may be uncommitted when it rolls. */
const HOME = resolve(KIT, '..');
const HOME_OWN = ['kit/', 'vendor/ik-kit.css', 'src/icor-kit/', 'test/icor-kit.verify.mjs'];

const isDir = (p) => existsSync(p) && statSync(p).isDirectory();
const read = (p) => readFileSync(p, 'utf8');
const real = (p) => { try { return realpathSync(p); } catch { return resolve(p); } };
const sha = (buf) => createHash('sha256').update(buf).digest('hex');
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function git(cwd, ...args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  return { ok: r.status === 0, out: (r.stdout ?? '').trim(), raw: r.stdout ?? '', err: (r.stderr ?? '').trim() };
}
function sh(cwd, cmd) {
  const r = spawnSync(cmd, { cwd, shell: true, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  return { ok: r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

/** Today as YYYY-MM-DD, local time. */
export function today(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** 2026-12-07 → 7 Dec 2026. */
export const longDate = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${d} ${MONTHS[m - 1]} ${y}`; };

/** x.y.z → x.y.(z+1). */
export function bumpPatch(v) {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(v ?? '');
  if (!m) throw new Error(`version ${v} is not x.y.z`);
  return `${m[1]}.${m[2]}.${Number(m[3]) + 1}`;
}
const semverParts = (v) => v.split('.').map(Number);
const semverCmp = (a, b) => { const x = semverParts(a), y = semverParts(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };

/** The next test build of release `base`: one past the highest base-test.N in CHANGELOG.md and dist-test/. */
export function nextTestBuild(root, base) {
  const re = new RegExp(`${esc(base)}-test\\.(\\d+)`, 'g');
  let n = 0;
  const log = join(root, 'CHANGELOG.md');
  if (existsSync(log)) for (const m of read(log).matchAll(re)) n = Math.max(n, Number(m[1]));
  if (isDir(join(root, 'dist-test'))) for (const d of readdirSync(join(root, 'dist-test'))) { const m = new RegExp(`^${esc(base)}-test\\.(\\d+)$`).exec(d); if (m) n = Math.max(n, Number(m[1])); }
  return `${base}-test.${n + 1}`;
}

/** The kit version a plugin carries as committed (HEAD; else as it is on disk), from kit.json or main.js's block
 *  header: Objects may have synced its own copy before the roll, its last commit still says what it shipped. */
export function installedKit(t, root) {
  const parse = (text) => (t.js ? /\/\* ICOR kit (\d+\.\d+\.\d+), copied/.exec(text)?.[1] : JSON.parse(text).kit) ?? null;
  const file = t.js ?? join(t.ts, 'kit.json');
  if (root) {
    const r = spawnSync('git', ['show', `HEAD:./${relative(root, file)}`], { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    if (r.status === 0) { try { return parse(r.stdout); } catch { /* unreadable: from disk */ } }
  }
  try { return parse(read(file)); } catch { return null; }
}

/** Uncommitted changes in a worktree: `blocking` (they stop the roll) and `own` (in Objects itself, the kit's own
 *  files: they go into its commit). Untracked node_modules count as neither. */
export function dirtyPaths(root, home = HOME) {
  const r = git(root, 'status', '--porcelain', '--untracked-files=all', '--', '.', ':(exclude)node_modules', ':(exclude,glob)**/node_modules/**');
  if (!r.ok) return { blocking: [`(git status failed: ${r.err})`], own: [] };
  const isHome = real(root) === real(home);
  const paths = r.raw.split('\n').filter(Boolean).map((l) => ({ code: l.slice(0, 2), path: l.slice(3).replace(/^.* -> /, '').replace(/^"|"$/g, '') }))
    .filter(({ code, path }) => !(code === '??' && /(^|\/)node_modules(\/|$)/.test(path)))
    .map(({ path }) => path);
  const own = isHome ? paths.filter((path) => HOME_OWN.some((p) => path === p || path.startsWith(p))) : [];
  return { blocking: paths.filter((p) => !own.includes(p)), own };
}

/** Tests that pin `oldV` as the kit's version: a quoted "x.y.z" (or x\.y\.z in a regular expression) on a non-comment
 *  line that mentions the kit, in a tracked file of the tests folder (never icor-kit.verify.mjs, which sync writes). [{ path, text, count }] */
export function pinEdits(root, testsDir, oldV, newV, pending = new Map()) {
  if (!oldV || !newV || oldV === newV || !isDir(testsDir)) return [];
  const files = git(root, 'ls-files', '--', relative(root, testsDir) || '.');
  if (!files.ok) return [];
  const quoted = new RegExp(`(['"\`])${esc(oldV)}\\1`, 'g');
  // the version inside a regular expression literal (/kitVersion = '1\.12\.0'/): dots escaped, between non-digits
  const escaped = new RegExp(`(?<![\\d.\\\\])${oldV.split('.').map(esc).join('\\\\\\.')}(?![\\d]|\\\\\\.\\d)`, 'g');
  const escapedNew = newV.split('.').join('\\.');
  const out = [];
  for (const rel of files.out.split('\n').filter(Boolean)) {
    if (!/\.(m?[jt]s|cjs)$/.test(rel) || rel.endsWith('icor-kit.verify.mjs')) continue;
    const path = join(root, rel);
    const before = pending.get(path) ?? read(path);
    let count = 0;
    const after = before.split('\n').map((line) => {
      if (!/kit/i.test(line) || /^\s*(\/\/|\/\*|\*)/.test(line)) return line;
      return line.replace(quoted, (_, q) => { count++; return `${q}${newV}${q}`; }).replace(escaped, () => { count++; return escapedNew; });
    }).join('\n');
    if (count) out.push({ path, text: after, count });
  }
  return out;
}

/** styles.css with a hand-kept block copied again from its source (`text` of the source as synced). null when the
 *  block is already the same. Throws when the block is not there. */
export function bundledText(styles, block, source) {
  const src = block.header ? source.replace(/^\/\* ICOR kit [^\n]*\n/, '') : source;
  const at = styles.indexOf(`${block.begin}\n`);
  const end = at < 0 ? -1 : styles.indexOf(block.end, at);
  if (at < 0 || end < 0) throw new Error(`${block.file} has no block "${block.begin.slice(0, 48)}…" … "${block.end}"`);
  const next = `${styles.slice(0, at + block.begin.length + 1)}${src.trimEnd()}\n${styles.slice(end)}`;
  return next === styles ? null : next;
}

/** A changelog with a release section put before the first one (or at the end). */
export function withRelease(log, version, date, line) {
  const section = `## [${version}] - ${date}\n\n- ${line}\n\n`;
  const at = log.search(/^## \[/m);
  if (at < 0) return `${log.trimEnd()}\n\n${section.trimEnd()}\n`;
  return `${log.slice(0, at)}${section}${log.slice(at)}`;
}

/** A changelog with a test build's section put right under its release's heading. Throws when there is none. */
export function withTestBuild(log, base, version, kit, date, line) {
  const m = new RegExp(`^## \\[${esc(base)}\\][^\\n]*\\n\\n?`, 'm').exec(log);
  if (!m) throw new Error(`CHANGELOG.md has no "## [${base}]" section for the test build to go under`);
  const at = m.index + m[0].length;
  return `${log.slice(0, at)}### Changed (${version}) — ICOR kit ${kit} (${longDate(date)})\n\n- ${line}\n\n${log.slice(at)}`;
}

/** docs/releases/<v>.md, its closing line ("Needs Obsidian …") as the newest earlier note has it. */
export function releaseNote(dir, name, version, kit, date, line, minApp) {
  const earlier = readdirSync(dir).map((f) => /^(\d+\.\d+\.\d+)\.md$/.exec(f)?.[1]).filter(Boolean).filter((v) => semverCmp(v, version) < 0).sort(semverCmp);
  let tail = `Needs Obsidian ${minApp} or newer.`;
  if (earlier.length) {
    const last = read(join(dir, `${earlier[earlier.length - 1]}.md`)).trimEnd().split(/\n\n/).pop();
    if (/Needs Obsidian/.test(last)) tail = last;
  }
  return `# ${name} ${version}\n\nICOR kit ${kit} (${longDate(date)}).\n\n- ${line}\n\n${tail}\n`;
}

const setVersionText = (text, v) => text.replace(/("version"\s*:\s*")[^"]*(")/, `$1${v}$2`);
const indentOf = (text) => /\n([ \t]+)"/.exec(text)?.[1] ?? '  ';
const json = (obj, like) => `${JSON.stringify(obj, null, indentOf(like))}${like.endsWith('\n') ? '\n' : ''}`;

/** The edits a version raise makes: [{ path, text, what }]. */
function versionEdits(root, row, manifest, version, kit, date, line, pending) {
  const edits = [];
  const at = (f) => join(root, f);
  const cur = (f) => pending.get(at(f)) ?? read(at(f));
  if (row.version === 'test-build') {
    if (!existsSync(at('CHANGELOG.md'))) throw new Error('no CHANGELOG.md');
    edits.push({ path: at('CHANGELOG.md'), text: withTestBuild(cur('CHANGELOG.md'), manifest.version, version, kit, date, line), what: `CHANGELOG.md: ### Changed (${version})` });
    return edits;
  }
  edits.push({ path: at('manifest.json'), text: setVersionText(cur('manifest.json'), version), what: `manifest.json ${manifest.version} → ${version}` });
  if (existsSync(at('package.json'))) {
    const t = cur('package.json');
    if (JSON.parse(t).version !== undefined) edits.push({ path: at('package.json'), text: setVersionText(t, version), what: `package.json → ${version}` });
  }
  if (existsSync(at('package-lock.json'))) {
    const t = cur('package-lock.json'), j = JSON.parse(t);
    j.version = version;
    if (j.packages?.['']) j.packages[''].version = version;
    edits.push({ path: at('package-lock.json'), text: json(j, t), what: `package-lock.json → ${version}` });
  }
  if (existsSync(at('versions.json'))) {
    const t = cur('versions.json'), j = JSON.parse(t);
    j[version] = manifest.minAppVersion;
    edits.push({ path: at('versions.json'), text: json(j, t), what: `versions.json + "${version}": "${manifest.minAppVersion}"` });
  }
  if (existsSync(at('CHANGELOG.md'))) edits.push({ path: at('CHANGELOG.md'), text: withRelease(cur('CHANGELOG.md'), version, date, line), what: `CHANGELOG.md: ## [${version}] - ${date}` });
  const rel = at(join('docs', 'releases'));
  if (isDir(rel) && !existsSync(join(rel, `${version}.md`))) {
    edits.push({ path: join(rel, `${version}.md`), text: releaseNote(rel, manifest.name, version, kit, date, line, manifest.minAppVersion), what: `docs/releases/${version}.md` });
  }
  return edits;
}

/** dist-test/<v>/ for a test build, from what the gate built. Returns the paths written. */
function writeTestBuild(root, version, styles = 'styles.css') {
  const dir = join(root, 'dist-test', version);
  mkdirSync(dir, { recursive: true });
  const written = [];
  const sums = [];
  const from = { 'main.js': 'main.js', 'manifest.json': 'manifest.json', 'styles.css': styles };
  for (const f of ['main.js', 'manifest.json', 'styles.css']) {
    if (!existsSync(join(root, from[f]))) continue;
    const body = f === 'manifest.json' ? Buffer.from(setVersionText(read(join(root, f)), version)) : readFileSync(join(root, from[f]));
    writeFileSync(join(dir, f), body);
    written.push(join(dir, f));
    sums.push(`${sha(body)}  ${f}\n`);
  }
  writeFileSync(join(dir, 'SHA256SUMS'), sums.join(''));
  written.push(join(dir, 'SHA256SUMS'));
  return written;
}

/** The newest feat/* branch of the repository at `root`, by commit date. */
const newestFeat = (root) => git(root, 'for-each-ref', '--sort=-committerdate', '--count=1', '--format=%(refname:short)', 'refs/heads/feat/').out || null;
const shortName = (name) => name.replace(/^ICOR (for Life - )?/, '');
const tail = (text, n = 25) => text.trimEnd().split('\n').slice(-n).join('\n');

/** Rolls the kit out to `plugins`. Returns one result per plugin: { name, dir, branch, kit, version, result, notes,
 *  failed }. `log` gets the running account; `home` is ICOR Objects' worktree, where the kit lives. */
export function roll({ plugins = PLUGINS, root = worktrees(), only = null, dryRun = false, message = '', date = today(), push = true, log = console.log, home = HOME } = {}) {
  const kit = kitVersion();
  const ready = checkRecordedJs();
  if (!ready.ok) throw new Error(ready.why);
  const chosen = only?.length ? only.map((n) => pluginByName(n, plugins) ?? (() => { throw new Error(`${n} is not a plugin of kit/plugins.mjs`); })()) : plugins;
  const results = [];
  for (const row of plugins.filter((p) => chosen.includes(p))) {
    const dir = worktreeOf(row, root);
    const res = { name: row.name, dir, branch: '', kit: '', version: '', result: '', notes: [], failed: false };
    results.push(res);
    const say = (s) => { res.notes.push(s); log(`  ${s}`); };
    const done = (result, failed = false) => { res.result = result; res.failed = failed; log(`  → ${result}`); };
    log(`\n── ${row.name} (${dir})`);
    try {
      if (!existsSync(join(dir, 'manifest.json'))) { done('skipped: no worktree'); continue; }
      res.branch = git(dir, 'branch', '--show-current').out || '(detached)';
      if (row.branch === 'feat/*') {
        const newest = newestFeat(dir);
        if (res.branch !== newest) { done(`skipped: on ${res.branch}, its newest feat/* branch is ${newest ?? 'none'}`); continue; }
      }
      const { blocking: dirty, own } = dirtyPaths(dir, home);
      if (dirty.length) { done(`skipped: uncommitted changes (${dirty.length}): ${dirty.slice(0, 4).join(', ')}${dirty.length > 4 ? ', …' : ''}`); continue; }
      if (own.length) say(`the kit change itself, uncommitted, goes into this commit: ${own.join(', ')}`);
      const manifest = JSON.parse(read(join(dir, 'manifest.json')));
      const target = targetOf(dir, { row });
      const oldKit = installedKit(target, dir);
      res.kit = oldKit === kit ? kit : `${oldKit ?? '?'} → ${kit}`;

      // 2. the kit, and the blocks kept by hand
      setDryRun(dryRun);
      takeWrites();
      let synced;
      try { synced = syncPlugin(dir, { row }); } finally { setDryRun(false); }
      const writes = takeWrites();
      const pending = new Map(writes.map((w) => [w.path, w.text]));
      const changed = writes.filter((w) => w.changed).map((w) => w.path);
      say(`sync ICOR kit ${synced.version} → ${relative(dir, target.js ?? target.ts)}: ${changed.length ? `${changed.length} file(s) change: ${changed.map((p) => relative(dir, p)).join(', ')}` : 'no file changes'}`);
      const edits = [];
      for (const b of row.bundled ?? []) {
        const file = join(dir, b.file), from = join(dir, b.from);
        const cur = edits.find((e) => e.path === file)?.text ?? read(file);
        const next = bundledText(cur, b, pending.get(from) ?? read(from));
        if (next !== null) {
          const prev = edits.find((e) => e.path === file);
          if (prev) prev.text = next; else edits.push({ path: file, text: next, what: `${b.file}: block from ${b.from} copied again` });
          say(`${b.file}: the block from ${b.from} is copied again`);
        }
      }
      if (oldKit === kit && !changed.length && !edits.length && !own.length) { res.version = manifest.version; done('up to date'); continue; }
      for (const e of edits) pending.set(e.path, e.text);

      // 3. the version, 4. the pins
      const version = row.version === 'test-build' ? nextTestBuild(dir, manifest.version) : bumpPatch(manifest.version);
      const was = row.version !== 'test-build' ? manifest.version : version.endsWith('-test.1') ? manifest.version : version.replace(/\d+$/, (n) => String(Number(n) - 1));
      res.version = `${was} → ${version}`;
      const line = message ? (/ICOR kit/.test(message) ? message : `ICOR kit ${kit}: ${message}`) : oldKit && oldKit !== kit ? `ICOR kit ${kit} (from ${oldKit}).` : `ICOR kit ${kit}, synced again.`;
      for (const e of versionEdits(dir, row, manifest, version, kit, date, line, pending)) { edits.push(e); pending.set(e.path, e.text); say(e.what); }
      const pins = pinEdits(dir, target.tests, oldKit, kit, pending);
      for (const p of pins) { edits.push({ path: p.path, text: p.text }); say(`kit pin ${oldKit} → ${kit}: ${relative(dir, p.path)} (${p.count})`); }
      const pkg = existsSync(join(dir, 'package.json')) ? JSON.parse(read(join(dir, 'package.json'))) : {};
      const gate = row.gate ?? (pkg.scripts?.gate ? 'npm run gate' : pkg.scripts?.test ? 'npm test' : null);
      const msg = row.version === 'test-build' ? `${version}: ${line}` : `${shortName(manifest.name)} ${version}: ${line}`;
      if (dryRun) {
        say(`gate: ${gate ?? '(none: would stop here)'}`);
        if (row.version === 'test-build') say(`dist-test/${version}/ (main.js, manifest.json, styles.css, SHA256SUMS) after the gate`);
        say(`commit: ${msg}`);
        say(push ? `push: origin ${res.branch}` : 'push: no (--no-push)');
        done('dry run: nothing written');
        continue;
      }
      for (const e of edits) { mkdirSync(dirname(e.path), { recursive: true }); writeFileSync(e.path, e.text); }

      // 5. the gate
      if (!gate) { done('stopped: no gate or test script; changes left uncommitted', true); continue; }
      log(`  gate: ${gate} …`);
      const g = sh(dir, gate);
      if (!g.ok) {
        log(tail(g.out).replace(/^/gm, '    | '));
        done(`gate failed (${gate}): left uncommitted in ${dir}`, true);
        continue;
      }
      // 6. a test build's files
      const built = row.version === 'test-build' ? writeTestBuild(dir, version, stylesOf(row)) : [];

      // 7. commit and push
      const ours = [...new Set([...writes.map((w) => w.path), ...edits.map((e) => e.path), ...built])].filter(existsSync).map((p) => relative(dir, p));
      const ignored = new Set(spawnSync('git', ['check-ignore', '--stdin'], { cwd: dir, input: ours.join('\n'), encoding: 'utf8' }).stdout.split('\n').filter(Boolean));
      const add = ours.filter((p) => !ignored.has(p));
      if (real(dir) === real(home)) add.push(...HOME_OWN.filter((p) => existsSync(join(dir, p))));   // the kit change itself, new files too
      let r = git(dir, 'add', '-u');
      if (r.ok && add.length) r = git(dir, 'add', '--', ...add);
      if (r.ok) r = git(dir, 'commit', '-q', '-m', msg);
      if (!r.ok) { done(`commit failed: ${r.err || r.out}`, true); continue; }
      const sha1 = git(dir, 'rev-parse', '--short', 'HEAD').out;
      if (!push) { done(`committed ${sha1}, not pushed (--no-push)`); continue; }
      const p = git(dir, 'push', '-q', '-u', 'origin', res.branch);
      if (!p.ok) { done(`committed ${sha1}, push failed: ${tail(p.err, 3)}`, true); continue; }
      done(`committed ${sha1}, pushed to origin/${res.branch}`);
    } catch (e) {
      done(`error: ${e.message}`, true);
    }
  }
  return results;
}

/** The results as a table. */
export function summary(results) {
  const rows = [['plugin', 'branch', 'kit', 'version', 'result'], ...results.map((r) => [r.name, r.branch || '-', r.kit || '-', r.version || '-', r.result])];
  const w = rows[0].map((_, i) => Math.max(...rows.map((r) => r[i].length)));
  const fmt = (r) => r.map((c, i) => (i === r.length - 1 ? c : c.padEnd(w[i]))).join('  ');
  return [fmt(rows[0]), w.map((n, i) => '-'.repeat(i === w.length - 1 ? Math.max(6, rows[0][i].length) : n)).join('  '), ...rows.slice(1).map(fmt)].join('\n');
}

function main(argv) {
  const arg = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
  const only = arg('--only')?.split(',').map((s) => s.trim()).filter(Boolean) ?? null;
  const date = arg('--date') ?? today();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { console.error(`FAIL --date ${date} is not YYYY-MM-DD`); process.exit(1); }
  const dryRun = argv.includes('--dry-run');
  let results;
  try {
    console.log(`ICOR kit ${kitVersion()} roll${dryRun ? ' (dry run: nothing is written)' : ''}, worktrees in ${resolve(arg('--root') ?? worktrees())}`);
    results = roll({ root: resolve(arg('--root') ?? worktrees()), only, dryRun, message: arg('--message') ?? '', date, push: !argv.includes('--no-push') });
  } catch (e) {
    console.error(`FAIL ${e.message}`);
    process.exit(1);
  }
  console.log(`\n${summary(results)}`);
  const failed = results.filter((r) => r.failed);
  console.log(failed.length ? `\nFAIL ${failed.map((r) => r.name).join(', ')}: see above` : `\nOK ${results.length} plugin(s)`);
  process.exit(failed.length ? 1 : 0);
}

if (process.argv[1] && real(resolve(process.argv[1])) === real(fileURLToPath(import.meta.url))) main(process.argv.slice(2));
