import { setIcon } from "obsidian";
import { toastPlace } from "./logic";

// One short sentence at the bottom right of the window (INKLINE toast; 2.4.1: the window you work in, a pop-out too), with an Undo when the outcome can be
// reversed. It stays 10 seconds, and as long as the pointer rests on it. A new one replaces the last.
let current: { el: HTMLElement; timer: number } | null = null;

// Expose the same explicit confirmation to the command palette only while this prompt is present.
export function linkBothPending(checking: boolean): boolean {
	const button = current?.el.querySelector<HTMLButtonElement>("button[data-link-both]");
	if (!button?.isConnected) return false;
	if (!checking) button.click();
	return true;
}

export function toast(text: string, action?: { label: string; run: () => void; linkBoth?: boolean }, ms = 10_000): void {
	hideToast();
	const el = activeDocument.body.createDiv({ cls: "iio-toast", attr: { role: "status", "aria-live": "polite", "data-ink-plugin": "icor-inline-objects" } });
	setIcon(el.createSpan({ cls: "iio-toast__icon" }), action ? "check" : "info");
	el.createSpan({ cls: "iio-toast__text", text });
	if (action) {
		const b = el.createEl("button", { cls: "iio-toast__action", text: action.label });
		if (action.linkBoth) b.dataset.linkBoth = "true";
		b.addEventListener("mousedown", (e) => e.preventDefault()); // the cursor stays where it is
		b.addEventListener("click", (e) => {
			e.stopPropagation();
			hideToast();
			action.run();
		});
	}
	// at the bottom right of the note's own pane: clear of the sidebars. 2.4.2: inside an open dialog when there is one
	// (ICOR Planner's task), never across its edge; and above a pane's floating controls (a canvas's zoom bar)
	const dialogs = Array.from(activeDocument.querySelectorAll<HTMLElement>(".modal-container .modal"));
	const room = dialogs[dialogs.length - 1] ?? activeDocument.querySelector<HTMLElement>(".workspace-leaf.mod-active .view-content");
	if (room) {
		const controls = Array.from(room.querySelectorAll<HTMLElement>(".icor-canvases-zoom-bar, .canvas-controls, .canvas-card-menu")).map((c) => c.getBoundingClientRect()).filter((r) => r.width && r.height);
		const at = toastPlace(room.getBoundingClientRect(), { width: activeWindow.innerWidth, height: activeWindow.innerHeight }, { width: el.offsetWidth, height: el.offsetHeight }, controls, room.hasClass("modal"));
		el.style.right = `${at.right}px`;
		el.style.bottom = `${at.bottom}px`;
	}
	// never over the object at the note's end: the note scrolls up just enough to clear it (not the note behind a dialog)
	if (!dialogs.length) window.requestAnimationFrame(() => {
		const t = el.getBoundingClientRect();
		const scroller = activeDocument.querySelector<HTMLElement>(".workspace-leaf.mod-active .cm-scroller");
		const boxes = Array.from(activeDocument.querySelectorAll<HTMLElement>(".workspace-leaf.mod-active .iio-portal, .workspace-leaf.mod-active .cm-line.iio-titled"));
		let over = 0;
		for (const b of boxes) {
			const r = b.getBoundingClientRect();
			if (r.bottom > t.top - 8 && r.top < t.bottom && r.right > t.left && r.left < t.right) over = Math.max(over, r.bottom - t.top + 16);
		}
		if (over > 0 && scroller) {
			scroller.style.paddingBottom = `${over + 40}px`; // room at the end to scroll into
			scroller.scrollTop += over;
		}
	});
	const start = () => window.setTimeout(hideToast, ms);
	current = { el, timer: start() };
	el.addEventListener("mouseenter", () => current && current.el === el && window.clearTimeout(current.timer));
	el.addEventListener("mouseleave", () => current && current.el === el && (current.timer = start()));
}

// A title short enough for one line of a toast.
export function short(title: string, max = 34): string {
	return title.length > max ? title.slice(0, max - 1).replace(/\s+\S*$/, "") + "…" : title;
}

export function hideToast(): void {
	if (!current) return;
	window.clearTimeout(current.timer);
	const doc = current.el.ownerDocument;
	current.el.remove();
	current = null;
	doc.querySelectorAll<HTMLElement>(".cm-scroller").forEach((s) => s.style.removeProperty("padding-bottom"));
}
