#!/usr/bin/env node
/* The kit's default schema, made from the ICOR for Life scaffold's _System/schema.json (since kit 1.16.0).
 *
 *   node kit/tools/schema-from-scaffold.mjs <schema.json>
 *       copies the scaffold's schema to kit/scaffold-schema.json, as it is, and writes kit/default-schema.ts from it:
 *       the scaffold's schema value for value, plus what the kit keeps on purpose (KIT_KEEPS below).
 *   node kit/tools/schema-from-scaffold.mjs --check [<schema.json>]
 *       fails when kit/default-schema.ts is not what the committed kit/scaffold-schema.json makes, and, given a path,
 *       when the scaffold has moved on from the committed copy. Run it before each kit roll:
 *           node kit/tools/schema-from-scaffold.mjs --check ~/projects/_w/scaffold-main/_System/schema.json
 *
 * Plain Node, no packages. Prints OK … or FAIL …. */
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const KIT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const SCAFFOLD_COPY = join(KIT, 'scaffold-schema.json');
export const DEFAULT_TS = join(KIT, 'default-schema.ts');

/** What the kit keeps that the scaffold's schema lacks, on purpose. Each is a field a plugin writes; a keep the
 *  scaffold already has changes nothing. */
export const KIT_KEEPS = [
  { type: 'planner-item', field: 'done_here', after: 'done_at', why: 'ICOR Planner 1.14.0 writes it beside done_local when a tick says done (kit 1.4.1)' },
];

/** The scaffold's schema with the kit's keeps: a new object, the scaffold's untouched. */
export function kitSchemaFrom(scaffold) {
  if (!scaffold || typeof scaffold !== 'object' || !scaffold.types || typeof scaffold.types !== 'object') throw new Error('not a schema (no types)');
  const s = JSON.parse(JSON.stringify(scaffold));
  for (const k of KIT_KEEPS) {
    const t = s.types[k.type];
    if (!t) throw new Error(`the kit keeps ${k.type}.${k.field}, but the scaffold has no type ${k.type}`);
    const fields = Array.isArray(t.fields) ? t.fields : (t.fields = []);
    if (fields.includes(k.field)) continue;
    const i = fields.indexOf(k.after);
    fields.splice(i >= 0 ? i + 1 : fields.length, 0, k.field);
  }
  return s;
}

/** kit/default-schema.ts for a scaffold schema. */
export function defaultSchemaText(scaffold) {
  const keeps = KIT_KEEPS.map((k) => ` *   ${k.type}.${k.field}: ${k.why}`).join('\n');
  return `/* The schema the ICOR kit falls back on when a vault has none: _System/schema.json of the ICOR for Life scaffold,
 * copied in kit/scaffold-schema.json. Made by node kit/tools/schema-from-scaffold.mjs <schema.json>; never edit it by
 * hand. What the kit keeps on purpose beside the scaffold's schema (KIT_KEEPS):
${keeps}
 * Data only; read it through defaultSchema(). */
export const DEFAULT_SCHEMA: unknown = ${JSON.stringify(kitSchemaFrom(scaffold), null, 2)};
`;
}

const readJson = (p) => JSON.parse(readFileSync(resolve(p), 'utf8'));

/** Copies the scaffold's schema as it is, byte for byte, and writes kit/default-schema.ts from it. */
export function refresh(path) {
  const text = readFileSync(resolve(path), 'utf8');
  const ts = defaultSchemaText(JSON.parse(text));
  writeFileSync(SCAFFOLD_COPY, text);
  writeFileSync(DEFAULT_TS, ts);
}

/** What is out of step, in words; an empty list when nothing is. The scaffold is compared value for value, so a change
 *  of layout alone (a blank line) is not a change. */
export function check(path) {
  const wrong = [];
  const copy = readJson(SCAFFOLD_COPY);
  if (readFileSync(DEFAULT_TS, 'utf8') !== defaultSchemaText(copy)) wrong.push('kit/default-schema.ts is not what kit/scaffold-schema.json makes');
  if (path) {
    const now = readJson(path);
    if (JSON.stringify(now) !== JSON.stringify(copy)) wrong.push(`the scaffold's schema (${path}) has moved on from kit/scaffold-schema.json`);
  }
  return wrong;
}

function main(argv) {
  const fail = (why) => { console.log(`FAIL ${why}`); process.exit(1); };
  const how = 'usage: node kit/tools/schema-from-scaffold.mjs <schema.json> | --check [<schema.json>]';
  if (argv.includes('--check')) {
    const path = argv.find((a) => !a.startsWith('--'));
    let wrong;
    try { wrong = check(path); } catch (e) { fail(e.message); }
    if (wrong.length) fail(`${wrong.join('; ')}: run node kit/tools/schema-from-scaffold.mjs <the scaffold's _System/schema.json>, then raise the kit version`);
    console.log(`OK kit/default-schema.ts is the scaffold's schema${path ? ` (${path})` : ''}, with ${KIT_KEEPS.length} kept on purpose`);
    return;
  }
  const path = argv.find((a) => !a.startsWith('--'));
  if (!path) fail(how);
  try { refresh(path); } catch (e) { fail(`${path}: ${e.message}`); }
  console.log(`OK kit/default-schema.ts and kit/scaffold-schema.json from ${path}`);
}

if (process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url))) main(process.argv.slice(2));
