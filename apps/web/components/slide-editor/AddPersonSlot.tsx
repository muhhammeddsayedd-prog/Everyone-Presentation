'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import ClickSpark from '../motion/bits/ClickSpark';
import Magnet from '../motion/bits/Magnet';
import { motionAllowed } from '../motion/motion';
import type { AddPlan, PersonTarget, Rect } from './hit-map';

/* The edit-only "Add person" control of a slot slide (owner sketch, 2026-12-03). Nothing here is printed.
 * - Empty slot: one full "+" card over the silhouette.
 * - Otherwise a small "+" circle where the next person goes. Hovering or focusing it previews the page with one more
 *   person: the drawn cards slide and shrink into the template's own count + 1 grid and the circle opens into a card of
 *   exactly the size everyone will have. Leaving puts everything back. Clicking opens the picker on that card.
 * - When the person is added the page redraws in the previewed layout and the new picture comes into focus.
 * The preview only sets transient transforms on the drawn page; it never changes the template or what prints. */

const PAGE_WIDTH = 1920;
const SPRING = 'cubic-bezier(.32,1.28,.48,1)';
const CIRCLE = 32;
const SPARKS = ['#00cd6d', '#7cf0b4', '#ffffff'];

interface Drawn { element: HTMLElement; rect: Rect }
/** The template nodes of one person: their label, picture and caption lines, each with its untransformed box. */
function drawnNodes(root: ShadowRoot, person: PersonTarget, cache: WeakMap<Element, Rect>): Drawn[] {
  const frame = (root.host as HTMLElement).closest('.se-slide'); if (!frame) return [];
  const base = frame.getBoundingClientRect();
  const measure = (element: HTMLElement): Rect => {
    const known = cache.get(element); if (known) return known;
    const box = element.getBoundingClientRect(); const rect = { x: box.left - base.left, y: box.top - base.top, w: box.width, h: box.height };
    cache.set(element, rect); return rect;
  };
  const nodes = [...root.querySelectorAll<HTMLElement>(`[data-fit-source="${person.source}"]`)];
  if (person.label) {
    const label = person.label;
    const match = [...root.querySelectorAll<HTMLElement>('[class*="ef-s-castStatus"]')].find(element => { const rect = measure(element); return Math.abs(rect.x - label.x) < 1.5 && Math.abs(rect.y - label.y) < 1.5; });
    if (match) nodes.push(match);
  }
  return nodes.map(element => ({ element, rect: measure(element) }));
}

/** Slides each drawn person to their box in the count + 1 grid (or back, with `to` null). */
function arrange(root: ShadowRoot, people: readonly PersonTarget[], moves: readonly Rect[] | null, stageWidth: number, cache: WeakMap<Element, Rect>) {
  const k = stageWidth / PAGE_WIDTH; const animate = motionAllowed();
  people.forEach((person, n) => {
    const photo = person.photo; const to = moves?.[n]; if (!photo) return;
    const delay = animate ? (moves ? n : people.length - 1 - n) * 22 : 0;
    for (const { element, rect } of drawnNodes(root, person, cache)) {
      element.style.transition = animate ? `transform ${moves ? 520 : 380}ms ${moves ? SPRING : 'cubic-bezier(.2,0,0,1)'} ${delay}ms` : 'none';
      if (!to) { element.style.transform = ''; continue; }
      const scale = to.w / photo.w;
      element.style.transformOrigin = `${(photo.x - rect.x) / k}px ${(photo.y - rect.y) / k}px`;
      element.style.transform = `translate(${(to.x - photo.x) / k}px, ${(to.y - photo.y) / k}px) scale(${scale})`;
    }
  });
}

export function AddPersonSlot({ plan, pending, people, root, stage, slotLabel, picking, hold, onPick }: {
  plan: AddPlan | null; pending: Rect | null; people: readonly PersonTarget[]; root: ShadowRoot | null | undefined; stage: { width: number; height: number };
  slotLabel: string; picking: boolean; hold: boolean; onPick: () => void;
}) {
  const [hovered, setHovered] = useState(false);
  // Reduced motion: no sparks (ClickSpark would still draw a short static burst).
  const [still] = useState(() => typeof window !== 'undefined' && !motionAllowed());
  const intent = useRef<ReturnType<typeof setTimeout> | null>(null); const cache = useRef(new WeakMap<Element, Rect>());
  const ghost = plan?.ghost ?? null;
  const open = Boolean(ghost) && (hovered || picking || hold);
  const moves = plan?.moves ?? null;

  // Drive the drawn page. Every new drawing (after an add, a resize or a lane switch) starts untransformed.
  const key = `${people.map(person => person.source).join(',')}|${stage.width}`;
  useEffect(() => {
    if (!root || !moves) return;
    arrange(root, people, open ? moves : null, stage.width, cache.current);
    // people and moves are read through `key` (one value per drawing); `open` toggles the preview.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, root, key]);
  useEffect(() => () => { if (intent.current) clearTimeout(intent.current); }, []);

  // The person who just arrived comes into focus.
  const seen = useRef<Set<number> | null>(null);
  useEffect(() => {
    const before = seen.current; const now = new Set(people.map(person => person.source)); seen.current = now;
    if (!before || !root || !motionAllowed() || now.size !== before.size + 1) return;
    const added = people.find(person => !before.has(person.source)); if (!added) return;
    root.querySelectorAll<HTMLElement>(`.ef-media[data-fit-source="${added.source}"]`).forEach(element => element.animate(
      [{ filter: 'blur(14px)', opacity: 0, transform: 'scale(.94)' }, { filter: 'blur(0)', opacity: 1, transform: 'none' }],
      { duration: 560, easing: 'cubic-bezier(0,0,0,1)' }));
  }, [key, people, root]);

  // Hide the other on-slide handles while the page is previewed, so nothing floats over moving cards.
  useEffect(() => {
    const slide = (root?.host as HTMLElement | undefined)?.closest('.se-slide'); if (!slide) return;
    if (open) slide.setAttribute('data-adding', ''); else slide.removeAttribute('data-adding');
    return () => slide.removeAttribute('data-adding');
  }, [open, root]);

  const enter = () => { if (intent.current) clearTimeout(intent.current); intent.current = setTimeout(() => setHovered(true), 90); };
  const leave = () => { if (intent.current) clearTimeout(intent.current); intent.current = setTimeout(() => setHovered(false), 140); };
  const label = `Add person to ${slotLabel}`;

  if (pending) return <ClickSpark className="se-add se-add-empty" style={box(pending)} sparkColor={SPARKS} disabled={still} sparkCount={12} sparkRadius={38} sparkSize={16} shape="star" ring>
    <button type="button" className="se-hit se-plus" aria-label={label} aria-expanded={picking} onClick={onPick}>
      <span aria-hidden="true" className="se-plus-mark">+</span><span className="se-plus-label">Add person</span></button>
  </ClickSpark>;
  if (!plan) return null;

  const { circle } = plan;
  const collapsed = ghost ? collapseTo(ghost, circle) : undefined;
  const title = plan.full ? `${label}: starts a new page` : label;
  return <div className="se-add" data-open={open || undefined} onPointerEnter={enter} onPointerLeave={leave}>
    {ghost && <ClickSpark className="se-add-ghost" style={{ ...box(ghost), ...(open ? {} : collapsed) }} sparkColor={SPARKS} disabled={still} sparkCount={12} sparkRadius={44} sparkSize={16} shape="star" ring>
      <button type="button" className="se-add-card" tabIndex={-1} aria-hidden="true" onClick={onPick}>
        <span className="se-add-card-mark" aria-hidden="true">+</span><span className="se-add-card-label">Add person</span></button>
    </ClickSpark>}
    <Magnet wrapperClassName="se-add-magnet" innerClassName="se-add-magnet-inner" padding={36} magnetStrength={4} maxOffset={6} style={{ position: 'absolute', left: circle.x - CIRCLE / 2, top: circle.y - CIRCLE / 2, width: CIRCLE, height: CIRCLE }}>
      <ClickSpark sparkColor={SPARKS} disabled={still} sparkCount={10} sparkRadius={30} sparkSize={12} shape="star">
        <button type="button" className="se-add-circle" aria-label={title} title={title} aria-expanded={picking} data-new-row={plan.newRow || undefined}
          onFocus={() => setHovered(true)} onBlur={() => setHovered(false)} onClick={onPick}
          onKeyDown={event => { if (event.key === 'Escape') { setHovered(false); (event.currentTarget as HTMLButtonElement).blur(); } }}>
          <span aria-hidden="true">+</span></button>
      </ClickSpark>
    </Magnet>
  </div>;
}

const box = (rect: Rect): CSSProperties => ({ position: 'absolute', left: rect.x, top: rect.y, width: rect.w, height: rect.h });
/** The ghost card folded into the circle: same element, moved and scaled onto the "+" so opening reads as one morph. */
function collapseTo(ghost: Rect, circle: { x: number; y: number }): CSSProperties {
  const dx = circle.x - (ghost.x + ghost.w / 2); const dy = circle.y - (ghost.y + ghost.h / 2);
  return { transform: `translate(${dx}px, ${dy}px) scale(${CIRCLE / ghost.w}, ${CIRCLE / ghost.h})`, opacity: 0, pointerEvents: 'none' };
}
