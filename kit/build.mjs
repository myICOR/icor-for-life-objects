#!/usr/bin/env node
/* ICOR kit: the plain-JavaScript build, for the plugins with no build step of their own (hand-written main.js).
 *
 *   node kit/build.mjs            writes kit/dist/icor-kit.js from kit/index.ts (and its built-in schema)
 *   node kit/build.mjs --check    fails when kit/dist/icor-kit.js is not what the build makes now
 *
 * One self-contained ES2022 file (the target of Objects' own build since kit 1.12.3; ES2018 before, which gave every
 * `catch {}` an unused binding and turned `??=` into bare expressions, both findings of the directory's scanner), no imports, no exports: it defines `var IcorKit` (the kit's exports, the same names as
 * kit/index.ts) and nothing else, so kit/sync.mjs can place it, as it is, inside a plugin's main.js. Needs esbuild
 * (Objects' devDependency); kit/sync.mjs itself copies the built file and needs nothing. Prints OK … or FAIL …. */
import { build } from 'esbuild';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const KIT = dirname(fileURLToPath(import.meta.url));
export const DIST = join(KIT, 'dist', 'icor-kit.js');
export const GLOBAL = 'IcorKit';

const versionOf = () => {
  const v = /export const kitVersion = '(\d+\.\d+\.\d+)';/.exec(readFileSync(join(KIT, 'index.ts'), 'utf8'))?.[1];
  if (!v) throw new Error('kit/index.ts has no kitVersion');
  return v;
};

/** The plain-JavaScript kit as the build makes it now (text). */
export async function buildKitJs() {
  const v = versionOf();
  const out = await build({
    entryPoints: [join(KIT, 'index.ts')],
    bundle: true,
    write: false,
    format: 'iife',
    globalName: GLOBAL,
    target: 'es2022',
    platform: 'neutral',
    charset: 'utf8',
    legalComments: 'none',
    logLevel: 'error',
    banner: { js: `/* ICOR kit ${v}, plain JavaScript (ES2022), built from kit/index.ts by kit/build.mjs. Defines \`var ${GLOBAL}\` and nothing else. */` },
  });
  return out.outputFiles[0].text;
}

async function main(argv) {
  const text = await buildKitJs();
  if (argv.includes('--check')) {
    let now = '';
    try { now = readFileSync(DIST, 'utf8'); } catch { /* missing: stale */ }
    if (now !== text) { console.error('FAIL kit/dist/icor-kit.js is stale: run node kit/build.mjs'); process.exit(1); }
    console.log(`OK kit/dist/icor-kit.js is kit ${versionOf()}`);
    return;
  }
  mkdirSync(dirname(DIST), { recursive: true });
  writeFileSync(DIST, text);
  console.log(`OK kit/dist/icor-kit.js (kit ${versionOf()})`);
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) await main(process.argv.slice(2));
