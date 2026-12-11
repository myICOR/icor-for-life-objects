import { EditorState, Facet, StateField } from "@codemirror/state";

// Every `#` type menu's state field in an editor, so other keys can ask whether a menu is open. 1.24.1: a facet of the
// editor's own state, not a list kept for good: every open object's editor makes its own field, and the list held each
// one (its editor, the note's editor around it and its view) after its note closed. 2.1.0: in a file of its own, with
// nothing but CodeMirror's state, so the `@` list (mention.ts) can ask it too: one list at a time.
export const menuFieldsOf = Facet.define<StateField<unknown>>();

// Is the `#` type menu open in this editor?
export function typeMenuOpen(state: EditorState): boolean {
	return state.facet(menuFieldsOf).some((f) => !!state.field(f, false));
}
