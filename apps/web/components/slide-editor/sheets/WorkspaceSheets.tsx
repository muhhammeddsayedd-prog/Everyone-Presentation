'use client';

import { createContext, Fragment, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { AnimatePresence } from 'motion/react';
import type { WorkspaceCandidateAdded } from '@eps/domain';
import { useToast } from '../../ui/Toast';
import type { SheetPlace } from '../SideSheet';
import { catchPulse, dockRect, genieToDock } from './sheet-motion';
import {
  addMinimized, closeSheets, createSheetStore, groupMates, hydrateSheets, minimizeSheets, openSheet, raiseSheet, reopenMinimized, restoreSheets, serializeSheets, sheetKey,
  type SheetEntry, type SheetRequest, type SheetState, type SheetStore,
} from './sheet-store';
import { MinimizedDock } from './MinimizedDock';
import { MinimizedTray } from './MinimizedTray';

/** Callbacks a panel's opener hands over for this opening only. They are never saved, so a panel brought back after a
 * reload simply closes when it is done. */
export interface SheetHooks { onPinned?: () => void; onAdded?: (added: WorkspaceCandidateAdded) => void }
export type SheetView = 'grid' | 'list';

export interface SheetsApi {
  store: SheetStore;
  open: (request: SheetRequest, hooks?: SheetHooks) => void;
  close: (keys: readonly string[]) => void;
  /** Closing from the minimized list: a toast offers Undo. */
  closeWithUndo: (keys: readonly string[]) => void;
  minimize: (keys: readonly string[]) => Promise<void>;
  /** Puts a panel straight into the dock without showing it (the Cast Library's corner "+"). */
  dock: (request: SheetRequest) => void;
  /** Restores panels in front, growing each from `from` (its card in the list) or the dock. */
  restore: (keys: readonly string[], from?: Readonly<Record<string, DOMRect>>) => void;
  raise: (key: string) => void;
  hooks: (key: string) => SheetHooks | undefined;
  element: (key: string) => HTMLElement | null;
  bind: (key: string) => (element: HTMLElement | null) => void;
  takeEnterFrom: (key: string) => DOMRect | null;
  leaving: ReadonlySet<string>;
  view: SheetView; setView: (view: SheetView) => void;
  trayOpen: boolean; setTrayOpen: (open: boolean) => void;
  /** Callback ref for the dock button. */
  setDock: (element: HTMLButtonElement | null) => void;
}

const SheetsContext = createContext<SheetsApi | null>(null);
/** The workspace's panel registry, or null outside the presentation workspace (panels then manage themselves). */
export function useSheets() { return useContext(SheetsContext); }
export function useSheetState(store: SheetStore): SheetState { return useSyncExternalStore(store.subscribe, store.get, store.get); }

/** Sent by the workspace's Add manually panel for each person it adds, so an open People panel updates its list. */
export const MANUAL_ADDED_EVENT = 'eps:workspace-candidate-added';
export function announceManualAdd(added: WorkspaceCandidateAdded) { window.dispatchEvent(new CustomEvent(MANUAL_ADDED_EVENT, { detail: added })); }

const storageKey = (workspaceId: string) => `eps:sheets:v1:${workspaceId}`;

/** Holds the workspace's panels (owner 2026-12-04): which are open and in what order, which are minimized, the groups,
 * and the list's grid/list view. The arrangement is saved per workspace in this browser; drafts are not. */
export function SheetsProvider({ workspaceId, ready, exists, onClosed, children }: {
  /** The workspace whose arrangement is saved, or another scope name (the Cast Library page uses "library"). */
  workspaceId: string; ready: boolean; exists: (entry: SheetEntry) => boolean; onClosed?: (entries: readonly SheetEntry[]) => void; children: ReactNode;
}) {
  const store = useMemo(() => { void workspaceId; return createSheetStore(); }, [workspaceId]);
  const toast = useToast();
  const [view, setView] = useState<SheetView>('grid'); const [trayOpen, setTrayOpen] = useState(false);
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(new Set());
  const hooks = useRef(new Map<string, SheetHooks>()); const elements = useRef(new Map<string, HTMLElement>());
  const binders = useRef(new Map<string, (element: HTMLElement | null) => void>()); const enterFrom = useRef(new Map<string, DOMRect>());
  const dockRef = useRef<HTMLButtonElement>(null); const flying = useRef(new Set<string>());
  const closed = useRef(onClosed); useEffect(() => { closed.current = onClosed; });
  const allowed = useRef(exists); useEffect(() => { allowed.current = exists; });

  // Saved arrangement: read once the workspace's records are in (to drop panels whose role or person is gone), then
  // written shortly after every change.
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => {
    if (!ready || hydrated) return;
    try {
      const raw = window.localStorage.getItem(storageKey(workspaceId));
      if (raw) { const saved = hydrateSheets(JSON.parse(raw), entry => allowed.current(entry)); setView(saved.view); store.set(current => Object.keys(current.entries).length ? current : saved.state); }
    } catch { /* A broken or blocked store starts empty. */ }
    setHydrated(true);
  }, [ready, hydrated, store, workspaceId]);
  useEffect(() => {
    if (!hydrated) return;
    let timer = 0;
    const save = () => { window.clearTimeout(timer); timer = window.setTimeout(() => {
      try { const state = store.get(); const key = storageKey(workspaceId);
        if (Object.keys(state.entries).length) window.localStorage.setItem(key, JSON.stringify(serializeSheets(state, view))); else window.localStorage.removeItem(key);
      } catch { /* Quota or privacy mode: the arrangement just is not kept. */ } }, 250); };
    save(); const stop = store.subscribe(save);
    return () => { stop(); window.clearTimeout(timer); };
  }, [hydrated, store, view, workspaceId]);
  // The list closes by itself when nothing is minimized any more.
  useEffect(() => store.subscribe(() => { if (!store.get().dock.length) setTrayOpen(false); }), [store]);

  const close = useCallback((keys: readonly string[]) => {
    const before = store.get(); const gone = keys.map(key => before.entries[key]).filter(Boolean);
    if (!gone.length) return;
    store.set(state => closeSheets(state, keys));
    for (const entry of gone) { hooks.current.delete(entry.key); enterFrom.current.delete(entry.key); }
    closed.current?.(gone);
  }, [store]);

  const api = useMemo<SheetsApi>(() => ({
    store, leaving, view, setView, trayOpen, setTrayOpen,
    setDock: element => { dockRef.current = element; },
    open: (request, given) => {
      const key = sheetKey(request); const entry = store.get().entries[key];
      if (given) hooks.current.set(key, given);
      // A minimized panel of a group brings its whole group back, with the asked-for one in front.
      if (entry?.minimized) { const mates = groupMates(store.get(), key).filter(item => item !== key && store.get().entries[item]?.minimized);
        store.set(state => openSheet(restoreSheets(state, mates), request)); return; }
      store.set(state => openSheet(state, request));
    },
    close,
    closeWithUndo: keys => {
      const before = store.get(); const gone = keys.map(key => before.entries[key]).filter(Boolean); if (!gone.length) return;
      close(keys);
      toast({ message: `Closed ${gone.length === 1 ? (gone[0].label ? `${gone[0].label}’s panel` : 'a panel') : `${gone.length} panels`}. Undo brings ${gone.length === 1 ? 'it' : 'them'} back minimized, without unsaved typing.`,
        action: { label: 'Undo', onSelect: () => store.set(state => reopenMinimized(state, gone, before.groups)) } });
    },
    minimize: async keys => {
      // A group goes together; panels already flying are skipped.
      const state = store.get();
      const all = [...new Set(keys.flatMap(key => groupMates(state, key)))].filter(key => state.entries[key] && !state.entries[key].minimized && !flying.current.has(key));
      if (!all.length) return;
      for (const key of all) flying.current.add(key);
      setLeaving(new Set(flying.current));
      const target = dockRef.current?.getBoundingClientRect() ?? dockRect();
      const clears = await Promise.all(all.map(key => { const element = elements.current.get(key); return element ? genieToDock(element, target) : Promise.resolve(() => undefined); }));
      // Hide them in the frame the flight ends, then clear the animations, so nothing flashes back.
      flushSync(() => { store.set(current => minimizeSheets(current, all)); for (const key of all) flying.current.delete(key); setLeaving(new Set(flying.current)); });
      for (const clear of clears) clear();
      requestAnimationFrame(() => catchPulse(dockRef.current));
    },
    restore: (keys, from) => {
      if (from) for (const [key, rect] of Object.entries(from)) enterFrom.current.set(key, rect);
      store.set(state => restoreSheets(state, keys));
    },
    dock: request => {
      const key = sheetKey(request); const before = store.get().entries[key];
      if (before && !before.minimized) { void api.minimize([key]); return; }
      store.set(state => addMinimized(state, request));
      // The dock may only appear with this panel: pulse it once it has rendered.
      if (!before) requestAnimationFrame(() => requestAnimationFrame(() => catchPulse(dockRef.current)));
    },
    raise: key => store.set(state => raiseSheet(state, key)),
    hooks: key => hooks.current.get(key),
    element: key => elements.current.get(key) ?? null,
    bind: key => { let binder = binders.current.get(key);
      if (!binder) { binder = element => { if (element) elements.current.set(key, element); else elements.current.delete(key); }; binders.current.set(key, binder); }
      return binder; },
    takeEnterFrom: key => { const rect = enterFrom.current.get(key) ?? null; enterFrom.current.delete(key); return rect; },
  }), [store, leaving, view, trayOpen, close, toast]);

  return <SheetsContext.Provider value={api}>{children}</SheetsContext.Provider>;
}

/** Draws every panel of the registry (open and minimized; minimized ones stay mounted and hidden), the dock and the
 * minimized list. `render` turns an entry into its sheet, passing `place` and `close` through to `SideSheet`. */
export function SheetHost({ render }: { render: (entry: SheetEntry, place: SheetPlace, close: () => void) => ReactNode }) {
  const api = useSheets(); if (!api) throw new Error('SheetHost needs a SheetsProvider');
  const state = useSheetState(api.store);
  const front = state.stack.at(-1);
  return <>
    {Object.values(state.entries).map(entry => {
      const place: SheetPlace = {
        index: Math.max(0, state.stack.indexOf(entry.key)), count: state.stack.length, minimized: entry.minimized, leaving: api.leaving.has(entry.key), label: entry.label,
        onRaise: () => api.raise(entry.key), onMinimize: () => void api.minimize([entry.key]), onScrim: () => { if (front) api.close([front]); },
        takeEnterFrom: () => api.takeEnterFrom(entry.key), bind: api.bind(entry.key),
      };
      return <Fragment key={entry.key}>{render(entry, place, () => api.close([entry.key]))}</Fragment>;
    })}
    <MinimizedDock />
    <AnimatePresence>{api.trayOpen && <MinimizedTray key="tray" />}</AnimatePresence>
  </>;
}
