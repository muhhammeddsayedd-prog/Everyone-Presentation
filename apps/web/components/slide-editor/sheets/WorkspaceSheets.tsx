'use client';

import { createContext, Fragment, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { flushSync } from 'react-dom';
import { AnimatePresence } from 'motion/react';
import type { WorkspaceCandidateAdded } from '@eps/domain';
import { useToast } from '../../ui/Toast';
import type { SheetPlace } from '../SideSheet';
import { catchPulse, dockRect, genieToDock } from './sheet-motion';
import {
  EMPTY_SHEETS, addMinimized, closeSheets, createSheetStore, groupMates, hydrateSheets, mergeSheets, minimizeSheets, openSheet, parkWorkspaces, pruneWorkspace, raiseSheet, reopenMinimized,
  restoreSheets, scopeWorkspace, serializeSheets, sheetKey, withWorkspace, workspaceOf,
  type SheetEntry, type SheetRequest, type SheetState, type SheetStore, type SheetWorkspace,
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
  /** Workspaces whose editor is on screen now: only their project panels can be drawn. */
  mounted: ReadonlySet<string>;
  /** Called by a workspace editor while it is on screen; the returned function is called when it leaves. */
  mountWorkspace: (workspace: SheetWorkspace) => () => void;
  /** Once a workspace's records are in: closes its panels whose record is gone and folds in the arrangement this
   * browser kept for it before panels were app-wide. */
  settleWorkspace: (workspace: SheetWorkspace, exists: (entry: SheetEntry) => boolean) => void;
  /** Hears every close (an open workspace refreshes its slides after one). */
  onClosed: (listener: (entries: readonly SheetEntry[]) => void) => () => void;
}

const SheetsContext = createContext<SheetsApi | null>(null);
/** The app-wide panel registry (null only outside the signed-in Studio). */
export function useSheets() { return useContext(SheetsContext); }

/** Inside a workspace editor: the workspace its project panels belong to. */
const ScopeContext = createContext<SheetWorkspace | null>(null);
export function SheetScope({ workspace, children }: { workspace: SheetWorkspace; children: ReactNode }) {
  return <ScopeContext.Provider value={workspace}>{children}</ScopeContext.Provider>;
}
/** The registry as seen from a workspace: project panels opened here belong to it. Null outside a workspace, where
 * callers fall back to their own dialogs. */
export function useWorkspaceSheets(): SheetsApi | null {
  const api = useSheets(); const scope = useContext(ScopeContext);
  return useMemo(() => !api || !scope ? null : {
    ...api,
    open: (request, hooks) => api.open({ ...request, workspace: scope }, hooks),
    dock: request => api.dock({ ...request, workspace: scope }),
  }, [api, scope]);
}
export function useSheetState(store: SheetStore): SheetState { return useSyncExternalStore(store.subscribe, store.get, store.get); }

/** Sent by the workspace's Add manually panel for each person it adds, so an open People panel updates its list. */
export const MANUAL_ADDED_EVENT = 'eps:workspace-candidate-added';
export function announceManualAdd(added: WorkspaceCandidateAdded) { window.dispatchEvent(new CustomEvent(MANUAL_ADDED_EVENT, { detail: added })); }

const storageKey = (owner: string) => `eps:sheets:v2:${owner}`;
/** Before 2026-12-06 each page kept its own arrangement under these keys; they are folded in once and removed. */
const legacyKey = (scope: string) => `eps:sheets:v1:${scope}`;

/** The saved arrangement of this person, with the Cast Library page's own one (profiles only, from before panels were
 * app-wide) folded in. */
function loadSaved(owner: string | null): SheetState {
  if (!owner || typeof window === 'undefined') return EMPTY_SHEETS;
  let state: SheetState = EMPTY_SHEETS;
  try { const raw = window.localStorage.getItem(storageKey(owner)); if (raw) state = hydrateSheets(JSON.parse(raw)).state; } catch { /* Broken or blocked: start empty. */ }
  try { const raw = window.localStorage.getItem(legacyKey('library')); if (raw) state = mergeSheets(state, hydrateSheets(JSON.parse(raw), entry => entry.kind === 'profile').state); } catch { /* Left behind. */ }
  return state;
}
function savedView(owner: string | null): SheetView {
  if (!owner || typeof window === 'undefined') return 'grid';
  try { const raw = window.localStorage.getItem(storageKey(owner)); return raw ? hydrateSheets(JSON.parse(raw)).view : 'grid'; } catch { return 'grid'; }
}

/** The workspace a Studio address shows (`/projects/{project}/casting/{workspace}/{lane}`), if any. */
export function workspaceInPath(pathname: string | null): string | null {
  const parts = (pathname ?? '').split('/').filter(Boolean);
  return parts[0] === 'projects' && parts[2] === 'casting' && parts[3] ? decodeURIComponent(parts[3]) : null;
}

/** Holds every side panel of the Studio (owner 2026-12-04; app-wide since 2026-12-06): which are open and in what
 * order, which are minimized, the groups and the list's grid/list view. The arrangement is saved per signed-in person
 * in this browser; drafts are not. `owner` is the actor id, or null while nobody is signed in (nothing is kept). */
export function SheetsProvider({ owner, children }: { owner: string | null; children: ReactNode }) {
  // A new store for each signed-in person (there is only an owner on the client), with their saved arrangement.
  const store = useMemo(() => createSheetStore(loadSaved(owner)), [owner]);
  const toast = useToast(); const pathname = usePathname();
  const [shown, setShown] = useState<{ owner: string | null; view: SheetView; trayOpen: boolean }>(() => ({ owner, view: savedView(owner), trayOpen: false }));
  // Another person signed in: their own grid/list choice, and the list starts closed.
  if (shown.owner !== owner) setShown({ owner, view: savedView(owner), trayOpen: false });
  const view = shown.view; const trayOpen = shown.trayOpen;
  const setView = useCallback((next: SheetView) => setShown(current => ({ ...current, view: next })), []);
  const setTrayOpen = useCallback((next: boolean) => setShown(current => current.trayOpen === next ? current : { ...current, trayOpen: next }), []);
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(new Set());
  const [mounted, setMounted] = useState<ReadonlySet<string>>(new Set());
  const hooks = useRef(new Map<string, SheetHooks>()); const elements = useRef(new Map<string, HTMLElement>());
  const binders = useRef(new Map<string, (element: HTMLElement | null) => void>()); const enterFrom = useRef(new Map<string, DOMRect>());
  const dockRef = useRef<HTMLButtonElement>(null); const flying = useRef(new Set<string>());
  const closedListeners = useRef(new Set<(entries: readonly SheetEntry[]) => void>());
  const settled = useRef(new Set<string>());

  // Written shortly after every change. The old Cast Library arrangement is removed once it is saved in the new one.
  // A change still waiting is written at once when the page is left or the provider goes away, so a panel closed just
  // before a reload or a navigation does not come back.
  const hydrated = Boolean(owner);
  useEffect(() => {
    if (!owner) return;
    let timer = 0; let pending = false;
    const write = () => {
      pending = false;
      try { const state = store.get(); const key = storageKey(owner);
        if (Object.keys(state.entries).length) window.localStorage.setItem(key, JSON.stringify(serializeSheets(state, view))); else window.localStorage.removeItem(key);
        window.localStorage.removeItem(legacyKey('library'));
      } catch { /* Quota or privacy mode: the arrangement just is not kept. */ } };
    const save = () => { window.clearTimeout(timer); pending = true; timer = window.setTimeout(write, 250); };
    const flush = () => { if (!pending) return; window.clearTimeout(timer); write(); };
    save(); const stop = store.subscribe(save); window.addEventListener('pagehide', flush);
    return () => { stop(); window.removeEventListener('pagehide', flush); flush(); };
  }, [owner, store, view]);
  // The list closes by itself when nothing is minimized any more.
  useEffect(() => store.subscribe(() => { if (!store.get().dock.length) setTrayOpen(false); }), [store, setTrayOpen]);
  // Leaving a workspace parks its open panels in the dock; so does arriving on another page after a reload.
  const here = workspaceInPath(pathname);
  useEffect(() => {
    if (!hydrated) return;
    const active = new Set(mounted); if (here) active.add(here);
    store.set(state => parkWorkspaces(state, active));
  }, [hydrated, here, mounted, store]);

  const close = useCallback((keys: readonly string[]) => {
    const before = store.get(); const gone = keys.map(key => before.entries[key]).filter(Boolean);
    if (!gone.length) return;
    store.set(state => closeSheets(state, keys));
    for (const entry of gone) { hooks.current.delete(entry.key); enterFrom.current.delete(entry.key); }
    for (const listener of [...closedListeners.current]) listener(gone);
  }, [store]);

  const mountWorkspace = useCallback((workspace: SheetWorkspace) => {
    store.set(state => scopeWorkspace(state, workspace));
    setMounted(current => current.has(workspace.id) ? current : new Set([...current, workspace.id]));
    return () => setMounted(current => { if (!current.has(workspace.id)) return current; const next = new Set(current); next.delete(workspace.id); return next; });
  }, [store]);

  const settleWorkspace = useCallback((workspace: SheetWorkspace, exists: (entry: SheetEntry) => boolean) => {
    store.set(state => pruneWorkspace(state, workspace.id, exists));
    if (settled.current.has(workspace.id)) return; settled.current.add(workspace.id);
    try {
      const raw = window.localStorage.getItem(legacyKey(workspace.id)); if (!raw) return;
      const old = withWorkspace(hydrateSheets(JSON.parse(raw), exists).state, workspace);
      store.set(state => mergeSheets(state, old));
      window.localStorage.removeItem(legacyKey(workspace.id));
    } catch { /* An unreadable old arrangement is just left behind. */ }
  }, [store]);

  const api = useMemo<SheetsApi>(() => ({
    store, leaving, view, setView, trayOpen, setTrayOpen, mounted, mountWorkspace, settleWorkspace,
    onClosed: listener => { closedListeners.current.add(listener); return () => { closedListeners.current.delete(listener); }; },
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
  }), [store, leaving, view, setView, trayOpen, setTrayOpen, mounted, mountWorkspace, settleWorkspace, close, toast]);

  return <SheetsContext.Provider value={api}>{children}</SheetsContext.Provider>;
}

/** Whether a panel can be drawn on this page: profiles always, project panels only while their workspace is open. */
export function drawable(entry: SheetEntry | undefined, mounted: ReadonlySet<string>): boolean {
  const id = workspaceOf(entry); return Boolean(entry) && (id === null || mounted.has(id));
}

/** Draws panels of the registry (open and minimized; minimized ones stay mounted and hidden). The Studio shell draws
 * the profiles, the dock and the minimized list (`chrome`); a workspace editor draws its own project panels
 * (`workspaceId`), inside its own providers. `render` turns an entry into its sheet, passing `place` and `close`
 * through to `SideSheet`. Panels that cannot be drawn on this page are left out of the stacking order. */
export function SheetHost({ render, workspaceId = null, chrome = false }: {
  render: (entry: SheetEntry, place: SheetPlace, close: () => void) => ReactNode; workspaceId?: string | null; chrome?: boolean;
}) {
  const api = useSheets(); if (!api) throw new Error('SheetHost needs a SheetsProvider');
  const state = useSheetState(api.store);
  const stack = state.stack.filter(key => drawable(state.entries[key], api.mounted));
  const front = stack.at(-1);
  return <>
    {Object.values(state.entries).filter(entry => workspaceOf(entry) === workspaceId).map(entry => {
      const place: SheetPlace = {
        index: Math.max(0, stack.indexOf(entry.key)), count: stack.length, minimized: entry.minimized, leaving: api.leaving.has(entry.key), label: entry.label,
        onRaise: () => api.raise(entry.key), onMinimize: () => void api.minimize([entry.key]), onScrim: () => { if (front) api.close([front]); },
        takeEnterFrom: () => api.takeEnterFrom(entry.key), bind: api.bind(entry.key),
      };
      return <Fragment key={entry.key}>{render(entry, place, () => api.close([entry.key]))}</Fragment>;
    })}
    {chrome && <MinimizedDock />}
    {chrome && <AnimatePresence>{api.trayOpen && <MinimizedTray key="tray" />}</AnimatePresence>}
  </>;
}
