import type { EditorState } from "@codemirror/state";
import { TFile, editorInfoField } from "obsidian";

// The note an editor belongs to: its own file, or (2.4.1) for a canvas text card, which has none, the canvas it sits on.
// A line made into an object there links that canvas in `from`.
export function hostFile(state: EditorState): TFile | null {
	const info = state.field(editorInfoField, false) as unknown as { file?: TFile | null; node?: { canvas?: { view?: { file?: TFile | null } } } } | undefined;
	return info?.file ?? info?.node?.canvas?.view?.file ?? null;
}
