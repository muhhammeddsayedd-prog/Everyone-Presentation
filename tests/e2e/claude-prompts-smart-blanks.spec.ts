import { expect, test, type Page } from '@playwright/test';

// Cycle 13 (owner decisions 2026-12-06): Claude prompts — minimize, and smart blanks. Projects, roles, people and review
// links come from the app; typed text is always allowed; suggestions (open now, recent, last used on the account) fill a
// blank only when clicked; people come from the project first, then "Search the library"; the copied text has names, never
// ids; changing the project clears what belonged to the old one. Synthetic HTTP/DOM fixture only: no Auth, provider,
// storage or database.
const stamp = '2026-12-06T09:00:00.000Z';
const id = (n: number) => `c1310000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const P1 = id(1), P2 = id(2), W1 = id(11), W2 = id(12), R1 = id(21), R2 = id(22), R3 = id(23);
const requirements = { age_range: '28-35', gender_requirement: 'Female', appearance_performance: null, languages: ['Arabic'], accents: [], skills: [], scene_references: [], shoot_dates: [],
  location: null, availability_requirements: null, other_instructions: null };

type Memory = { entries: Record<string, { label: string; ref: Record<string, string> | null; used_at: string }[]>; row_version: number; updated_at: string | null };

async function fixture(page: Page, start: Partial<Memory> = {}) {
  const projects: Record<string, Record<string, unknown>> = {
    [P1]: { id: P1, name: 'Synthetic Harbour Film', client_id: id(91), client_name: 'Synthetic Harbour Client', client_logo_asset_id: null, row_version: 1, client_row_version: 1, casting_workspace_id: W1, can_edit: true, presentation_type: 'casting' },
    [P2]: { id: P2, name: 'Synthetic Desert Ad', client_id: null, client_name: null, client_logo_asset_id: null, row_version: 1, client_row_version: null, casting_workspace_id: W2, can_edit: true, presentation_type: 'casting' },
  };
  const workspace = (wid: string, pid: string) => ({ id: wid, project_id: pid, module: 'casting', title: 'Casting', logo_asset_id: null, logo_placement: 'cover', active_output: 'selection',
    row_version: 1, draft_revision: 1, has_unpublished_changes: false, created_at: stamp, updated_at: stamp });
  const roles: Record<string, Record<string, unknown>[]> = {
    [W1]: [{ id: R1, workspace_id: W1, name: 'Young mother', headcount: 2, category: 'Lead', requirements, clarifications: [], sort_order: 0, row_version: 1, archived: false },
      { id: R2, workspace_id: W1, name: 'Father', headcount: 1, category: 'Lead', requirements: { ...requirements, age_range: null, gender_requirement: null, languages: [] }, clarifications: [], sort_order: 1, row_version: 1, archived: false }],
    [W2]: [{ id: R3, workspace_id: W2, name: 'Runner', headcount: 3, category: null, requirements: { ...requirements, age_range: null, gender_requirement: null, languages: [] }, clarifications: [], sort_order: 0, row_version: 1, archived: false }],
  };
  const people = [[id(301), 'Synthetic Person A'], [id(302), 'Synthetic Person B'], [id(303), 'Synthetic Person C']] as const;
  const pool = people.map(([candidate], n) => ({ id: id(401 + n), workspace_id: W1, candidate_id: candidate }));
  const memory: Memory = { entries: {}, row_version: 0, updated_at: null, ...start };
  const writes: { path: string; body: Record<string, unknown> }[] = []; const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/**', async route => {
    const request = route.request(); const url = new URL(request.url()); const path = url.pathname; const method = request.method();
    const ok = (data: unknown, status = 200) => route.fulfill({ status, json: { request_id: 'c13p', data } });
    const list = (data: unknown[]) => route.fulfill({ json: { request_id: 'c13p', data, page: { next_cursor: null } } });
    const body = method === 'GET' ? {} : (request.postDataJSON() ?? {}) as Record<string, unknown>;
    if (method !== 'GET') writes.push({ path, body });
    if (path === '/api/session') return ok({ mode: 'supabase', actor: { id: id(901), name: 'Synthetic Producer',
      capabilities: ['projects.read', 'projects.write', 'workspaces.read', 'workspaces.write', 'presentations.generate', 'candidates.read'], upload_purposes: [] }, actors: [] });
    if (path === '/api/v1/me/onboarding') return ok({ is_new: false, welcome_completed_at: stamp, checklist_dismissed_at: stamp,
      tours: { workspace: stamp, cast: stamp, presentation: stamp, share: stamp, library: stamp }, dismissed_tips: [], row_version: 1, updated_at: stamp });
    if (path === '/api/v1/me/prompt-memory') {
      if (method === 'PATCH') {
        if (body.row_version !== memory.row_version) return route.fulfill({ status: 409, json: { request_id: 'c13p', error: { code: 'STALE_RESOURCE_VERSION', message: 'Stale.' } } });
        if (body.clear) memory.entries = {};
        for (const value of [...(body.remember as { kind: string; label: string; ref?: Record<string, string> | null }[] ?? [])].reverse()) {
          const rest = (memory.entries[value.kind] ?? []).filter(item => !(item.label === value.label && JSON.stringify(item.ref) === JSON.stringify(value.ref ?? null)));
          memory.entries[value.kind] = [{ label: value.label, ref: value.ref ?? null, used_at: stamp }, ...rest].slice(0, 5);
        }
        memory.row_version += 1; memory.updated_at = stamp;
      }
      return ok(memory);
    }
    if (path === '/api/v1/projects' && method === 'GET') { const q = (url.searchParams.get('q') ?? '').toLowerCase();
      return list(Object.values(projects).filter(project => String(project.name).toLowerCase().includes(q))); }
    const projectRoute = /^\/api\/v1\/projects\/([^/]+)$/u.exec(path);
    if (projectRoute && projects[projectRoute[1]]) return ok(projects[projectRoute[1]]);
    if (/^\/api\/v1\/projects\/[^/]+\/members$/u.test(path)) return ok({ project_id: path.split('/')[4], can_manage: true, invitations: [], members: [] });
    if (path === '/api/v1/project-folders') return list([]);
    if (path === `/api/v1/workspaces/${W1}`) return ok(workspace(W1, P1));
    if (path === `/api/v1/workspaces/${W2}`) return ok(workspace(W2, P2));
    if (path === '/api/v1/presentation-series') return list([]);
    const rolesRoute = /^\/api\/v1\/workspaces\/([^/]+)\/roles$/u.exec(path);
    if (rolesRoute) return list(roles[rolesRoute[1]] ?? []);
    if (path === `/api/v1/roles/${R1}/slots`) return list([1, 2].map(n => ({ id: id(500 + n), role_id: R1, label: `Young mother ${n}`, sort_order: n - 1, row_version: 1, archived: false })));
    if (/^\/api\/v1\/roles\/[^/]+\/slots$/u.test(path)) return list([]);
    if (path === `/api/v1/workspaces/${W1}/candidates`) return list(pool);
    if (path === `/api/v1/workspaces/${W2}/candidates`) return list([]);
    if (path === `/api/v1/workspaces/${W1}/assignments`) return list([{ id: id(601), workspace_id: W1, slot_id: id(501), workspace_candidate_id: id(401), position: 'main', archived: false }]);
    if (path === `/api/v1/workspaces/${W2}/assignments`) return list([]);
    const candidateRoute = /^\/api\/v1\/candidates\/([^/]+)$/u.exec(path);
    if (candidateRoute) { const person = people.find(([candidate]) => candidate === candidateRoute[1]); if (person) return ok({ id: person[0], facts: { name: person[1] } }); }
    if (/^\/api\/v1\/candidates\/[^/]+\/(photos|media)$/u.test(path)) return list([]);
    if (path === '/api/v1/candidates') { const q = (url.searchParams.get('q') ?? '').toLowerCase();
      return list([{ id: id(351), facts: { name: 'Library Person L' }, portrait_photo: null, archived: false }, { id: id(352), facts: { name: 'Library Person M' }, portrait_photo: null, archived: false }]
        .filter(row => row.facts.name.toLowerCase().includes(q))); }
    if (path === '/api/v1/review-links') return list(url.searchParams.get('workspace_id') === W1 ? [
      { id: id(701), series_id: id(801), label: 'Client team', expires_at: '2099-01-01T00:00:00.000Z', revoked_at: null },
      { id: id(702), series_id: id(801), label: 'Old link', expires_at: '2020-01-01T00:00:00.000Z', revoked_at: null }] : []);
    return route.fulfill({ status: 404, json: { request_id: 'c13p', error: { code: 'NOT_FOUND', message: 'Synthetic route unavailable.' } } });
  });
  return { writes, errors, memory };
}

async function openPrompts(page: Page, search: string) {
  await page.getByRole('button', { name: 'Help and guides' }).click();
  await page.getByRole('menuitem', { name: /Claude prompts/u }).click();
  const panel = page.getByRole('dialog', { name: 'Claude prompts' });
  await panel.getByRole('searchbox', { name: 'Search prompts' }).fill(search);
  await expect(panel.locator('.cp-card')).toHaveCount(1);
  await panel.locator('.cp-card').getByRole('button', { name: /Copy the prompt/u }).click();
  return { panel, composer: page.getByRole('dialog', { name: /Fill in and copy/u }) };
}

test('smart blanks: open-now project, roles of that project, people on the role then the library, names only in the copy, remembered on the account', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const state = await fixture(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`/projects/${P1}`);
  await expect(page.getByRole('heading', { name: /Synthetic Harbour Film/u }).first()).toBeVisible();
  const { composer } = await openPrompts(page, 'Set the Main for each slot');
  await expect(composer).toBeVisible();
  const project = composer.getByRole('combobox', { name: 'Project' });
  await expect(project).toBeFocused();
  // Suggestions never fill by themselves.
  await expect(project).toHaveValue('');
  const openNow = composer.getByRole('button', { name: 'Use Synthetic Harbour Film (Open now)' });
  await expect(openNow).toBeVisible();
  await openNow.click();
  await expect(project).toHaveValue('Synthetic Harbour Film');
  await expect(composer.locator('.cp-field[data-kind="project"] .cp-field-linked')).toHaveText('In the app');

  const role = composer.getByRole('combobox', { name: 'Role' });
  await role.click();
  await expect(composer.getByRole('option', { name: /Young mother/u })).toContainText('2 people');
  await expect(composer.getByRole('option')).toHaveCount(2);
  await composer.getByRole('option', { name: /Young mother/u }).click();
  await expect(role).toHaveValue('Young mother');

  const main = composer.getByRole('combobox', { name: 'Main name' });
  await main.click();
  await expect(composer.getByRole('group', { name: 'On Young mother' }).getByRole('option')).toHaveText([/Synthetic Person A.*Main/u]);
  await expect(composer.getByRole('group', { name: 'In this project' }).getByRole('option')).toHaveCount(2);
  await main.fill('Person B');
  await expect(composer.getByRole('option', { name: /Synthetic Person B/u })).toBeVisible();
  await page.screenshot({ path: 'test-results/c13-smart-blanks-people.png' });
  await composer.getByRole('option', { name: /Synthetic Person B/u }).click();
  await expect(main).toHaveValue('Synthetic Person B');

  const backup = composer.getByRole('combobox', { name: 'Backup name' });
  await backup.click();
  await composer.getByRole('button', { name: /Search the library/u }).click();
  await expect(composer.getByText('Cast library').first()).toBeVisible();
  await composer.getByRole('option', { name: /Library Person L/u }).click();
  await expect(backup).toHaveValue('Library Person L');
  await expect(composer.locator('.cp-chip[data-linked]')).toHaveCount(4);
  await page.screenshot({ path: 'test-results/c13-smart-blanks-filled.png' });

  await composer.getByRole('button', { name: 'Copy prompt' }).click();
  await expect(composer).toHaveCount(0);
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain('the project "Synthetic Harbour Film"');
  expect(copied).toContain('For "Young mother", make Synthetic Person B the Main and Library Person L the Backup.');
  expect(copied).not.toMatch(/c1310000/u);
  // Remembered on the account: names plus the hidden references.
  await expect.poll(() => state.memory.row_version).toBe(1);
  expect(state.memory.entries.project?.[0]).toMatchObject({ label: 'Synthetic Harbour Film', ref: { project_id: P1, workspace_id: W1 } });
  expect(state.memory.entries.role?.[0]).toMatchObject({ label: 'Young mother', ref: { role_id: R1 } });
  expect(state.memory.entries.person?.map(item => item.label)).toEqual(['Synthetic Person B', 'Library Person L']);
  expect(state.errors).toEqual([]);
});

test('smart blanks: last used and role headcount are suggested; a new project clears its role; typed text is always usable', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const state = await fixture(page, { entries: { project: [{ label: 'Synthetic Harbour Film', ref: { project_id: P1, workspace_id: W1 }, used_at: stamp }],
    role: [{ label: 'Young mother', ref: { role_id: R1, workspace_id: W1 }, used_at: stamp }] }, row_version: 3, updated_at: stamp });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/projects');
  const { panel, composer } = await openPrompts(page, 'Change how many people');
  const project = composer.getByRole('combobox', { name: 'Project' });
  await composer.getByRole('button', { name: /^Use Synthetic Harbour Film \(Used /u }).click();
  await expect(project).toHaveValue('Synthetic Harbour Film');
  await composer.getByRole('button', { name: /^Use Young mother \(Used /u }).click();
  const role = composer.getByRole('combobox', { name: 'Role' });
  await expect(role).toHaveValue('Young mother');
  const number = composer.getByRole('textbox', { name: 'Number of people' });
  await expect(number).toHaveValue('');
  await composer.getByRole('button', { name: 'Use 2 (Young mother needs now)' }).click();
  await expect(number).toHaveValue('2');
  await composer.getByRole('button', { name: 'One more' }).click();
  await expect(number).toHaveValue('3');

  // Another project: the role of the old one is cleared.
  await project.fill('Desert');
  await composer.getByRole('option', { name: /Synthetic Desert Ad/u }).click();
  await expect(project).toHaveValue('Synthetic Desert Ad');
  await expect(role).toHaveValue('');
  await role.click();
  await expect(composer.getByRole('option', { name: /Runner/u })).toBeVisible();
  // Typed text that is not in the app.
  await role.fill('Grandmother');
  await expect(composer.getByRole('option', { name: 'Use “Grandmother” as typed' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(composer).toBeVisible();
  await expect(role).toHaveValue('Grandmother');
  await composer.getByRole('button', { name: 'Copy prompt' }).click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain('the project "Synthetic Desert Ad"');
  expect(copied).toContain('change the role "Grandmother" to need 3 people');

  // Clear my suggestions: forgets them on the account.
  await expect(composer).toHaveCount(0);
  await panel.locator('.cp-card').getByRole('button', { name: /Copy the prompt/u }).click();
  await composer.getByRole('button', { name: 'Clear my suggestions' }).click();
  await composer.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(composer.getByText('Suggestions cleared.')).toBeVisible();
  await expect.poll(() => state.writes.some(write => write.body.clear === true)).toBe(true);
  expect(state.memory.entries).toEqual({});
  expect(state.errors).toEqual([]);
});

test('Claude prompts: review links and people lists, Escape closes the popup only, and the panel minimizes and comes back', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const state = await fixture(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`/projects/${P1}`);
  const { panel, composer } = await openPrompts(page, 'Stop a review link');
  await composer.getByRole('button', { name: 'Use Synthetic Harbour Film (Open now)' }).click();
  const audience = composer.getByRole('combobox', { name: 'Who the link was made for' });
  await expect(composer.getByRole('button', { name: 'Use Client team (Newest active link)' })).toBeVisible();
  await audience.click();
  await expect(composer.getByRole('option')).toHaveText([/Client team/u]);
  await page.keyboard.press('Escape');
  await expect(composer).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(composer).toHaveCount(0);
  await expect(panel).toBeVisible();

  await panel.getByRole('searchbox', { name: 'Search prompts' }).fill('Add people to a role');
  await panel.locator('.cp-card').getByRole('button', { name: /Copy the prompt/u }).click();
  const names = composer.getByRole('combobox', { name: 'People' });
  await composer.getByRole('button', { name: 'Use Synthetic Harbour Film (Open now)' }).click();
  await names.click();
  await composer.getByRole('option', { name: /Synthetic Person A/u }).click();
  await names.fill('Walk-in Person');
  await page.keyboard.press('Enter');
  await expect(composer.getByRole('list', { name: 'People chosen' }).getByRole('listitem')).toHaveText(['Synthetic Person A', 'Walk-in Person']);
  // The first Escape closes the open list, the second the popup.
  await page.keyboard.press('Escape');
  await expect(composer).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(composer).toHaveCount(0);

  // Minimize keeps the search; the round button brings it back.
  await panel.getByRole('button', { name: 'Minimize Claude prompts' }).click();
  await expect(panel).toBeHidden();
  const dock = page.getByRole('button', { name: 'Show Claude prompts' });
  await expect(dock).toBeVisible();
  await dock.click();
  await expect(panel).toBeVisible();
  await expect(panel.getByRole('searchbox', { name: 'Search prompts' })).toHaveValue('Add people to a role');
  await expect(dock).toHaveCount(0);
  expect(state.writes).toEqual([]);
  expect(state.errors).toEqual([]);
});
