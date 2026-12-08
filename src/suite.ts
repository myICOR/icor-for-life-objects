/* The other ICOR for Life plugins, as Objects asks them (the suite contract of 2 Dec 2026). Each owns its own things:
 * ICOR Journal the New journal entry dialog (api.newEntry), ICOR Planner habits (api.newHabit, api.habit) and tasks,
 * and each opens its own views (api.open). Objects only asks: every method is looked for before it is used, and
 * without it Objects uses its own generic form, or leaves the action out. Nothing here needs another plugin to load. */

export const JOURNAL_ID = 'icor-for-life-journal';
export const PLANNER_ID = 'icor-for-life-planner';

/** A plugin's `api`, or null when the plugin is off or missing. */
export function suiteApi(app: object, id: string): Record<string, unknown> | null {
  const plugins = (app as { plugins?: { plugins?: Record<string, { api?: unknown } | undefined> } }).plugins?.plugins;
  const api = plugins?.[id]?.api;
  return api && typeof api === 'object' ? (api as Record<string, unknown>) : null;
}

/** One method of a plugin's api, or null when it has none. */
export function suiteMethod<F extends (...a: never[]) => unknown>(app: object, id: string, name: string): F | null {
  const api = suiteApi(app, id);
  const fn = api?.[name];
  return typeof fn === 'function' ? ((fn as F).bind(api) as F) : null;
}

/** What ICOR Journal's New journal entry dialog starts with (ICOR Journal 1.2.0): what it is about, its kind, what it
 *  links (schema field names or the dialog's), a prompt it answers. Resolves to the new entry's path, or null when
 *  the member closes the dialog. */
export interface JournalStart { text?: string; type?: string; links?: Record<string, string[]>; prompt?: string | null; open?: boolean }
export type NewEntry = (start?: JournalStart) => Promise<string | null>;
export const journalNewEntry = (app: object) => suiteMethod<NewEntry>(app, JOURNAL_ID, 'newEntry');

/** ICOR Planner's habits (1.4.0): make one (`goal`: the path of the goal it carries), and how one stands. */
export interface HabitInput { name: string; cadence?: string; goal?: string | null }
export type NewHabit = (input: HabitInput) => Promise<{ path: string }>;
export interface HabitState { streak: number; last: string | null }
export type HabitOf = (path: string) => HabitState | null | Promise<HabitState | null>;
export const plannerNewHabit = (app: object) => suiteMethod<NewHabit>(app, PLANNER_ID, 'newHabit');
export const plannerHabit = (app: object) => suiteMethod<HabitOf>(app, PLANNER_ID, 'habit');

/** A plugin's own way to open its view, or null: Objects never opens another plugin's view by its view type. */
export type OpenView = (state?: unknown) => unknown;
export const openerOf = (app: object, id: string) => suiteMethod<OpenView>(app, id, 'open');

/** A habit's state as the Planner gives it, made safe: a whole number of times in a row, and a day or null. */
export function habitState(v: unknown): HabitState | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as { streak?: unknown; last?: unknown };
  const streak = typeof o.streak === 'number' && Number.isFinite(o.streak) && o.streak > 0 ? Math.floor(o.streak) : 0;
  const last = typeof o.last === 'string' && /^\d{4}-\d{2}-\d{2}/.test(o.last) ? o.last.slice(0, 10) : null;
  return { streak, last };
}
