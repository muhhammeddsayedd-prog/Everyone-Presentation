import { motionAllowed } from '../../motion/motion';

/** Side panel motion (owner 2026-12-04). These are overlay entrances and exits, the kind `motion/README.md` allows.
 * They use transform, opacity and filter only, and nothing runs under reduced motion.
 * - Minimize: the panel pinches and flies into the dock at the bottom right ("genie").
 * - Restore: the panel grows back from where it was shown, either a card in the list or the dock.
 * Timing: a little longer than `--duration-slow` (320 ms), because the panel travels across the whole window. */
export const SHEET_MOTION = { minimize: 440, restore: 380 } as const;
const GENIE = 'cubic-bezier(.55, 0, .25, 1)';
const GROW = 'cubic-bezier(.2, .8, .2, 1)';

/** The dock button's box: 56 px, 24 px in from the bottom right (matches `.sp-dock`). */
export function dockRect(): DOMRect {
  const size = 56; const inset = 24;
  return new DOMRect(window.innerWidth - inset - size, window.innerHeight - inset - size, size, size);
}

/** The transform that puts `from` exactly over `to` (origin: the top left corner). */
function over(from: DOMRect, to: DOMRect, extra = '') {
  const x = to.left - from.left; const y = to.top - from.top;
  return `translate(${x}px, ${y}px) scale(${Math.max(0.01, to.width / from.width)}, ${Math.max(0.01, to.height / from.height)})${extra}`;
}

const none = () => undefined;
/** Flies the panel into the dock. Resolves when it has landed (at once when motion is off) with a function that
 * clears the animation: call it after the panel is hidden, so the panel never flashes back for a frame. */
export function genieToDock(panel: HTMLElement, target: DOMRect = dockRect()): Promise<() => void> {
  if (!motionAllowed()) return Promise.resolve(none);
  const box = panel.getBoundingClientRect(); if (!box.width || !box.height) return Promise.resolve(none);
  // First a pinch toward the dock side (the "genie" neck), then the flight, then it fades into the button.
  const pinch = new DOMRect(box.left + box.width * 0.16, box.top + box.height * 0.08, box.width * 0.84, box.height * 0.84);
  const animation = panel.animate([
    { transform: 'none', opacity: 1, filter: 'blur(0px)', offset: 0 },
    { transform: over(box, pinch), opacity: 1, filter: 'blur(0px)', offset: 0.28 },
    { transform: over(box, target), opacity: 0, filter: 'blur(6px)', offset: 1 },
  ], { duration: SHEET_MOTION.minimize, easing: GENIE, fill: 'forwards' });
  // The paper rounds off into the button's circle on the way.
  const paper = panel.querySelector<HTMLElement>('.se-sheet-panel');
  const round = paper?.animate([{ borderRadius: '30px' }, { borderRadius: '30px', offset: 0.28 }, { borderRadius: '50%' }], { duration: SHEET_MOTION.minimize, easing: GENIE, fill: 'forwards' });
  const clear = () => { animation.cancel(); round?.cancel(); };
  return animation.finished.then(() => clear, () => clear);
}

/** Grows the panel from `source` (a card or the dock) to where it sits. */
export function growFrom(panel: HTMLElement, source: DOMRect | null) {
  if (!source || !motionAllowed()) return;
  const box = panel.getBoundingClientRect(); if (!box.width || !box.height) return;
  panel.animate([
    { transform: over(box, source), opacity: 0.2, filter: 'blur(4px)' },
    { transform: 'none', opacity: 1, filter: 'blur(0px)' },
  ], { duration: SHEET_MOTION.restore, easing: GROW });
}

/** A single "caught it" pulse on the dock when a panel lands. */
export function catchPulse(element: HTMLElement | null) {
  if (!element || !motionAllowed()) return;
  element.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.14)' }, { transform: 'scale(.96)' }, { transform: 'scale(1)' }],
    { duration: 520, easing: 'cubic-bezier(.34, 1.56, .64, 1)' });
}
