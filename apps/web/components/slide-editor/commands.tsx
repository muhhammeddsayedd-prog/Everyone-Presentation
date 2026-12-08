'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, ApiError, errorMessage, mutation } from '../api';
import { useToast } from '../ui/Toast';

/** Sends one write. The same `key` with the same request reuses its Idempotency-Key, so "Retry same change"
 * after an uncertain outcome can never apply a change twice. */
export type Send = <T>(key: string, path: string, method: string, body: unknown) => Promise<T>;
export interface Undo { label?: string; run: (send: Send) => Promise<void> }
export interface Command { label: string; run: (send: Send) => Promise<Undo | void>; /** Toast text on success (defaults to "<label> saved."). */ done?: string }
export interface HistoryEntry { id: number; label: string; at: number; undo: Undo | null }
export type SaveStatus = 'saved' | 'saving' | 'error' | 'uncertain';
interface Commands {
  run: (command: Command) => Promise<boolean>;
  /** Adds a change that was already saved elsewhere (framing autosave) to the history, with its toast and Undo. */
  record: (entry: { label: string; done?: string; undo: Undo | null }) => void;
  undo: (entry?: HistoryEntry) => Promise<boolean>; retry: () => Promise<boolean>; dismiss: () => void;
  status: SaveStatus; error: string; failed: string | null; history: HistoryEntry[]; busy: boolean; canWrite: boolean;
}
const Context = createContext<Commands | null>(null);
export function useCommands() { const value = useContext(Context); if (!value) throw new Error('useCommands outside CommandProvider'); return value; }

/** One write at a time for the whole slide editor; every change saves at once and can be undone from its toast or the
 * history. After each attempt (success or not) `onChanged` re-reads the saved draft so the slide shows the truth. */
export function CommandProvider({ children, onChanged, canWrite }: { children: ReactNode; onChanged: () => void; canWrite: boolean }) {
  const toast = useToast();
  const [status, setStatus] = useState<SaveStatus>('saved'); const [error, setError] = useState('');
  const [history, setHistory] = useState<HistoryEntry[]>([]); const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<Command | null>(null);
  const intents = useRef(new Map<string, { signature: string; init: RequestInit }>());
  const queue = useRef<Promise<unknown>>(Promise.resolve()); const ids = useRef(0);
  /** The toast's Undo reaches the latest undo through this ref (kept current by an effect). */
  const undoRef = useRef<((entry?: HistoryEntry) => Promise<boolean>) | null>(null);
  const send = useCallback<Send>(async <T,>(key: string, path: string, method: string, body: unknown) => {
    const signature = JSON.stringify([path, method, body]); let saved = intents.current.get(key);
    if (!saved || saved.signature !== signature) { saved = { signature, init: mutation(method, body) }; intents.current.set(key, saved); }
    return (await api<T>(path, { ...saved.init, signal: AbortSignal.timeout(30000) })).data;
  }, []);
  const execute = useCallback((command: Command, retrying: boolean): Promise<HistoryEntry | null> => {
    const attempt = queue.current.then(async () => {
      if (!canWrite) { setError('You can view this workspace, but not change it.'); setStatus('error'); return null; }
      if (!retrying) intents.current.clear();
      setBusy(true); setStatus('saving'); setError('');
      try {
        const undo = await command.run(send);
        intents.current.clear(); setFailed(null); setStatus('saved');
        const entry: HistoryEntry = { id: ++ids.current, label: command.label, at: Date.now(), undo: undo ?? null };
        setHistory(items => [entry, ...items].slice(0, 20));
        toast({ message: command.done ?? `${command.label} saved.`, action: undo ? { label: 'Undo', onSelect: () => { void undoRef.current?.(entry); } } : undefined });
        return entry;
      } catch (reason) {
        // An unknown outcome (network, timeout, server error) keeps the request for "Retry same change".
        const uncertain = !(reason instanceof ApiError) || reason.status >= 500 || [408, 429].includes(reason.status);
        // A version conflict means someone else changed the record; any other 409 (for example AUDIENCE_DEFAULT_REQUIRED or
        // ROLE_REQUIREMENTS_NOT_MET) is a rule the server explains, so its own message is shown instead.
        const stale = reason instanceof ApiError && reason.status === 409 && (!reason.code || /^STALE_|_CONFLICT$/u.test(reason.code));
        const message = stale ? `${command.label} was not saved: this changed elsewhere. The slide now shows the latest; try again.`
          : `${command.label} ${uncertain ? 'may not have saved' : 'was not saved'}. ${errorMessage(reason)}`;
        setError(message); setStatus(uncertain ? 'uncertain' : 'error');
        if (uncertain) setFailed(command); else { intents.current.clear(); setFailed(null); }
        toast({ message, tone: 'error', timeout: 10000 });
        return null;
      } finally { setBusy(false); onChanged(); }
    });
    queue.current = attempt.catch(() => undefined);
    return attempt;
  }, [canWrite, send, toast, onChanged]);
  const undo = useCallback(async (entry?: HistoryEntry) => {
    const target = entry ?? history.find(item => item.undo); const action = target?.undo; if (!target || !action) return false;
    const done = await execute({ label: action.label ?? `Undo ${target.label.toLowerCase()}`, done: `${target.label} undone.`, run: async innerSend => { await action.run(innerSend); } }, false);
    if (done) setHistory(items => items.filter(item => item.id !== target.id && item.id !== done.id));
    return done !== null;
  }, [history, execute]);
  useEffect(() => { undoRef.current = undo; }, [undo]);
  const record = useCallback((saved: { label: string; done?: string; undo: Undo | null }) => {
    const entry: HistoryEntry = { id: ++ids.current, label: saved.label, at: Date.now(), undo: saved.undo };
    setHistory(items => [entry, ...items].slice(0, 20));
    toast({ message: saved.done ?? `${saved.label} saved.`, action: saved.undo ? { label: 'Undo', onSelect: () => { void undoRef.current?.(entry); } } : undefined });
  }, [toast]);
  const value = useMemo<Commands>(() => ({
    run: async command => (await execute(command, false)) !== null, record, undo,
    retry: async () => failed ? (await execute(failed, true)) !== null : false,
    dismiss: () => { setFailed(null); intents.current.clear(); setStatus('saved'); setError(''); },
    status, error, failed: failed?.label ?? null, history, busy, canWrite,
  }), [execute, record, undo, failed, status, error, history, busy, canWrite]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
