'use client';

import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { api } from '../api';
import type { UserProfile } from '../profile/ProfileView';
import { useClaudeConnection } from '../claude/useClaudeConnection';
import type { ConnectionFacts } from './welcome-plan';

/* What the welcome guide needs to know about the signed-in person: their own profile (m51) and whether their Claude is
   connected (m81). Home reads it to decide whether the guide opens; the guide reads the same copy, so the steps it shows
   are the steps Home asked for. */

type ProfileState = { status: 'loading' | 'ready' | 'unavailable'; value: UserProfile | null };
let profile: ProfileState = { status: 'loading', value: null };
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
function publish(next: ProfileState) { profile = next; for (const listener of listeners) listener(); }
function loadProfile() {
  if (loading) return loading;
  loading = api<UserProfile>('/api/v1/me/profile').then(result => publish({ status: 'ready', value: result.data }))
    .catch(() => { if (profile.status !== 'ready') publish({ status: 'unavailable', value: null }); })
    .finally(() => { loading = null; });
  return loading;
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const read = () => profile;
const server: ProfileState = { status: 'loading', value: null };

/** Keeps the shared copy in step after a save elsewhere (the guide's You step, the Profile page). */
export function rememberProfile(value: UserProfile) { publish({ status: 'ready', value }); }

export function useWelcomeFacts({ guest, enabled = true }: { guest: boolean; enabled?: boolean }) {
  const state = useSyncExternalStore(subscribe, read, () => server);
  useEffect(() => { if (enabled && state.status === 'loading') void loadProfile(); }, [enabled, state.status]);
  const { state: link } = useClaudeConnection({ enabled: enabled && !guest });
  const connection: ConnectionFacts = guest ? 'unknown' : link.status === 'ready' ? (link.connected ? 'connected' : 'not-connected') : link.status;
  const reload = useCallback(() => loadProfile(), []);
  return { profile: state, connection, reload };
}
