/* ICOR Objects' part of the daily page (1.12.0; 1.14.0: in the right sidebar, spec "design - Agenda and Context sidebar").
 *
 * Objects draws no daily section of its own. It lights the twin: a task made in today's note has its plan row in the
 * Agenda tab or in Context ("In your note"); hovering either one lights the other. No plugin is called: the rows are a
 * DOM contract (the kit rows' data-path). */
import type { App, Plugin } from 'obsidian';

const LIT = 'ico-twin-lit';

/** The note a hovered element in a note stands for: an inline object's data-path, else a link's target. */
function pathOf(app: App, el: HTMLElement, source: string): string | null {
	const box = el.closest<HTMLElement>('[data-path]');
	if (box?.dataset.path && !box.closest(SIDE)) return box.dataset.path;
	const a = el.closest<HTMLElement>('a.internal-link, .cm-hmd-internal-link');
	const href = a?.getAttribute('data-href') ?? a?.textContent ?? '';
	if (!href) return null;
	return app.metadataCache.getFirstLinkpathDest(href.split('|')[0]?.split('#')[0] ?? '', source)?.path ?? null;
}

const SIDE = '.icor-context, .icor-agenda';

export function startDailySide(plugin: Plugin): void {
	const app = plugin.app;
	let lit: HTMLElement[] = [];
	const clear = () => { for (const e of lit) e.removeClass(LIT, 'is-twin'); lit = []; };
	const sideRows = (p: string) => [...document.querySelectorAll<HTMLElement>('.icor-context .ids-row[data-path], .icor-agenda .ids-row[data-path]')].filter((r) => r.dataset.path === p);
	plugin.registerDomEvent(document, 'pointerover', (ev) => {
		const t = ev.target as HTMLElement | null;
		if (!t?.closest) return;
		let next: HTMLElement[] = [];
		const row = t.closest<HTMLElement>('.ids-row[data-path]');
		if (row && row.closest(SIDE)) {
			// a row in the sidebar: the same task in the markdown notes in front
			const p = row.dataset.path ?? '';
			const inNotes: HTMLElement[] = [];
			for (const l of app.workspace.getLeavesOfType('markdown')) {
				const v = l.view as unknown as { contentEl?: HTMLElement; file?: { path: string } };
				if (!v.contentEl || !v.file) continue;
				for (const e of v.contentEl.querySelectorAll<HTMLElement>('.markdown-source-view [data-path], .markdown-reading-view [data-path], .markdown-source-view a.internal-link, .markdown-reading-view a.internal-link')) if (pathOf(app, e, v.file.path) === p) inNotes.push(e);
			}
			if (inNotes.length) next = [row, ...inNotes];
		} else {
			const content = t.closest<HTMLElement>('.markdown-source-view, .markdown-reading-view');
			const leafEl = t.closest<HTMLElement>('.workspace-leaf-content');
			if (content && leafEl) {
				const v = app.workspace.getLeavesOfType('markdown').map((l) => l.view as unknown as { containerEl?: HTMLElement; file?: { path: string } }).find((x) => x.containerEl === leafEl);
				const p = v?.file ? pathOf(app, t, v.file.path) : null;
				const rows = p ? sideRows(p) : [];
				if (rows.length) next = [t.closest<HTMLElement>('[data-path], a.internal-link, .cm-hmd-internal-link') ?? t, ...rows];
			}
		}
		if (next.length === lit.length && next.every((e, i) => e === lit[i])) return;
		clear();
		for (const e of next) e.addClass(e.closest(SIDE) ? 'is-twin' : LIT);
		lit = next;
	});
	plugin.register(clear);
}
