'use client';

import { useEffect, useSyncExternalStore } from 'react';
import type { ProjectAvailability, ProjectAvailabilityList, ProjectAvailabilityResult, ProjectAvailabilitySet } from '../../../../packages/domain/src/project-availability';
import { api, mutation } from '../api';

/* Project availability in the browser (package K). One store per project, shared by every place that shows a person of
   that project (slide cards, the people tray, side panels), so a change made in one shows everywhere at once. The page
   that has a project open says so (setActiveProject); the app-wide side panels use it to know which project a profile's
   availability belongs to. */

type Snapshot = { status: 'idle' | 'loading' | 'ready' | 'error'; items: ReadonlyMap<string, ProjectAvailability>; error: string | null };
const EMPTY: Snapshot = { status: 'idle', items: new Map(), error: null };
const stores = new Map<string, Snapshot>();
const listeners = new Set<() => void>();
const loading = new Map<string, Promise<void>>();
const emit = () => { for (const listener of listeners) listener(); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const encode = encodeURIComponent;

function put(workspaceId: string, next: Snapshot) { stores.set(workspaceId, next); emit(); }

/** Reads the project's availability once (again with force). Failures are kept so the UI can say so, never thrown. */
export function loadAvailability(workspaceId: string, force = false): Promise<void> {
  const current = stores.get(workspaceId) ?? EMPTY;
  if (!force && (current.status === 'ready' || loading.has(workspaceId))) return loading.get(workspaceId) ?? Promise.resolve();
  if (current.status !== 'ready') put(workspaceId, { ...current, status: 'loading' });
  const run = api<ProjectAvailabilityList>(`/api/v1/workspaces/${encode(workspaceId)}/availability`)
    .then(result => put(workspaceId, { status: 'ready', items: new Map(result.data.items.map(item => [item.workspace_candidate_id, item])), error: null }))
    .catch((reason: unknown) => put(workspaceId, { ...(stores.get(workspaceId) ?? EMPTY), status: 'error', error: reason instanceof Error ? reason.message : 'Availability could not be read.' }))
    .finally(() => loading.delete(workspaceId));
  loading.set(workspaceId, run); return run;
}

/** Sets (or clears, status null) one or several people's availability; the store follows the server's answer. */
export async function saveAvailability(workspaceId: string, input: ProjectAvailabilitySet): Promise<ProjectAvailabilityResult> {
  const result = (await api<ProjectAvailabilityResult>(`/api/v1/workspaces/${encode(workspaceId)}/availability`, mutation('POST', input))).data;
  const items = new Map((stores.get(workspaceId) ?? EMPTY).items);
  for (const person of result.people) {
    if (person.availability) items.set(person.workspace_candidate_id, person.availability); else items.delete(person.workspace_candidate_id);
  }
  put(workspaceId, { status: 'ready', items, error: null });
  return result;
}

/** The availability of a project's people, loaded on first use. `workspaceId` null gives an empty, idle snapshot. */
export function useProjectAvailability(workspaceId: string | null | undefined): Snapshot {
  const snapshot = useSyncExternalStore(subscribe, () => (workspaceId ? stores.get(workspaceId) : undefined) ?? EMPTY, () => EMPTY);
  useEffect(() => { if (workspaceId) void loadAvailability(workspaceId); }, [workspaceId]);
  return snapshot;
}

/* ---------- The project open on this page ---------- */

export interface ActiveProject { workspaceId: string; name: string | null; canWrite: boolean;
  /** Project person id (workspace_candidate_id) of each library person (candidate_id) in the project. */
  poolByCandidate: ReadonlyMap<string, string> }
let active: ActiveProject | null = null;
export function setActiveProject(project: ActiveProject | null) {
  if (active === project) return;
  active = project; emit();
}
/** The project open on this page, if any (side panels work on its people). */
export function useActiveProject(): ActiveProject | null {
  return useSyncExternalStore(subscribe, () => active, () => null);
}
/** Test seam: forget every store. */
export function resetAvailabilityStores() { stores.clear(); loading.clear(); active = null; emit(); }
