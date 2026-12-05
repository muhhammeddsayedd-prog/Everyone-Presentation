'use client';

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import type { FolderColor } from '@eps/domain';
import { Icon } from '../Icon';
import { FOLDER_PALETTE } from './folder-api';

/* Folder actions live in the right-click action bar (owner 2026-12-05, second pass; the shared SlideActionBar). Its
 * Colour action opens this small swatch popup at the same place. Arrow keys move between swatches, Enter or a click
 * applies, Escape or a click outside closes. `null` returns to the default look. */
export function FolderColorPop({ at, value, title, onPick, onClose }: {
  at: { x: number; y: number }; value: FolderColor | null | 'mixed'; title: string; onPick: (color: FolderColor | null) => void; onClose: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  const choices: (FolderColor | null)[] = [null, ...FOLDER_PALETTE.map(item => item.key)];
  const close = useRef(onClose); useEffect(() => { close.current = onClose; });
  useLayoutEffect(() => {
    if (!box.current) return;
    const size = box.current.getBoundingClientRect(); const pad = 8;
    setPlace({ left: Math.max(pad, Math.min(at.x, window.innerWidth - size.width - pad)), top: Math.max(pad, Math.min(at.y + 6, window.innerHeight - size.height - pad)) });
  }, [at]);
  useEffect(() => {
    const current = Math.max(0, choices.indexOf(value === 'mixed' ? null : value));
    box.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[current]?.focus();
    const away = (event: PointerEvent) => { if (!box.current?.contains(event.target as Node)) close.current(); };
    document.addEventListener('pointerdown', away, true);
    return () => document.removeEventListener('pointerdown', away, true);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  function keys(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); return; }
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const buttons = [...(box.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]') ?? [])];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    buttons[(at + step + buttons.length) % buttons.length]?.focus();
  }
  if (typeof document === 'undefined') return null;
  return createPortal(<div ref={box} className="fa-colors fa-colors-pop" role="dialog" aria-label={title} onKeyDown={keys} onContextMenu={event => event.preventDefault()}
    style={place ?? { left: at.x, top: at.y, visibility: 'hidden' }}>
    <p className="fa-colors-title">{title} <span>Everyone sees it</span></p>
    <div className="fa-swatches" role="radiogroup" aria-label="Folder colour">
      {choices.map(key => { const on = value === key; const label = key === null ? 'Default' : FOLDER_PALETTE.find(item => item.key === key)!.name;
        return <button key={key ?? 'default'} type="button" role="radio" aria-checked={on} className="fa-swatch" data-color={key ?? 'default'} aria-label={label} title={label}
          onClick={() => { onPick(key); onClose(); }}>
          {on && <span className="fa-swatch-ring" aria-hidden="true" />}
          <span className="fa-swatch-dot" aria-hidden="true">{key === null && <Icon name="close" />}</span>
        </button>; })}
    </div>
  </div>, document.body);
}
