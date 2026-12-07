'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { computeFloating, type FloatingOptions, type FloatingResult } from './floating-position';

/* Collision-aware floating element (package H). Use for anything anchored to a control: menus, popovers,
   tooltips, tour cards. It is fixed to the window, flips to the side with room, shifts to stay inside the window,
   caps its height to the room it has (the content scrolls), and follows its anchor on scroll and resize.

   const anchor = useRef<HTMLButtonElement>(null);
   <button ref={anchor} aria-expanded={open} onClick={() => setOpen(!open)}>Filters</button>
   {open && <Floating anchor={anchor} placement="bottom-end" onDismiss={() => setOpen(false)} role="dialog" aria-label="Filters">…</Floating>}
*/

/** Positions `floating` next to `anchor`; returns the style to spread on the floating element and the chosen side. */
export function useFloating(anchor: RefObject<HTMLElement | null>, floating: RefObject<HTMLElement | null>, options: FloatingOptions & { open?: boolean } = {}) {
  const { open = true, placement, offset, padding, flip } = options;
  const [result, setResult] = useState<FloatingResult | null>(null);
  // eslint-disable-next-line react-hooks/preserve-manual-memoization -- measures DOM nodes held in refs
  const update = useCallback(() => {
    const a = anchor.current; const f = floating.current; if (!a || !f) return;
    const box = a.getBoundingClientRect();
    // Measure the natural size: the max-height from a previous pass must not shrink the next measurement.
    // eslint-disable-next-line react-hooks/immutability -- a DOM style, reset on the next line
    const prev = f.style.maxHeight; f.style.maxHeight = 'none';
    const size = { width: f.offsetWidth, height: f.scrollHeight };
    f.style.maxHeight = prev;
    const dir = getComputedStyle(a).direction === 'rtl' ? 'rtl' : 'ltr';
    const next = computeFloating({ left: box.left, top: box.top, width: box.width, height: box.height }, size,
      { width: document.documentElement.clientWidth, height: window.innerHeight }, { placement, offset, padding, flip, dir });
    setResult(current => current && current.left === next.left && current.top === next.top && current.side === next.side && current.maxHeight === next.maxHeight && current.maxWidth === next.maxWidth ? current : next);
  }, [anchor, floating, placement, offset, padding, flip]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- positioning must be measured after layout
  useLayoutEffect(() => { if (open) update(); else setResult(null); }, [open, update]);
  useEffect(() => {
    if (!open) return;
    let frame = 0; const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(update); };
    window.addEventListener('resize', schedule); window.addEventListener('scroll', schedule, true);
    const observer = new ResizeObserver(schedule);
    if (anchor.current) observer.observe(anchor.current); if (floating.current) observer.observe(floating.current);
    return () => { cancelAnimationFrame(frame); window.removeEventListener('resize', schedule); window.removeEventListener('scroll', schedule, true); observer.disconnect(); };
  }, [open, update, anchor, floating]);
  const style: CSSProperties = result
    ? { position: 'fixed', left: result.left, top: result.top, maxHeight: result.maxHeight, maxWidth: result.maxWidth, overflowY: 'auto' }
    // First frame: measured but not yet placed; keep it invisible so it never flashes in the corner.
    : { position: 'fixed', left: 0, top: 0, visibility: 'hidden' };
  return { style, side: result?.side ?? null, update };
}

type FloatingProps = FloatingOptions & { anchor: RefObject<HTMLElement | null>; children: ReactNode; className?: string; onDismiss?: () => void;
  role?: string; 'aria-label'?: string; 'aria-labelledby'?: string; id?: string; portal?: boolean };

/** A floating element in a portal. Escape and a press outside both the anchor and the element call `onDismiss`. */
export function Floating({ anchor, children, className, onDismiss, placement = 'bottom-start', offset, padding, flip, portal = true, ...rest }: FloatingProps) {
  const ref = useRef<HTMLDivElement>(null);
  const { style, side } = useFloating(anchor, ref, { placement, offset, padding, flip });
  const dismiss = useRef(onDismiss); useEffect(() => { dismiss.current = onDismiss; });
  useEffect(() => {
    const press = (event: PointerEvent) => { const target = event.target as Node; if (!ref.current?.contains(target) && !anchor.current?.contains(target)) dismiss.current?.(); };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape' && !event.defaultPrevented) { event.preventDefault(); dismiss.current?.(); anchor.current?.focus(); } };
    document.addEventListener('pointerdown', press, true); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', press, true); document.removeEventListener('keydown', key); };
  }, [anchor]);
  const node = <div ref={ref} className={`rsp-floating${className ? ` ${className}` : ''}`} data-side={side ?? undefined} style={style} {...rest}>{children}</div>;
  return portal && typeof document !== 'undefined' ? createPortal(node, document.body) : node;
}
