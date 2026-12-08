'use client';

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { Icon, type IconName } from '../Icon';
import { ariaShortcut, commandOfAction, shortcutLabel } from '../shortcuts/group-shortcuts';

export interface SlideAction {
  key: string; icon: IconName; label: string; onSelect: () => void;
  /** Why it cannot be used now (shown in the tooltip; the button stays focusable so the reason can be read). */
  disabled?: string | false; danger?: boolean; pressed?: boolean;
  /** Draws a thin divider before this action. */
  split?: boolean;
}

/** The slide action bar: a row of icon buttons with name tooltips. As a context bar (right click, the context-menu key
 * or Shift+F10) it floats at the pointer, stays inside the window, takes focus and closes on Escape, a click outside
 * or after an action. Docked (two or more slides chosen) it sits in the strip or under the gallery and stays open.
 * Arrow keys move between the buttons (one tab stop). */
export function SlideActionBar({ title, actions, at, onClose, docked = false }: {
  title: string; actions: SlideAction[]; at?: { x: number; y: number }; onClose?: () => void; docked?: boolean;
}) {
  const bar = useRef<HTMLDivElement>(null); const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  const [focus, setFocus] = useState(0);
  const close = useRef(onClose); useEffect(() => { close.current = onClose; });
  // Floating: placed beside the pointer, flipped and clamped so it never leaves the window.
  useLayoutEffect(() => {
    if (docked || !at || !bar.current) return;
    const size = bar.current.getBoundingClientRect(); const pad = 8;
    const left = at.x + size.width + pad > window.innerWidth ? Math.max(pad, at.x - size.width) : at.x;
    const top = at.y + size.height + pad > window.innerHeight ? Math.max(pad, at.y - size.height - 6) : at.y + 6;
    setPlace({ left: Math.min(left, window.innerWidth - size.width - pad), top });
  }, [at, docked, actions.length]);
  useEffect(() => {
    if (docked) return;
    bar.current?.querySelector<HTMLButtonElement>('button[data-roving="0"]')?.focus();
    const away = (event: PointerEvent) => { if (!bar.current?.contains(event.target as Node)) close.current?.(); };
    const gone = () => close.current?.();
    document.addEventListener('pointerdown', away, true); window.addEventListener('resize', gone); window.addEventListener('blur', gone);
    return () => { document.removeEventListener('pointerdown', away, true); window.removeEventListener('resize', gone); window.removeEventListener('blur', gone); };
  }, [docked]);
  function keys(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape' && onClose) { event.preventDefault(); event.stopPropagation(); onClose(); return; }
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    const jump = event.key === 'Home' ? 0 : event.key === 'End' ? actions.length - 1 : null;
    if (!step && jump === null) return;
    event.preventDefault(); const next = jump ?? (focus + step + actions.length) % actions.length; setFocus(next);
    bar.current?.querySelector<HTMLButtonElement>(`button[data-roving="${next}"]`)?.focus();
  }
  const content = <div ref={bar} className="se-actionbar" data-docked={docked || undefined} role="toolbar" aria-label={title} aria-orientation="horizontal"
    style={docked ? undefined : place ? { left: place.left, top: place.top } : { left: at?.x ?? 0, top: at?.y ?? 0, visibility: 'hidden' }}
    onKeyDown={keys} onContextMenu={event => event.preventDefault()}>
    <span className="se-actionbar-title" aria-hidden="true">{title}</span>
    {actions.map((action, n) => { const command = commandOfAction(action.key); return <span key={action.key} className="se-actionbar-item" data-split={action.split || undefined}>
      <button type="button" className="se-actionbar-btn" data-danger={action.danger || undefined} data-roving={n} tabIndex={n === focus ? 0 : -1}
        aria-label={action.disabled ? `${action.label} (${action.disabled})` : action.label} aria-disabled={action.disabled ? 'true' : undefined} aria-pressed={action.pressed}
        aria-keyshortcuts={command ? ariaShortcut(command) : undefined}
        onFocus={() => setFocus(n)} onClick={() => { if (action.disabled) return; action.onSelect(); if (!docked) close.current?.(); }}>
        <Icon name={action.icon} /></button>
      {/* Package K: group / ungroup show their keyboard shortcut. */}
      <span className="se-actionbar-tip" role="presentation"><span>{action.label}{command && <kbd>{shortcutLabel(command)}</kbd>}</span>{action.disabled ? <small>{action.disabled}</small> : null}</span>
    </span>; })}
  </div>;
  return docked ? content : createPortal(content, document.body);
}
