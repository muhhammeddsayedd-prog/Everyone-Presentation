import { expect, test, type Page } from '@playwright/test';
import { id, NAMES, P, POOL, studio, W } from './slide-editor-model';

// Cast panel (owner 2026-12-02): four actions on top, Library cards with name and age and a corner +/− that adds or
// removes at once, profiles and "Add manually" in stacked side sheets. Synthetic data and an in-memory server only.
test.use({ actionTimeout: 10000 });
const cast = `/projects/${P}/casting/${W}/shortlist`;
const CAND = [id(10), id(11), id(12)];
const NEW_CANDIDATE = id(80);

/** Extra routes on top of the shared model: Library membership, add/remove, create and profile. */
async function people(page: Page) {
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
async function openPeople(page: Page) {
  await page.goto(cast);
  await page.getByRole('button', { name: 'People & uploads' }).click();
  const sheet = page.getByRole('dialog', { name: 'People in this project' }); await expect(sheet).toBeVisible(); return sheet;
}

test('the panel opens with the top actions; the old Library heading and role suggestions are gone', async ({ page }) => {
  const model = await people(page); const sheet = await openPeople(page);
  await expect(sheet.getByRole('tab', { name: 'Choose from Library' })).toBeVisible();
  await expect(sheet.getByRole('tab', { name: /In this project/ })).toHaveAttribute('aria-selected', 'true');
  await expect(sheet.getByRole('button', { name: 'Add manually' })).toBeVisible();
  await sheet.getByRole('tab', { name: 'Choose from Library' }).click();
  await expect(sheet.getByRole('button', { name: `Open profile: ${NAMES[2]}` })).toBeVisible();
  for (const gone of ['Suggest filters from a role', 'Done · Back to project', 'Newest added first. Add as many people as you need', 'Reload saved candidates', 'Project candidates'])
    await expect(sheet.getByText(gone)).toHaveCount(0);
  // Cards: name and age only, no bottom buttons.
  await expect(sheet.getByText('32', { exact: true })).toBeVisible();
  await expect(sheet.getByRole('checkbox', { name: /^Select / })).toHaveCount(0);
  await expect(sheet.getByRole('button', { name: /^Add to project: / })).toHaveCount(0);
  await expect(sheet.getByRole('link', { name: 'Open profile' })).toHaveCount(0);
  expect(model.errors).toEqual([]);
});

test('the corner + adds at once and turns into a remove; removing someone on a slide asks first', async ({ page }) => {
  const model = await people(page); const sheet = await openPeople(page);
  await sheet.getByRole('tab', { name: 'Choose from Library' }).click();
  await sheet.getByRole('button', { name: `Add ${NAMES[2]} to project` }).click();
  const remove = sheet.getByRole('button', { name: `Remove ${NAMES[2]} from project` });
  await expect(remove).toBeVisible(); await expect(sheet).toBeVisible();
  expect(model.writes.find(write => write.path === `/api/v1/workspaces/${W}/candidates`)?.body).toMatchObject({ candidate_id: CAND[2] });
  // Not on any slide: removed straight away.
  await remove.click();
  await expect(sheet.getByRole('button', { name: `Add ${NAMES[2]} to project` })).toBeVisible();
  expect(model.writes.some(write => write.path === `/api/v1/workspace-candidates/${id(92)}/remove`)).toBe(true);
  // On the Father slide: the producer confirms first.
  await sheet.getByRole('button', { name: `Remove ${NAMES[0]} from project` }).click();
  const ask = page.getByRole('alertdialog').or(page.getByRole('dialog', { name: `Remove ${NAMES[0]} from this project?` }));
  await expect(ask.getByText(/on 1 slide/)).toBeVisible();
  await ask.getByRole('button', { name: 'Remove from project' }).click();
  await expect(sheet.getByRole('button', { name: `Add ${NAMES[0]} to project` })).toBeVisible();
  expect(model.writes.find(write => write.path === `/api/v1/workspace-candidates/${POOL[0]}/remove`)?.body).toEqual({ row_version: 1 });
  expect(model.errors).toEqual([]);
});

test('a card opens the profile in a stacked sheet; the sheet behind comes back to the front on click', async ({ page }) => {
  const model = await people(page); await openPeople(page);
  await page.getByRole('dialog', { name: 'People in this project' }).getByRole('tab', { name: 'Choose from Library' }).click();
  await page.getByRole('dialog', { name: 'People in this project' }).getByRole('button', { name: `Open profile: ${NAMES[1]}` }).click();
  const profile = page.getByRole('dialog', { name: 'Profile' }); await expect(profile).toBeVisible();
  const behind = page.locator('.se-sheet.is-behind'); await expect(behind).toHaveCount(1);
  // The sheet behind is wider than the one in front, so its edge shows.
  const [front, back] = await Promise.all([profile.boundingBox(), behind.boundingBox()]);
  expect(back!.width).toBeGreaterThan(front!.width); expect(back!.x).toBeLessThan(front!.x);
  // A person clicks the visible edge of the sheet behind.
  await page.getByRole('button', { name: 'Show People in this project' }).click({ position: { x: 18, y: 320 } });
  await expect(page.locator('.se-sheet.is-behind')).toHaveCount(1);
  await expect(page.getByRole('dialog', { name: 'People in this project' }).getByRole('tab', { name: 'Choose from Library' })).toHaveAttribute('aria-selected', 'true');
  // Escape closes the sheet in front only.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'People in this project' })).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: 'Profile' })).toBeVisible();
  expect(model.errors).toEqual([]);
});

test('Add manually saves the basics and profile choices, then adds the person to the project', async ({ page }) => {
  const model = await people(page); const sheet = await openPeople(page);
  await sheet.getByRole('button', { name: 'Add manually' }).click();
  const manual = page.getByRole('dialog', { name: 'Add manually' }); await expect(manual).toBeVisible();
  await manual.getByLabel('Name', { exact: true }).fill('Synthetic Manual Person');
  await manual.getByLabel('Gender (as stated)').selectOption('Female');
  await manual.getByLabel('Age (years)').fill('27');
  await manual.getByLabel('Hair length', { exact: true }).selectOption({ index: 1 });
  await manual.getByRole('button', { name: 'Save and add to project' }).click();
  await expect(manual).toHaveCount(0);
  expect(model.writes.find(write => write.method === 'POST' && write.path === '/api/v1/candidates')?.body).toMatchObject({ facts: { name: 'Synthetic Manual Person', stated_gender: 'Female', age_or_range: '27 years' } });
  const patch = model.writes.find(write => write.method === 'PATCH' && write.path.endsWith(`${NEW_CANDIDATE}/profile`));
  expect(patch?.body).toMatchObject({ row_version: 1 });
  expect((patch?.body.changes as { key: string }[]).map(change => change.key).sort()).toEqual(['age_years', 'hair_length']);
  expect(model.writes.find(write => write.path === `/api/v1/workspaces/${W}/candidates`)?.body).toMatchObject({ candidate_id: NEW_CANDIDATE });
  await expect(sheet.getByRole('tab', { name: /In this project/ })).toContainText('4');
  expect(model.errors).toEqual([]);
});

// Owner 2026-12-03: every upload lives behind one Uploads icon. It shows how many are running, celebrates when one
// finishes, and opens a popup with the whole queue; the project list itself no longer shows upload rows.
test('uploads live behind one animated icon with a popup; a finished job flips the icon to done', async ({ page }) => {
  await people(page);
  const JOB = id(70); let polls = 0; const stamp = '2026-12-03T00:00:00Z';
  const row = (n: number, state: string, job: Record<string, unknown> | null) => ({ upload_id: id(60 + n), workspace_id: W, asset_id: id(50 + n), filename: `IMG_28${50 + n}.MP4`, size_bytes: 1000, mime_type: 'video/mp4',
    target_candidate_id: null, created_at: stamp, upload_status: 'completed', state, job, candidate_id: null, workspace_candidate_id: null, candidate_outcome: null, membership_outcome: null });
  await page.route('**/api/session', route => route.fulfill({ json: { request_id: 'synthetic-uploads', data: { mode: 'supabase', actor: { id: 'synthetic-c11-producer', name: 'Synthetic Producer',
    capabilities: ['projects.read', 'workspaces.read', 'workspaces.write', 'cast.read', 'cast.write'], upload_purposes: ['candidate_video'], upload_maximum_bytes: 100 * 1024 * 1024 }, storage_origin: 'http://127.0.0.1', actors: [] } } }));
  await page.route(`**/api/v1/workspaces/${W}/candidate-uploads**`, route => route.fulfill({ json: { request_id: 'synthetic-uploads', page: { next_cursor: null }, data: [
    row(0, 'ready', null), row(1, 'ready', null),
    row(2, 'processing', { id: JOB, status: 'running', stage: 'scan', error_code: null, retryable: false, row_version: 1, updated_at: stamp })] } }));
  await page.route(`**/api/v1/jobs/${JOB}`, route => { polls += 1; route.fulfill({ json: { request_id: 'synthetic-uploads', data: { id: JOB, status: polls > 1 ? 'succeeded' : 'running', stage: 'scan', row_version: 2, updated_at: stamp, error: null } } }); });
  const sheet = await openPeople(page);
  const icon = sheet.getByRole('button', { name: /^Uploads: 1 in progress, 2 ready/ });
  await expect(icon).toBeVisible();
  await expect(sheet.locator('.upload-tray')).toHaveAttribute('data-mood', 'running'); // the first read is the baseline, not news
  await expect(sheet.getByText('Your uploads in this project')).toBeHidden(); // closed popup: nothing in the list
  await icon.click();
  const popup = page.getByRole('dialog', { name: '1 file on the way' });
  await expect(popup).toBeVisible();
  for (const name of ['IMG_2850.MP4', 'IMG_2851.MP4', 'IMG_2852.MP4']) await expect(popup.getByText(name)).toBeVisible();
  await expect(popup.getByText('Processing continues on the server if you leave this page.')).toBeVisible();
  await popup.screenshot({ path: 'test-results/upload-tray-running.png' });
  // The job finishes on the next poll: the icon celebrates and the counts move.
  await expect(sheet.locator('.upload-tray[data-mood="done"]')).toBeVisible({ timeout: 10000 });
  await expect(page.getByRole('dialog', { name: 'All caught up' })).toBeVisible();
  await expect(sheet.getByRole('button', { name: /^Uploads: 3 ready/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'All caught up' })).toBeHidden();
  await expect(sheet.getByRole('button', { name: /^Uploads: 3 ready/ })).toBeFocused();
});
