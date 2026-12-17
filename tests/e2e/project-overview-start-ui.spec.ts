import { expect, test, type Page } from '@playwright/test';

// Cycle 13 (owner 2026-12-06): the project overview (no side panel, title edited in place, the folder hero with the
// saved presentations as papers, module tiles, presentation cards, fixed members), the start steps at
// /projects/:id/start (manual, partial automated, Claude) and the Claude prompts panel. Synthetic HTTP/DOM fixture only:
// no Auth, provider, storage or database; the breakdown "reading" is a controlled job, not real AI.
const stamp = '2026-12-06T09:00:00.000Z';
const id = (n: number) => `c1300000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const P1 = id(1), P2 = id(2), W1 = id(11), W2 = id(12), S1 = id(21), S2 = id(22), V1 = id(31), SPEC = id(41), ROLE = id(51), JOB = id(61);
const STORAGE = 'https://synthetic.supabase.co'; const UPLOAD = id(71), ASSET = id(72);
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const requirements = { age_range: null, gender_requirement: null, appearance_performance: null, languages: [], accents: [], skills: [], scene_references: [], shoot_dates: [], location: null, availability_requirements: null, other_instructions: null };

async function fixture(page: Page, options: { jobEnds?: 'succeeded' | 'failed'; capabilities?: string[]; readRoles?: Record<string, unknown>[]; claude?: boolean } = {}) {
  // The signed-in user's Claude connection (c18, m81); left out = the Studio cannot check (404).
  let claude = options.claude;
  const projects: Record<string, Record<string, unknown>> = {
    [P1]: { id: P1, name: 'Synthetic Harbour Film', client_id: id(91), client_name: 'Synthetic Harbour Client', client_logo_asset_id: null, row_version: 3, client_row_version: 2, casting_workspace_id: W1, can_edit: true, presentation_type: 'casting' },
    [P2]: { id: P2, name: 'Synthetic Fresh Start', client_id: null, client_name: null, client_logo_asset_id: null, row_version: 1, client_row_version: null, casting_workspace_id: null, can_edit: true, presentation_type: 'casting' },
  };
  const workspaces: Record<string, Record<string, unknown>> = {
    [W1]: { id: W1, project_id: P1, module: 'casting', title: 'Casting', logo_asset_id: null, logo_placement: 'cover', active_output: 'shortlist', row_version: 4, draft_revision: 9, has_unpublished_changes: false, created_at: stamp, updated_at: stamp },
  };
  const series = [
    { id: S1, workspace_id: W1, output_type: 'shortlist', title: 'Cast Shortlist', audience_snapshot: { label: 'Synthetic Harbour Client', scope: 'external' }, latest_ready_version_id: V1, latest_ready_version_no: 2, archived: false, template_version: '1.4.5', cover_note: null, row_version: 1 },
    { id: S2, workspace_id: W1, output_type: 'selection', title: 'Cast Selection', audience_snapshot: { label: 'Internal', scope: 'internal' }, latest_ready_version_id: null, latest_ready_version_no: null, archived: false, template_version: '1.4.5', cover_note: null, row_version: 1 },
  ];
  let spec: Record<string, unknown> = { id: SPEC, workspace_id: W2, source_asset_id: null, source_text: null, normalized_instructions: null, clarifications: [], row_version: 1, processing_job_id: null };
  let roles: Record<string, unknown>[] = options.readRoles ?? [];
  if (options.readRoles) {
    // A breakdown already read: the project has its workspace and the roles wait to be checked.
    projects[P2].casting_workspace_id = W2;
    workspaces[W2] = { id: W2, project_id: P2, module: 'casting', title: 'Casting', logo_asset_id: null, logo_placement: 'cover', active_output: 'selection', row_version: 1, draft_revision: 1, has_unpublished_changes: false, created_at: stamp, updated_at: stamp };
    spec = { ...spec, source_asset_id: ASSET, normalized_instructions: 'Shoot in Cairo.' };
  }
  let job: Record<string, unknown> | null = null;
  const writes: { method: string; path: string; body: Record<string, unknown> }[] = []; const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  let reservation: Record<string, unknown> | null = null; let stored = false;
  const uploadSession = () => ({ id: UPLOAD, asset_id: ASSET, protocol: 'signed_put', status: 'open', maximum_bytes: 20 * 1024 * 1024, expires_at: '2030-01-01T00:00:00Z',
    upload_headers: { 'Content-Type': reservation!.mime_type, 'x-upsert': 'false' },
    upload_url: `${STORAGE}/storage/v1/object/upload/sign/eps-specs-assets/assets/${ASSET}/original.${String(reservation!.filename).split('.').at(-1)}?token=synthetic-capability` });
  await page.route(`${STORAGE}/**`, async route => {
    const headers = { 'Access-Control-Allow-Origin': new URL(page.url()).origin, 'Access-Control-Allow-Methods': 'PUT, OPTIONS', 'Access-Control-Allow-Headers': 'content-type,x-upsert' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    stored = true; return route.fulfill({ status: 200, body: '', headers });
  });
  const member = (n: number, name: string, email: string, self: boolean) => ({ principal_id: id(n), name, email, kind: 'internal', role: self ? 'manager' : 'editor', expires_at: null, status: 'active',
    source: self ? 'creator' : 'invitation', invited_by: null, last_active_at: stamp, row_version: 1, is_self: self, can_change_role: !self, can_change_expiry: !self, can_revoke: !self });
  await page.route('**/api/**', async route => {
    const request = route.request(); const url = new URL(request.url()); const path = url.pathname; const method = request.method();
    const ok = (data: unknown, status = 200) => route.fulfill({ status, json: { request_id: 'c13', data } });
    const list = (data: unknown[]) => route.fulfill({ json: { request_id: 'c13', data, page: { next_cursor: null } } });
    const body = method === 'GET' ? {} : (request.postDataJSON() ?? {}) as Record<string, unknown>;
    if (method !== 'GET') writes.push({ method, path, body });
    if (path === '/api/session') return ok({ mode: 'supabase', storage_origin: STORAGE, actor: { id: id(901), name: 'Synthetic Producer',
      capabilities: options.capabilities ?? ['projects.read', 'projects.write', 'workspaces.read', 'workspaces.write', 'presentations.generate'], upload_purposes: ['specs'] }, actors: [] });
    if (path === '/api/v1/uploads' && method === 'POST') { reservation = body; return ok(uploadSession(), 201); }
    if (path === `/api/v1/uploads/${UPLOAD}` && method === 'GET') return ok(uploadSession());
    if (path === `/api/v1/uploads/${UPLOAD}/complete` && method === 'POST') {
      if (!stored) return route.fulfill({ status: 409, json: { request_id: 'c13', error: { code: 'UPLOAD_INCOMPLETE', message: 'Incomplete.' } } });
      return ok({ status: 'ready', processing_job_id: null, asset: { id: ASSET, purpose: 'specs', filename: reservation!.filename, mime_type: reservation!.mime_type,
        size_bytes: reservation!.size_bytes, sha256: reservation!.sha256, status: 'ready', width: null, height: null, duration_ms: null, source_asset_id: null, source_timestamp_ms: null, created_at: stamp } });
    }
    if (path === '/api/v1/me/claude-connection' && claude !== undefined) return ok({ connected: claude, sessions: claude ? 1 : 0 });
    if (path === '/api/v1/me/onboarding') return ok({ is_new: false, welcome_completed_at: stamp, checklist_dismissed_at: stamp,
      tours: { workspace: stamp, cast: stamp, presentation: stamp, share: stamp, library: stamp }, dismissed_tips: [], row_version: 1, updated_at: stamp });
    if (path === '/api/v1/project-folders') return list(Object.values(projects).map(project => ({ ...project, folder: { color_key: project.id === P1 ? 'violet' : null, pinned: false, pinned_at: null,
      archived: false, archived_at: null, group_id: null, sort_key: null, row_version: 1 }, workspace_updated_at: null, presentations: [], presentation_count: 0, matched_presentation_ids: [] })));
    const projectRoute = /^\/api\/v1\/projects\/([^/]+)$/u.exec(path);
    if (projectRoute) {
      const project = projects[projectRoute[1]]; if (!project) return route.fulfill({ status: 404, json: { error: { code: 'RESOURCE_NOT_FOUND', message: 'Not found.' } } });
      if (method === 'PATCH') {
        if (body.row_version !== project.row_version) return route.fulfill({ status: 409, json: { request_id: 'c13', error: { code: 'STALE_RESOURCE_VERSION', message: 'Stale.' } } });
        if (typeof body.name === 'string') project.name = body.name;
        if (typeof body.client_name === 'string') { project.client_name = body.client_name; project.client_row_version = Number(project.client_row_version) + 1; }
        project.row_version = Number(project.row_version) + 1;
      }
      return ok(project);
    }
    if (/^\/api\/v1\/projects\/[^/]+\/members$/u.test(path)) return ok({ project_id: path.split('/')[4], can_manage: true, invitations: [],
      members: [member(901, 'Synthetic Producer', 'producer@example.test', true), member(902, 'Synthetic Editor', 'editor@example.test', false)] });
    if (path === '/api/v1/workspaces' && method === 'POST') {
      const project = projects[String(body.project_id)];
      workspaces[W2] = { id: W2, project_id: project.id, module: 'casting', title: 'Casting', logo_asset_id: null, logo_placement: 'cover', active_output: body.initial_output, row_version: 1, draft_revision: 1, has_unpublished_changes: false, created_at: stamp, updated_at: stamp };
      project.casting_workspace_id = W2; return ok(workspaces[W2], 201);
    }
    const workspaceRoute = /^\/api\/v1\/workspaces\/([^/]+)$/u.exec(path);
    if (workspaceRoute && workspaces[workspaceRoute[1]]) return ok(workspaces[workspaceRoute[1]]);
    if (path === '/api/v1/presentation-series') return list(series.filter(item => item.workspace_id === url.searchParams.get('workspace_id')));
    if (path === `/api/v1/versions/${V1}`) return ok({ id: V1, series_id: S1, version_no: 2, status: 'ready', slides: [1, 2, 3].map(n => ({ id: id(700 + n), version_id: V1, order: n, kind: n === 1 ? 'cover' : 'candidate',
      assignment_id: null, candidate_id: null, role_label: null, role_category: null, slot_label: null, position: null, fields: null, requirements: null, frame_asset_ids: n === 1 ? [] : [id(800 + n)], video_asset_id: null, logo_asset_id: null })) });
    if (path.startsWith(`/api/v1/versions/${V1}/media/`)) return route.fulfill({ status: 200, contentType: 'image/png', body: PNG });
    if (path === `/api/v1/workspaces/${W2}/specs` && method === 'GET') return ok(spec);
    if (path === `/api/v1/workspaces/${W2}/specs` && method === 'POST') {
      spec = { ...spec, source_asset_id: body.source_asset_id ?? null, source_text: body.source_text ?? null, row_version: Number(spec.row_version) + 1, processing_job_id: JOB };
      job = { id: JOB, workspace_id: W2, resource_id: SPEC, kind: 'specs_extract', status: 'running', stage: 'extract_specs', attempt: 1, progress_completed: 1, progress_total: 3, batch_id: null,
        input_asset_id: null, error: null, row_version: 1, created_at: stamp, updated_at: stamp };
      return ok({ job_id: JOB, resource_id: SPEC, poll_url: `/api/v1/jobs/${JOB}`, status: 'queued' }, 202);
    }
    if (path === `/api/v1/workspaces/${W2}/specs` && method === 'PATCH') { spec = { ...spec, ...body, row_version: Number(spec.row_version) + 1 }; return ok(spec); }
    if (path === `/api/v1/jobs/${JOB}` && job) return ok(job);
    if (path === `/api/v1/workspaces/${W2}/roles` && method === 'GET') return list(roles);
    if (path === '/api/v1/cast-filter-options') return ok({ version: 'v1', values: { nationality: [{ value: 'Egyptian', count: 4 }], lookalike: [], languages: [{ value: 'arabic', count: 9 }, { value: 'English', count: 5 }], accents: [] } });
    const roleMatch = /^\/api\/v1\/roles\/([^/]+)$/u.exec(path);
    if (roleMatch && method === 'PATCH') {
      const current = roles.find(role => role.id === roleMatch[1])!;
      const next: Record<string, unknown> = { ...current, ...body, requirements: { ...(current.requirements as object), ...(body.requirements as object ?? {}) }, row_version: Number(current.row_version) + 1 };
      roles = roles.map(role => role.id === next.id ? next : role); return ok(next);
    }
    const resize = /^\/api\/v1\/roles\/([^/]+)\/slots\/resize$/u.exec(path);
    if (resize && method === 'POST') {
      const current = roles.find(role => role.id === resize[1])!;
      const next: Record<string, unknown> = { ...current, headcount: body.desired_count, row_version: Number(current.row_version) + 1,
        clarifications: (current.clarifications as { field_path: string }[]).map(item => item.field_path === 'headcount' ? { ...item, resolved: true } : item) };
      roles = roles.map(role => role.id === next.id ? next : role); return ok(next);
    }
    if (path === `/api/v1/roles/${ROLE}/slots`) return list([1, 2].map(n => ({ id: id(600 + n), role_id: ROLE, label: `Lead ${n}`, sort_order: n - 1, row_version: 1, archived: false })));
    return route.fulfill({ status: 404, json: { request_id: 'c13', error: { code: 'NOT_FOUND', message: 'Synthetic route unavailable.' } } });
  });
  return {
    writes, errors, projects,
    setClaude: (value: boolean) => { claude = value; },
    finishJob: () => {
      const ends = options.jobEnds ?? 'succeeded';
      job = { ...job!, status: ends, stage: 'apply_specs', progress_completed: ends === 'succeeded' ? 3 : 1, row_version: 2,
        error: ends === 'failed' ? { code: 'OPENAI_UNAVAILABLE', message: 'The reading service was unavailable.', retryable: true } : null };
      if (ends === 'succeeded') {
        spec = { ...spec, normalized_instructions: 'Shoot in Cairo. Natural looks.', row_version: Number(spec.row_version) + 1 };
        roles = [{ id: ROLE, workspace_id: W2, name: 'Young mother', headcount: 2, category: 'Lead', requirements: { ...requirements, age_range: '28-35' }, clarifications: [], sort_order: 0, row_version: 1, archived: false }];
      }
    },
  };
}

test('the overview has no side panel; the title edits in place; the folder, modules, presentation cards and members are shown', async ({ page }) => {
  const state = await fixture(page);
  await page.setViewportSize({ width: 1600, height: 1100 });
  await page.goto(`/projects/${P1}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Synthetic Harbour Film' })).toBeVisible();
  await expect(page.getByText('Shared project details')).toHaveCount(0);
  await expect(page.locator('.page-frame > .config-panel')).toHaveCount(0);
  // The folder opens on arrival; its papers are the saved presentations and open their lane.
  const papers = page.getByRole('list', { name: 'Presentations in Synthetic Harbour Film' });
  await expect(page.locator('.ov-folder .pf')).toHaveAttribute('data-open', 'true');
  await expect(page.locator('.ov-folder .pf')).toHaveAttribute('data-color', 'violet');
  await expect(papers.getByRole('link', { name: 'Open Cast Shortlist v2 in the workspace' })).toHaveAttribute('href', `/projects/${P1}/casting/${W1}/shortlist`);
  // Modules: Cast Presentation resumes the workspace; the others are Planned.
  const modules = page.getByRole('list', { name: 'Presentation modules' });
  await expect(modules.getByRole('link', { name: /Cast Presentation.*Resume casting/u })).toHaveAttribute('href', `/projects/${P1}/casting/${W1}/shortlist`);
  for (const name of ['Art Direction', 'Wardrobe', 'Storyboard']) await expect(modules.getByRole('listitem').filter({ hasText: name })).toContainText('Planned');
  // Presentation cards: the ready one shows its saved frames; the other says it is not generated.
  const cards = page.getByRole('list', { name: 'Saved presentations' });
  await expect(cards.getByRole('article')).toHaveCount(2);
  await expect(cards.locator('.ovp-frame')).toHaveCount(2);
  await expect(cards.getByRole('link', { name: 'Open Cast Shortlist version 2' })).toHaveAttribute('href', `/presentations/versions/${V1}`);
  await expect(cards.getByText('Not generated yet')).toBeVisible();
  // Inline rename: Escape cancels, Enter saves through the central project.
  await page.getByRole('button', { name: 'Edit project name' }).click();
  const input = page.getByRole('textbox', { name: 'Project name' });
  // The edited title is shown whole: the field is as tall as the text it holds.
  const box = await input.evaluate(node => ({ client: node.clientHeight, scroll: node.scrollHeight, font: parseFloat(getComputedStyle(node).fontSize) }));
  expect(box.scroll).toBeLessThanOrEqual(box.client + 1); expect(box.client).toBeGreaterThanOrEqual(box.font);
  await input.fill('Cancelled name'); await input.press('Escape');
  await expect(page.getByRole('heading', { level: 1, name: 'Synthetic Harbour Film' })).toBeVisible();
  await page.getByRole('button', { name: 'Edit project name' }).click();
  await page.getByRole('textbox', { name: 'Project name' }).fill('Synthetic Harbour Film II'); await page.getByRole('textbox', { name: 'Project name' }).press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'Synthetic Harbour Film II' })).toBeVisible();
  expect(state.writes.filter(write => write.method === 'PATCH')).toEqual([{ method: 'PATCH', path: `/api/v1/projects/${P1}`, body: { row_version: 3, name: 'Synthetic Harbour Film II' } }]);
  // Members: every row control is legible on the white card (no white-on-white "End date").
  const row = page.locator('.member-row').filter({ hasText: 'Synthetic Editor' });
  await row.hover();
  const end = row.getByRole('button', { name: 'End date' });
  await expect(end).toBeVisible();
  const colours = await end.evaluate(node => ({ text: getComputedStyle(node).color, panel: getComputedStyle(node.closest('.members-panel')!).backgroundColor }));
  expect(colours.text).not.toBe(colours.panel); expect(colours.text).not.toBe('rgb(255, 255, 255)');
  await page.mouse.move(5, 5); await page.waitForTimeout(500);
  await page.screenshot({ path: 'test-results/c13-overview.png', fullPage: true });
  for (const [width, height] of [[1280, 800], [2560, 1300], [390, 844]] as const) {
    await page.setViewportSize({ width, height }); await page.waitForTimeout(300);
    // Nothing spills sideways at any width.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await page.screenshot({ path: `test-results/c13-overview-${width}.png`, fullPage: true });
  }
  expect(state.errors).toEqual([]);
});

test('a new project starts through the steps; manual creates the workspace and opens Brief & sources', async ({ page }) => {
  const state = await fixture(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`/projects/${P2}`);
  await expect(page.getByRole('heading', { name: 'No presentations yet' })).toBeVisible();
  await page.getByRole('list', { name: 'Presentation modules' }).getByRole('link', { name: /Start cast presentation/u }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${P2}/start$`, 'u'));
  await expect(page.getByRole('heading', { name: 'How do you want to build it?' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Fully manual/u })).toBeVisible();
  await expect(page.getByRole('button', { name: /Partial automated/u })).toBeVisible();
  await expect(page.getByRole('button', { name: /Build it with Claude/u })).toBeVisible();
  await page.screenshot({ path: 'test-results/c13-start-choose.png', fullPage: true });
  expect(state.writes).toEqual([]);
  // The stored lane id 'shortlist' is printed Cast Selection since m69d (27231051).
  await page.getByRole('radio', { name: 'Cast Selection' }).check();
  await expect(page).toHaveURL(/lane=shortlist/u);
  await page.getByRole('button', { name: /Fully manual/u }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${P2}/casting/${W2}/shortlist`, 'u'));
  expect(state.writes.filter(write => write.method === 'POST')).toEqual([{ method: 'POST', path: '/api/v1/workspaces', body: { project_id: P2, initial_output: 'shortlist' } }]);
});

const breakdown = { name: 'breakdown.txt', mimeType: 'text/plain', buffer: Buffer.from('Young mother, 28-35, two needed. Shoot in Cairo.') };

test('partial automated: upload only, then Process this breakdown? asks, one progress bar, then the roles', async ({ page }) => {
  const state = await fixture(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`/projects/${P2}/start`);
  await page.getByRole('button', { name: /Partial automated/u }).click();
  await expect(page).toHaveURL(/step=breakdown/u);
  await expect(page.getByRole('heading', { name: 'Add the cast breakdown.' })).toBeVisible();
  // Upload only: no paste box and no processing details.
  await expect(page.getByLabel('Pasted source text')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Paste text' })).toHaveCount(0);
  await expect.poll(() => state.writes.filter(write => write.path === '/api/v1/workspaces').length).toBe(1);
  await expect(page.getByRole('button', { name: 'Process' })).toHaveCount(0);
  await page.screenshot({ path: 'test-results/c13-breakdown-empty.png', fullPage: true });
  await page.locator('.bu input[type=file]').setInputFiles(breakdown);
  // Uploaded at once; package B asks before anything is read.
  const question = page.getByRole('dialog', { name: 'Process this breakdown?' });
  await expect(question.getByRole('button', { name: 'Process' })).toBeEnabled();
  expect(state.writes.filter(write => write.path === `/api/v1/workspaces/${W2}/specs`)).toHaveLength(0);
  await page.screenshot({ path: 'test-results/c13-breakdown-uploaded.png', fullPage: true });
  await question.getByRole('button', { name: 'Process' }).click();
  const bar = page.getByRole('progressbar', { name: 'Reading the breakdown' });
  await expect(bar).toBeVisible();
  await expect(page.getByText(/Source processing|Processing details|Source request recorded/u)).toHaveCount(0);
  await page.screenshot({ path: 'test-results/c13-breakdown-reading.png', fullPage: true });
  expect(state.writes.filter(write => write.path === `/api/v1/workspaces/${W2}/specs`).map(write => write.body.source_asset_id)).toEqual([ASSET]);
  state.finishJob();
  await expect(page).toHaveURL(/step=roles/u, { timeout: 20_000 });
  await expect(page.getByRole('heading', { name: 'Check the roles.' })).toBeVisible();
  await expect(page.getByLabel('Role name').first()).toHaveValue('Young mother');
  await page.screenshot({ path: 'test-results/c13-start-roles.png', fullPage: true });
  await expect(page.getByRole('link', { name: 'Confirm and open the workspace' })).toHaveAttribute('href', `/projects/${P2}/casting/${W2}/selection`);
  expect(state.writes.filter(write => write.path === '/api/v1/workspaces')).toHaveLength(1);
  expect(state.errors).toEqual([]);
});

test('partial automated: a failed reading is reported and can continue by hand', async ({ page }) => {
  const state = await fixture(page, { jobEnds: 'failed' });
  await page.goto(`/projects/${P2}/start?step=breakdown`);
  await page.locator('.bu input[type=file]').setInputFiles(breakdown);
  await page.getByRole('dialog', { name: 'Process this breakdown?' }).getByRole('button', { name: 'Process' }).click();
  state.finishJob();
  await expect(page.getByRole('alert').filter({ hasText: 'could not be read' })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('button', { name: 'Read it again' })).toBeVisible();
  await page.getByRole('button', { name: 'Skip, add roles by hand' }).click();
  await expect(page).toHaveURL(new RegExp(`/projects/${P2}/casting/${W2}/selection`, 'u'));
});

test('Claude: connected (read from the Studio) opens on the channel, the opening prompt copies, and the prompts panel opens filtered and searchable', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const state = await fixture(page, { claude: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`/projects/${P2}/start`);
  await page.getByRole('button', { name: /Build it with Claude/u }).click();
  await expect(page).toHaveURL(/step=claude/u);
  // c18: connected is the Studio's answer (m81), so there is no toggle and nothing about it in the address.
  await expect(page.getByRole('radiogroup')).toHaveCount(0);
  await expect(page).not.toHaveURL(/claude=/u);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Let Claude build it with you');
  // No channel link is configured in the fixture build: say so honestly.
  await expect(page.getByText(/Channel link not set up yet/u)).toBeVisible();
  await expect(page.locator('.ps-opening')).toContainText(`"Synthetic Fresh Start" (${P2})`);
  await page.getByRole('button', { name: 'Copy', exact: true }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('Synthetic Fresh Start');
  await page.screenshot({ path: 'test-results/c13-start-claude.png', fullPage: true });
  await page.getByRole('button', { name: 'Open Claude prompts' }).click();
  const panel = page.getByRole('dialog', { name: 'Claude prompts' });
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('button', { name: /Start a presentation/u })).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.locator('.cp-card').first()).toContainText('Synthetic Fresh Start');
  await panel.getByRole('button', { name: /^All/u }).click();
  await panel.getByRole('searchbox', { name: 'Search prompts' }).fill('Make a review link');
  await expect(panel.locator('.cp-card')).toHaveCount(1);
  await panel.locator('.cp-card').getByRole('button', { name: /Copy the prompt/u }).click();
  // The prompt asks for a live client link since the MCP audit (23d3e942).
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('Create a live client link');
  await page.screenshot({ path: 'test-results/c13-claude-prompts.png' });
  await page.keyboard.press('Escape');
  await expect(panel).toHaveCount(0);
  expect(state.writes).toEqual([]); expect(state.errors).toEqual([]);
});

test('Claude: not connected shows the connect guide, ticks itself once Claude connects, and Show me points at Claude prompts', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const state = await fixture(page, { claude: false });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`/projects/${P2}/start?step=claude`);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Connect Claude to the Studio');
  await expect(page.locator('.claude-status')).toHaveAttribute('data-state', 'waiting');
  await expect(page.locator('.claude-status')).toContainText('Not connected yet');
  // Nobody can claim to be connected: there is no self-report button, only Check again.
  await expect(page.getByRole('button', { name: /I'm connected/u })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Check again' })).toBeVisible();
  const steps = page.getByRole('list', { name: 'Connect Claude to the Studio' }).locator(':scope > li');
  await expect(steps).toHaveCount(5);
  // The MCP URL is the one endpoint the claude.ai client is bound to (f37076f7): never a preview host's own origin,
  // which fails at sign-in. The fixture build sets no override, so it is the production /mcp. The client ID is the
  // public claude.ai client.
  const mcp = 'https://everyone-presentation-pilot.vercel.app/mcp';
  await expect(page.locator('.ps-connect-field-value').nth(1)).toHaveText(mcp);
  await expect(page.locator('.ps-connect-field-value').nth(2)).toHaveText(/^[0-9a-f-]{36}$/u);
  await page.getByRole('button', { name: 'Copy Remote MCP server URL' }).click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(mcp);
  // The owner's recording (2026-12-17): the connector walkthrough, and each step with a part plays from there.
  const video = page.locator('.ps-connect-video video');
  await expect(video).toHaveAttribute('src', '/guides/flows/C2-claude-connector.mp4');
  await page.getByRole('button', { name: 'Add a custom connector: play this part of the video' }).click();
  await expect.poll(() => video.evaluate(element => Math.round((element as HTMLVideoElement).currentTime))).toBeGreaterThanOrEqual(33);
  // The Studio-side recording is one tab away, with its own steps.
  await page.getByRole('button', { name: /Claude in the Studio/u }).click();
  await expect(video).toHaveAttribute('src', '/guides/flows/C1-studio-claude.mp4');
  await expect(page.getByRole('list', { name: 'Steps in Claude in the Studio' }).getByRole('button')).toHaveCount(10);
  await page.getByRole('button', { name: /Connect in Claude/u }).click();
  await page.screenshot({ path: 'test-results/c13-claude-connect.png', fullPage: true });
  // Show me opens Claude prompts and rings the ? in the top bar.
  await page.getByRole('button', { name: 'Show me Claude prompts' }).click();
  await expect(page.getByRole('dialog', { name: 'Claude prompts' })).toBeVisible();
  await expect(page.locator('.help-button[data-coach]')).toHaveCount(1);
  await page.keyboard.press('Escape');
  // Mobile and light theme read the same tokens.
  await page.setViewportSize({ width: 390, height: 900 });
  await expect(page.locator('.ps-connect')).toBeVisible();
  await page.screenshot({ path: 'test-results/c13-claude-connect-mobile.png', fullPage: true });
  await page.evaluate(() => { localStorage.setItem('eps.theme.v1', 'light'); });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('.ps-connect')).toBeVisible();
  await page.screenshot({ path: 'test-results/c13-claude-connect-light.png', fullPage: true });
  // Claude finishes connecting in another tab: the page notices by itself and moves on to the channel.
  state.setClaude(true);
  await expect(page.locator('.ps-opening')).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('.ps-connect')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/c13-start-claude-light.png', fullPage: true });
  expect(state.writes).toEqual([]); expect(state.errors).toEqual([]);
});

test('Claude: when the Studio cannot check, the guide says so and still lets you continue', async ({ page }) => {
  const state = await fixture(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`/projects/${P2}/start?step=claude`);
  await expect(page.locator('.claude-status')).toHaveAttribute('data-state', 'unknown');
  await page.locator('.claude-status').getByRole('button', { name: /Continue/u }).click();
  await expect(page.locator('.ps-opening')).toBeVisible();
  expect(state.writes).toEqual([]); expect(state.errors).toEqual([]);
});

test('the ? menu opens Claude prompts on any page', async ({ page }) => {
  await fixture(page);
  await page.goto(`/projects/${P1}`);
  await page.getByRole('button', { name: 'Help and guides' }).click();
  await page.getByRole('menuitem', { name: /Claude prompts/u }).click();
  const panel = page.getByRole('dialog', { name: 'Claude prompts' });
  await expect(panel.getByRole('button', { name: /^All/u })).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.locator('.cp-card')).toHaveCount(30);
  await panel.getByRole('button', { name: /Share & feedback/u }).click();
  await expect(panel.locator('.cp-card')).toHaveCount(4);
});

const ROLE2 = id(52), ROLE3 = id(53);
const readRole = (n: number, roleId: string, name: string, patch: Record<string, unknown>) => ({ id: roleId, workspace_id: W2, name, headcount: 1, category: 'Main', cast_filters: {}, presentation_note: null,
  requirements: { ...requirements, ...(patch.requirements as object ?? {}) }, clarifications: [], sort_order: n, row_version: 1, archived: false, ...patch, ...(patch.requirements ? { requirements: { ...requirements, ...(patch.requirements as object) } } : {}) });

test('roles check: one role at a time, questions answered in place, brief suggestions one tap, notes only when given', async ({ page }) => {
  const state = await fixture(page, { readRoles: [
    readRole(0, ROLE, 'Presenter', { headcount: null, requirements: { age_range: '40-50', gender_requirement: 'Male', languages: ['Arabic'], scene_references: ['00 | Intro', '06 | The Car'] },
      clarifications: [{ field_path: 'headcount', reason: 'Headcount is not stated.', source: null, resolved: false }] }),
    readRole(1, ROLE2, 'Mother', { requirements: { age_range: 'Late 30s' }, clarifications: [{ field_path: 'requirements.location', reason: 'The shoot location is unclear.', source: { quote: 'Somewhere by the sea', page: 2 }, resolved: false }] }),
    readRole(2, ROLE3, 'Kid', {}),
  ] });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`/projects/${P2}/start?step=roles`);
  await expect(page.getByRole('heading', { name: 'Check the roles.' })).toBeVisible();
  const rail = page.getByRole('navigation', { name: 'Roles to check' });
  await expect(rail.getByRole('status')).toHaveText('2 of 3 need you');
  // The first role with a question opens; only it is shown.
  await expect(rail.getByRole('button', { name: 'Presenter, 1 to answer' })).toHaveAttribute('aria-current', 'step');
  await expect(page.locator('.role-editor:visible')).toHaveCount(1);
  const presenter = page.getByRole('article', { name: 'Presenter requirements' });
  // Notes: only what the brief gave; no "Not provided" boxes.
  await expect(presenter.getByLabel('Scenes and settings')).toHaveValue('00 | Intro\n06 | The Car');
  await expect(presenter.getByLabel('Shoot dates')).toHaveCount(0);
  // Who fits: Gender and Age only, the rest one search away; the brief offers suggestions.
  await expect(presenter.getByRole('group', { name: 'Gender' })).toBeVisible();
  await expect(presenter.getByRole('group', { name: 'Build' })).toHaveCount(0);
  await page.screenshot({ path: 'test-results/c13-roles-check.png', fullPage: true });
  await presenter.getByRole('button', { name: 'Use Age 40–50 from the brief' }).click();
  await expect.poll(() => state.writes.filter(write => write.method === 'PATCH' && write.path.endsWith(ROLE)).at(-1)?.body.cast_filters).toEqual({ age: { min: 40, max: 50 } });
  await expect(presenter.getByRole('group', { name: 'Age' }).getByRole('spinbutton', { name: 'Age from' })).toHaveValue('40');
  await presenter.getByRole('button', { name: 'Use all' }).click();
  await expect.poll(() => state.writes.filter(write => write.method === 'PATCH' && write.path.endsWith(ROLE)).at(-1)?.body.cast_filters).toEqual({ gender: ['male'], age: { min: 40, max: 50 }, languages: ['Arabic'] });
  // Add a requirement from the search.
  await presenter.getByRole('button', { name: /Add a requirement/u }).click();
  await presenter.getByRole('searchbox', { name: 'Find a requirement' }).fill('heig');
  await presenter.getByRole('button', { name: 'Height' }).click();
  await expect(presenter.getByRole('group', { name: 'Height (cm)' })).toBeVisible();
  // The headcount question is answered with one tap (the slots resize), which marks it answered.
  await presenter.getByRole('button', { name: '2 people' }).click();
  await expect.poll(() => state.writes.filter(write => write.path.endsWith(`${ROLE}/slots/resize`)).map(write => write.body)).toEqual([{ row_version: expect.any(Number), desired_count: 2, retire_slot_ids: [] }]);
  await expect(presenter.getByRole('checkbox', { name: 'Clarified: Headcount is not stated.' })).toBeChecked();
  await expect(rail.getByRole('status')).toHaveText('1 of 3 need you');
  // Add a note that the brief did not give.
  await presenter.getByRole('button', { name: 'Add a note' }).click();
  await page.getByRole('menuitem', { name: 'Shoot location' }).click();
  await expect(presenter.getByLabel('Shoot location')).toBeFocused();
  await presenter.getByLabel('Shoot location').fill('Cairo');
  await expect.poll(() => (state.writes.filter(write => write.method === 'PATCH' && write.path.endsWith(ROLE)).at(-1)?.body.requirements as Record<string, unknown> | undefined)?.location).toBe('Cairo');
  await expect(presenter.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();
  // Next role: the other question is answered in place; vague brief wording stays wording.
  await presenter.getByRole('button', { name: /Next role/u }).click();
  const mother = page.getByRole('article', { name: 'Mother requirements' });
  await expect(mother).toBeVisible(); await expect(presenter).toBeHidden();
  await expect(mother.getByText('Late 30s', { exact: false })).toBeVisible();
  await expect(mother.getByText('“Somewhere by the sea”')).toBeVisible();
  await mother.getByRole('button', { name: 'Mark answered' }).click();
  await expect.poll(() => (state.writes.filter(write => write.method === 'PATCH' && write.path.endsWith(ROLE2)).at(-1)?.body.clarifications as { resolved: boolean }[] | undefined)?.[0]?.resolved).toBe(true);
  await expect(rail.getByRole('status')).toHaveText('All 3 roles answered');
  await expect(page.getByText(/still ha(s|ve) questions/u)).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Confirm and open the workspace' })).toHaveAttribute('href', `/projects/${P2}/casting/${W2}/selection`);
  // Phone: the role list becomes a strip, nothing spills sideways.
  await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(300);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await page.screenshot({ path: 'test-results/c13-roles-check-390.png', fullPage: true });
  expect(state.errors).toEqual([]);
});

test('roles check: open questions never block opening the workspace', async ({ page }) => {
  await fixture(page, { readRoles: [readRole(0, ROLE, 'Presenter', { headcount: null, clarifications: [{ field_path: 'headcount', reason: 'Headcount is not stated.', source: null, resolved: false }] })] });
  await page.goto(`/projects/${P2}/start?step=roles`);
  await expect(page.getByText('1 role still has questions. You can answer them later in the workspace.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Confirm and open the workspace' })).toBeEnabled();
});
