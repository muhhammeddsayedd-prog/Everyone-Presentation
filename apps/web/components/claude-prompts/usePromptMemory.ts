'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, mutation } from '../api';

/* The user's prompt memory on their account (cycle 13, m52): the values last used in prompt blanks, offered as
 * suggestions on any device. Read once when the panel opens; written after a copy. Suggestions are optional: if the
 * memory cannot be read or saved, the popup works the same without them. */
export type MemoryKind = 'project' | 'role' | 'person' | 'number' | 'link';
export type MemoryRef = Partial<Record<'project_id' | 'workspace_id' | 'role_id' | 'candidate_id' | 'link_id', string>>;
export interface MemoryEntry { label: string; ref: MemoryRef | null; used_at: string }
export interface MemoryValue { kind: MemoryKind; label: string; ref?: MemoryRef | null }
type Memory = { entries: Partial<Record<MemoryKind, MemoryEntry[]>>; row_version: number; updated_at: string | null };
const PATH = '/api/v1/me/prompt-memory';

export function usePromptMemory() {
  const [memory, setMemory] = useState<Memory | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'unavailable'>('loading');
  const current = useRef<Memory | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const load = useCallback(async () => {
    const result = await api<Memory>(PATH, { signal: AbortSignal.timeout(20000) });
    current.current = result.data; setMemory(result.data); setStatus('ready');
    return result.data;
  }, []);
  useEffect(() => {
    let live = true;
    api<Memory>(PATH, { signal: AbortSignal.timeout(20000) })
      .then(result => { if (!live) return; current.current = result.data; setMemory(result.data); setStatus('ready'); })
      .catch(() => { if (live) setStatus('unavailable'); });
    return () => { live = false; };
  }, []);
  /** One write after another, each with the row_version the last one returned; another tab's save is read and retried once. */
  const send = useCallback((body: { remember: MemoryValue[] } | { clear: true }) => {
    const run = async () => {
      const base = current.current ?? await load();
      const write = async (from: Memory) => {
        const saved = (await api<Memory>(PATH, mutation('PATCH', { row_version: from.row_version, ...body }))).data;
        current.current = saved; setMemory(saved); setStatus('ready');
      };
      try { await write(base); }
      catch (error) { if (error instanceof ApiError && error.status === 409) { await write(await load()); return; } throw error; }
    };
    const next = queue.current.then(run, run);
    queue.current = next.catch(() => undefined);
    return next;
  }, [load]);
  const remember = useCallback((values: MemoryValue[]) => {
    const list = values.filter(value => value.label.trim()).slice(0, 12);
    return list.length ? send({ remember: list }).catch(() => undefined) : Promise.resolve();
  }, [send]);
  const clear = useCallback(() => send({ clear: true }), [send]);
  const entries = useCallback((kind: MemoryKind) => memory?.entries[kind] ?? [], [memory]);
  return { status, entries, remember, clear, hasAny: Boolean(memory && Object.values(memory.entries).some(list => list?.length)) };
}
export type PromptMemoryApi = ReturnType<typeof usePromptMemory>;
