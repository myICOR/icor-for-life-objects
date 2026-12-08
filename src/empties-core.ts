/* The empty fields of an object (1.22.6, 7 Dec 2026: "why is there a photo field in the right sidebar but not in the
 * properties?"). A note made before its type had a field (a person before `image`) has no key for it, and Obsidian's
 * properties show only the keys in the file; Context shows the type's fields. This is the one list both draw from: which
 * of the type's fields are empty in the note, in Context's order, which of them stay as invitations (the required and
 * quick ones) and which fold behind "+ N empty fields". Pure: no Obsidian, so the tests run it as it is. */
import { choiceDefault } from './core';
import { dayChoices } from './dates';
import { toDate } from './daylabel';

/** Fields Context never lists as a plain row: made by the plugin (type, created, tags), the note's name, a file. The
 *  picture (`image`) has its own row. */
export const NOT_A_ROW = ['type', 'tags', 'created', 'date', 'name', 'title', 'source_file', 'ink_file', 'image'];

/** How an empty field invites: the picture row, a closed list's menu, a link's picker, a day, a list, free text. */
export type EmptyKind = 'picture' | 'choice' | 'link' | 'date' | 'list' | 'text';

export interface EmptyField {
  field: string;
  kind: EmptyKind;
  /** the note has the key (with nothing in it); false: the key is not in the file yet */
  present: boolean;
  /** a required or quick field: shown as an invitation, never folded */
  keep: boolean;
}

interface TypeLike { required: string[]; quick?: string[]; fields: string[]; values: Record<string, string[]>; links: Record<string, { to: string; many?: boolean }> }

/** Empty: no value, blank words, or a list of nothing. */
export const isBlank = (v: unknown): boolean => v === null || v === undefined || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && v.every((x) => x === null || x === undefined || (typeof x === 'string' && !x.trim())));

/** The type's empty fields in `fm`, as Context lists them: the picture first (a type that wears one), then the plain fields
 *  (the required and quick ones even when the note lacks them, any other only when the note has its key: a template keeps
 *  only the fields of its kind), then every link field. A closed list with a default (a journal entry is a Note until you
 *  choose) is not empty. `widget` says what Obsidian stores a key as ("date", "multitext", "aliases"…). */
export function emptyFieldsOf(spec: TypeLike, type: string, fm: Record<string, unknown>, o: { picture: boolean; widget?: (field: string) => string | null | undefined }): EmptyField[] {
  const keepSet = new Set([...spec.required, ...(spec.quick ?? [])]);
  const has = (f: string) => Object.prototype.hasOwnProperty.call(fm, f);
  const out: EmptyField[] = [];
  if (o.picture && spec.fields.includes('image') && isBlank(fm.image)) out.push({ field: 'image', kind: 'picture', present: has('image'), keep: keepSet.has('image') });
  const plain = [...spec.required, ...(spec.quick ?? []), ...spec.fields]
    .filter((x, i, a) => a.indexOf(x) === i && !spec.links[x] && !NOT_A_ROW.includes(x) && (has(x) || keepSet.has(x)));
  for (const field of plain) {
    if (!isBlank(fm[field])) continue;
    if (spec.values[field] && choiceDefault(type, field)) continue;
    out.push({ field, kind: kindOf(field, fm[field], spec, o.widget), present: has(field), keep: keepSet.has(field) });
  }
  for (const field of Object.keys(spec.links)) {
    if (!isBlank(fm[field])) continue;
    out.push({ field, kind: 'link', present: has(field), keep: keepSet.has(field) });
  }
  return out;
}

/** What a plain field holds, for its control. */
export function kindOf(field: string, raw: unknown, spec: TypeLike, widget?: (field: string) => string | null | undefined): EmptyKind {
  if (spec.values[field]) return 'choice';
  const w = widget?.(field) ?? null;
  if (w === 'date') return 'date';
  if (w === 'multitext' || w === 'aliases' || w === 'tags' || Array.isArray(raw)) return 'list';
  if (!w && typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.trim())) return 'date';
  return 'text';
}

/** The words of the one quiet row: "1 empty field", "3 empty fields". */
export const emptyCount = (n: number): string => `${n} empty ${n === 1 ? 'field' : 'fields'}`;

/** What an empty field says it wants ("Add birthday", "Set relation"); a link's and the picture's are their rows' own. */
export function inviteWords(kind: EmptyKind, label: string): string {
  return kind === 'choice' ? `Set ${label.toLowerCase()}` : `Add ${label.toLowerCase()}`;
}

/** A day typed into a date field, as the ISO day the note keeps ("2026-11-11"): an ISO day, "11 Nov", "Nov 11 2025",
 *  "11.11.", "tomorrow", "next friday", and the field's own words back ("Wed 11 Nov 2025"). Null: not a day. */
export function typedDay(text: string, today: Date = new Date()): string | null {
  const t = text.trim();
  if (!t) return null;
  const iso = toDate(t);
  if (iso && /^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  // the shown words start with the weekday ("Wed 11 Nov"): the day is in the rest
  const rest = t.replace(/^[\p{L}]{2,}\.?,?\s+(?=\d)/u, '');
  const c = dayChoices(rest, today)[0] ?? dayChoices(t, today)[0];
  return c ? c.day : null;
}
