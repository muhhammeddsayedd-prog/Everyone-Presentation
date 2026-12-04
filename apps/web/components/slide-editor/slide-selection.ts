/** Slide selection in the strip and the All slides gallery, as plain data (tested without a browser).
 * - click: that slide alone (it also opens);
 * - Ctrl/Cmd + click: add or remove that slide, the anchor moves to it;
 * - Shift + click: every slide from the anchor to it (replacing the earlier range, like a file list);
 * - Ctrl/Cmd + Shift + click: adds that range to what is selected.
 * Keys are page keys in print order; keys that disappear (a slide was deleted) simply drop out. */
export interface SlideSelection { keys: readonly string[]; anchor: string | null }
export const EMPTY_SELECTION: SlideSelection = Object.freeze({ keys: [], anchor: null });
export type PickModifiers = { toggle?: boolean; range?: boolean };

const ordered = (order: readonly string[], keys: Iterable<string>) => { const set = new Set(keys); return order.filter(key => set.has(key)); };

export function pickSlide(selection: SlideSelection, order: readonly string[], key: string, { toggle = false, range = false }: PickModifiers = {}): SlideSelection {
  if (!order.includes(key)) return selection;
  if (range) {
    const anchor = selection.anchor && order.includes(selection.anchor) ? selection.anchor : key;
    const from = order.indexOf(anchor); const to = order.indexOf(key);
    const span = order.slice(Math.min(from, to), Math.max(from, to) + 1);
    return { keys: ordered(order, toggle ? [...selection.keys, ...span] : span), anchor };
  }
  if (toggle) {
    const has = selection.keys.includes(key);
    return { keys: ordered(order, has ? selection.keys.filter(item => item !== key) : [...selection.keys, key]), anchor: key };
  }
  return { keys: [key], anchor: key };
}
export const selectAll = (order: readonly string[], allowed: (key: string) => boolean = () => true): SlideSelection =>
  ({ keys: order.filter(allowed), anchor: order.find(allowed) ?? null });
/** Shift + Arrow: extends (or shrinks) the range from the anchor to the neighbour of `focus`. */
export function extendSlide(selection: SlideSelection, order: readonly string[], focus: string, step: -1 | 1): { selection: SlideSelection; focus: string } {
  const at = order.indexOf(focus); const next = order[Math.max(0, Math.min(order.length - 1, at + step))];
  if (!next) return { selection, focus };
  return { selection: pickSlide(selection.anchor ? selection : { keys: [focus], anchor: focus }, order, next, { range: true }), focus: next };
}
/** Keeps only keys still in the deck (in print order). Returns the same object when nothing changed. */
export function pruneSelection(selection: SlideSelection, order: readonly string[]): SlideSelection {
  const keys = ordered(order, selection.keys);
  const anchor = selection.anchor && order.includes(selection.anchor) ? selection.anchor : keys[0] ?? null;
  return keys.length === selection.keys.length && anchor === selection.anchor ? selection : { keys, anchor };
}
