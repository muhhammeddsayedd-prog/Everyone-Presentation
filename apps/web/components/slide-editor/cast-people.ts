'use client';

import { useEffect, useMemo, useState } from 'react';
import type { Candidate, WorkspaceCandidate } from '../../../../packages/domain/src/candidate-types';
import type { Role } from '../../../../packages/domain/src/specs-types';
import { hasRoleCastFilters, roleFitReason, type RoleFit } from '../../../../packages/domain/src/role-cast-filters';
import { api } from '../api';

/** How people fit the roles of a project, from the server's single matching rule (m38 eps.role_cast_fit): structured
 * role requirements only; a person whose profile does not give a filtered fact does not fit. Read in batches of 100
 * and re-read whenever a role's requirements or the people change. */
export type FitMap = Record<string, Record<string, RoleFit>>;
export function useRoleFits(workspaceId: string, candidateIds: readonly string[], rolesKey: string): { fits: FitMap; ready: boolean } {
  const ids = useMemo(() => [...new Set(candidateIds)].sort(), [candidateIds]);
  const key = `${workspaceId}|${rolesKey}|${ids.join(',')}`;
  const [state, setState] = useState<{ key: string; fits: FitMap }>({ key: '', fits: {} });
  useEffect(() => {
    if (!ids.length) return;
    let live = true;
    void (async () => {
      const fits: FitMap = {};
      for (let n = 0; n < ids.length; n += 100) {
        const batch = ids.slice(n, n + 100);
        const result = await api<{ candidate_id: string; roles: { role_id: string; fit: RoleFit }[] }[]>(
          `/api/v1/workspaces/${encodeURIComponent(workspaceId)}/role-fits?candidate_ids=${batch.map(encodeURIComponent).join(',')}`).catch(() => null);
        if (!live) return;
        for (const row of result?.data ?? []) fits[row.candidate_id] = Object.fromEntries(row.roles.map(role => [role.role_id, role.fit]));
      }
      if (live) setState({ key, fits });
    })();
    return () => { live = false; };
  }, [key, ids, workspaceId]);
  return ids.length ? { fits: state.fits, ready: state.key === key } : { fits: {}, ready: true };
}
/** A stable key for "the requirements of every role" so fits are re-read after any requirements save. */
export const rolesFitKey = (roles: readonly Role[]) => roles.map(role => `${role.id}:${JSON.stringify(role.cast_filters ?? {})}`).join(';');
export interface FitView { fits: boolean | null; reason: string }
/** null = the role has no requirements (everyone fits) or the fit is still loading. */
export function fitView(map: FitMap, candidateId: string, role: Pick<Role, 'id' | 'cast_filters'> | null | undefined): FitView {
  if (!role || !hasRoleCastFilters(role.cast_filters)) return { fits: null, reason: '' };
  const fit = map[candidateId]?.[role.id];
  if (!fit) return { fits: null, reason: '' };
  return { fits: fit.fits, reason: fit.fits ? '' : roleFitReason(fit) };
}
/** Splits people into those who fit and those hidden by the role's requirements (hidden only when the role has
 * requirements and the fit is known not to match). */
export function partitionByFit<T>(people: readonly T[], view: (item: T) => FitView): { shown: T[]; hidden: T[] } {
  const shown: T[] = []; const hidden: T[] = [];
  for (const item of people) (view(item).fits === false ? hidden : shown).push(item);
  return { shown, hidden };
}

/** Library profiles of project people, read 8 at a time when first needed and kept for the session. */
export function usePoolProfiles(pool: readonly WorkspaceCandidate[], known: Record<string, Candidate>) {
  const [profiles, setProfiles] = useState<Record<string, Candidate>>(() => ({ ...known }));
  const merged = useMemo(() => ({ ...profiles, ...known }), [profiles, known]);
  const missing = useMemo(() => pool.filter(item => !merged[item.candidate_id]).map(item => item.candidate_id), [pool, merged]);
  useEffect(() => {
    if (!missing.length) return; let live = true;
    void (async () => { for (let n = 0; n < missing.length && live; n += 8) {
      const batch = missing.slice(n, n + 8); const found = await Promise.allSettled(batch.map(id => api<Candidate>(`/api/v1/candidates/${encodeURIComponent(id)}`)));
      if (!live) return; const add: Record<string, Candidate> = {}; found.forEach((result, at) => { if (result.status === 'fulfilled') add[batch[at]] = result.value.data; });
      setProfiles(current => ({ ...current, ...add }));
    } })();
    return () => { live = false; };
  }, [missing]);
  return merged;
}
/** The picture to show for a project person: their pinned project picture, else their first chosen frame. */
export const poolPicture = (item: WorkspaceCandidate) => item.portrait_source === 'frame' && item.portrait_asset_id ? item.portrait_asset_id : item.selected_frame_asset_ids[0] ?? null;
