'use client';

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../Icon';
import { useFocusTrap } from '../ui/Overlay';
import { TOURS } from './tours';
import { useOnboarding } from './useOnboarding';

/* The running tutorial, rendered once by the shell. A soft spotlight rings the landmark and a card sits beside it.
   The page stays visible but inert behind a scrim; Escape or Skip ends the tutorial without marking it done,
   Done marks it complete. The card follows its landmark on scroll and resize; a missing landmark centres the card. */

type Box = { top: number; left: number; width: number; height: number };
const PAD = 8;
const CARD = 340;

function find(selector?: string): HTMLElement | null {
  if (!selector) return null;
  const nodes = [...document.querySelectorAll<HTMLElement>(selector)];
  // Only a landmark the user can see: hidden copies (measuring layers, invisible states) are skipped.
  return nodes.find(node => {
    const rect = node.getBoundingClientRect();
    const visible = typeof node.checkVisibility === 'function' ? node.checkVisibility({ opacityProperty: true, visibilityProperty: true }) : true;
    return visible && rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight;
  }) ?? null;
}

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
  // Follow the landmark every frame while the step is open: the page may still be laying out (fonts, the
  // workspace header filling in), scrolling or resizing. State only changes when the box really moves.
  useLayoutEffect(() => {
    let frame = 0;
    const first = find(step.target);
    if (first) first.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const measure = () => {
      const node = find(step.target);
      const rect = node?.getBoundingClientRect();
      setBox(previous => !rect ? null : previous && Math.abs(previous.top - rect.top) < .5 && Math.abs(previous.left - rect.left) < .5 && Math.abs(previous.width - rect.width) < .5 && Math.abs(previous.height - rect.height) < .5 ? previous
        : { top: rect.top, left: rect.left, width: rect.width, height: rect.height });
      frame = requestAnimationFrame(measure);
    };
    measure();
    return () => cancelAnimationFrame(frame);
  }, [step.target]);
  useEffect(() => { primary.current?.focus(); }, [index]);
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  const narrow = viewport.width < 640;
  let style: CSSProperties;
  if (!box || narrow) style = narrow ? { left: 12, right: 12, bottom: 12 } : { left: '50%', top: '50%', transform: 'translate(-50%, -50%)' };
  else {
    const below = box.top + box.height + PAD + 12;
    const roomBelow = viewport.height - below > 220;
    const left = Math.min(Math.max(12, box.left + box.width / 2 - CARD / 2), viewport.width - CARD - 12);
    style = roomBelow ? { top: below, left } : { bottom: viewport.height - box.top + PAD + 12, left };
  }
  const spot = box ? { top: box.top - PAD, left: box.left - PAD, width: box.width + PAD * 2, height: box.height + PAD * 2 } : null;
  return createPortal(<div className="tour-layer">
    {spot ? <div className="tour-spot" style={spot} aria-hidden="true" /> : <div className="tour-scrim" aria-hidden="true" />}
    <div className="tour-block" aria-hidden="true" onPointerDown={event => event.preventDefault()} />
    <div ref={card} className="tour-card" style={style} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={bodyId} tabIndex={-1} data-centred={!box || undefined}>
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
