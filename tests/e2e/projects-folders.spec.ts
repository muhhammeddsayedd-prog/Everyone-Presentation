import { expect, test, type Page } from '@playwright/test';

// Projects page folders (owner 2026-12-05, m42): projects as folders whose papers are saved presentations, a wide live
// search that dims non-matches in place and raises matching papers, Grid/List with card size and row height, and the
// folder action bar (colour, pin, move to a group, reorder, archive with undo, rename). Synthetic HTTP/DOM fixture with
// a small stateful folder API; no central records.
const stamp = '2026-12-05T09:00:00Z';
const logoId = 'f4200000-0000-4000-8000-0000000000c1';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const ids = { spring: 'f4200000-0000-4000-8000-000000000001', autumn: 'f4200000-0000-4000-8000-000000000002', winter: 'f4200000-0000-4000-8000-000000000003', empty: 'f4200000-0000-4000-8000-000000000004' };
type Folder = { color_key: string | null; pinned: boolean; pinned_at: string | null; archived: boolean; archived_at: string | null; group_id: string | null; sort_key: number | null; row_version: number };
type Paper = { id: string; title: string; output_type: 'selection' | 'shortlist' | 'final'; latest_ready_version_id: string | null; latest_ready_version_no: number | null; updated_at: string };
type Row = { id: string; name: string; client: string | null; workspace: string | null; papers: Paper[]; folder: Folder };
const paper = (id: string, title: string, output_type: Paper['output_type'], version: number | null): Paper => ({ id, title, output_type,
  latest_ready_version_id: version ? `${id}-v${version}` : null, latest_ready_version_no: version, updated_at: stamp });
const blank = (): Folder => ({ color_key: null, pinned: false, pinned_at: null, archived: false, archived_at: null, group_id: null, sort_key: null, row_version: 0 });

async function fixture(page: Page) {
  const rows: Row[] = [
    { id: ids.spring, name: 'Synthetic Spring Campaign', client: 'Synthetic North Client', workspace: 'f4200000-0000-4000-8000-0000000000d1', folder: blank(),
      papers: [paper('f4200000-0000-4000-8000-0000000000a1', 'Kitchen hero cut', 'shortlist', 2), paper('f4200000-0000-4000-8000-0000000000a2', 'Selection', 'selection', 1), paper('f4200000-0000-4000-8000-0000000000a3', 'Final Cast', 'final', null)] },
    { id: ids.autumn, name: 'Synthetic Autumn Film', client: 'Synthetic South Client', workspace: 'f4200000-0000-4000-8000-0000000000d2', folder: blank(),
      papers: [paper('f4200000-0000-4000-8000-0000000000b1', 'Selection', 'selection', 3)] },
    { id: ids.winter, name: 'Synthetic Winter Promo', client: null, workspace: null, folder: blank(), papers: [] },
    { id: ids.empty, name: 'Synthetic Summer Drama', client: 'Synthetic West Client', workspace: null, folder: blank(), papers: [] },
  ];
  const groups: { id: string; name: string; color_key: string; sort_key: number; archived: boolean; archived_at: string | null; row_version: number; updated_at: string }[] = [];
  const writes: { path: string; body: Record<string, unknown> }[] = []; const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const dto = (row: Row, q = '') => {
    const hit = (item: Paper) => Boolean(q) && item.title.toLowerCase().includes(q.toLowerCase());
    const papers = [...row.papers].sort((a, b) => Number(hit(b)) - Number(hit(a)));
    return { id: row.id, name: row.name, presentation_type: 'casting', client_id: row.client ? `${row.id}-client` : null, client_name: row.client, client_logo_asset_id: row.id === ids.spring ? logoId : null,
      row_version: 1, client_row_version: row.client ? 1 : null, casting_workspace_id: row.workspace, can_edit: true, folder: { ...row.folder },
      workspace_updated_at: row.workspace ? stamp : null, presentations: papers, presentation_count: papers.length, matched_presentation_ids: papers.filter(hit).map(item => item.id) };
  };
  const order = (a: Row, b: Row) => Number(b.folder.pinned) - Number(a.folder.pinned) || (a.folder.sort_key ?? 1e9) - (b.folder.sort_key ?? 1e9) || a.id.localeCompare(b.id);
  const groupDto = (group: typeof groups[number]) => { const inside = rows.filter(row => row.folder.group_id === group.id && !row.folder.archived).sort(order);
    return { ...group, project_count: inside.length, projects: inside.slice(0, 6).map(row => ({ id: row.id, name: row.name })) }; };
  await page.route('**/api/**', async route => {
    const request = route.request(); const url = new URL(request.url()); const path = url.pathname; const method = request.method();
    const ok = (data: unknown, status = 200) => route.fulfill({ status, json: { request_id: 'synthetic-folders', data } });
    const list = (data: unknown[]) => route.fulfill({ json: { request_id: 'synthetic-folders', data, page: { next_cursor: null } } });
    const body = method === 'GET' ? {} : request.postDataJSON() as Record<string, unknown>;
    if (method !== 'GET') writes.push({ path, body });
    if (path === '/api/session') return ok({ mode: 'supabase', actor: { id: 'synthetic-folders', name: 'Synthetic Producer',
      capabilities: ['projects.read', 'projects.write', 'workspaces.read', 'workspaces.write', 'presentations.generate'], upload_purposes: [] }, actors: [] });
    if (path === `/api/v1/media/${logoId}/content`) return route.fulfill({ status: 200, contentType: 'image/png', body: PNG });
    if (path === '/api/v1/presentation-types') return ok([{ key: 'casting', label: 'Casting', status: 'available' }]);
    if (path === '/api/v1/project-folders') {
      const q = url.searchParams.get('q') ?? ''; const view = url.searchParams.get('view') ?? 'active'; const group = url.searchParams.get('group_id'); const all = url.searchParams.get('scope') === 'all';
      const shown = rows.filter(row => row.folder.archived === (view === 'archived'))
        .filter(row => all || view === 'archived' || row.folder.group_id === group)
        .filter(row => !q || `${row.name} ${row.client ?? ''}`.toLowerCase().includes(q.toLowerCase()) || row.papers.some(item => item.title.toLowerCase().includes(q.toLowerCase())))
        .sort(order);
      return list(shown.map(row => dto(row, q)));
    }
    if (path === '/api/v1/project-groups' && method === 'GET') return list(groups.filter(group => group.archived === (url.searchParams.get('view') === 'archived')).map(groupDto));
    if (path === '/api/v1/project-groups' && method === 'POST') {
      const group = { id: `f4200000-0000-4000-8000-0000000000e${groups.length + 1}`, name: String(body.name), color_key: 'neutral', sort_key: (groups.length + 1) * 1024, archived: false, archived_at: null, row_version: 1, updated_at: stamp };
      groups.push(group); return ok(groupDto(group), 201);
    }
    const groupPatch = /^\/api\/v1\/project-groups\/([^/]+)$/u.exec(path);
    if (groupPatch && method === 'PATCH') {
      const group = groups.find(item => item.id === groupPatch[1])!;
      if ('archived' in body) { group.archived = Boolean(body.archived); group.archived_at = body.archived ? stamp : null;
        if (body.archived) for (const row of rows) if (row.folder.group_id === group.id) row.folder = { ...row.folder, group_id: null, sort_key: null }; }
      if ('name' in body) group.name = String(body.name);
      if ('color_key' in body) group.color_key = String(body.color_key);
      group.row_version += 1; return ok(groupDto(group));
    }
    const workspace = /^\/api\/v1\/workspaces\/([^/]+)$/u.exec(path);
    if (workspace && method === 'GET') return ok({ id: workspace[1], project_id: rows.find(row => row.workspace === workspace[1])?.id, title: 'Casting', module: 'casting',
      logo_asset_id: null, logo_placement: 'cover', active_output: 'selection', row_version: 1, draft_revision: 1, has_unpublished_changes: false, created_at: stamp, updated_at: stamp });
    const folder = /^\/api\/v1\/projects\/([^/]+)\/folder$/u.exec(path);
    if (folder && method === 'PATCH') {
      const row = rows.find(item => item.id === folder[1])!;
      if (body.row_version !== row.folder.row_version) return route.fulfill({ status: 409, json: { request_id: 'x', error: { code: 'STALE_RESOURCE_VERSION', message: 'Stale.' } } });
      const next = { ...row.folder, row_version: row.folder.row_version + 1 };
      if ('color_key' in body) next.color_key = body.color_key as string | null;
      if ('pinned' in body) { next.pinned = Boolean(body.pinned); next.pinned_at = body.pinned ? stamp : null; }
      if ('archived' in body) { next.archived = Boolean(body.archived); next.archived_at = body.archived ? stamp : null; }
      if ('group_id' in body) { next.group_id = body.group_id as string | null; next.sort_key = null; }
      row.folder = next;
      const anchor = (body.before_id ?? body.after_id) as string | undefined;
      if (anchor) {
        const place = rows.filter(item => !item.folder.archived && item.folder.group_id === next.group_id && item.id !== row.id).sort(order);
        place.splice(place.findIndex(item => item.id === anchor) + (body.after_id ? 1 : 0), 0, row);
        place.forEach((item, index) => { item.folder = { ...item.folder, sort_key: (index + 1) * 1024 }; });
      }
      return ok(dto(row));
    }
    const members = /^\/api\/v1\/projects\/([^/]+)\/members$/u.exec(path);
    if (members && method === 'GET') return ok({ project_id: members[1], can_manage: true, invitations: [], members: [{ principal_id: 'synthetic-folders', name: 'Synthetic Producer',
      email: 'producer@example.invalid', kind: 'internal', role: 'manager', expires_at: null, status: 'active', source: 'creator', invited_by: null, last_active_at: stamp, row_version: 1,
      is_self: true, can_change_role: false, can_change_expiry: false, can_revoke: false }] });
    const invite = /^\/api\/v1\/projects\/([^/]+)\/invitations$/u.exec(path);
    if (invite && method === 'POST') return ok({ invitation: { id: 'f4200000-0000-4000-8000-0000000000f1', project_id: invite[1], email: body.email, label: 'guest', role: body.role,
      access_expires_at: body.access_expires_at ?? null, invite_expires_at: '2026-12-19T09:00:00Z', status: 'pending', message: null, invited_by: { id: 'synthetic-folders', name: 'Synthetic Producer' },
      created_at: stamp, accepted_at: null, row_version: 1 }, invite_url: 'https://example.invalid/invite/synthetic-token' }, 201);
    return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Synthetic route unavailable.' } } });
  });
  return { rows, groups, writes, errors };
}

const names = (page: Page) => page.locator('.folder-grid .fc:not(.fc-group) h2');
const folder = (page: Page, name: string) => page.locator('.folder-grid .fc').filter({ has: page.getByRole('heading', { name, exact: true }) });

test('projects are standalone folders; papers are the saved presentations and open the workspace on their lane', async ({ page }) => {
  const state = await fixture(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/projects');
  await expect(names(page)).toHaveText(['Synthetic Spring Campaign', 'Synthetic Autumn Film', 'Synthetic Winter Promo', 'Synthetic Summer Drama']);
  await expect(page.getByRole('navigation', { name: 'Jump to' })).toBeVisible();
  // No text block or action bar under the folder: the name is on the tab and the flap.
  await expect(page.locator('.fc-body, .fc-foot, .fa-bar')).toHaveCount(0);
  // No Everyone wordmark on the folders: the linked client's logo sits there, and nothing when there is no logo.
  await expect(page.locator('.pf-wordmark')).toHaveCount(0);
  await expect(folder(page, 'Synthetic Spring Campaign').locator('.pf-logo')).toHaveAttribute('src', `/api/v1/media/${logoId}/content`);
  await expect(folder(page, 'Synthetic Autumn Film').locator('.pf-logo')).toHaveCount(0);
  await expect(folder(page, 'Synthetic Winter Promo').locator('.pf-logo')).toHaveCount(0);
  await expect(folder(page, 'Synthetic Spring Campaign').locator('.pf-tab-text')).toHaveText('Synthetic Spring Campaign');
  const spring = page.getByRole('list', { name: 'Presentations in Synthetic Spring Campaign' });
  await expect(spring.getByRole('link')).toHaveCount(3);
  await page.mouse.move(5, 5); await page.waitForTimeout(400);
  await folder(page, 'Synthetic Autumn Film').screenshot({ path: 'test-results/projects-folder-tab.png' });
  await folder(page, 'Synthetic Spring Campaign').screenshot({ path: 'test-results/projects-folder-tab-green.png' });
  await folder(page, 'Synthetic Spring Campaign').hover();
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'test-results/projects-folders-hover.png' });
  await expect(spring.getByRole('link', { name: 'Open Kitchen hero cut v2 in the workspace' }))
    .toHaveAttribute('href', `/projects/${ids.spring}/casting/f4200000-0000-4000-8000-0000000000d1/shortlist`);
  await expect(spring.getByRole('link', { name: 'Open Final Cast in the workspace' })).toHaveAttribute('href', /\/final$/u);
  // A click chooses the folder and shows its details, whose one action is "Open project" (owner 2026-12-06); a double
  // click opens the project overview too, never the workspace (and never creates one).
  await page.getByRole('button', { name: 'Show details for Synthetic Autumn Film' }).click();
  await expect(page.getByRole('complementary').getByText('Synthetic South Client').first()).toBeVisible();
  await expect(folder(page, 'Synthetic Autumn Film')).toHaveAttribute('data-chosen', 'true');
  // Clicking the chosen folder again closes its details and deselects it; another click brings them back.
  await page.getByRole('button', { name: 'Show details for Synthetic Autumn Film' }).click();
  await expect(page.getByRole('complementary').getByText('Synthetic South Client')).toHaveCount(0);
  await expect(folder(page, 'Synthetic Autumn Film')).not.toHaveAttribute('data-chosen', 'true');
  await page.waitForTimeout(600); // keep the next click out of the double-click window
  await page.getByRole('button', { name: 'Show details for Synthetic Autumn Film' }).click();
  await expect(page.getByRole('complementary').getByText('Synthetic South Client').first()).toBeVisible();
  await expect(folder(page, 'Synthetic Autumn Film')).toHaveAttribute('data-chosen', 'true');
  await expect(page.getByRole('complementary').getByRole('link', { name: 'Open project Synthetic Autumn Film' })).toHaveAttribute('href', `/projects/${ids.autumn}`);
  await expect(page.getByRole('complementary').getByText(/Resume casting|Start casting|Shared project overview/u)).toHaveCount(0);
  await page.getByRole('button', { name: 'Show details for Synthetic Autumn Film' }).dblclick();
  await expect(page).toHaveURL(new RegExp(`/projects/${ids.autumn}$`, 'u'));
  expect(state.writes).toEqual([]); expect(state.errors).toEqual([]);
});

test('folder text scales with the card size so it stays readable', async ({ page }) => {
  await fixture(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/projects');
  await expect(names(page)).toHaveCount(4);
  const size = async () => folder(page, 'Synthetic Spring Campaign').locator('.pf-name').evaluate(node => parseFloat(getComputedStyle(node).fontSize));
  await page.getByRole('button', { name: 'Card size' }).click();
  await page.getByRole('dialog', { name: 'Card size' }).getByRole('radio', { name: '2 across' }).click();
  await page.keyboard.press('Escape');
  const large = await size();
  await page.getByRole('button', { name: 'Card size' }).click();
  await page.getByRole('dialog', { name: 'Card size' }).getByRole('radio', { name: '5 across' }).click();
  await page.keyboard.press('Escape');
  const small = await size();
  expect(large).toBeGreaterThan(small * 1.5);
  expect(small).toBeGreaterThanOrEqual(14);
});

test('big folders scale as a whole: at every card size the open flap stays in its cell, the folder fits the window and text keeps its proportion', async ({ page }) => {
  await fixture(page);
  await page.setViewportSize({ width: 2560, height: 1300 });
  await page.goto('/projects');
  await expect(names(page)).toHaveCount(4);
  const ratios: number[] = [];
  for (const across of [2, 3, 4, 6]) {
    await page.getByRole('button', { name: 'Card size' }).click();
    await page.getByRole('dialog', { name: 'Card size' }).getByRole('radio', { name: `${across} across` }).click();
    await page.keyboard.press('Escape');
    const target = folder(page, 'Synthetic Autumn Film');
    await target.hover(); await page.waitForTimeout(600);
    const cell = (await target.locator('xpath=ancestor::li[1]').boundingBox())!;
    const flap = (await target.locator('.pf-front').boundingBox())!;
    const card = (await target.boundingBox())!;
    expect(flap.x, `${across} across: flap left edge`).toBeGreaterThanOrEqual(cell.x - cell.width * 0.03);
    expect(flap.x + flap.width, `${across} across: flap right edge`).toBeLessThanOrEqual(cell.x + cell.width * 1.03);
    expect(card.height, `${across} across: folder fits the window`).toBeLessThanOrEqual(1300);
    const name = await target.locator('.pf-name').evaluate(node => parseFloat(getComputedStyle(node).fontSize));
    const width = await target.locator('.pf').evaluate(node => node.getBoundingClientRect().width);
    ratios.push(name / width);
    if (across === 2) await page.screenshot({ path: 'test-results/projects-folders-big.png' });
    await page.mouse.move(5, 5);
  }
  // Same proportion at every size (only very small folders use the readable minimum).
  expect(Math.max(...ratios) / Math.min(...ratios)).toBeLessThan(1.1);
});

test('search dims non-matching folders in place, raises the matching papers, and clearing restores every folder', async ({ page }) => {
  const state = await fixture(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/projects');
  await expect(names(page)).toHaveCount(4);
  const box = page.getByRole('searchbox', { name: 'Search projects, clients or presentations' });
  await box.pressSequentially('kitchen', { delay: 30 });
  await expect(page.locator('.fc[data-search="match"]')).toHaveCount(1);
  await expect(page.locator('.fc[data-search="dim"]')).toHaveCount(3);
  await expect(names(page)).toHaveCount(4);
  const hit = page.locator('.fc[data-search="match"] .pf-paper[data-hit]');
  await expect(hit).toHaveCount(1);
  await expect(hit.getByRole('link')).toHaveAccessibleName('Open Kitchen hero cut v2 in the workspace (matches the search)');
  await expect(page.getByRole('status').filter({ hasText: 'matches' })).toHaveText('1 project matches “kitchen”');
  await page.waitForTimeout(600);
  await page.screenshot({ path: 'test-results/projects-folders-search.png' });
  await box.fill('south');
  await expect(page.locator('.fc[data-search="match"] h2')).toHaveText(['Synthetic Autumn Film']);
  await expect(page.locator('.fc[data-search="match"] .pf-paper[data-hit]')).toHaveCount(0);
  await box.press('Escape');
  await expect(box).toHaveValue('');
  await expect(page.locator('.fc[data-search="none"]')).toHaveCount(4);
  expect(state.writes).toEqual([]); expect(state.errors).toEqual([]);
});

test('Grid and List with card size and row height are kept in this browser', async ({ page }) => {
  await fixture(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/projects');
  await expect(names(page)).toHaveCount(4);
  const search = await page.getByRole('searchbox', { name: 'Search projects, clients or presentations' }).locator('xpath=ancestor::label[1]').boundingBox();
  const toolbar = await page.locator('.folder-toolbar').boundingBox();
  const filter = await page.getByRole('button', { name: 'Card size' }).boundingBox();
  expect(search!.width).toBeGreaterThan(toolbar!.width * 0.5);
  expect(filter!.x - (search!.x + search!.width)).toBeLessThan(80);
  await page.getByRole('button', { name: 'Card size' }).click();
  await page.getByRole('dialog', { name: 'Card size' }).getByRole('radio', { name: '3 across' }).click();
  await expect(page.locator('.folder-grid')).toHaveAttribute('data-cols', '3');
  await page.keyboard.press('Escape');
  await page.getByRole('group', { name: 'Project layout' }).getByRole('button', { name: 'List' }).click();
  await expect(page.locator('.folder-list')).toBeVisible();
  await page.getByRole('button', { name: 'Row height' }).click();
  await page.getByRole('dialog', { name: 'Row height' }).getByRole('radio', { name: /^Detailed/u }).click();
  await expect(page.locator('.folder-list')).toHaveAttribute('data-density', '3');
  await page.keyboard.press('Escape');
  await expect(page.locator('.fr').first().locator('.fr-chip')).toHaveCount(3);
  await page.reload();
  await expect(page.locator('.folder-list')).toHaveAttribute('data-density', '3');
  await page.getByRole('group', { name: 'Project layout' }).getByRole('button', { name: 'Grid' }).click();
  await expect(page.locator('.folder-grid')).toHaveAttribute('data-cols', '3');
});

test('right-click actions: colour, pin, reorder, archive with undo; Ctrl/Shift choose several and group or ungroup them', async ({ page }) => {
  const state = await fixture(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/projects');
  await expect(names(page)).toHaveCount(4);
  const menu = (title: string) => page.getByRole('toolbar', { name: title });

  // Colour (team-wide) from the right-click bar.
  await folder(page, 'Synthetic Autumn Film').click({ button: 'right' });
  await menu('Synthetic Autumn Film').getByRole('button', { name: 'Folder colour' }).click();
  await page.getByRole('dialog', { name: 'Folder colour' }).getByRole('radio', { name: 'Violet' }).click();
  await expect.poll(() => state.writes.at(-1)).toEqual({ path: `/api/v1/projects/${ids.autumn}/folder`, body: { row_version: 0, color_key: 'violet' } });
  await expect(folder(page, 'Synthetic Autumn Film').locator('.pf')).toHaveAttribute('data-color', 'violet');

  // Pin: Summer jumps to the front.
  await folder(page, 'Synthetic Summer Drama').click({ button: 'right' });
  await menu('Synthetic Summer Drama').getByRole('button', { name: 'Pin to the top' }).click();
  await expect(names(page).first()).toHaveText('Synthetic Summer Drama');

  // The keyboard opens the same bar (Shift+F10 on the focused folder); Winter moves earlier.
  await page.getByRole('button', { name: 'Show details for Synthetic Winter Promo' }).focus();
  await page.keyboard.press('Shift+F10');
  await menu('Synthetic Winter Promo').getByRole('button', { name: 'Move earlier' }).click();
  await expect(names(page)).toHaveText(['Synthetic Summer Drama', 'Synthetic Spring Campaign', 'Synthetic Winter Promo', 'Synthetic Autumn Film']);

  // Ctrl adds, Shift extends; the dock shows how many are chosen.
  await page.getByRole('button', { name: 'Show details for Synthetic Spring Campaign' }).click();
  await page.getByRole('button', { name: 'Show details for Synthetic Autumn Film' }).click({ modifiers: ['Control'] });
  await expect(page.locator('.fc[data-chosen]')).toHaveCount(2);
  await expect(page.getByRole('region', { name: 'Chosen folders' })).toContainText('2 chosen');
  await page.getByRole('button', { name: 'Show details for Synthetic Summer Drama' }).click();
  await page.getByRole('button', { name: 'Show details for Synthetic Winter Promo' }).click({ modifiers: ['Shift'] });
  await expect(page.locator('.fc[data-chosen] h2')).toHaveText(['Synthetic Summer Drama', 'Synthetic Spring Campaign', 'Synthetic Winter Promo']);
  await page.keyboard.press('Escape');
  await expect(page.locator('.fc[data-chosen]')).toHaveCount(0);

  // Group two chosen folders into a new group from the right-click bar.
  await page.getByRole('button', { name: 'Show details for Synthetic Spring Campaign' }).click();
  await page.getByRole('button', { name: 'Show details for Synthetic Autumn Film' }).click({ modifiers: ['Control'] });
  await folder(page, 'Synthetic Autumn Film').click({ button: 'right' });
  await menu('2 chosen').getByRole('button', { name: 'Group 2 into a new group…' }).click();
  const name = page.getByRole('dialog', { name: 'Group 2 folders' });
  await name.getByLabel('Group name').fill('Q1 shoots');
  await name.getByRole('button', { name: 'Create group' }).click();
  await expect(page.locator('.fc-group h2')).toHaveText(['Q1 shoots']);
  await expect(names(page)).toHaveText(['Synthetic Summer Drama', 'Synthetic Winter Promo']);
  await page.mouse.move(5, 5); await page.waitForTimeout(1200);
  await page.screenshot({ path: 'test-results/projects-folders-group.png' });
  // Double click opens the group.
  await page.getByRole('button', { name: 'Group Q1 shoots' }).dblclick();
  await expect(page).toHaveURL(/\?group=/u);
  await expect(names(page)).toHaveText(['Synthetic Spring Campaign', 'Synthetic Autumn Film']);
  await page.getByRole('navigation', { name: 'Folder location' }).getByRole('link', { name: 'Projects' }).click();
  await expect(names(page)).toHaveCount(2);
  // Ungroup: the group goes away and its projects return.
  await page.locator('.fc-group').click({ button: 'right' });
  await menu('Group Q1 shoots').getByRole('button', { name: 'Ungroup…' }).click();
  await page.getByRole('alertdialog', { name: 'Ungroup Q1 shoots?' }).getByRole('button', { name: 'Ungroup' }).click();
  await expect(page.locator('.fc-group')).toHaveCount(0);
  await expect(names(page)).toHaveCount(4);

  // Archive asks first, then offers Undo.
  await folder(page, 'Synthetic Autumn Film').click({ button: 'right' });
  await menu('Synthetic Autumn Film').getByRole('button', { name: 'Archive…' }).click();
  await page.getByRole('alertdialog', { name: 'Archive Synthetic Autumn Film?' }).getByRole('button', { name: 'Archive folder' }).click();
  await expect(names(page)).not.toContainText(['Synthetic Autumn Film']);
  await page.getByRole('button', { name: 'Undo' }).last().click();
  await expect(names(page)).toContainText(['Synthetic Autumn Film']);
  expect(state.writes.filter(write => write.body.archived !== undefined && write.path.includes('/folder')).map(write => write.body.archived)).toEqual([true, false]);
  expect(state.errors).toEqual([]);
});

test('reduced motion keeps every state without tilt or pulses', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await fixture(page);
  await page.goto('/projects');
  await expect(names(page)).toHaveCount(4);
  await page.getByRole('searchbox', { name: 'Search projects, clients or presentations' }).fill('kitchen');
  await expect(page.locator('.fc[data-search="match"]')).toHaveCount(1);
  await expect(page.locator('.pf-pulse')).toHaveCount(0);
});

test('right-click Invite people opens the project members popup with the invite form ready', async ({ page }) => {
  const state = await fixture(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/projects');
  await folder(page, 'Synthetic Autumn Film').click({ button: 'right' });
  await page.getByRole('toolbar', { name: 'Synthetic Autumn Film' }).getByRole('button', { name: 'Invite people' }).click();
  const dialog = page.getByRole('dialog', { name: 'People in Synthetic Autumn Film' });
  await expect(dialog.getByText('Synthetic Producer (you)')).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Invite people' })).toBeVisible();
  await dialog.getByLabel('Email addresses').fill('guest@example.invalid');
  await dialog.getByRole('button', { name: 'Create invite link' }).click();
  await expect(dialog.locator('[data-invite-email="guest@example.invalid"]')).toBeVisible();
  expect(state.writes.find(item => item.path === `/api/v1/projects/${ids.autumn}/invitations`)?.body).toMatchObject({ email: 'guest@example.invalid' });
  await dialog.getByRole('button', { name: 'Done' }).last().click();
  await expect(dialog).toHaveCount(0);
  expect(state.errors).toEqual([]);
});

test('Ctrl/Cmd+G groups the chosen folders and Ctrl/Cmd+Shift+G ungroups; not while typing; "?" lists the shortcuts (package K)', async ({ page }) => {
  await fixture(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/projects');
  await expect(names(page)).toHaveCount(4);
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
  await page.getByRole('button', { name: 'Show details for Synthetic Spring Campaign' }).click();
  await page.getByRole('button', { name: 'Show details for Synthetic Autumn Film' }).click({ modifiers: [mod] });
  // Typing in the search keeps the browser's own keys.
  await page.getByRole('searchbox').first().focus(); await page.keyboard.press(`${mod}+g`);
  await expect(page.getByRole('dialog', { name: 'Group 2 folders' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Show details for Synthetic Autumn Film' }).focus();
  await page.keyboard.press(`${mod}+g`);
  const name = page.getByRole('dialog', { name: 'Group 2 folders' });
  await name.getByLabel('Group name').fill('Keyboard group'); await name.getByRole('button', { name: 'Create group' }).click();
  await expect(page.locator('.fc-group h2')).toHaveText(['Keyboard group']);
  await page.getByRole('button', { name: 'Group Keyboard group' }).click();
  await page.keyboard.press(`${mod}+Shift+G`);
  await page.getByRole('alertdialog', { name: 'Ungroup Keyboard group?' }).getByRole('button', { name: 'Ungroup' }).click();
  await expect(page.locator('.fc-group')).toHaveCount(0);
  await page.locator('body').click({ position: { x: 2, y: 2 } }); await page.keyboard.press('?');
  const list = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(list).toContainText(process.platform === 'darwin' ? '⌘' : 'Ctrl'); await expect(list).toContainText('Group the selected folders, side panels or slides');
  await page.screenshot({ path: 'test-results/wp-k-shortcuts-list-1440.png' });
});
