'use client';

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../Icon';
import { useFocusTrap } from '../ui/Overlay';
import { EDGE, insideView, placeTourCard, type Box } from './tour-placement';
import { TOURS } from './tours';
import { useOnboarding } from './useOnboarding';

/* The running tutorial, rendered once by the shell. A soft spotlight rings the landmark and a card sits beside it.
   The page stays visible but inert behind a scrim; Escape or Skip ends the tutorial without marking it done,
   Done marks it complete. The card follows its landmark on scroll and resize and always stays whole inside the window
   (see tour-placement.ts); a missing landmark centres the card. */

const PAD = 8;

/** The first match the user can see. With `anywhere`, one scrolled out of view counts too (so it can be scrolled to);
 * hidden copies (measuring layers, invisible states) never count. */
function find(selector?: string, anywhere = false): HTMLElement | null {
  if (!selector) return null;
  const nodes = [...document.querySelectorAll<HTMLElement>(selector)];
  return nodes.find(node => {
    const rect = node.getBoundingClientRect();
    const visible = typeof node.checkVisibility === 'function' ? node.checkVisibility({ opacityProperty: true, visibilityProperty: true }) : true;
    return visible && rect.width > 0 && rect.height > 0 && (anywhere || rect.bottom > 0 && rect.top < window.innerHeight);
  }) ?? null;
}

const rectBox = (rect: DOMRect): Box => ({ top: rect.top, left: rect.left, width: rect.width, height: rect.height });
/** The layout viewport without the scrollbar: innerWidth can report the zoomed/overflowed width on phones, so the
    phone sheet branch (placeTourCard NARROW) would not trigger reliably. */
const viewport = () => { const root = document.documentElement; return { width: root.clientWidth || window.innerWidth, height: root.clientHeight || window.innerHeight }; };
const sameView = (previous: { width: number; height: number }) => { const next = viewport(); return previous.width === next.width && previous.height === next.height; };

export function TourLayer() {
  const { activeTour, endTour } = useOnboarding();
  if (!activeTour) return null;
  return <TourRun key={activeTour} id={activeTour} onEnd={endTour} />;
}

function TourRun({ id, onEnd }: { id: NonNullable<ReturnType<typeof useOnboarding>['activeTour']>; onEnd: (completed: boolean) => void }) {
  const tour = TOURS[id];
  const [index, setIndex] = useState(0);
  const [box, setBox] = useState<Box | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const titleId = useId(); const bodyId = useId();
  const step = tour.steps[index];
  const last = index === tour.steps.length - 1;
  const skip = useCallback(() => onEnd(false), [onEnd]);
  useFocusTrap(card, skip, primary);
  const [size, setSize] = useState<{ width: number; height: number } | null>(null);
  const [view, setView] = useState(viewport);
  // Follow the landmark every frame while the step is open: the page may still be laying out (fonts, the
  // workspace header filling in), scrolling or resizing. The card's own size is measured too, never assumed, so
  // placement can keep the whole card on screen. State only changes when something really moves.
  useLayoutEffect(() => {
    let frame = 0;
    // A landmark scrolled out of view (inside the page or a scrolling panel) is brought into view first.
    const first = find(step.target, true);
    if (first && !insideView(rectBox(first.getBoundingClientRect()), viewport(), PAD)) first.scrollIntoView({ block: 'center', inline: 'nearest' });
    const same = (a: number, b: number) => Math.abs(a - b) < .5;
    const measure = () => {
      const node = find(step.target);
      const rect = node?.getBoundingClientRect();
      setBox(previous => !rect ? null : previous && same(previous.top, rect.top) && same(previous.left, rect.left) && same(previous.width, rect.width) && same(previous.height, rect.height) ? previous
        : rectBox(rect));
      const own = card.current;
      if (own) setSize(previous => previous && same(previous.width, own.offsetWidth) && same(previous.height, own.offsetHeight) ? previous : { width: own.offsetWidth, height: own.offsetHeight });
      setView(previous => sameView(previous) ? previous : viewport());
      frame = requestAnimationFrame(measure);
    };
    measure();
    return () => cancelAnimationFrame(frame);
  }, [step.target]);
  useEffect(() => { primary.current?.focus(); }, [index]);
  const spot = box ? { top: box.top - PAD, left: box.left - PAD, width: box.width + PAD * 2, height: box.height + PAD * 2 } : null;
  // The first layout effect measures the card before the browser paints, so the placeholder corner is never seen.
  const place = size ? placeTourCard(spot, size, view) : null;
  const sheet = place?.side === 'sheet-top' || place?.side === 'sheet-bottom';
  const style: CSSProperties = !place ? { left: EDGE, top: EDGE }
    : sheet ? { left: EDGE, right: EDGE, top: place.top, width: 'auto' } : { left: place.left, top: place.top };
  return createPortal(<div className="tour-layer">
    {spot ? <div className="tour-spot" style={spot} aria-hidden="true" /> : <div className="tour-scrim" aria-hidden="true" />}
    <div className="tour-block" aria-hidden="true" onPointerDown={event => event.preventDefault()} />
    <div ref={card} className="tour-card" style={style} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={bodyId} tabIndex={-1} data-centred={!box || undefined} data-side={place?.side}>
      <div className="tour-card-head">
        <span className="tour-kicker">{tour.title} · {index + 1} of {tour.steps.length}</span>
        <button type="button" className="icon-button icon-button-small" aria-label="Skip the tutorial" onClick={skip}><Icon name="close" /></button>
      </div>
      <h2 id={titleId}>{step.title}</h2>
      <p id={bodyId}>{step.body}</p>
      <div className="tour-progress" aria-hidden="true">{tour.steps.map((_, n) => <span key={n} data-on={n <= index || undefined} />)}</div>
      <div className="tour-actions">
        {index > 0 ? <button type="button" className="button button-small button-quiet" onClick={() => setIndex(index - 1)}>Back</button> : <button type="button" className="button button-small button-quiet" onClick={skip}>Skip</button>}
        <button ref={primary} type="button" className="button button-small button-primary" onClick={() => last ? onEnd(true) : setIndex(index + 1)}>{last ? 'Done' : 'Next'}{!last && <Icon name="arrow" />}</button>
      </div>
    </div>
  </div>, document.body);
}
