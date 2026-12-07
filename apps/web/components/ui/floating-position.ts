/* Collision-aware placement for floating elements (menus, popovers, tooltips, tour cards). Pure, so it is unit
   tested without a browser. Rules: put the element on the preferred side of its anchor; if it does not fit there and
   the opposite side has more room, flip; then shift along the edge so it stays inside the window minus `padding`;
   finally cap its height to the room left on the chosen side so it scrolls instead of leaving the screen. */

export type Side = 'top' | 'bottom' | 'left' | 'right';
export type Align = 'start' | 'center' | 'end';
export type Placement = Side | `${Side}-${Exclude<Align, 'center'>}`;
export interface Rect { left: number; top: number; width: number; height: number }
export interface Size { width: number; height: number }
export interface FloatingOptions { placement?: Placement; offset?: number; padding?: number; flip?: boolean; dir?: 'ltr' | 'rtl' }
export interface FloatingResult { left: number; top: number; side: Side; align: Align; maxHeight: number; maxWidth: number }

const opposite: Record<Side, Side> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };

export function parsePlacement(placement: Placement, dir: 'ltr' | 'rtl' = 'ltr'): { side: Side; align: Align } {
  const [rawSide, rawAlign] = placement.split('-') as [Side, Align | undefined];
  let side = rawSide; let align: Align = rawAlign ?? 'center';
  // In right-to-left text, "start" is the right edge and left/right sides swap.
  if (dir === 'rtl') { if (side === 'left' || side === 'right') side = opposite[side]; if (align !== 'center' && (side === 'top' || side === 'bottom')) align = align === 'start' ? 'end' : 'start'; }
  return { side, align };
}

/** Room between the anchor and the window edge on a side, after the offset and padding. */
function room(side: Side, anchor: Rect, viewport: Size, offset: number, padding: number) {
  switch (side) {
    case 'top': return anchor.top - offset - padding;
    case 'bottom': return viewport.height - (anchor.top + anchor.height) - offset - padding;
    case 'left': return anchor.left - offset - padding;
    case 'right': return viewport.width - (anchor.left + anchor.width) - offset - padding;
  }
}

export function computeFloating(anchor: Rect, floating: Size, viewport: Size, options: FloatingOptions = {}): FloatingResult {
  const offset = options.offset ?? 6; const padding = options.padding ?? 8;
  const parsed = parsePlacement(options.placement ?? 'bottom-start', options.dir);
  let side = parsed.side; const align = parsed.align;
  const vertical = (s: Side) => s === 'top' || s === 'bottom';
  const need = (s: Side) => vertical(s) ? floating.height : floating.width;
  if (options.flip !== false && room(side, anchor, viewport, offset, padding) < need(side) && room(opposite[side], anchor, viewport, offset, padding) > room(side, anchor, viewport, offset, padding)) side = opposite[side];
  const space = Math.max(0, room(side, anchor, viewport, offset, padding));
  const maxHeight = vertical(side) ? space : viewport.height - 2 * padding;
  const maxWidth = vertical(side) ? viewport.width - 2 * padding : space;
  const height = Math.min(floating.height, maxHeight); const width = Math.min(floating.width, maxWidth);
  let left: number; let top: number;
  if (vertical(side)) {
    top = side === 'bottom' ? anchor.top + anchor.height + offset : anchor.top - offset - height;
    left = align === 'start' ? anchor.left : align === 'end' ? anchor.left + anchor.width - width : anchor.left + anchor.width / 2 - width / 2;
  } else {
    left = side === 'right' ? anchor.left + anchor.width + offset : anchor.left - offset - width;
    top = align === 'start' ? anchor.top : align === 'end' ? anchor.top + anchor.height - height : anchor.top + anchor.height / 2 - height / 2;
  }
  // Shift along the cross axis to stay on screen.
  left = Math.min(Math.max(padding, left), Math.max(padding, viewport.width - padding - width));
  top = Math.min(Math.max(padding, top), Math.max(padding, viewport.height - padding - height));
  return { left: Math.round(left), top: Math.round(top), side, align, maxHeight: Math.floor(maxHeight), maxWidth: Math.floor(maxWidth) };
}
