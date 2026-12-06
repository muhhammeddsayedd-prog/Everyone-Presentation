'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { TEAM_PROJECT_LIMIT, type ProjectTeam, type TeamPerson } from '@eps/domain/project-teams';
import { api, ApiError } from '../api';

/* Project teams for the folder faces (m53, GET /project-teams). Every folder asks for its own project; the asks made in
 * the same moment are sent together (up to 100 ids a request) and kept for a minute. Teams are decorative here: when
 * the server has no teams yet (FEATURE_NOT_IMPLEMENTED before m53) or a read fails, the folders simply show no faces. */

type Entry = { team: ProjectTeam | null; at: number };
const FRESH_MS = 60_000;
const cache = new Map<string, Entry>();
const listeners = new Set<() => void>();
let wanted = new Set<string>();
let inFlight = new Set<string>();
let timer: ReturnType<typeof setTimeout> | null = null;
let unavailable = false;

function notify() { for (const listener of listeners) listener(); }
function subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }

async function flush() {
  timer = null;
  const ids = [...wanted].filter(id => !inFlight.has(id)); wanted = new Set();
  for (let start = 0; start < ids.length; start += TEAM_PROJECT_LIMIT) {
    const batch = ids.slice(start, start + TEAM_PROJECT_LIMIT);
    batch.forEach(id => inFlight.add(id));
    try {
      const page = await api<ProjectTeam[]>(`/api/v1/project-teams?project_ids=${batch.map(encodeURIComponent).join(',')}`);
      const found = new Map(page.data.map(team => [team.project_id, team]));
      const at = Date.now();
      for (const id of batch) cache.set(id, { team: found.get(id) ?? null, at });
    } catch (reason) {
      if (reason instanceof ApiError && (reason.code === 'FEATURE_NOT_IMPLEMENTED' || reason.status === 404)) unavailable = true;
      const at = Date.now();
      for (const id of batch) cache.set(id, { team: null, at });
    } finally {
      batch.forEach(id => inFlight.delete(id));
    }
  }
  notify();
}

function request(projectId: string) {
  if (unavailable || inFlight.has(projectId)) return;
  const entry = cache.get(projectId);
  if (entry && Date.now() - entry.at < FRESH_MS) return;
  wanted.add(projectId);
  timer ??= setTimeout(() => void flush(), 0);
}

/** The project's team, or null while it loads, when it has nobody, or when teams are unavailable. */
export function useProjectTeam(projectId: string | null | undefined): ProjectTeam | null {
  useEffect(() => { if (projectId) request(projectId); }, [projectId]);
  return useSyncExternalStore(subscribe, () => (projectId ? cache.get(projectId)?.team ?? null : null), () => null);
}

/** Drops the kept teams (after a member change) so the next folders read them again. */
export function forgetProjectTeams() { cache.clear(); inFlight = new Set(); notify(); }

export function personPhotoUrl(person: Pick<TeamPerson, 'principal_id' | 'has_photo' | 'photo_version'>): string | null {
  return person.has_photo ? `/api/v1/people/${encodeURIComponent(person.principal_id)}/profile/photo${person.photo_version ? `?v=${encodeURIComponent(person.photo_version)}` : ''}` : null;
}
export function personHref(principalId: string): string { return `/people/${encodeURIComponent(principalId)}`; }
