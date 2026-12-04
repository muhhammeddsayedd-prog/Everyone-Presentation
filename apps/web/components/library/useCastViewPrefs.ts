'use client';

import { useCallback, useSyncExternalStore } from 'react';
import { DENSITY_KEY, GRID_KEY, parseGridColumns, parseListDensity, type GridColumns, type ListDensity } from './cast-view-prefs';

// One small store over localStorage: every Library view in this tab sees a change at once, and the server render
// uses the defaults (the saved choice applies right after hydration).
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  const storage = (event: StorageEvent) => { if (event.key === GRID_KEY || event.key === DENSITY_KEY) listener(); };
  window.addEventListener('storage', storage);
  return () => { listeners.delete(listener); window.removeEventListener('storage', storage); };
};
function read(key: string) { try { return window.localStorage.getItem(key); } catch { return null; } }
function write(key: string, value: string) {
  try { window.localStorage.setItem(key, value); } catch { /* Privacy mode: the choice lasts until reload. */ memory.set(key, value); }
  for (const listener of [...listeners]) listener();
}
const memory = new Map<string, string>();
const current = (key: string) => read(key) ?? memory.get(key) ?? null;

export function useGridColumns(): [GridColumns, (value: GridColumns) => void] {
  const raw = useSyncExternalStore(subscribe, () => current(GRID_KEY), () => null);
  const set = useCallback((value: GridColumns) => write(GRID_KEY, String(value)), []);
  return [parseGridColumns(raw), set];
}

export function useListDensity(): [ListDensity, (value: ListDensity) => void] {
  const raw = useSyncExternalStore(subscribe, () => current(DENSITY_KEY), () => null);
  const set = useCallback((value: ListDensity) => write(DENSITY_KEY, String(value)), []);
  return [parseListDensity(raw), set];
}
