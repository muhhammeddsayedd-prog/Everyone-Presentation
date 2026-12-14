'use client';

import { useEffect, useState } from 'react';
import type { MyProjectAccess } from '../../../../packages/domain/src/members-types';
import { api, type Actor } from '../api';

/* The caller's own access to one project (GET /api/v1/projects/{id}/access, m47), shared by the "access ended" gate and
   the edit-rights check. Every external person holds the same capabilities (workspaces.write included), while the
   central database writes only for memberships whose role is editor or manager; the role decides what the screen
   offers, and the server still checks every change. */

const known = new Map<string, MyProjectAccess>();
const pending = new Map<string, Promise<MyProjectAccess>>();

/** The last answer seen for this project in this tab, if any. */
export function knownProjectAccess(projectId: string): MyProjectAccess | null { return known.get(projectId) ?? null; }

/** Reads the caller's access to a project; concurrent reads of the same project share one request. */
export function loadProjectAccess(projectId: string): Promise<MyProjectAccess> {
  const running = pending.get(projectId); if (running) return running;
  const request = api<MyProjectAccess>(`/api/v1/projects/${encodeURIComponent(projectId)}/access`)
    .then(result => { known.set(projectId, result.data); return result.data; })
    .finally(() => { pending.delete(projectId); });
  pending.set(projectId, request);
  return request;
}

/** Whether the signed-in person may change this project's workspace. Team members keep the capability rule unchanged;
 * an external person also needs an active editor or manager membership (a viewer only looks). Unknown = not yet. */
export function projectWriteAllowed(actor: Actor, access: MyProjectAccess | null): boolean {
  if (actor.capabilities?.includes('workspaces.write') !== true) return false;
  if (actor.kind !== 'external') return true;
  return access?.status === 'active' && (access.role === 'editor' || access.role === 'manager');
}

/** projectWriteAllowed for a project, reading the caller's membership only for external people. Until the answer
 * arrives an external person sees the read-only state, so nothing offers a change the server would refuse. */
export function useProjectCanWrite(actor: Actor, projectId: string | null | undefined): boolean {
  const external = actor.kind === 'external';
  const [access, setAccess] = useState<{ id: string; value: MyProjectAccess } | null>(() => {
    const value = projectId ? knownProjectAccess(projectId) : null;
    return projectId && value ? { id: projectId, value } : null;
  });
  useEffect(() => {
    if (!external || !projectId) return;
    let current = true;
    loadProjectAccess(projectId).then(value => { if (current) setAccess({ id: projectId, value }); }).catch(() => { /* Stays read-only. */ });
    return () => { current = false; };
  }, [external, projectId]);
  return projectWriteAllowed(actor, access && access.id === projectId ? access.value : null);
}
