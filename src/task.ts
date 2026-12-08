import type { App } from 'obsidian';
import { PLANNER_ID } from './suite';

/* A line of the day as a Planner task (3.0 qualification, F11). ICOR Planner keeps the tasks; Objects only asks it,
   through the Planner's own API, and hides the option when the Planner (or a Planner without the API) is not there.
   Run 2 (R2-03): the Planner's own parser splits the line into the task's words and when it is planned ("tomorrow
   morning" leaves the title), and the task links to the project the line names, not only the daily note.
   Run 3 (R3-02): a Task or a Speedy (ICOR: a Speedy takes under 15 minutes and is done in batches in the shallow-work
   blocks; a Task 15 minutes or more). The dialog shows the choice when the Planner keeps kinds (its parser answers
   `kind`, from Planner 1.4.0 on), preset from what the line says or how long it takes, and hands it to `addTask`. */

export { PLANNER_ID };

/** A Task (15 minutes or more) or a Speedy (under 15 minutes): `kind` on the Planner's task note. */
export type TaskKind = 'task' | 'speedy';
/** The Planner's task type in the schema. */
export const PLANNER_ITEM = 'planner-item';
/** A Speedy takes under this many minutes. */
export const SPEEDY_MAX_MINUTES = 15;

export interface TaskRequest { title: string; when?: string; linkedNote?: string; durationMinutes?: number; kind?: TaskKind; source?: string }
/** What the Planner reads in a line (`api.parse`, the parser of its own "Add a task"). `kind` from Planner 1.4.0 on:
 *  'speedy' when the line says so or takes under 15 minutes, else null; an older Planner has no `kind` at all. */
export interface ParsedTask {
  title: string; when: string | null; plannedDay: string | null; plannedHalf: 'am' | 'pm' | null; durationMinutes: number | null; priority: number | null;
  kind?: TaskKind | null;
}
export interface PlannerApi {
  version?: string;
  addTask: (t: TaskRequest) => Promise<{ path: string }>;
  /** from the Planner of run 2 on; older ones have none */
  parse?: (text: string) => ParsedTask;
}

/** ICOR Planner's API, or null when the Planner is off, missing, or too old to have it. */
export function plannerApi(app: App): PlannerApi | null {
  const plugins = (app as unknown as { plugins?: { plugins?: Record<string, { api?: Partial<PlannerApi> } | undefined> } }).plugins?.plugins;
  const api = plugins?.[PLANNER_ID]?.api;
  return api && typeof api.addTask === 'function' ? (api as PlannerApi) : null;
}

/** What the task dialog starts with. `kind` is null when the Planner keeps no kinds (the dialog then shows no choice);
 *  `kindSaid` when the line itself says "speedy", a choice the member made, which a change of minutes leaves alone. */
export interface TaskDraft { title: string; when: string; durationMinutes: number | null; parsed: boolean; kind: TaskKind | null; kindSaid: boolean }

/** The kind a number of minutes suggests: under 15 a Speedy, else (or unknown) a Task. */
export function kindForMinutes(minutes: number | null): TaskKind {
  return minutes != null && minutes > 0 && minutes < SPEEDY_MAX_MINUTES ? 'speedy' : 'task';
}

/** The words of "when" without a kind word. A Planner parser (before its fix) hands back "speedy" as when for
 *  "Call Sam speedy 10m": a kind is no day, so "speedy" and "task" are left out, and a when of only that is empty. */
export function cleanWhen(when: string | null | undefined): string {
  return (when ?? '').split(/\s+/).filter((w) => w && !/^(?:speedy|task)[,;.!?]*$/i.test(w)).join(' ').trim();
}

/** The line's words split by the Planner's parser when it has one: the title without its date, half-day, duration and
 *  priority words, and when as words the Planner reads back. Without a parser (an older Planner), or when it fails,
 *  the line's words stay the title and when stays empty, as before. The kind: the parser's when it says Speedy, else
 *  from the minutes; none when the parser knows no kinds. */
export function taskDraft(api: PlannerApi | null, words: string): TaskDraft {
  const plain: TaskDraft = { title: words, when: '', durationMinutes: null, parsed: false, kind: null, kindSaid: false };
  if (!api || typeof api.parse !== 'function') return plain;
  try {
    const p = api.parse(words);
    if (!p || typeof p.title !== 'string') return plain;
    const minutes = typeof p.durationMinutes === 'number' && p.durationMinutes > 0 ? Math.round(p.durationMinutes) : null;
    const kinds = Object.prototype.hasOwnProperty.call(p, 'kind');
    const said = kinds && /(?:^|\s)speedy(?=$|[\s,;.!?])/i.test(words);
    const kind: TaskKind | null = !kinds ? null : p.kind === 'speedy' || said ? 'speedy' : p.kind === 'task' ? 'task' : kindForMinutes(minutes);
    return { title: p.title.trim() || words, when: cleanWhen(p.when), durationMinutes: minutes, parsed: true, kind, kindSaid: said };
  } catch {
    return plain;
  }
}

/** The Task or Speedy choice of the dialog. Until the member picks one, it follows the minutes (under 15 a Speedy); once
 *  they pick (or the line says "speedy"), a change of minutes never flips it. */
export class KindChoice {
  private held: boolean;
  constructor(public kind: TaskKind, said = false) { this.held = said; }
  /** true once the member chose it (by a click, a key or the line's own word) */
  get byHand(): boolean { return this.held; }
  /** the minutes changed: the preset follows them, a choice made by hand stays */
  minutes(minutes: number | null): TaskKind {
    if (!this.held) this.kind = kindForMinutes(minutes);
    return this.kind;
  }
  /** the member picked one */
  choose(kind: TaskKind): TaskKind {
    this.held = true;
    this.kind = kind;
    return kind;
  }
  /** the other one, by hand (an arrow key, Space) */
  flip(): TaskKind { return this.choose(this.kind === 'task' ? 'speedy' : 'task'); }
}

/** The two kinds as the dialog shows them, in order. */
export const KINDS: { kind: TaskKind; label: string; icon: string; hint: string }[] = [
  { kind: 'task', label: 'Task', icon: 'list-todo', hint: '15 min or more' },
  { kind: 'speedy', label: 'Speedy', icon: 'zap', hint: 'under 15 min, done with the others in a batch' },
];

/** Minutes as a person writes them: 30 → "30 min", 90 → "1 h 30 min", 120 → "2 h". */
export function minutesText(n: number | null): string {
  if (!n || n <= 0) return '';
  const h = Math.floor(n / 60), m = n % 60;
  return [h ? `${h} h` : '', m ? `${m} min` : ''].filter(Boolean).join(' ');
}

/** "30", "30m", "30 min", "1h", "1.5 h", "1h30", "1 h 30 min", "2 hours" → minutes; empty or unreadable → null. */
export function parseMinutes(text: string): number | null {
  const t = text.trim().toLowerCase().replace(',', '.');
  if (!t) return null;
  if (/^\d+$/.test(t)) return Number(t) || null;
  const m = /^(?:(\d+(?:\.\d+)?)\s*(?:h|hr|hrs|hour|hours|std|stunden?)(?![a-z])\s*)?(?:(\d+)\s*(?:m|min|mins|minute|minutes|minuten?)?)?$/.exec(t);
  if (!m || (!m[1] && !m[2])) return null;
  const n = Math.round(Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0));
  return n > 0 ? n : null;
}

/** The note a task is for: the first project the line links, else its first goal or Key Element, else the note the line
 *  is in (the daily note). Each found note carries its type; `isA` says whether a type is (a kind of) another. */
export function taskLinkTarget<T extends { type: string | null }>(found: T[], isA: (type: string | null, target: string) => boolean): T | null {
  for (const kind of ['project', 'goal', 'key-element']) {
    const hit = found.find((f) => isA(f.type, kind));
    if (hit) return hit;
  }
  return null;
}

/** Where the task links, as the dialog shows it, and how to change it. */
export interface TaskLink { name: string; path: string }

