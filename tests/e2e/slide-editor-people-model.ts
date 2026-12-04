import { expect, type Page } from '@playwright/test';
import { id, P, POOL, studio, W } from './slide-editor-model';

// Shared by the people panel and side panel specs: Library membership, add/remove, create and profile on top of the
// shared in-memory model. Synthetic data only.
export const cast = `/projects/${P}/casting/${W}/shortlist`;
export const CAND = [id(10), id(11), id(12)];
export const NEW_CANDIDATE = id(80);

/** Extra routes on top of the shared model: Library membership, add/remove, create and profile. */
export async function people(page: Page) {
  const model = await studio(page);
  const members = new Map<string, string | null>([[CAND[0], POOL[0]], [CAND[1], POOL[1]], [CAND[2], null]]);
  const stamp = '2026-12-02T00:00:00Z';
  const profile = (candidate: string) => ({ candidate_id: candidate, row_version: 1, registry_version: 'synthetic', fields: [] });
  await page.route('**/api/v1/**', async route => {
    const request = route.request(); const url = new URL(request.url()); const path = url.pathname; const method = request.method();
    const ok = (data: unknown, status = 200) => route.fulfill({ status, json: { request_id: 'synthetic-people', data } });
    const body = () => (request.postDataJSON() ?? {}) as Record<string, unknown>;
    if (method === 'GET' && path === '/api/v1/candidates') return route.fulfill({ json: { request_id: 'synthetic-people', page: { next_cursor: null }, data: CAND.map((candidate, n) => ({
      id: candidate, facts: model.candidateFacts[n], review_status: 'reviewed', reviewed_at: stamp, reviewed_by: null, search_match: null, possible_duplicate: false, merged_into_candidate_id: null, archived: false, row_version: 1,
      created_at: stamp, updated_at: stamp, name_ar: null, talent_type: 'talent', tape_count: 1, portrait_photo: null, portrait_frame_asset_id: null, processing: false, fitting_role_ids: [id(3)],
      membership: members.get(candidate) ? { workspace_candidate_id: members.get(candidate), state: 'in_project' } : null })) } });
    if (/^\/api\/v1\/candidates\/[^/]+\/profile$/u.test(path)) { model.writes.push({ method, path, body: method === 'GET' ? {} : body(), key: null }); return ok(profile(path.split('/')[4])); }
    if (/^\/api\/v1\/candidates\/[^/]+\/(supporting-files|photos|duplicates|duplicate-matches)$/u.test(path)) return route.fulfill({ json: { request_id: 'synthetic-people', data: [], page: { next_cursor: null } } });
    if (method === 'POST' && path === `/api/v1/workspaces/${W}/candidates`) {
      const input = body(); model.writes.push({ method, path, body: input, key: request.headers()['idempotency-key'] ?? null });
      const pool = id(90 + CAND.concat(NEW_CANDIDATE).indexOf(String(input.candidate_id))); members.set(String(input.candidate_id), pool);
      return ok({ id: pool, workspace_id: W, candidate_id: input.candidate_id, selected_candidate_media_id: null, selected_frame_asset_ids: [], availability: null, fresh_material_required: false, media_confirmed: false, internal_notes: null,
        portrait_asset_id: null, portrait_source: null, portrait_crop: null, media_selection_state: 'unset', row_version: 1, already_member: false }, 201);
    }
    if (method === 'POST' && /^\/api\/v1\/workspace-candidates\/[^/]+\/remove$/u.test(path)) {
      const pool = path.split('/')[4]; model.writes.push({ method, path, body: body(), key: null });
      for (const [candidate, member] of members) if (member === pool) members.set(candidate, null);
      return ok({ success: true, affected_ids: [pool] });
    }
    if (method === 'GET' && path.startsWith(`/api/v1/workspaces/${W}/retirements/`)) return ok({ id: path.split('/').at(-1), state: 'retired', undo_available: false });
    if (method === 'POST' && path === '/api/v1/candidates') { const input = body(); model.writes.push({ method, path, body: input, key: request.headers()['idempotency-key'] ?? null });
      return ok({ id: NEW_CANDIDATE, facts: input.facts, review_status: 'unreviewed', row_version: 1, created_at: stamp, updated_at: stamp }, 201); }
    return route.fallback();
  });
  return model;
}
export async function openPeople(page: Page) {
  await page.goto(cast);
  await page.getByRole('button', { name: 'Project settings' }).click();
  await page.getByRole('dialog', { name: 'Project settings' }).getByRole('button', { name: /^People & uploads/ }).click();
  const sheet = page.getByRole('dialog', { name: 'People in this project' }); await expect(sheet).toBeVisible(); return sheet;
}

