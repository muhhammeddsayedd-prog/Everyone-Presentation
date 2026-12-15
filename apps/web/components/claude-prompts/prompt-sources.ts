'use client';

import { api, type Project } from '../api';
import { loadCandidate } from '../candidate-batch';

/* Where the smart blanks get their choices (cycle 13). Every read is one the user can already make in the Studio, with
 * their own permissions; nothing new is exposed. Reads start only when the popup needs them and are cached for the
 * panel session, so moving between prompts does not read again. A failed read leaves that field as plain text. */

export interface ProjectChoice { id: string; name: string; workspaceId: string | null; client: string | null }
export interface RoleChoice { id: string; name: string; headcount: number | null; requirements: Record<string, unknown> | null }
export interface PersonChoice { candidateId: string; name: string; onRole: boolean; position: string | null; photo: { asset_id: string; thumb_asset_id: string } | null }
export interface LinkChoice { id: string; label: string; expiresAt: string | null }

type Page<T> = { data: T[]; page?: { next_cursor: string | null } };
const encode = encodeURIComponent;
const cache = new Map<string, Promise<unknown>>();
/** Session cache; a failed read is forgotten so the next open tries again. */
function cached<T>(key: string, read: () => Promise<T>): Promise<T> {
  const hit = cache.get(key) as Promise<T> | undefined; if (hit) return hit;
  const next = read(); cache.set(key, next); next.catch(() => cache.delete(key)); return next;
}
async function pages<T>(path: string, limit = 400): Promise<T[]> {
  const rows: T[] = []; let cursor: string | null = null; const join = path.includes('?') ? '&' : '?';
  do {
    const result = await api<T[]>(`${path}${cursor ? `${join}cursor=${encode(cursor)}` : ''}`, { signal: AbortSignal.timeout(20000) }) as Page<T>;
    rows.push(...result.data); const next = result.page?.next_cursor ?? null; cursor = next && next !== cursor && result.data.length ? next : null;
  } while (cursor && rows.length < limit);
  return rows;
}
const toProject = (row: Project): ProjectChoice => ({ id: row.id, name: row.name, workspaceId: row.casting_workspace_id, client: row.client_name });

/** Projects by name (empty text: the first page). Not cached: the list follows the text. */
export async function searchProjects(text: string, signal?: AbortSignal): Promise<ProjectChoice[]> {
  const params = new URLSearchParams({ q: text.trim(), limit: '8' });
  const result = await api<Project[]>(`/api/v1/projects?${params}`, { signal });
  return result.data.map(toProject);
}
/** One project, to find its casting workspace when only the id is known. */
export function readProject(id: string): Promise<ProjectChoice> {
  return cached(`project:${id}`, async () => toProject((await api<Project>(`/api/v1/projects/${encode(id)}`, { signal: AbortSignal.timeout(20000) })).data));
}

type RoleRow = { id: string; name: string; headcount: number | null; requirements: Record<string, unknown> | null; sort_order: number; archived: boolean };
/** The workspace's roles in their order. */
export function listRoles(workspaceId: string): Promise<RoleChoice[]> {
  return cached(`roles:${workspaceId}`, async () => (await pages<RoleRow>(`/api/v1/workspaces/${encode(workspaceId)}/roles?limit=100`))
    .filter(row => !row.archived).sort((a, b) => a.sort_order - b.sort_order)
    .map(row => ({ id: row.id, name: row.name, headcount: row.headcount, requirements: row.requirements })));
}

type PoolRow = { id: string; candidate_id: string };
type AssignmentRow = { slot_id: string; workspace_candidate_id: string; position: string; archived: boolean };
type SlotRow = { id: string; archived: boolean };
const PEOPLE_LIMIT = 60;
function readPool(workspaceId: string) { return cached(`pool:${workspaceId}`, () => pages<PoolRow>(`/api/v1/workspaces/${encode(workspaceId)}/candidates`)); }
function readAssignments(workspaceId: string) { return cached(`assignments:${workspaceId}`, () => pages<AssignmentRow>(`/api/v1/workspaces/${encode(workspaceId)}/assignments?limit=100`)); }
function readSlots(roleId: string) { return cached(`slots:${roleId}`, () => pages<SlotRow>(`/api/v1/roles/${encode(roleId)}/slots?limit=100`)); }
function readName(candidateId: string) {
  // c17 (C1): names asked for together travel in one call.
  return cached(`name:${candidateId}`, async () => (await loadCandidate(candidateId, { signal: AbortSignal.timeout(20000) })).facts?.name?.trim() || null);
}
/** People in the project, the ones on `roleId` first (with Main / Backup / Option). Names are read 8 at a time, up to 60;
 * a person whose name cannot be read is left out rather than shown nameless. */
export function listPeople(workspaceId: string, roleId: string | null): Promise<PersonChoice[]> {
  return cached(`people:${workspaceId}:${roleId ?? ''}`, async () => {
    const [pool, assignments, slots] = await Promise.all([readPool(workspaceId), readAssignments(workspaceId), roleId ? readSlots(roleId) : Promise.resolve([] as SlotRow[])]);
    const roleSlots = new Set(slots.filter(slot => !slot.archived).map(slot => slot.id));
    const onRole = new Map<string, string>();
    for (const row of assignments) if (!row.archived && roleSlots.has(row.slot_id)) {
      const before = onRole.get(row.workspace_candidate_id);
      if (!before || row.position === 'main' || (row.position === 'backup' && before === 'option')) onRole.set(row.workspace_candidate_id, row.position);
    }
    const rank = (position: string | undefined) => position === 'main' ? 0 : position === 'backup' ? 1 : position ? 2 : 3;
    const ordered = [...pool].sort((a, b) => rank(onRole.get(a.id)) - rank(onRole.get(b.id))).slice(0, PEOPLE_LIMIT);
    const people: PersonChoice[] = [];
    for (let index = 0; index < ordered.length; index += 8) {
      const batch = ordered.slice(index, index + 8);
      const names = await Promise.allSettled(batch.map(row => readName(row.candidate_id)));
      batch.forEach((row, at) => { const result = names[at]; const name = result.status === 'fulfilled' ? result.value : null;
        if (name) people.push({ candidateId: row.candidate_id, name, onRole: onRole.has(row.id), position: onRole.get(row.id) ?? null, photo: null }); });
    }
    return people;
  });
}

type LibraryRow = { id: string; facts: { name: string | null }; portrait_photo: { asset_id: string; thumb_asset_id: string } | null; archived: boolean };
/** The cast library by name (the "Search the library" step). */
export async function searchLibrary(text: string, signal?: AbortSignal): Promise<PersonChoice[]> {
  const params = new URLSearchParams({ include_unknown: 'true', limit: '12', ...(text.trim() ? { q: text.trim() } : {}) });
  const result = await api<LibraryRow[]>(`/api/v1/candidates?${params}`, { signal });
  return result.data.filter(row => !row.archived && row.facts?.name?.trim())
    .map(row => ({ candidateId: row.id, name: row.facts.name!.trim(), onRole: false, position: null, photo: row.portrait_photo }));
}

type LinkRow = { id: string; label: string; expires_at: string | null; revoked_at: string | null };
/** The project's active review links (not revoked, not expired), newest expiry first. */
export function listLinks(workspaceId: string): Promise<LinkChoice[]> {
  return cached(`links:${workspaceId}`, async () => {
    const now = Date.now();
    return (await pages<LinkRow>(`/api/v1/review-links?workspace_id=${encode(workspaceId)}&limit=100`))
      .filter(row => !row.revoked_at && (!row.expires_at || Date.parse(row.expires_at) > now))
      .sort((a, b) => (b.expires_at ?? '9999').localeCompare(a.expires_at ?? '9999'))
      .map(row => ({ id: row.id, label: row.label, expiresAt: row.expires_at }));
  });
}

/** "Start from the current requirements": the role's filled requirements as short lines; null when none are set. */
export function requirementsText(requirements: Record<string, unknown> | null): string | null {
  if (!requirements) return null;
  const lines = Object.entries(requirements).flatMap(([key, value]) => {
    const text = Array.isArray(value) ? value.filter(item => typeof item === 'string' && item.trim()).join(', ') : typeof value === 'string' ? value.trim() : '';
    return text ? [`${key.replace(/_/gu, ' ').replace(/^./u, letter => letter.toLocaleUpperCase())}: ${text}`] : [];
  });
  return lines.length ? lines.join('\n') : null;
}

/** For tests and sign-out: forget everything read. */
export function forgetPromptSources() { cache.clear(); }
