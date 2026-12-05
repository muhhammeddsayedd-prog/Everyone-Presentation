'use client';

import { useCallback, useSyncExternalStore } from 'react';

// One small store over localStorage for view choices (Cast Library and Projects: layout, card size, row height). Every
// view in this tab sees a change at once, other tabs follow through the storage event, and the server render uses the
// defaults (the saved choice applies right after hydration). Blocked storage (privacy mode) keeps the choice in memory.
const listeners = new Set<() => void>();
const memory = new Map<string, string>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  const storage = () => listener();
  window.addEventListener('storage', storage);
  return () => { listeners.delete(listener); window.removeEventListener('storage', storage); };
};
function read(key: string) { try { return window.localStorage.getItem(key); } catch { return null; } }
function write(key: string, value: string) {
  try { window.localStorage.setItem(key, value); } catch { memory.set(key, value); }
  for (const listener of [...listeners]) listener();
}
const current = (key: string) => read(key) ?? memory.get(key) ?? null;

/** A saved view choice. `parse` turns the stored text (or null) into a valid value, falling back to its default. */
export function useStoredChoice<T>(key: string, parse: (raw: unknown) => T): [T, (value: T) => void] {
  const raw = useSyncExternalStore(subscribe, () => current(key), () => null);
  const set = useCallback((value: T) => write(key, String(value)), [key]);
  return [parse(raw), set];
}
