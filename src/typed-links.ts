import { App, MarkdownPostProcessorContext, editorInfoField, editorLivePreviewField, getIcon } from 'obsidian';
import { Decoration, DecorationSet, EditorView, ViewPlugin, ViewUpdate, WidgetType } from '@codemirror/view';
import { RangeSetBuilder } from '@codemirror/state';
import type { SchemaStore } from './vaultschema';
import { linkDay, type Days } from './days';
import { typeLight, type Place } from './core';

/** Each type's icon as a CSS mask, set as --ico-icon-<type> on <body>; the light is set on each element (typeVars). */
export function typedLinkIcons(store: SchemaStore): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [t, spec] of Object.entries(store.schema.types)) {
    const svg = spec.icon ? getIcon(spec.icon) : null;
    if (!svg) continue;
    svg.setAttribute('stroke', 'black');
    svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    out[`--ico-icon-${t}`] = `url("data:image/svg+xml,${encodeURIComponent(svg.outerHTML)}")`;
  }
  return out;
}

/* A place's light and its text, from INKLINE's tokens; Obsidian's own colours stand in under another theme. */
const OBSIDIAN: Record<Place, string> = { input: '--color-blue', control: '--color-green', output: '--color-pink', refine: '--color-orange', teams: '--color-purple', gold: '--color-yellow', aynic: '--color-cyan' };
const HAS_TEXT = new Set<Place>(['input', 'control', 'output', 'refine']);
const mixText = (c: string) => `color-mix(in srgb, ${c} 72%, var(--ik-text, var(--text-normal)))`;

/** The kit's `--place` and `--place-text` for a light: a place's tokens, or a colour of the person's own (its text mixed
 *  toward the room's ink, so it reads on ink and on paper alike). */
export function placeVars(light: { place: Place | null; hex: string | null }): Record<string, string> {
  if (light.hex) return { '--place': light.hex, '--place-text': mixText(light.hex) };
  if (!light.place) return { '--place': 'var(--ik-text-2, var(--text-muted))', '--place-text': 'var(--ik-text-2, var(--text-muted))' };
  const glow = `var(--ik-glow-${light.place}, var(${OBSIDIAN[light.place]}))`;
  return { '--place': glow, '--place-text': HAS_TEXT.has(light.place) ? `var(--ik-place-${light.place}, ${glow})` : mixText(glow) };
}

/** A type's look, set on the element itself: its icon, and its stage's light as the kit's `--place` (the colour says where
 *  it lives, the icon what it is). The stylesheet reads them as `--ico-c` (the light in Ink, the place's paper text in
 *  Paper) and `--ico-ct` (for text). */
export function typeVars(store: SchemaStore, type: string): Record<string, string> {
  return { '--ico-i': `var(--ico-icon-${type})`, ...placeVars(typeLight(store.schema, type)) };
}
const styleOf = (vars: Record<string, string>) => Object.entries(vars).map(([k, v]) => `${k}: ${v}`).join('; ');

/** Reading view: each internal link learns the type of the note it points to. */
export function typedLinkPostProcessor(app: App, store: SchemaStore, days: Days) {
  return (el: HTMLElement, ctx: MarkdownPostProcessorContext) => {
    el.querySelectorAll<HTMLAnchorElement>('a.internal-link').forEach((a) => {
      const href = a.getAttribute('data-href') ?? a.getAttribute('href') ?? '';
      // a day: its pill, in its words unless the link has its own
      const day = linkDay(href);
      if (day) {
        const own = a.textContent && a.textContent.trim() !== href.trim() ? a.textContent : undefined;
        a.replaceWith(days.pill(day, own));
        return;
      }
      const f = app.metadataCache.getFirstLinkpathDest(href.split('#')[0] ?? href, ctx.sourcePath);
      const t = f ? store.typeOf(f) : null;
      if (t) { a.setAttribute('data-ico-type', t); a.setCssProps(typeVars(store, t)); }
    });
  };
}

/** A day link while writing, when the cursor is elsewhere: the day's pill in place of its date. */
class DayPill extends WidgetType {
  constructor(private day: string, private shown: string | undefined, private days: Days) { super(); }
  override eq(o: DayPill) { return o.day === this.day && o.shown === this.shown; }
  toDOM() { return this.days.pill(this.day, this.shown); }
  override ignoreEvent() { return true; }
}

class TypeIcon extends WidgetType {
  constructor(private type: string, private vars: Record<string, string>) { super(); }
  override eq(o: TypeIcon) { return o.type === this.type && styleOf(o.vars) === styleOf(this.vars); }
  toDOM() {
    const s = document.createElement('span');
    s.className = 'ico-typed-icon';
    s.setAttribute('data-ico-type', this.type);
    s.setCssProps(this.vars);
    s.setAttribute('aria-hidden', 'true');
    return s;
  }
  override ignoreEvent() { return false; }
}

const LINK = /\[\[([^\]|#^\n]+)(?:[#^][^\]|\n]*)?(?:\|([^\]\n]*))?\]\]/g;

/** While writing: the shown part of a [[link]] carries its type (colour) and its type's icon sits in front of it. */
export function typedLinkEditor(app: App, store: SchemaStore, days: Days) {
  return ViewPlugin.fromClass(class {
    decorations: DecorationSet;
    constructor(view: EditorView) { this.decorations = this.build(view); }
    update(u: ViewUpdate) { if (u.docChanged || u.viewportChanged || u.focusChanged || u.selectionSet) this.decorations = this.build(u.view); }
    build(view: EditorView): DecorationSet {
      const b = new RangeSetBuilder<Decoration>();
      const file = view.state.field(editorInfoField, false)?.file;
      if (!file) return b.finish();
      for (const { from, to } of view.visibleRanges) {
        const text = view.state.doc.sliceString(from, to);
        LINK.lastIndex = 0;
        let m: RegExpExecArray | null;
        while ((m = LINK.exec(text))) {
          const target = m[1]?.trim();
          if (!target) continue;
          // a day: in Live Preview, with the cursor outside the link, the whole [[…]] reads as the day's pill
          const day = linkDay(target);
          if (day) {
            const lf = from + m.index, lt = lf + m[0].length;
            const live = view.state.field(editorLivePreviewField, false);
            const inside = view.state.selection.ranges.some((r) => r.to >= lf && r.from <= lt);
            if (live && !inside) b.add(lf, lt, Decoration.replace({ widget: new DayPill(day, m[2] || undefined, days) }));
            continue;
          }
          const f = app.metadataCache.getFirstLinkpathDest(target, file.path);
          const t = f ? store.typeOf(f) : null;
          if (!t) continue;
          const start = from + m.index + 2;                       // after [[
          const shownFrom = m[2] !== undefined ? from + m.index + m[0].length - 2 - m[2].length : start;
          const shownTo = from + m.index + m[0].length - 2;        // before ]]
          const vars = typeVars(store, t);
          b.add(shownFrom, shownFrom, Decoration.widget({ widget: new TypeIcon(t, vars), side: -1 }));
          if (shownTo > shownFrom) b.add(shownFrom, shownTo, Decoration.mark({ class: 'ico-typed', attributes: { 'data-ico-type': t, style: styleOf(vars) } }));
        }
      }
      return b.finish();
    }
  }, { decorations: (v) => v.decorations });
}
