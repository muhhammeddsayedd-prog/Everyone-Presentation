'use client';

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Icon } from '../Icon';
import { useFocusTrap } from '../ui/Overlay';
import type { Rect } from './hit-map';

/** A small dialog anchored to something on the slide (a card, a name, the "+" card). It sits beside the anchor, flips
 * to stay inside the stage, traps focus, and closes on Escape, the close button or a click anywhere outside it (a click
 * inside another open dialog, such as a confirmation it opened, does not count; another hotspot on the slide swaps it
 * for its own card). Nothing else on screen moves. */
export function Popover({ anchor, bounds, label, onClose, children, width = 380, placement = 'auto', className }: {
  anchor: Rect; bounds: { width: number; height: number }; label: string; onClose: () => void; children: ReactNode; width?: number;
  placement?: 'auto' | 'below' | 'right'; className?: string;
}) {
  const box = useRef<HTMLDivElement>(null);
  useFocusTrap(box, onClose);
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  useEffect(() => {
    function pointerdown(event: PointerEvent) {
      const target = event.target as Element | null; const own = box.current;
      if (!own || !target || own.contains(target)) return;
      if (target.closest?.('[role="dialog"], [role="alertdialog"]')) return;
      // Another hotspot on the slide swaps the card with its own click; closing here first would re-render the layer
      // under the pointer and lose that click.
      if (target.closest?.('.se-hit')) return;
      // A logo that is still uploading keeps its card open; the close button still works.
      if (own.querySelector('[aria-busy="true"]')) return;
      close.current();
    }
    document.addEventListener('pointerdown', pointerdown, true);
    return () => document.removeEventListener('pointerdown', pointerdown, true);
  }, []);
  // Never past the bottom of the window: a card that would run off it moves up (as far as the window top) so its whole
  // content, including a list that loads more as it scrolls, stays on screen.
  const [lift, setLift] = useState(0);
  useLayoutEffect(() => {
    const node = box.current; if (!node || typeof ResizeObserver === 'undefined') return;
    const fit = () => { const rect = node.getBoundingClientRect(); const base = rect.top + lift;
      const next = Math.max(0, Math.min(base + rect.height - (window.innerHeight - 12), base - 12)); if (Math.abs(next - lift) > 1) setLift(next); };
    fit(); const observer = new ResizeObserver(fit); observer.observe(node); window.addEventListener('resize', fit);
    return () => { observer.disconnect(); window.removeEventListener('resize', fit); };
  }, [lift]);
  const gap = 12; const room = { right: bounds.width - (anchor.x + anchor.w), left: anchor.x, below: bounds.height - (anchor.y + anchor.h) };
  const side = placement === 'below' ? 'below' : placement === 'right' ? 'right' : room.right >= width + gap ? 'right' : room.left >= width + gap ? 'left' : 'below';
  // Tall content scrolls inside the popover (max-height in CSS); the top stays near the anchor.
  const clampY = (y: number) => Math.max(-48, Math.min(y, bounds.height * 0.35));
  const clampX = (x: number) => Math.max(0, Math.min(x, bounds.width - width));
  const style: CSSProperties = side === 'right' ? { left: anchor.x + anchor.w + gap, top: clampY(anchor.y), width }
    : side === 'left' ? { left: anchor.x - gap - width, top: clampY(anchor.y), width }
    : { left: clampX(anchor.x + anchor.w / 2 - width / 2), top: anchor.y + anchor.h + gap, width };
  return <div ref={box} className={`se-popover se-popover-${side}${className ? ` ${className}` : ''}`} role="dialog" aria-label={label} style={lift ? { ...style, top: Number(style.top) - lift } : style}>
    <button type="button" className="icon-button se-popover-close" aria-label="Close" onClick={onClose}><Icon name="close" /></button>
    {children}
  </div>;
}
