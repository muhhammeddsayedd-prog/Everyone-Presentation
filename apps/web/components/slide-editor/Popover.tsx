'use client';

import { useRef, type CSSProperties, type ReactNode } from 'react';
import { Icon } from '../Icon';
import { useFocusTrap } from '../ui/Overlay';
import type { Rect } from './hit-map';

/** A small dialog anchored to something on the slide (a card, a name, the "+" card). It sits beside the anchor, flips
 * to stay inside the stage, traps focus, and closes on Escape or the close button. Nothing else on screen moves. */
export function Popover({ anchor, bounds, label, onClose, children, width = 380, placement = 'auto' }: {
  anchor: Rect; bounds: { width: number; height: number }; label: string; onClose: () => void; children: ReactNode; width?: number;
  placement?: 'auto' | 'below' | 'right';
}) {
  const box = useRef<HTMLDivElement>(null);
  useFocusTrap(box, onClose);
  const gap = 12; const room = { right: bounds.width - (anchor.x + anchor.w), left: anchor.x, below: bounds.height - (anchor.y + anchor.h) };
  const side = placement === 'below' ? 'below' : placement === 'right' ? 'right' : room.right >= width + gap ? 'right' : room.left >= width + gap ? 'left' : 'below';
  // Tall content scrolls inside the popover (max-height in CSS); the top stays near the anchor.
  const clampY = (y: number) => Math.max(-48, Math.min(y, bounds.height * 0.35));
  const clampX = (x: number) => Math.max(0, Math.min(x, bounds.width - width));
  const style: CSSProperties = side === 'right' ? { left: anchor.x + anchor.w + gap, top: clampY(anchor.y), width }
    : side === 'left' ? { left: anchor.x - gap - width, top: clampY(anchor.y), width }
    : { left: clampX(anchor.x + anchor.w / 2 - width / 2), top: anchor.y + anchor.h + gap, width };
  return <div ref={box} className={`se-popover se-popover-${side}`} role="dialog" aria-label={label} style={style}>
    <button type="button" className="icon-button se-popover-close" aria-label="Close" onClick={onClose}><Icon name="close" /></button>
    {children}
  </div>;
}
