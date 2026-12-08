import type { App, TFile } from "obsidian";
import { plannerApi as objectsPlannerApi } from "../task";

// ICOR Planner's API as inline objects use it: the one other plugin Objects asks anything of, and only through
// `api` (app.plugins.plugins["icor-for-life-planner"].api). Every method is looked for before it is used; a Planner
// that is off, missing or too old has none, and inline objects then offer no task at all.

export interface PlannerTask {
	path: string; title: string; plannedDay?: string | null; plannedHalf?: string | null; durationMinutes?: number | null;
	linkedNote?: string | null; kind?: string;
}
export interface SpeedyBlock { id: string; name: string; start?: string; time?: string; minutes?: number; kind?: string }
export interface PlannerApi {
	version?: string | number;
	addTask: (spec: { title: string; when?: string; linkedNote?: string; source?: string; kind?: string; durationMinutes?: number }) => Promise<{ path: string }>;
	parse?: (text: string) => { title: string; when: string | null; plannedDay?: string | null; plannedHalf?: string | null; durationMinutes?: number | null };
	searchTasks?: (query: string, opts?: unknown) => PlannerTask[];
	setTask?: (path: string, patch: Record<string, unknown>) => Promise<void>;
	linkTask?: (path: string, notePath: string) => Promise<unknown>;
	speedyBlocks?: (day?: string) => SpeedyBlock[];
	// API 1.1 (ICOR Planner 1.13.0): a task's kind, the day's Speedy buckets, a task into a bucket (null: out of it)
	setKind?: (task: string, kind: "speedy" | "task") => Promise<unknown>;
	speedyBuckets?: (day?: string) => SpeedyBlock[];
	moveToBucket?: (task: string, bucket: string | null, day?: string) => Promise<unknown>;
	// not there yet: the types a task may link to, should the Planner offer them (a design pass, 4 Dec 2026)
	linkTypes?: () => unknown;
}

// The Planner's API while the Planner is on and says which version it is; null otherwise (no task is offered then).
export function plannerApi(app: App): PlannerApi | null {
	const api = objectsPlannerApi(app) as unknown as PlannerApi | null;
	if (!api || typeof api.addTask !== "function") return null;
	return api.version !== undefined && api.version !== null && String(api.version) !== "" ? api : null;
}

// A task's kind (Speedy or Task). The Planner's own setter when it has one; else its note's `kind`, written the way
// the Planner reads it (what the prototype did).
export async function setTaskKind(app: App, file: TFile, kind: "speedy" | "task"): Promise<void> {
	const api = plannerApi(app);
	if (api && typeof api.setKind === "function") {
		await api.setKind(file.path, kind);
		return;
	}
	await app.fileManager.processFrontMatter(file, (fm: Record<string, unknown>) => {
		fm.kind = kind;
	});
}

// The Speedy blocks of a day: the Planner's speedyBuckets (API 1.1) when it has them, else its speedyBlocks.
export function speedyBlocksOn(app: App, day: string): SpeedyBlock[] {
	const api = plannerApi(app);
	if (!api) return [];
	try {
		if (typeof api.speedyBuckets === "function") return (api.speedyBuckets(day) || []).map((b) => ({ ...b, start: b.start ?? b.time }));
		if (typeof api.speedyBlocks === "function") return api.speedyBlocks(day) || [];
	} catch {
		// a Planner that cannot answer: no blocks
	}
	return [];
}

// A task into one of the day's Speedy blocks, or out of its block (null): the Planner's moveToBucket (API 1.1) when it
// has it, else setTask's speedyBlock (what the prototype did).
export async function moveToBlock(app: App, path: string, block: string | null, day: string): Promise<void> {
	const api = plannerApi(app);
	if (!api) throw new Error("ICOR Planner is not on");
	if (typeof api.moveToBucket === "function") {
		await api.moveToBucket(path, block, day);
		return;
	}
	if (typeof api.setTask !== "function") throw new Error("this ICOR Planner cannot plan blocks");
	await api.setTask(path, { speedyBlock: block, plannedDay: day });
}
