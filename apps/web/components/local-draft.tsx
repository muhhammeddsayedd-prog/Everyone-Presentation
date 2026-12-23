'use client';
import { useEffect, useState } from 'react';
import { isEmbedded } from './embedded';

/* c23: Kylon can close Studio's panel at any moment, with no "Leave page?" prompt and no last event. Inside Kylon,
 * typed but unsaved text of the main editors is kept in this browser (Studio's own storage inside Kylon) and offered
 * back the next time that editor opens: never saved on its own, never sent anywhere. Kept 24 hours; cleared on
 * sign-out. Outside Kylon nothing is kept (the browser's own prompt protects the text there). */
const PREFIX = 'eps.draft.v1:';
const KEEP_MS = 24 * 60 * 60 * 1000;
type Stored<T> = { value: T; at: number };

function storage(): Storage | null {
  try { return typeof window !== 'undefined' && isEmbedded() ? window.localStorage : null; } catch { return null; }
}
export function readLocalDraft<T>(key: string, now = Date.now()): T | null {
  const store = storage(); if (!store) return null;
  try {
    const raw = store.getItem(PREFIX + key); if (!raw) return null;
    const stored = JSON.parse(raw) as Stored<T>;
    if (typeof stored?.at !== 'number' || now - stored.at > KEEP_MS) { store.removeItem(PREFIX + key); return null; }
    return stored.value;
  } catch { return null; }
}
export function writeLocalDraft<T>(key: string, value: T | null): void {
  const store = storage(); if (!store) return;
  try { if (value === null) store.removeItem(PREFIX + key); else store.setItem(PREFIX + key, JSON.stringify({ value, at: Date.now() } satisfies Stored<T>)); }
  catch { /* Storage full or refused: the text simply is not kept. */ }
}
/** Sign-out: forget every kept draft. Runs outside Kylon too (no-op there). */
export function clearLocalDrafts(): void {
  const store = storage(); if (!store) return;
  try { for (const key of Object.keys(store)) if (key.startsWith(PREFIX)) store.removeItem(key); } catch { /* ignore */ }
}

/** Keep `value` while `dirty`; forget it once saved or discarded. `offered` is text kept from an earlier visit. */
export function useLocalDraft<T>(key: string | null, value: T, dirty: boolean): { offered: T | null; take: () => T | null; drop: () => void } {
  // Read once each time the editor (key) opens; later typing must not re-offer. These editors only render in the
  // browser (after the session is read), so reading storage while rendering matches no server HTML.
  const offerFor = (forKey: string | null) => {
    if (!forKey) return null;
    const kept = readLocalDraft<T>(forKey);
    return kept !== null && JSON.stringify(kept) !== JSON.stringify(value) ? kept : null;
  };
  const [state, setState] = useState<{ key: string | null; offered: T | null }>(() => ({ key, offered: offerFor(key) }));
  if (state.key !== key) setState({ key, offered: offerFor(key) });
  const offered = state.key === key ? state.offered : null;
  useEffect(() => {
    if (!key || state.key !== key || state.offered !== null) return; // An offer waits for an answer before being replaced.
    const timer = setTimeout(() => writeLocalDraft(key, dirty ? value : null), 400);
    return () => clearTimeout(timer);
  }, [key, state, value, dirty]);
  return {
    offered,
    take: () => { const kept = offered; setState({ key, offered: null }); return kept; },
    drop: () => { if (key) writeLocalDraft(key, null); setState({ key, offered: null }); },
  };
}

export function LocalDraftNotice({ onRestore, onDiscard }: { onRestore: () => void; onDiscard: () => void }) {
  return <div className="notice notice-info local-draft-notice" role="status">
    <span>You have unsaved text from earlier, kept when Kylon closed Studio.</span>
    <span className="button-row"><button type="button" className="button button-small button-primary" onClick={onRestore}>Restore it</button>
      <button type="button" className="button button-small button-quiet" onClick={onDiscard}>Discard</button></span>
  </div>;
}
