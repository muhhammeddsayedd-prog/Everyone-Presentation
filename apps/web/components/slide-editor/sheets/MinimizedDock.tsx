'use client';

import { useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../../Icon';
import { AnimatedNumber } from '../../motion/AnimatedNumber';
import { EMPTY_SHEETS, createSheetStore } from './sheet-store';
import { useSheets, useSheetState } from './WorkspaceSheets';

const NONE = createSheetStore(EMPTY_SHEETS);

/** The minimized panels button (owner sketch 2026-12-04): a round button at the bottom right with the number of
 * minimized panels. It appears only while at least one panel is minimized. Up to three paper tabs fan out behind it,
 * one per panel, and it gives a small pulse each time a panel lands in it. */
export function MinimizedDock() {
  const api = useSheets(); const state = useSheetState(api?.store ?? NONE);
  const setDock = api?.setDock; const trayOpen = api?.trayOpen ?? false; const setTrayOpen = api?.setTrayOpen;
  const bind = useCallback((element: HTMLButtonElement | null) => setDock?.(element), [setDock]);
  if (!api || typeof document === 'undefined') return null;
  const count = state.dock.length;
  if (!count) return null;
  const label = `Minimized panels, ${count}`;
  return createPortal(<div className="sp-dock-wrap" data-open={trayOpen || undefined}>
    <span className="sp-dock-fan" data-count={Math.min(count, 3)} aria-hidden="true"><i /><i /><i /></span>
    <button ref={bind} type="button" className="sp-dock" aria-label={label} title={`${label}: show the list`} aria-haspopup="dialog" aria-expanded={trayOpen}
      onClick={() => setTrayOpen?.(!trayOpen)}>
      <span className="sp-dock-glyph" aria-hidden="true"><Icon name="layers" /></span>
      <span className="sp-dock-badge" aria-hidden="true"><AnimatedNumber value={count} /></span>
    </button>
  </div>, document.body);
}
