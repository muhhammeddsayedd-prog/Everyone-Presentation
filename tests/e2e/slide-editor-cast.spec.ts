import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

// Cycle 11 (C11-001): casting happens on the slides. Synthetic browser acceptance with an in-memory server model;
// every person, project and id is invented.
test.use({ actionTimeout: 10000 });
const id = (n: number) => `99300000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const P = id(1), W = id(2), R1 = id(3), R2 = id(4), S1 = id(5), S2 = id(6);
const POOL = [id(7), id(8), id(9)], CAND = [id(10), id(11), id(12)];
const NAMES = ['Synthetic Actor One', 'Synthetic Actor Two', 'Synthetic Actor Three'];
const stamp = '2026-11-30T00:00:00Z';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const requirements = () => ({ age_range: null, gender_requirement: null, appearance_performance: null, languages: [], accents: [], skills: [], scene_references: [], shoot_dates: [], location: null, availability_requirements: null, other_instructions: null });
const facts = (n: number) => ({ name: NAMES[n], casting_id: `EPS-${n + 1}`, age_or_range: String(30 + n), stated_gender: null, height_measurements: `${170 + n} cm`, languages: ['Arabic'], accents: [], skills_experience: null, city: 'Cairo', previous_projects_roles: null, classification: null });

interface Row { id: string; workspace_id: string; slot_id: string; workspace_candidate_id: string; position: 'main' | 'option' | 'backup'; shortlist_included: boolean; presentation_notes: string | null; internal_notes: string | null; slide_wording: Record<string, string>; sort_order: number; row_version: number; archived: boolean }
interface Options { failPatchOnce?: boolean; readOnly?: boolean }

async function studio(page: Page, options: Options = {}) {
  let revision = 1; let workspaceRow = 1; let next = 100; let failPatch = options.failPatchOnce ?? false;
  const slots = [{ id: S1, role_id: R1, label: 'Father', sort_order: 0, row_version: 1, archived: false }, { id: S2, role_id: R2, label: 'Kid 1', sort_order: 0, row_version: 1, archived: false }];
  const rows: Row[] = [
    { id: id(50), workspace_id: W, slot_id: S1, workspace_candidate_id: POOL[0], position: 'main', shortlist_included: true, presentation_notes: null, internal_notes: null, slide_wording: {}, sort_order: 0, row_version: 1, archived: false },
    { id: id(51), workspace_id: W, slot_id: S1, workspace_candidate_id: POOL[1], position: 'option', shortlist_included: false, presentation_notes: null, internal_notes: null, slide_wording: {}, sort_order: 1, row_version: 1, archived: false }];
  const writes: { method: string; path: string; body: Record<string, unknown>; key: string | null }[] = []; const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const live = () => rows.filter(row => !row.archived);
  const bump = (slotId?: string) => { revision++; workspaceRow++; const slot = slots.find(item => item.id === slotId); if (slot) slot.row_version++; };
  let undoMain: { slot: string; before: Record<string, Row['position']> } | null = null;
  await page.route('**/api/**', async route => {
    const request = route.request(); const url = new URL(request.url()); const path = url.pathname; const method = request.method();
    const ok = (data: unknown) => route.fulfill({ json: { request_id: 'synthetic-c11', data } });
    const list = (data: unknown[]) => route.fulfill({ json: { request_id: 'synthetic-c11', data, page: { next_cursor: null } } });
    const fail = (status: number, code: string) => route.fulfill({ status, json: { request_id: 'synthetic-c11', error: { code, message: 'Synthetic failure.', details: {}, retryable: status >= 500 } } });
    const body = () => (request.postDataJSON() ?? {}) as Record<string, unknown>;
    if (method !== 'GET') writes.push({ method, path, body: body(), key: request.headers()['idempotency-key'] ?? null });
    if (path === '/api/session') return ok({ mode: 'supabase', actor: { id: 'synthetic-c11-producer', name: 'Synthetic Producer', capabilities: options.readOnly ? ['projects.read', 'workspaces.read', 'cast.read'] : ['projects.read', 'workspaces.read', 'workspaces.write', 'cast.read', 'cast.write'], upload_purposes: [] }, actors: [] });
    if (method === 'GET' && path === `/api/v1/projects/${P}`) return ok({ id: P, name: 'Synthetic Summer Campaign', client_id: null, client_name: 'Synthetic Client', client_logo_asset_id: null, row_version: 1, client_row_version: 1, casting_workspace_id: W, can_edit: !options.readOnly, presentation_type: 'casting' });
    if (method === 'GET' && path === `/api/v1/workspaces/${W}`) return ok({ id: W, project_id: P, module: 'casting', title: 'Synthetic', active_output: 'selection', row_version: workspaceRow, draft_revision: revision, has_unpublished_changes: true, logo_asset_id: null, logo_placement: 'cover', created_at: stamp, updated_at: stamp });
    if (method === 'GET' && path === `/api/v1/workspaces/${W}/summary`) return fail(404, 'NOT_FOUND');
    if (method === 'GET' && path === `/api/v1/workspaces/${W}/scenes`) return list([]);
    if (method === 'GET' && path === `/api/v1/workspaces/${W}/roles`) return list([
      { id: R1, workspace_id: W, name: 'Father', headcount: 1, category: null, requirements: requirements(), clarifications: [], sort_order: 0, row_version: 1, archived: false },
      { id: R2, workspace_id: W, name: 'Kids', headcount: 1, category: null, requirements: requirements(), clarifications: [], sort_order: 1, row_version: 1, archived: false }]);
    if (method === 'GET' && path.startsWith('/api/v1/roles/') && path.endsWith('/slots')) return list(slots.filter(slot => path.includes(slot.role_id)));
    if (method === 'GET' && path === `/api/v1/workspaces/${W}/candidates`) return list(POOL.map((pool, n) => ({ id: pool, workspace_id: W, candidate_id: CAND[n], selected_candidate_media_id: null, selected_frame_asset_ids: [], availability: null, fresh_material_required: false, media_confirmed: false, internal_notes: null, portrait_asset_id: null, portrait_source: null, portrait_crop: null, media_selection_state: 'unset', row_version: 1 })));
    if (method === 'GET' && path === `/api/v1/workspaces/${W}/assignments`) return list(live());
    if (method === 'GET' && path === '/api/v1/presentation-series') return list([]);
    if (method === 'GET' && path === '/api/v1/settings') return ok({ template_version: '1.4.4', default_timezone: 'Africa/Cairo', row_version: 1 });
    if (method === 'POST' && path === `/api/v1/workspaces/${W}/portrait-framing`) return ok({ enabled: true, detector_version: 'x', portraits: 0, framed: 0, no_face: 0, pending: 0, queued_jobs: 0, subjects: [] });
    if (method === 'GET' && path.endsWith('/media')) return list([]);
    if (method === 'GET' && path.startsWith('/api/v1/candidates/')) { const n = CAND.indexOf(path.split('/').at(-1)!); if (n < 0) return fail(404, 'NOT_FOUND');
      return ok({ id: CAND[n], facts: facts(n), review_status: 'reviewed', reviewed_at: stamp, reviewed_by: null, search_match: null, possible_duplicate: false, merged_into_candidate_id: null, archived: false, row_version: 1, created_at: stamp, updated_at: stamp }); }
    if (method === 'GET' && /^\/api\/v1\/media\/[^/]+\/content$/u.test(path)) return route.fulfill({ status: 200, contentType: 'image/png', body: png });
    // ---- writes ----
    if (method === 'POST' && path === `/api/v1/workspaces/${W}/assignments`) {
      const input = body(); const slot = slots.find(item => item.id === input.slot_id)!;
      if (input.expected_slot_row_version !== slot.row_version) return fail(409, 'STALE_RESOURCE_VERSION');
      const existing = live().find(row => row.slot_id === slot.id && row.workspace_candidate_id === input.workspace_candidate_id); if (existing) return ok(existing);
      const row: Row = { id: id(next++), workspace_id: W, slot_id: slot.id, workspace_candidate_id: String(input.workspace_candidate_id), position: 'option', shortlist_included: Boolean(input.shortlist_included), presentation_notes: null, internal_notes: null, slide_wording: {}, sort_order: live().filter(item => item.slot_id === slot.id).length, row_version: 1, archived: false };
      rows.push(row); bump(slot.id); return ok(row);
    }
    if (method === 'PATCH' && path.startsWith('/api/v1/assignments/')) {
      const row = rows.find(item => path.endsWith(item.id))!; const input = body();
      if (failPatch) { failPatch = false; return fail(503, 'DEPENDENCY_UNAVAILABLE'); }
      if (input.row_version !== row.row_version) return fail(409, 'STALE_RESOURCE_VERSION');
      if (input.position) row.position = input.position as Row['position']; if (typeof input.shortlist_included === 'boolean') row.shortlist_included = input.shortlist_included;
      row.row_version++; bump(row.slot_id); return ok(row);
    }
    if (method === 'POST' && path.endsWith('/remove')) { const row = rows.find(item => path.includes(item.id))!; if (body().row_version !== row.row_version) return fail(409, 'STALE_RESOURCE_VERSION'); row.archived = true; bump(row.slot_id); return ok({ success: true, affected_ids: [row.id] }); }
    if (method === 'PUT' && /^\/api\/v1\/slots\/[^/]+\/main$/u.test(path)) {
      const slotId = path.split('/')[4]; const slot = slots.find(item => item.id === slotId)!; const input = body();
      if (input.expected_slot_row_version !== slot.row_version) return fail(409, 'STALE_RESOURCE_VERSION');
      const before = Object.fromEntries(live().filter(row => row.slot_id === slotId).map(row => [row.id, row.position]));
      for (const row of live().filter(item => item.slot_id === slotId && item.position === 'main')) { row.position = 'backup'; row.row_version++; }
      const chosen = live().find(row => row.id === input.assignment_id); if (chosen) { chosen.position = 'main'; chosen.row_version++; }
      bump(slotId); undoMain = { slot: slotId, before };
      return ok({ slot, affected_assignments: live().filter(row => row.slot_id === slotId), undo: { undo_event_id: id(900), slot_id: slotId, expected_slot_row_version: slot.row_version } });
    }
    if (method === 'POST' && /\/main\/undo$/u.test(path) && undoMain) { for (const row of live()) if (undoMain.before[row.id]) { row.position = undoMain.before[row.id]; row.row_version++; } bump(undoMain.slot); undoMain = null; return ok({ success: true }); }
    if (method === 'PUT' && path === `/api/v1/workspaces/${W}/order`) {
      const input = body() as { row_version: number; assignment_ids_by_slot: Record<string, string[]> };
      if (input.row_version !== workspaceRow) return fail(409, 'STALE_RESOURCE_VERSION');
      for (const ids of Object.values(input.assignment_ids_by_slot)) ids.forEach((rowId, n) => { const row = rows.find(item => item.id === rowId); if (row) row.sort_order = n; });
      bump(); return ok({ success: true });
    }
    return fail(404, 'NOT_FOUND');
  });
  return { writes, errors, live };
}

const cast = `/projects/${P}/casting/${W}/cast`;
const card = (page: Page, name: string) => page.getByRole('button', { name: new RegExp(`^${name}, (Main|Option|Backup)\\. Open actions$`) });
async function openSlot(page: Page, slot: RegExp) { await page.getByRole('navigation', { name: 'Slides' }).getByRole('button', { name: slot }).first().click(); }

test('Cast mode is the deck: no side panel, people are cards on their slot slide', async ({ page }) => {
  const model = await studio(page); await page.goto(cast);
  await expect(page.getByRole('region', { name: /Cast · slides/ })).toBeVisible();
  await expect(page.locator('.config-panel')).toHaveCount(0);
  await openSlot(page, /Father/);
  await expect(card(page, NAMES[0])).toBeVisible(); await expect(card(page, NAMES[1])).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add person to Father' })).toBeVisible();
  const axe = await new AxeBuilder({ page }).include('.slide-editor').analyze();
  expect(axe.violations.filter(item => ['serious', 'critical'].includes(item.impact ?? ''))).toEqual([]);
  expect(model.errors).toEqual([]);
});

test('positions change from the card toolbar, with Undo', async ({ page }) => {
  const model = await studio(page); await page.goto(cast); await openSlot(page, /Father/);
  await card(page, NAMES[1]).click();
  const toolbar = page.getByRole('toolbar', { name: `Actions for ${NAMES[1]}, Father` });
  await toolbar.getByRole('button', { name: 'Backup', exact: true }).click();
  await expect(card(page, NAMES[1])).toHaveAccessibleName(`${NAMES[1]}, Backup. Open actions`);
  expect(model.writes.find(write => write.method === 'PATCH')?.body).toMatchObject({ position: 'backup', row_version: 1 });
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(card(page, NAMES[1])).toHaveAccessibleName(`${NAMES[1]}, Option. Open actions`);
  // The toolbar stays open for the next action. Main goes through the slot's Main choice; the previous Main becomes
  // Backup, as the server decides.
  await page.getByRole('toolbar', { name: `Actions for ${NAMES[1]}, Father` }).getByRole('button', { name: 'Main', exact: true }).click();
  await expect(card(page, NAMES[1])).toHaveAccessibleName(`${NAMES[1]}, Main. Open actions`);
  await expect(card(page, NAMES[0])).toHaveAccessibleName(`${NAMES[0]}, Backup. Open actions`);
  expect(model.writes.some(write => write.method === 'PUT' && write.path.endsWith('/main'))).toBe(true);
});

test('the + card adds someone from the project to this slot', async ({ page }) => {
  const model = await studio(page); await page.goto(cast); await openSlot(page, /Father/);
  await page.getByRole('button', { name: 'Add person to Father' }).click();
  const picker = page.getByRole('dialog', { name: 'Add person to Father' });
  await expect(picker.getByRole('button', { name: new RegExp(NAMES[2]) })).toBeVisible();
  await expect(picker.getByRole('button', { name: new RegExp(NAMES[0]) })).toHaveCount(0);
  await picker.getByRole('group', { name: 'Position' }).getByRole('button', { name: 'Backup' }).click();
  await picker.getByRole('button', { name: new RegExp(NAMES[2]) }).click();
  await expect(card(page, NAMES[2])).toHaveAccessibleName(`${NAMES[2]}, Backup. Open actions`);
  expect(model.writes.filter(write => write.method === 'POST' && write.path.endsWith('/assignments'))).toHaveLength(1);
});

test('remove asks first, keeps the person in the project and can be undone', async ({ page }) => {
  const model = await studio(page); await page.goto(cast); await openSlot(page, /Father/);
  await card(page, NAMES[1]).click();
  await page.getByRole('button', { name: 'Remove from Father' }).click();
  await page.getByRole('button', { name: 'Remove from slot' }).click();
  await expect(card(page, NAMES[1])).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(card(page, NAMES[1])).toBeVisible();
  expect(model.live().filter(row => row.slot_id === S1)).toHaveLength(2);
});

test('move to another slide adds there first, then removes here', async ({ page }) => {
  const model = await studio(page); await page.goto(cast); await openSlot(page, /Father/);
  await card(page, NAMES[1]).click();
  await page.getByRole('button', { name: 'Move to another slide' }).click();
  await page.getByRole('dialog', { name: `Move ${NAMES[1]}` }).getByRole('button', { name: /Kid/ }).click();
  await expect(card(page, NAMES[1])).toHaveCount(0);
  const order = model.writes.filter(write => write.method === 'POST' && /\/assignments(\/[^/]+\/remove)?$/u.test(write.path)).map(write => write.path.endsWith('/remove') ? 'remove' : 'create');
  expect(order).toEqual(['create', 'remove']);
  expect(model.live().find(row => row.workspace_candidate_id === POOL[1])?.slot_id).toBe(S2);
});

test('keyboard reorder on the slide (Alt+→) saves the slot order', async ({ page }) => {
  const model = await studio(page); await page.goto(cast); await openSlot(page, /Father/);
  await card(page, NAMES[0]).focus(); await page.keyboard.press('Alt+ArrowRight');
  await expect.poll(() => model.writes.find(write => write.method === 'PUT' && write.path.endsWith('/order'))?.body.assignment_ids_by_slot).toEqual({ [S1]: [id(51), id(50)] });
});

test('an uncertain save offers "Retry same change" with the same idempotency key', async ({ page }) => {
  const model = await studio(page, { failPatchOnce: true }); await page.goto(cast); await openSlot(page, /Father/);
  await card(page, NAMES[1]).click();
  await page.getByRole('toolbar', { name: `Actions for ${NAMES[1]}, Father` }).getByRole('button', { name: 'Backup', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'may not have saved' })).toBeVisible();
  await page.getByRole('button', { name: 'Retry same change' }).click();
  await expect(card(page, NAMES[1])).toHaveAccessibleName(`${NAMES[1]}, Backup. Open actions`);
  const patches = model.writes.filter(write => write.method === 'PATCH');
  expect(patches).toHaveLength(2); expect(patches[0].key).toBeTruthy(); expect(patches[1].key).toBe(patches[0].key);
});

test('the former Casting step opens Cast', async ({ page }) => {
  await studio(page); await page.goto(`/projects/${P}/casting/${W}/organize`);
  await expect(page).toHaveURL(new RegExp(`/casting/${W}/cast$`));
});
