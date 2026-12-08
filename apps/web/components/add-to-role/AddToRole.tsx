'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Actor } from '../api';
import { Icon } from '../Icon';
import { useSheets } from '../slide-editor/sheets/WorkspaceSheets';
import { AddToRoleDialog } from './AddToRoleDialog';
import { addToRoleLabel, castTargets, type CastTargets } from './targets';

/** Opens the Add-to-role popup from the side panels (package I): one profile panel (open or minimized), a group or a
 * multi-selection in the minimized list. Only cast profiles go in; other panels stay where they are. */
interface AddToRoleApi { canAdd: boolean; openFor: (keys: readonly string[]) => void; targets: (keys: readonly string[]) => CastTargets }
const Context = createContext<AddToRoleApi | null>(null);
/** Null outside the signed-in Studio, or for someone who cannot change presentations: then no button is drawn. */
export function useAddToRole(): AddToRoleApi | null { const value = useContext(Context); return value?.canAdd ? value : null; }

/** Shift+A opens the popup for the profile panel that has focus. */
export const ADD_TO_ROLE_SHORTCUT = 'Shift+A';
export const isAddToRoleShortcut = (event: { key: string; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; altKey: boolean }) =>
  event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey && event.key.toLowerCase() === 'a';
const typing = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

export function AddToRoleProvider({ actor, children }: { actor: Actor; children: ReactNode }) {
  const sheets = useSheets();
  const canAdd = actor.capabilities?.includes('workspaces.write') === true && actor.kind !== 'external';
  const [request, setRequest] = useState<(CastTargets & { id: number }) | null>(null);
  const targets = useCallback((keys: readonly string[]) => sheets ? castTargets(sheets.store.get(), keys) : { people: [], skipped: 0 }, [sheets]);
  const openFor = useCallback((keys: readonly string[]) => {
    const found = targets(keys); if (!found.people.length) return;
    // The minimized list is a dialog of its own: it steps aside so the popup has the focus.
    sheets?.setTrayOpen(false);
    setRequest({ ...found, id: Date.now() });
  }, [sheets, targets]);
  const value = useMemo(() => ({ canAdd, openFor, targets }), [canAdd, openFor, targets]);

  useEffect(() => {
    if (!canAdd || !sheets) return;
    const down = (event: KeyboardEvent) => {
      if (!isAddToRoleShortcut(event) || typing(event.target) || request) return;
      const state = sheets.store.get();
      const key = Object.values(state.entries).find(entry => entry.kind === 'profile' && !entry.minimized && sheets.element(entry.key)?.contains(document.activeElement))?.key;
      if (key) { event.preventDefault(); openFor([key]); }
    };
    document.addEventListener('keydown', down);
    return () => document.removeEventListener('keydown', down);
  }, [canAdd, sheets, openFor, request]);

  return <Context.Provider value={value}>
    {children}
    {request && <AddToRoleDialog key={request.id} people={request.people} skipped={request.skipped} actorId={actor.id} onClose={() => setRequest(null)}
      onCloseAdded={sheets ? candidateIds => sheets.close(request.people.filter(person => candidateIds.includes(person.candidateId)).map(person => person.key)) : undefined} />}
  </Context.Provider>;
}

/** The icon button in an open profile panel's header. */
export function AddToRoleButton({ entryKey, name }: { entryKey: string; name: string | null }) {
  const addToRole = useAddToRole(); if (!addToRole) return null;
  const label = `Add ${name ?? 'this person'} to a role`;
  return <button type="button" className="se-sheet-addrole" aria-label={label} aria-keyshortcuts={ADD_TO_ROLE_SHORTCUT} title={`Add to role (${ADD_TO_ROLE_SHORTCUT})`}
    onClick={() => addToRole.openFor([entryKey])}><Icon name="user-plus" /></button>;
}
export { addToRoleLabel };
