'use client';

import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { api } from '../api';

/* Whether the signed-in user's Claude is connected (GET /api/v1/me/claude-connection, m81; MCP get_my_claude_connection).
   One shared answer for the account menu, the welcome guide, the Home checklist, Profile and the project start page.
   It is read once per page load; screens that show the connect steps "watch" it, which re-reads every few seconds
   while the page is visible, so a step ticks itself the moment Claude finishes connecting.
   "unknown" means the Studio could not check (for example before m81 is live): the steps still show, and nothing is
   claimed either way. */

export type ClaudeConnectionState =
  | { status: 'loading' }
  | { status: 'unknown' }
  | { status: 'ready'; connected: boolean; sessions: number };

const POLL_MS = 3000;
let state: ClaudeConnectionState = { status: 'loading' };
let inflight: Promise<void> | null = null;
let watchers = 0;
let timer: number | null = null;
const listeners = new Set<() => void>();

function publish(next: ClaudeConnectionState) {
  const same = state.status === next.status && (state.status !== 'ready' || next.status !== 'ready' || (state.connected === next.connected && state.sessions === next.sessions));
  if (same) return;
  state = next;
  for (const listener of listeners) listener();
}

/** Reads the connection now (requests already on their way are shared). */
export function refreshClaudeConnection(): Promise<void> {
  if (inflight) return inflight;
  inflight = api<{ connected: boolean; sessions: number }>('/api/v1/me/claude-connection')
    .then(result => publish({ status: 'ready', connected: result.data.connected === true, sessions: Number(result.data.sessions) || 0 }))
    .catch(() => { if (state.status !== 'ready') publish({ status: 'unknown' }); })
    .finally(() => { inflight = null; });
  return inflight;
}

function schedule() {
  if (typeof window === 'undefined') return;
  if (watchers > 0 && timer === null) {
    timer = window.setInterval(() => { if (document.visibilityState === 'visible') void refreshClaudeConnection(); }, POLL_MS);
  } else if (watchers === 0 && timer !== null) {
    window.clearInterval(timer); timer = null;
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
const read = () => state;
const serverState: ClaudeConnectionState = { status: 'loading' };

/** Test seam: forget the shared answer (a new signed-in user, or between unit tests). */
export function resetClaudeConnection() { state = { status: 'loading' }; inflight = null; }

/** The shared connection answer. `watch` re-reads it every few seconds while the caller is mounted (connect screens only). */
export function useClaudeConnection({ watch = false, enabled = true }: { watch?: boolean; enabled?: boolean } = {}) {
  const value = useSyncExternalStore(subscribe, read, () => serverState);
  useEffect(() => {
    if (!enabled) return;
    if (state.status === 'loading') void refreshClaudeConnection();
  }, [enabled]);
  useEffect(() => {
    if (!enabled || !watch) return;
    watchers += 1; schedule(); void refreshClaudeConnection();
    const onVisible = () => { if (document.visibilityState === 'visible') void refreshClaudeConnection(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { watchers -= 1; schedule(); document.removeEventListener('visibilitychange', onVisible); };
  }, [enabled, watch]);
  const check = useCallback(() => refreshClaudeConnection(), []);
  const connected = value.status === 'ready' && value.connected;
  return { state: value, connected, check };
}
