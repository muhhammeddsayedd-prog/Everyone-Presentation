'use client';

import type { CandidateFacts } from '../../../../packages/domain/src/candidate-types';
import type { Role, Slot } from '../../../../packages/domain/src/specs-types';
import { hasRoleCastFilters, roleFilterSummary, roleFitReason, type RoleFit } from '../../../../packages/domain/src/role-cast-filters';
import { api, type Project } from '../api';
import { cardAge } from '../candidate-card';
import { LANE_LABEL as STORED_LANE_LABEL } from '../workspace/lanes';
import { chunks, type CastingPicture, type Fits, type Lane, type Move, type MoveResult } from './plan';

/** The popup's reads and its two writes, all through the Studio's existing API with the person's own permissions.
 * Writes go through casting-moves (Claude's cast_people) with add_only, so the popup and Claude share one path. */
const encode = encodeURIComponent;
type Page<T> = { data: T[]; page?: { next_cursor: string | null } };
async function pages<T>(path: string, signal?: AbortSignal, limit = 2000): Promise<T[]> {
  const rows: T[] = []; let cursor: string | null = null; const join = path.includes('?') ? '&' : '?';
  do {
    const result = await api<T[]>(`${path}${join}limit=100${cursor ? `&cursor=${encode(cursor)}` : ''}`, { signal }) as Page<T>;
    rows.push(...result.data); const next = result.page?.next_cursor ?? null; cursor = next && next !== cursor && result.data.length ? next : null;
  } while (cursor && rows.length < limit);
  return rows;
}

export interface ProjectOption { id: string; name: string; client: string | null; workspaceId: string | null; canEdit: boolean }
const toOption = (row: Project): ProjectOption => ({ id: row.id, name: row.name, client: row.client_name, workspaceId: row.casting_workspace_id, canEdit: row.can_edit });
/** Projects by name (empty text: the first page). */
export async function searchProjects(text: string, signal?: AbortSignal): Promise<ProjectOption[]> {
  const params = new URLSearchParams({ q: text.trim(), limit: '12' });
  return (await api<Project[]>(`/api/v1/projects?${params}`, { signal })).data.map(toOption);
}
export async function readProject(id: string, signal?: AbortSignal): Promise<ProjectOption> {
  return toOption((await api<Project>(`/api/v1/projects/${encode(id)}`, { signal })).data);
}

/** A person as their row shows them: name and a short line of facts (age, height), only what was provided. */
export interface PersonFacts { name: string | null; line: string }
export async function readPeople(ids: readonly string[], signal?: AbortSignal): Promise<Record<string, PersonFacts>> {
  const out: Record<string, PersonFacts> = {};
  for (const batch of chunks(ids, 8)) {
    const found = await Promise.allSettled(batch.map(id => api<{ facts: CandidateFacts }>(`/api/v1/candidates/${encode(id)}`, { signal })));
    found.forEach((result, at) => { if (result.status !== 'fulfilled') return; const facts = result.value.data.facts;
      out[batch[at]] = { name: facts.name?.trim() || null, line: [cardAge(facts.age_or_range), facts.height_measurements?.trim()].filter(Boolean).join(' · ') }; });
  }
  return out;
}

type AssignmentRow = { slot_id: string; workspace_candidate_id: string; archived?: boolean };
type PoolRow = { id: string; candidate_id: string; archived?: boolean };
/** The project's roles and slides, and where each library person already is (every lane). */
export async function readPicture(workspaceId: string, signal?: AbortSignal): Promise<CastingPicture> {
  const [roles, assignments, pool] = await Promise.all([
    pages<Role>(`/api/v1/workspaces/${encode(workspaceId)}/roles`, signal),
    pages<AssignmentRow>(`/api/v1/workspaces/${encode(workspaceId)}/assignments`, signal, 5000),
    pages<PoolRow>(`/api/v1/workspaces/${encode(workspaceId)}/candidates`, signal, 5000)]);
  const active = roles.filter(role => !role.archived).sort((a, b) => a.sort_order - b.sort_order);
  const slots = await Promise.all(active.map(role => pages<Slot>(`/api/v1/roles/${encode(role.id)}/slots`, signal)));
  const libraryOf = new Map(pool.map(row => [row.id, row.candidate_id]));
  const onSlots = new Map<string, Set<string>>(); const filled = new Map<string, number>();
  for (const row of assignments) {
    if (row.archived) continue;
    filled.set(row.slot_id, (filled.get(row.slot_id) ?? 0) + 1);
    const candidateId = libraryOf.get(row.workspace_candidate_id); if (!candidateId) continue;
    let set = onSlots.get(candidateId); if (!set) onSlots.set(candidateId, set = new Set()); set.add(row.slot_id);
  }
  return {
    onSlots, filled,
    roles: active.map((role, index) => ({
      id: role.id, name: role.name, sortOrder: role.sort_order, filtered: hasRoleCastFilters(role.cast_filters),
      filterSummary: role.cast_filters && hasRoleCastFilters(role.cast_filters) ? roleFilterSummary(role.cast_filters).map(item => item.text).join(' · ') || null : null,
      slots: slots[index].filter(slot => !slot.archived).sort((a, b) => a.sort_order - b.sort_order)
        .map(slot => ({ id: slot.id, roleId: role.id, label: slot.label, sortOrder: slot.sort_order, hidden: slot.hidden === true })),
    })).filter(role => role.slots.length),
  };
}

/** m38 fits of these library people for every role of the project (100 per read). */
export async function readFits(workspaceId: string, ids: readonly string[], signal?: AbortSignal): Promise<Fits> {
  const fits: Record<string, Record<string, { fits: boolean; reason: string }>> = {};
  for (const batch of chunks(ids, 100)) {
    const result = await api<{ candidate_id: string; roles: { role_id: string; fit: RoleFit }[] }[]>(
      `/api/v1/workspaces/${encode(workspaceId)}/role-fits?candidate_ids=${batch.map(encode).join(',')}`, { signal });
    for (const row of result.data) fits[row.candidate_id] = Object.fromEntries(row.roles.map(role => [role.role_id, { fits: role.fit.fits, reason: role.fit.fits ? '' : roleFitReason(role.fit) }]));
  }
  return fits;
}

/** One request per 30 people (normally one): add_only, so nobody already on a slide is changed. Each request carries
 * its own Idempotency-Key, kept by the caller so "Try again" after an unclear answer never adds twice. */
export async function sendMoves(workspaceId: string, moves: readonly Move[], key: string): Promise<{ results: MoveResult[] }> {
  return (await api<{ results: MoveResult[] }>(`/api/v1/workspaces/${encode(workspaceId)}/casting-moves`, {
    method: 'POST', headers: { 'Idempotency-Key': key }, body: JSON.stringify({ add_only: true, moves }), signal: AbortSignal.timeout(60000) })).data;
}
/** The batch's one undo: the casting choices it created are taken out again (people stay in the project and library). */
export async function sendUndo(workspaceId: string, removes: readonly { remove: true; assignment_id: string }[], key: string): Promise<void> {
  for (const [index, batch] of chunks(removes).entries()) {
    await api(`/api/v1/workspaces/${encode(workspaceId)}/casting-moves`, {
      method: 'POST', headers: { 'Idempotency-Key': `${key}-${index}` }, body: JSON.stringify({ moves: batch }), signal: AbortSignal.timeout(60000) });
  }
}

/** Tells an open slide editor of that presentation to re-read its slides. */
export const CASTING_CHANGED_EVENT = 'eps:casting-changed';
export function announceCastingChanged(workspaceId: string) { window.dispatchEvent(new CustomEvent(CASTING_CHANGED_EVENT, { detail: { workspaceId } })); }

/** Lane names from package D's one map (neutral id → stored id → label). */
export const LANE_LABEL: Record<Lane, string> = { pool: STORED_LANE_LABEL.shortlist, picked: STORED_LANE_LABEL.selection, final: STORED_LANE_LABEL.final };
