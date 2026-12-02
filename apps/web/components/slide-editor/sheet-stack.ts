/** Open side sheets, bottom first (the last one is in front). Sheets register on mount and stay mounted in a stable
 * order; raising one only changes this order, so a sheet keeps its state when it moves back and forth. */
type Listener = () => void;

export interface SheetStack {
  register: (id: string) => void; unregister: (id: string) => void; raise: (id: string) => void;
  snapshot: () => readonly string[]; subscribe: (listener: Listener) => () => void;
}

export function createSheetStack(): SheetStack {
  let order: readonly string[] = []; const listeners = new Set<Listener>();
  const set = (next: readonly string[]) => { order = next; for (const listener of [...listeners]) listener(); };
  return {
    register: id => { if (!order.includes(id)) set([...order, id]); },
    unregister: id => { if (order.includes(id)) set(order.filter(item => item !== id)); },
    raise: id => { if (order.includes(id) && order[order.length - 1] !== id) set([...order.filter(item => item !== id), id]); },
    snapshot: () => order,
    subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; },
  };
}

export const sheetStack = createSheetStack();
const EMPTY: readonly string[] = [];
export const emptySheetOrder = () => EMPTY;

/** 0 = in front; each step back is one more. */
export function sheetDepth(order: readonly string[], id: string): number {
  const index = order.indexOf(id); return index < 0 ? 0 : order.length - 1 - index;
}
/** Each sheet behind is this much wider than the one in front of it, so its left edge shows and can be clicked. */
export const SHEET_STEP_PX = 56;
export function sheetExtraWidth(depth: number): number { return Math.max(0, depth) * SHEET_STEP_PX; }
