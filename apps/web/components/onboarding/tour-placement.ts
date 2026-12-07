/* Where a tutorial card goes (package A, item 1). Pure geometry so it can be tested without a browser.
   The card is measured, never assumed: it tries below, above, right and left of the landmark (the spotlight ring
   included) and takes the first side where it fits whole inside the window with a 16px margin. When no side fits (a
   landmark as tall as the window, such as the slide strip), the card sits on the side with the most room and is
   clamped inside the window, so it may cover part of the landmark but is never cut off. A missing landmark centres
   the card. On a phone the card is a sheet docked to the edge away from the landmark. */

export type Box = { top: number; left: number; width: number; height: number };
export type Size = { width: number; height: number };
export type Side = 'below' | 'above' | 'right' | 'left';
export type Placement = { top: number; left: number; side: Side | 'centre' | 'sheet-top' | 'sheet-bottom' };

/** Space kept between the card and the window edge. */
export const EDGE = 16;
/** Space between the spotlight ring and the card. */
export const GAP = 12;
/** Under this width the card is a full-width sheet. */
export const NARROW = 640;

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, Math.max(min, max)));

/** Top-left corner for a card of `card` size next to `target` (already including the spotlight padding) in `view`. */
export function placeTourCard(target: Box | null, card: Size, view: Size): Placement {
  const maxLeft = view.width - card.width - EDGE; const maxTop = view.height - card.height - EDGE;
  if (!target) return { left: clamp((view.width - card.width) / 2, EDGE, maxLeft), top: clamp((view.height - card.height) / 2, EDGE, maxTop), side: 'centre' };
  if (view.width < NARROW) {
    // The sheet spans the width; it docks to whichever edge leaves more of the landmark visible.
    const roomBelow = view.height - (target.top + target.height); const roomAbove = target.top;
    return roomAbove > roomBelow ? { left: EDGE, top: EDGE, side: 'sheet-top' } : { left: EDGE, top: clamp(maxTop, EDGE, maxTop), side: 'sheet-bottom' };
  }
  const centreX = clamp(target.left + target.width / 2 - card.width / 2, EDGE, maxLeft);
  const centreY = clamp(target.top + target.height / 2 - card.height / 2, EDGE, maxTop);
  const options: Record<Side, { top: number; left: number; room: number; fits: boolean }> = {
    below: { top: target.top + target.height + GAP, left: centreX, room: view.height - (target.top + target.height) - GAP - EDGE, fits: false },
    above: { top: target.top - GAP - card.height, left: centreX, room: target.top - GAP - EDGE, fits: false },
    right: { top: centreY, left: target.left + target.width + GAP, room: view.width - (target.left + target.width) - GAP - EDGE, fits: false },
    left: { top: centreY, left: target.left - GAP - card.width, room: target.left - GAP - EDGE, fits: false },
  };
  options.below.fits = options.below.room >= card.height; options.above.fits = options.above.room >= card.height;
  options.right.fits = options.right.room >= card.width; options.left.fits = options.left.room >= card.width;
  const order: Side[] = ['below', 'above', 'right', 'left'];
  const fit = order.find(side => options[side].fits);
  if (fit) return { top: clamp(options[fit].top, EDGE, maxTop), left: clamp(options[fit].left, EDGE, maxLeft), side: fit };
  // Nothing fits whole: use the side with the most room (relative to the card) and keep the card inside the window.
  const best = order.reduce((a, b) => (options[b].room / (b === 'left' || b === 'right' ? card.width : card.height)) > (options[a].room / (a === 'left' || a === 'right' ? card.width : card.height)) ? b : a);
  return { top: clamp(options[best].top, EDGE, maxTop), left: clamp(options[best].left, EDGE, maxLeft), side: best };
}

/** True when the box lies whole inside the window, with `margin` to spare on every side. */
export function insideView(box: Box, view: Size, margin = 0): boolean {
  return box.left >= margin - .5 && box.top >= margin - .5 && box.left + box.width <= view.width - margin + .5 && box.top + box.height <= view.height - margin + .5;
}
