import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

// Synthetic browser acceptance for the presentation-first workspace (P2): the live draft stage. Every record is invented.
test.use({ actionTimeout: 10000 });
const id = (n: number) => `99200000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const P = id(1), W = id(2), R1 = id(3), R2 = id(4), S1 = id(5), S2 = id(6), PL1 = id(7), PL2 = id(8), C1 = id(9), C2 = id(10), M1 = id(11), F1 = id(12), F2 = id(13), V1 = id(14), A1 = id(15), A2 = id(16), SER11 = id(17), SER12 = id(18);
const stamp = '2026-11-05T00:00:00Z';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const requirements = (age: string | null) => ({ age_range: age, gender_requirement: null, appearance_performance: null, languages: [], accents: [], skills: [], scene_references: [], shoot_dates: [], location: null, availability_requirements: null, other_instructions: null });
const facts = (name: string, casting: string) => ({ name, casting_id: casting, age_or_range: '41', stated_gender: null, height_measurements: '182 cm', languages: ['Arabic'], accents: [], skills_experience: 'Commercials', city: 'Cairo', previous_projects_roles: null, classification: null });

interface Options { failRoles?: number; failProfile?: number; strict?: boolean; olderSeries?: boolean; olderDefault?: string; agency?: boolean; framed?: boolean; projectEditable?: boolean; failProject?: number }
const LOGO = id(40), AGENCY = id(41);
async function workspace(page: Page, options: Options = {}) {
  let revision = 3; let rowVersion = 4; let failRoles = options.failRoles ?? 0; let failProfile = options.failProfile ?? 0; let failProject = options.failProject ?? 0;
  let projectName = 'Synthetic Spring Campaign'; let projectRow = 1; let roleName = 'Father';
  // A project save is held until the test releases it, so "before saving" is observable on the stage.
  const projectWrites: Record<string, unknown>[] = []; let release: () => void = () => undefined; const held = new Promise<void>(resolve => { release = resolve; });
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message)); const reads = { roles: 0 };
  const assignments = [
    { id: A1, workspace_id: W, slot_id: S1, workspace_candidate_id: PL1, position: 'main', shortlist_included: true, presentation_notes: 'Saved note', internal_notes: null, slide_wording: {}, sort_order: 0, row_version: 1, archived: false },
    { id: A2, workspace_id: W, slot_id: S1, workspace_candidate_id: PL2, position: 'option', shortlist_included: false, presentation_notes: null, internal_notes: null, slide_wording: {}, sort_order: 1, row_version: 1, archived: false }];
  const writes: { path: string; body: Record<string, unknown> }[] = []; const framingCalls: string[] = [];
  const series = (sid: string, title: string, version: string) => ({ id: sid, workspace_id: W, title, output_type: 'selection', audience_preset_id: id(30), audience_snapshot: { id: id(30), key: 'client', label: 'Client', scope: 'external', archived: false, settings: {}, row_version: 1 },
    template_key: 'everyone-casting', template_version: version, template_content_sha256: 'x', font_key: 'x', latest_ready_version_id: null, latest_ready_version_no: null, archived: false, row_version: 1 });
  const current = () => ({ id: W, project_id: P, module: 'casting', title: 'Synthetic Spring Campaign', active_output: 'selection', row_version: rowVersion, draft_revision: revision, has_unpublished_changes: true, logo_asset_id: null, logo_placement: 'cover', created_at: stamp, updated_at: stamp,
    ...(options.agency ? { logo_asset_id: LOGO, agency_logo_asset_id: AGENCY } : {}) });
  await page.route('**/api/**', async route => {
    const request = route.request(); const path = new URL(request.url()).pathname; const method = request.method();
    const ok = (data: unknown) => route.fulfill({ json: { request_id: 'synthetic-stage', data } });
    const list = (data: unknown[]) => route.fulfill({ json: { request_id: 'synthetic-stage', data, page: { next_cursor: null } } });
    const fail = (status: number) => route.fulfill({ status, json: { request_id: 'synthetic-stage', error: { code: status === 404 ? 'NOT_FOUND' : 'DEPENDENCY_UNAVAILABLE', message: 'Synthetic failure.', details: {}, retryable: status >= 500 } } });
    if (path === '/api/session') return ok({ mode: 'supabase', actor: { id: 'synthetic-stage-producer', name: 'Synthetic Producer', capabilities: ['projects.read', 'workspaces.read', 'workspaces.write', 'cast.read'], upload_purposes: [] }, actors: [] });
    const project = () => ({ id: P, name: projectName, client_id: null, client_name: 'Synthetic Client', client_logo_asset_id: null, row_version: projectRow, client_row_version: 1, casting_workspace_id: W, can_edit: options.projectEditable ?? false, presentation_type: 'casting' });
    if (method === 'GET' && path === `/api/v1/projects/${P}`) return ok(project());
    if (method === 'PATCH' && path === `/api/v1/projects/${P}`) {
      const body = request.postDataJSON() as Record<string, unknown>; projectWrites.push(body);
      if (failProject > 0) { failProject--; return fail(503); }
      await held; if (typeof body.name === 'string') projectName = body.name; projectRow++; revision++; rowVersion++;
      return ok(project());
    }
    if (method === 'GET' && path === `/api/v1/workspaces/${W}`) return ok(current());
    if (method === 'GET' && path === `/api/v1/workspaces/${W}/summary`) return fail(404);
    if (method === 'GET' && path === `/api/v1/workspaces/${W}/roles`) { reads.roles++; if (failRoles > 0) { failRoles--; return fail(503); }
      return list([{ id: R1, workspace_id: W, name: roleName, headcount: 1, category: 'Lead', requirements: requirements('38-45'), clarifications: [], sort_order: 0, row_version: 1, archived: false },
        { id: R2, workspace_id: W, name: 'Kids', headcount: 1, category: null, requirements: requirements('8-11'), clarifications: [], sort_order: 1, row_version: 1, archived: false }]); }
    if (method === 'GET' && path === `/api/v1/roles/${R1}/slots`) return list([{ id: S1, role_id: R1, label: 'Father', sort_order: 0, row_version: 1, archived: false }]);
    if (method === 'GET' && path === `/api/v1/roles/${R2}/slots`) return list([{ id: S2, role_id: R2, label: 'Kid 1', sort_order: 0, row_version: 1, archived: false }]);
    if (method === 'GET' && path === `/api/v1/workspaces/${W}/candidates`) return list([
      { id: PL1, workspace_id: W, candidate_id: C1, selected_candidate_media_id: M1, selected_frame_asset_ids: [F1, F2], availability: 'Available 12–14 Dec', fresh_material_required: false, media_confirmed: true, internal_notes: null, row_version: 1,
        ...(options.framed ? { portrait_asset_id: F1, portrait_source: 'frame', portrait_crop: null, media_selection_state: 'pinned' } : {}) },
      { id: PL2, workspace_id: W, candidate_id: C2, selected_candidate_media_id: null, selected_frame_asset_ids: [], availability: null, fresh_material_required: false, media_confirmed: false, internal_notes: null, row_version: 1 }]);
    if (method === 'GET' && path === `/api/v1/workspaces/${W}/assignments`) return list(assignments);
    // Every 1.4.3 workspace asks for portrait framing. Only the framed fixture has a detected face (Actor One's pinned
    // frame); otherwise the server reports nothing to frame.
    if (method === 'POST' && path === `/api/v1/workspaces/${W}/portrait-framing`) { framingCalls.push(path);
      return ok(options.framed ? { enabled: true, detector_version: 'portrait-subject.v1', portraits: 1, framed: 1, no_face: 0, pending: 0, queued_jobs: 0,
        subjects: [{ asset_id: F1, status: 'found', width: 1080, height: 1350, face: [430, 180, 140, 112], eyes: [[470, 225], [530, 225]] }] }
        : { enabled: true, detector_version: 'portrait-subject.v1', portraits: 0, framed: 0, no_face: 0, pending: 0, queued_jobs: 0, subjects: [] }); }
    // 1.4.3 is the only layout offered: a 1.4.3 series plus an earlier 1.1.0 one by default; `olderSeries` has only
    // earlier editorial series (1.4.2, 1.3.0, 1.1.0) and `olderDefault` has no series and an earlier Studio default.
    if (method === 'GET' && path === '/api/v1/presentation-series') return list(options.framed ? [series(id(21), 'Framed selection', '1.4.3')] : options.agency ? [series(id(20), 'Agency selection', '1.4.3')]
      : options.olderSeries ? [series(id(19), 'Agency selection', '1.4.2'), series(SER12, 'Editorial selection', '1.3.0'), series(SER11, 'Client selection', '1.1.0')] : options.olderDefault ? []
      : [series(SER12, 'Editorial selection', '1.4.3'), series(SER11, 'Client selection', '1.1.0')]);
    if (method === 'GET' && path === '/api/v1/settings') return ok({ template_version: options.olderSeries ? '1.4.2' : options.olderDefault ?? '1.4.3', default_timezone: 'Africa/Cairo', row_version: 1 });
    if (method === 'GET' && path === `/api/v1/candidates/${C1}/media`) return list([{ id: M1, candidate_id: C1, source_asset_id: V1, preview_asset_id: null, transcript_asset_id: null, original_transcript: null, languages: ['ar'],
      available_frames: [F1, F2].map((asset_id, n) => ({ asset_id, source_asset_id: V1, timestamp_ms: 1000 * (n + 1), width: 1080, height: 1350, quality_flags: [] })), selected_frame_asset_ids: [F1, F2], processing_issues: [], row_version: 1 }]);
    if (method === 'GET' && path.startsWith('/api/v1/candidates/') && path.endsWith('/media')) return list([]);
    if (method === 'GET' && path.startsWith('/api/v1/candidates/')) {
      const cid = path.split('/').at(-1)!;
      if (cid === C2 && failProfile > 0) { failProfile--; return fail(503); }
      const name = cid === C1 ? 'Synthetic Actor One' : 'Synthetic Actor Two';
      return ok({ id: cid, facts: facts(name, cid === C1 ? 'EPS-1' : 'EPS-2'), review_status: 'reviewed', reviewed_at: stamp, reviewed_by: null, search_match: null, possible_duplicate: false, merged_into_candidate_id: null, archived: false, row_version: 1, created_at: stamp, updated_at: stamp });
    }
    if (method === 'GET' && /^\/api\/v1\/media\/[^/]+\/content$/u.test(path)) return route.fulfill({ status: 200, contentType: 'image/png', body: png });
    if (method === 'PATCH' && path.startsWith('/api/v1/assignments/')) {
      const body = request.postDataJSON(); const row = assignments.find(item => path.endsWith(item.id))!;
      // The server's optimistic check: a write based on an older row version is refused, never merged.
      if (options.strict && body.row_version !== row.row_version) return route.fulfill({ status: 409, json: { request_id: 'synthetic-stage', error: { code: 'STALE_REVISION', message: 'This record changed since you opened it.', details: {}, retryable: false } } });
      writes.push({ path, body }); Object.assign(row, body, { row_version: row.row_version + 1 }); revision++; rowVersion++;
      return ok(row);
    }
    return fail(404);
  });
  const remote = (index: number, notes: string) => { assignments[index].presentation_notes = notes; assignments[index].row_version++; revision++; rowVersion++; };
  return { errors, writes, framingCalls, projectWrites, assignments, reads, release: () => release(), project: () => projectName,
    bump: (notes: string) => remote(0, notes), bumpRole: (name: string) => { roleName = name; revision++; rowVersion++; } };
}
const base = `/projects/${P}/casting/${W}`;
const stage = (page: Page) => page.getByRole('region', { name: 'Slide preview' });
const slide = (page: Page) => page.locator('.stage-frame .stage-slide');
const strip = (page: Page) => page.getByRole('navigation', { name: 'Slides' });
// Template 1.4.3 (the only layout offered): cover, Father's Main | Backup page (Actor One), Actor Two's option page,
// the Kids role's Pending page, THANK YOU!. Pages print only the role subtitle, each person's name, age and height,
// and role/slot notes — never assignment presentation notes or other facts (they stay in the app).
const ACTOR_ONE = 'Slide 2 of 5: Synthetic Actor One', ACTOR_TWO = 'Slide 3 of 5: Synthetic Actor Two', KIDS = 'Slide 4 of 5: Kid 1 · Pending';
const coverTitle = (page: Page) => slide(page).locator('.ef-slide[data-layout="cover_floward"] [data-fit-field="project_name"]');
const subtitle = (page: Page) => slide(page).locator('[data-fit-field="presentation.subtitle"]');

test('typing the project name updates the live cover before saving; the saved value stays after the refresh', async ({ page }) => {
  const model = await workspace(page, { projectEditable: true }); await page.goto(`${base}/project`);
  await expect(strip(page).getByRole('button')).toHaveCount(5);
  await expect(stage(page).getByText('Live preview · updates as you edit')).toBeVisible();
  await expect(slide(page)).toHaveAttribute('aria-label', 'Slide 1 of 5: Cover');
  await expect(coverTitle(page)).toHaveText('Synthetic Spring Campaign | Cast Selection.');
  await page.getByLabel('Project name').fill('Synthetic Autumn Campaign');
  await expect(coverTitle(page)).toHaveText('Synthetic Autumn Campaign | Cast Selection.');
  await expect(stage(page).getByText('Live preview · includes unsaved edits')).toBeVisible();
  // The autosave is sent but held by the server: nothing is saved yet while the cover already shows the typed name.
  await expect.poll(() => model.projectWrites.length).toBe(1);
  expect(model.projectWrites[0]).toMatchObject({ name: 'Synthetic Autumn Campaign', row_version: 1 }); expect(model.project()).toBe('Synthetic Spring Campaign');
  await expect(coverTitle(page)).toHaveText('Synthetic Autumn Campaign | Cast Selection.');
  model.release();
  await expect(page.getByText('Saved to the shared project')).toBeVisible();
  await expect(stage(page).getByText('Live preview · updates as you edit')).toBeVisible();
  await expect(coverTitle(page)).toHaveText('Synthetic Autumn Campaign | Cast Selection.');
  await page.reload();
  await expect(coverTitle(page)).toHaveText('Synthetic Autumn Campaign | Cast Selection.');
  expect(model.projectWrites).toHaveLength(1); expect(model.errors).toEqual([]);
});

test('discarding an unsaved edit restores the saved slide immediately', async ({ page }) => {
  // The project save fails, so the typed name stays an unsaved edit until it is discarded.
  const model = await workspace(page, { projectEditable: true, failProject: 1 }); await page.goto(`${base}/project`);
  await page.getByLabel('Project name').fill('Not kept');
  await expect(coverTitle(page)).toHaveText('Not kept | Cast Selection.');
  await expect(page.getByRole('button', { name: 'Reload saved details' })).toBeVisible();
  await expect(coverTitle(page)).toHaveText('Not kept | Cast Selection.');
  await page.getByRole('button', { name: 'Reload saved details' }).click();
  await page.getByRole('button', { name: 'Discard edits and reload' }).click();
  await expect(page.getByLabel('Project name')).toHaveValue('Synthetic Spring Campaign');
  await expect(coverTitle(page)).toHaveText('Synthetic Spring Campaign | Cast Selection.');
  await expect(stage(page).getByText('Live preview · updates as you edit')).toBeVisible();
  expect(model.project()).toBe('Synthetic Spring Campaign'); expect(model.projectWrites).toHaveLength(1); expect(model.errors).toEqual([]);
});

test('a change made elsewhere (another user or Claude) appears once the draft revision moves', async ({ page }) => {
  const model = await workspace(page); await page.goto(`${base}/organize`);
  await page.locator(`[data-draft-focus="assignment:${A1}"]`).getByRole('heading', { name: 'Synthetic Actor One' }).click();
  await expect(slide(page)).toHaveAttribute('aria-label', ACTOR_ONE);
  await expect(subtitle(page)).toHaveText('Father.');
  model.bumpRole('Lead father');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(subtitle(page)).toHaveText('Lead father.');
  expect(model.errors).toEqual([]);
});

test('a failed preview read reports the problem and recovers on retry; an unreadable profile pauses instead of inventing facts', async ({ page }) => {
  const model = await workspace(page, { failRoles: 1 }); await page.goto(`${base}/project`);
  await expect(stage(page).getByRole('alert')).toContainText('The live preview could not be opened.');
  await stage(page).getByRole('button', { name: 'Try again' }).click();
  await expect(strip(page).getByRole('button')).toHaveCount(5);
  expect(model.errors).toEqual([]);

  const paused = await workspace(page, { failProfile: 1 }); await page.goto(`${base}/project`);
  await expect(stage(page).getByRole('alert')).toContainText('Preview paused. A profile on this draft could not be read.');
  await stage(page).getByRole('button', { name: 'Try again' }).click();
  await expect(strip(page).getByRole('button')).toHaveCount(5);
  await expect(strip(page).getByRole('button', { name: ACTOR_TWO })).toBeVisible();
  expect(paused.errors).toEqual([]);
});

test('stage and panel select each other: a thumbnail marks its row, a row brings its slide', async ({ page }) => {
  const model = await workspace(page); await page.goto(`${base}/organize`);
  await strip(page).getByRole('button', { name: ACTOR_ONE }).click();
  await expect(page.locator(`[data-draft-focus="assignment:${A1}"]`)).toHaveAttribute('data-draft-selected', '');
  await expect(strip(page).getByRole('button', { name: ACTOR_ONE })).toHaveAttribute('aria-current', 'true');
  await page.locator(`[data-draft-focus="slot:${S2}"]`).getByRole('heading', { name: 'Kid 1' }).click();
  await expect(slide(page)).toHaveAttribute('aria-label', KIDS);
  // Keyboard: the stage moves with the arrow keys.
  await page.getByRole('region', { name: /Use the arrow keys to change slides/ }).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(slide(page)).toHaveAttribute('aria-label', ACTOR_TWO);
  await page.keyboard.press('Home');
  await expect(slide(page)).toHaveAttribute('aria-label', 'Slide 1 of 5: Cover');
  expect(model.errors).toEqual([]);
});

test('only a 1.4.3 series is a preview choice; an earlier-template series is not offered', async ({ page }) => {
  const model = await workspace(page); await page.goto(`${base}/organize`);
  await expect(page.getByLabel('Preview as')).toHaveValue(SER12);
  await expect(page.getByLabel('Preview as').locator('option')).toHaveText(['Editorial selection · Client', 'No saved series · Everyone Film Editorial 1.4.3']);
  await expect(slide(page).locator('.ef-slide')).toHaveCount(1);
  await expect(stage(page).getByText(/Draft preview in Everyone Film Editorial 1\.4\.3/)).toBeVisible();
  await expect(stage(page).getByText(/The Studio default is still/u)).toHaveCount(0);
  await page.getByRole('button', { name: 'All pages' }).click();
  await expect(page.getByRole('list', { name: 'All pages in print order' }).getByRole('button')).toHaveCount(5);
  expect(model.errors).toEqual([]);
});

test('with only earlier-template series (1.4.2, 1.3.0, 1.1.0) none is offered; the stage draws 1.4.3 and reports the earlier Studio default', async ({ page }) => {
  const model = await workspace(page, { olderSeries: true }); await page.goto(`${base}/organize`);
  await expect(strip(page).getByRole('button')).toHaveCount(5);
  await expect(page.getByLabel('Preview as').locator('option')).toHaveText(['No saved series · Everyone Film Editorial 1.4.3']);
  await expect(stage(page).getByText(/Draft preview in Everyone Film Editorial 1\.4\.3/)).toBeVisible();
  // 1.4.3 pages, not the 1.3.0 slot page that put a slot's people together.
  await expect(page.locator('.stage-frame .ef-slide[data-layout="cover_floward"]')).toHaveCount(1);
  await strip(page).getByRole('button', { name: ACTOR_ONE }).click();
  await expect(page.locator('.stage-frame .ef-slide[data-layout="cast_main_backup"]')).toHaveCount(1);
  await expect(page.locator('.stage-frame .ef-slide').getByText('Synthetic Actor Two', { exact: true })).toHaveCount(0);
  await expect(stage(page).getByText(/^The Studio default is still Everyone Film Editorial 1\.4\.2\. Generating with Everyone Film Editorial 1\.4\.3 starts once a Studio manager selects it in Settings\./u)).toBeVisible();
  expect(model.errors).toEqual([]);
});

test('with an earlier Studio default and no series the stage draws 1.4.3 and says generation waits for Settings', async ({ page }) => {
  for (const [version, name] of [['1.1.0', 'Everyone Casting 1\\.1\\.0 \\(earlier template\\)'], ['1.4.2', 'Everyone Film Editorial 1\\.4\\.2']]) {
    const model = await workspace(page, { olderDefault: version }); await page.goto(`${base}/organize`);
    await expect(strip(page).getByRole('button')).toHaveCount(5);
    await expect(page.locator('.stage-frame .ef-slide[data-layout="cover_floward"]')).toHaveCount(1);
    await expect(page.getByLabel('Preview as').locator('option')).toHaveText(['No saved series · Everyone Film Editorial 1.4.3']);
    await expect(stage(page).getByText(/Draft preview in Everyone Film Editorial 1\.4\.3/)).toBeVisible();
    await expect(stage(page).getByText(new RegExp(`^The Studio default is still ${name}\\. Generating with Everyone Film Editorial 1\\.4\\.3 starts once a Studio manager selects it in Settings\\.`, 'u'))).toBeVisible();
    expect(model.errors).toEqual([]);
  }
  // A 1.4.3 Studio default with no series is current: nothing waits for Settings.
  const current = await workspace(page, { olderDefault: '1.4.3' }); await page.goto(`${base}/organize`);
  await expect(page.getByLabel('Preview as').locator('option')).toHaveText(['No saved series · Everyone Film Editorial 1.4.3']);
  await expect(stage(page).getByText(/Draft preview in Everyone Film Editorial 1\.4\.3/)).toBeVisible();
  await expect(stage(page).getByText(/The Studio default is still/u)).toHaveCount(0);
  expect(current.errors).toEqual([]);
});

test('the workspace editor passes axe and fits a phone without sideways scrolling', async ({ page }) => {
  const model = await workspace(page); await page.goto(`${base}/organize`);
  await expect(strip(page).getByRole('button')).toHaveCount(5);
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(results.violations.map(item => `${item.id}: ${item.nodes.map(node => node.target.join(' ')).join(', ')}`)).toEqual([]);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(stage(page)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(model.errors).toEqual([]);
});

// P2 follow-up: unsaved edits and remote updates. A refresh brought by someone else's change never silently replaces
// what is being typed; saving it is then checked against the server's row version. 1.4.3 does not print assignment
// presentation notes, so the slide shows the same pages with or without the unsaved note.
async function openNotes(page: Page, text: string) {
  await page.getByRole('button', { name: /^Assignment actions for Synthetic Actor One/ }).click();
  await page.getByRole('menuitem', { name: 'Edit assignment notes' }).click();
  await page.getByLabel('Presentation notes').fill(text);
  await expect(stage(page).getByText('Live preview · includes unsaved edits')).toBeVisible();
}
async function remoteRefresh(page: Page, model: Awaited<ReturnType<typeof workspace>>) {
  const before = model.reads.roles;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect.poll(() => model.reads.roles).toBeGreaterThan(before);
  await expect(stage(page).getByText('Updating from saved changes…')).toHaveCount(0);
}

test('a remote change to the record being edited never overwrites the unsaved text; saving it meets the stale-version check', async ({ page }) => {
  const model = await workspace(page, { strict: true }); await page.goto(`${base}/organize`);
  await openNotes(page, 'My unsaved note');
  model.bump('Changed by Claude');
  await remoteRefresh(page, model);
  // The field keeps what was typed, and the stage says it includes unsaved edits; neither note is printed on 1.4.3.
  await expect(page.getByLabel('Presentation notes')).toHaveValue('My unsaved note');
  await expect(stage(page).getByText('Live preview · includes unsaved edits')).toBeVisible();
  // The notes drawer covers the strip; the stage already shows the edited person's page (panel → stage).
  await expect(slide(page)).toHaveAttribute('aria-label', ACTOR_ONE);
  for (const text of ['My unsaved note', 'Changed by Claude']) await expect(slide(page).getByText(text)).toHaveCount(0);
  // Saving is based on the version that was opened, so the server refuses it instead of overwriting Claude's change.
  await page.getByRole('button', { name: 'Save assignment notes' }).click();
  await expect(page.getByText(/This record changed since you opened it\./u).first()).toBeVisible();
  expect(model.writes).toEqual([]); expect(model.assignments[0].presentation_notes).toBe('Changed by Claude');
  await expect(page.getByLabel('Presentation notes')).toHaveValue('My unsaved note');
  await page.getByRole('button', { name: 'Discard note edits' }).click();
  await expect(stage(page).getByText('Live preview · updates as you edit')).toBeVisible();
  expect(model.errors).toEqual([]);
});

test('a remote change to another record appears on its slide while an unsaved edit elsewhere is kept', async ({ page }) => {
  const model = await workspace(page); await page.goto(`${base}/organize`);
  await openNotes(page, 'Still typing');
  model.bumpRole('Lead father');
  await remoteRefresh(page, model);
  await expect(page.getByLabel('Presentation notes')).toHaveValue('Still typing');
  await expect(stage(page).getByText('Live preview · includes unsaved edits')).toBeVisible();
  // The colleague's role rename appears on Father's page (the stage already shows it); the unsaved note is kept in the panel.
  await expect(slide(page)).toHaveAttribute('aria-label', ACTOR_ONE);
  await expect(subtitle(page)).toHaveText('Lead father.');
  await expect(strip(page).getByRole('button', { name: ACTOR_TWO })).toBeVisible();
  await expect(page.getByLabel('Presentation notes')).toHaveValue('Still typing');
  expect(model.writes).toEqual([]); expect(model.errors).toEqual([]);
});

test('the config panel can be resized by keyboard and pointer; the stage and slides follow and the width is remembered', async ({ page }) => {
  // Tall enough that the slide is limited by the stage width (the workspace header has a step-bar row), so it follows the panel.
  const model = await workspace(page); await page.setViewportSize({ width: 1440, height: 1000 }); await page.goto(`${base}/organize`);
  const panel = page.getByRole('complementary', { name: 'Casting panel' });
  const handle = page.getByRole('separator', { name: 'Resize Casting panel' });
  const width = async (locator: ReturnType<Page['locator']>) => Math.round((await locator.boundingBox())!.width);
  await expect(strip(page).getByRole('button')).toHaveCount(5);
  const start = await width(panel); const slideStart = await width(slide(page));
  expect(start).toBe(400);
  await handle.focus(); for (let n = 0; n < 5; n++) await page.keyboard.press('ArrowRight');
  await expect.poll(() => width(panel)).toBe(480);
  await expect(handle).toHaveAttribute('aria-valuenow', '480');
  await expect.poll(() => width(slide(page))).toBeLessThan(slideStart);
  await page.reload(); await expect(strip(page).getByRole('button')).toHaveCount(5);
  await expect.poll(() => width(panel)).toBe(480);
  // Pointer: drag the edge; the page never scrolls sideways and the stage keeps its minimum room.
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 200); await page.mouse.down(); await page.mouse.move(box.x + box.width / 2 - 160, box.y + 200, { steps: 6 }); await page.mouse.up();
  await expect.poll(() => width(panel)).toBe(320);
  await expect.poll(() => width(slide(page))).toBeGreaterThan(slideStart);
  await handle.focus(); await page.keyboard.press('End');
  await expect.poll(() => width(panel)).toBe(1440 - 64 - 480);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await handle.dblclick();
  await expect.poll(() => width(panel)).toBe(400);
  expect(model.errors).toEqual([]);
});

test('a 1.4.3 series draws the Floward portrait pages with only each person\'s name, age and height under the portrait', async ({ page }) => {
  const model = await workspace(page); await page.goto(`${base}/organize`);
  await expect(page.getByLabel('Preview as')).toHaveValue(SER12);
  await expect(stage(page).getByText(/Draft preview in Everyone Film Editorial 1\.4\.3/)).toBeVisible();
  // Father: a Main | Backup page (Actor One, Backup silhouette without a caption), then Actor Two's option page.
  await strip(page).getByRole('button', { name: ACTOR_ONE }).click();
  const shown = page.locator('.stage-frame .ef-slide[data-layout="cast_main_backup"]');
  await expect(shown).toHaveCount(1);
  await expect(shown.locator('[data-fit-field="presentation.caption_name"]')).toHaveText(['Synthetic Actor One']);
  await expect(shown.locator('[data-fit-field="presentation.caption_details"]')).toHaveText(['41 | 182 cm']);
  for (const absent of ['Cairo', 'Commercials', 'Arabic', 'Not provided', 'Saved note']) await expect(shown.getByText(absent)).toHaveCount(0);
  await strip(page).getByRole('button', { name: ACTOR_TWO }).click();
  const option = page.locator('.stage-frame .ef-slide[data-layout="cast_single"]');
  await expect(option.locator('[data-fit-field="presentation.caption_name"]')).toHaveText(['Synthetic Actor Two']);
  await expect(option.locator('[data-fit-field="presentation.caption_details"]')).toHaveText(['41 | 182 cm']);
  expect(model.errors).toEqual([]);
});

test('a 1.4.3 series draws the client logo lower right and the agency logo lower left on the live cover', async ({ page }, testInfo) => {
  const model = await workspace(page, { agency: true }); await page.goto(`${base}/organize`);
  await expect(page.getByLabel('Preview as')).toHaveValue(id(20));
  await expect(stage(page).getByText(/Draft preview in Everyone Film Editorial 1\.4\.3/)).toBeVisible();
  const cover = page.locator('.stage-frame .ef-slide[data-layout="cover_floward"]');
  await expect(cover).toHaveCount(1);
  const agency = cover.getByAltText('Agency logo'); const client = cover.getByAltText('Client logo');
  await expect(agency).toBeVisible(); await expect(client).toBeVisible();
  const [a, c] = [await agency.boundingBox(), await client.boundingBox()];
  expect(a!.x + a!.width).toBeLessThan(c!.x);
  expect(Math.abs(a!.y - c!.y)).toBeLessThan(2);
  await cover.screenshot({ path: testInfo.outputPath('agency-cover.png') });
  await page.goto(`${base}/project`); const branding = page.getByRole('region', { name: 'Client & agency branding' });
  await expect(branding).toBeVisible(); await expect(branding.getByAltText('Selected agency logo')).toBeVisible();
  await expect(branding.getByRole('button', { name: 'Replace agency logo' })).toBeVisible(); await expect(branding.getByRole('button', { name: 'Remove agency logo' })).toBeVisible();
  await branding.scrollIntoViewIfNeeded(); await branding.screenshot({ path: testInfo.outputPath('agency-branding.png') });
  expect(model.errors).toEqual([]);
});

test('a 1.4.3 series frames the pinned portrait to the house face size on the live stage; a workspace without 1.4.3 never asks for framing', async ({ page }) => {
  const model = await workspace(page, { framed: true }); await page.goto(`${base}/organize`);
  await expect(page.getByLabel('Preview as')).toHaveValue(id(21));
  await expect(stage(page).getByText(/Draft preview in Everyone Film Editorial 1\.4\.3/)).toBeVisible();
  await strip(page).getByRole('button', { name: ACTOR_ONE }).click();
  // The zoomed crop is drawn as the exact source rectangle (absolute img larger than its slot), not object-fit.
  const portrait = page.locator('.stage-frame .ef-slide[data-layout="cast_main_backup"] .ef-role-frame img').first();
  await expect(portrait).toHaveAttribute('style', /position:absolute/u);
  const scale = await portrait.evaluate(img => img.getBoundingClientRect().height / img.parentElement!.getBoundingClientRect().height);
  expect(scale).toBeGreaterThan(1.5);
  expect(model.framingCalls.length).toBeGreaterThan(0); expect(model.errors).toEqual([]);
  // Framing queues detection, so it is asked only where a 1.4.3 series (or a 1.4.3 Studio default without series) exists.
  const other = await workspace(page, { olderSeries: true }); await page.goto(`${base}/organize`);
  await expect(strip(page).getByRole('button')).toHaveCount(5);
  await expect(stage(page).getByText(/The Studio default is still Everyone Film Editorial 1\.4\.2/u)).toBeVisible();
  expect(other.framingCalls).toEqual([]);
});
