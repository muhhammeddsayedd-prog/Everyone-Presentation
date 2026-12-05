import { expect, test, type Page } from '@playwright/test';

// Projects page folders (owner 2026-12-05, m42): projects as folders whose papers are saved presentations, a wide live
// search that dims non-matches in place and raises matching papers, Grid/List with card size and row height, and the
// folder action bar (colour, pin, move to a group, reorder, archive with undo, rename). Synthetic HTTP/DOM fixture with
// a small stateful folder API; no central records.
const stamp = '2026-12-05T09:00:00Z';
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
    return { id: row.id, name: row.name, presentation_type: 'casting', client_id: row.client ? `${row.id}-client` : null, client_name: row.client, client_logo_asset_id: null,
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
    return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Synthetic route unavailable.' } } });
  });
  return { rows, groups, writes, errors };
}

const names = (page: Page) => page.locator('.folder-grid .fc:not(.fc-group) .fc-body h2');

test('projects are folders whose papers are the saved presentations; hover opens the folder and a paper opens its version', async ({ page }) => {
  const state = await fixture(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/projects');
  await expect(names(page)).toHaveText(['Synthetic Spring Campaign', 'Synthetic Autumn Film', 'Synthetic Winter Promo', 'Synthetic Summer Drama']);
  // The top section stays: resume hero (when present) and Jump to.
  await expect(page.getByRole('navigation', { name: 'Jump to' })).toBeVisible();
  const spring = page.getByRole('list', { name: 'Presentations in Synthetic Spring Campaign' });
  await expect(spring.getByRole('link')).toHaveCount(2); // two ready versions; Final is not generated yet
  await expect(spring.getByRole('listitem')).toHaveCount(3);
  await page.locator('.fc').first().hover();
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'test-results/projects-folders-hover.png' });
  await expect(spring.getByRole('link', { name: 'Open Kitchen hero cut v2' })).toHaveAttribute('href', '/presentations/versions/f4200000-0000-4000-8000-0000000000a1-v2');
  // The folder flap opens the details panel, as the cover did.
  await page.getByRole('button', { name: 'Show details for Synthetic Autumn Film' }).click();
  await expect(page.getByRole('complementary').getByText('Synthetic South Client').first()).toBeVisible();
  expect(state.writes).toEqual([]); expect(state.errors).toEqual([]);
});

test('search dims non-matching folders in place, raises the matching papers, and clearing restores every folder', async ({ page }) => {
  const state = await fixture(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/projects');
  await expect(names(page)).toHaveCount(4);
  const box = page.getByRole('searchbox', { name: 'Search projects, clients or presentations' });
  await box.pressSequentially('kitchen', { delay: 30 });
  // Every folder stays in place; only Spring matches, through its paper title.
  await expect(page.locator('.fc[data-search="match"]')).toHaveCount(1);
  await expect(page.locator('.fc[data-search="dim"]')).toHaveCount(3);
  await expect(names(page)).toHaveCount(4);
  const hit = page.locator('.fc[data-search="match"] .pf-paper[data-hit]');
  await expect(hit).toHaveCount(1);
  await expect(hit.getByRole('link')).toHaveAccessibleName('Open Kitchen hero cut v2 (matches the search)');
  await expect(page.getByRole('status').filter({ hasText: 'matches' })).toHaveText('1 project matches “kitchen”');
  await page.waitForTimeout(600);
  await page.screenshot({ path: 'test-results/projects-folders-search.png' });
  // A client name match lights the folder without raising papers.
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
  // The search fills the row up to the icon buttons.
  const search = await page.getByRole('searchbox', { name: 'Search projects, clients or presentations' }).locator('xpath=ancestor::label[1]').boundingBox();
  const filter = await page.getByRole('button', { name: 'Card size' }).boundingBox();
  const toolbar = await page.locator('.folder-toolbar').boundingBox();
  expect(search!.width).toBeGreaterThan(toolbar!.width * 0.5);
  expect(filter!.x - (search!.x + search!.width)).toBeLessThan(80);
  await page.getByRole('button', { name: 'Card size' }).click();
  const size = page.getByRole('dialog', { name: 'Card size' });
  await size.getByRole('radio', { name: '3 across' }).click();
  await expect(page.locator('.folder-grid')).toHaveAttribute('data-cols', '3');
  await page.keyboard.press('Escape');
  await page.getByRole('group', { name: 'Project layout' }).getByRole('button', { name: 'List' }).click();
  await expect(page.locator('.folder-list')).toBeVisible();
  await page.getByRole('button', { name: 'Row height' }).click();
  await page.getByRole('dialog', { name: 'Row height' }).getByRole('radio', { name: /^Detailed/u }).click();
  await expect(page.locator('.folder-list')).toHaveAttribute('data-density', '3');
  await page.keyboard.press('Escape');
  await expect(page.locator('.fr').first().locator('.fr-chip')).toHaveCount(3);
  await page.screenshot({ path: 'test-results/projects-folders-list.png' });
  await page.reload();
  await expect(page.locator('.folder-list')).toHaveAttribute('data-density', '3');
  await page.getByRole('group', { name: 'Project layout' }).getByRole('button', { name: 'Grid' }).click();
  await expect(page.locator('.folder-grid')).toHaveAttribute('data-cols', '3');
});

test('the folder action bar colours, pins, moves, reorders and archives with undo', async ({ page }) => {
  const state = await fixture(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/projects');
  await expect(names(page)).toHaveCount(4);
  const bar = (name: string) => page.getByRole('toolbar', { name: `Actions for ${name}` });

  // Colour (team-wide).
  await page.locator('.fc').nth(1).hover();
  await bar('Synthetic Autumn Film').getByRole('button', { name: 'Folder colour for Synthetic Autumn Film' }).click();
  await page.getByRole('dialog', { name: 'Folder colour' }).getByRole('radio', { name: 'Violet' }).click();
  await expect.poll(() => state.writes.at(-1)).toEqual({ path: `/api/v1/projects/${ids.autumn}/folder`, body: { row_version: 0, color_key: 'violet' } });
  await expect(page.locator('.fc').nth(1).locator('.pf')).toHaveAttribute('data-color', 'violet');

  // Pin: Summer jumps to the front.
  await page.locator('.fc').nth(3).hover();
  await bar('Synthetic Summer Drama').getByRole('button', { name: 'Pin Synthetic Summer Drama' }).click();
  await expect(names(page).first()).toHaveText('Synthetic Summer Drama');

  // Reorder with the keyboard-reachable menu: Winter moves earlier (before Autumn).
  await page.locator('.fc').nth(3).hover();
  await bar('Synthetic Winter Promo').getByRole('button', { name: 'More actions for Synthetic Winter Promo' }).click();
  await page.getByRole('menuitem', { name: 'Move earlier' }).click();
  await expect(names(page)).toHaveText(['Synthetic Summer Drama', 'Synthetic Spring Campaign', 'Synthetic Winter Promo', 'Synthetic Autumn Film']);

  // Move into a new group: the group folder appears first and Spring leaves the top level.
  await bar('Synthetic Spring Campaign').getByRole('button', { name: 'More actions for Synthetic Spring Campaign' }).click();
  await page.getByRole('menuitem', { name: 'Move to group…' }).click();
  const move = page.getByRole('dialog', { name: 'Move Synthetic Spring Campaign' });
  await move.getByLabel('New group').check();
  await move.getByLabel('Group name').fill('Q1 shoots');
  await move.getByRole('button', { name: 'Move', exact: true }).click();
  await expect(page.locator('.fc-group h2')).toHaveText(['Q1 shoots']);
  await expect(names(page)).toHaveText(['Synthetic Summer Drama', 'Synthetic Winter Promo', 'Synthetic Autumn Film']);
  await page.waitForTimeout(1200); await page.mouse.move(5, 5);
  await page.screenshot({ path: 'test-results/projects-folders-group.png' });
  await page.getByRole('button', { name: 'Open group Q1 shoots' }).first().click();
  await expect(page).toHaveURL(/\?group=/u);
  await expect(names(page)).toHaveText(['Synthetic Spring Campaign']);
  await page.getByRole('navigation', { name: 'Folder location' }).getByRole('link', { name: 'Projects' }).click();
  await expect(names(page)).toHaveCount(3);

  // Archive asks first, then offers Undo.
  await page.locator('.fc').filter({ hasText: 'Synthetic Autumn Film' }).hover();
  await bar('Synthetic Autumn Film').getByRole('button', { name: 'More actions for Synthetic Autumn Film' }).click();
  await page.getByRole('menuitem', { name: 'Archive…' }).click();
  await page.getByRole('alertdialog', { name: 'Archive Synthetic Autumn Film?' }).getByRole('button', { name: 'Archive folder' }).click();
  await expect(names(page)).toHaveText(['Synthetic Summer Drama', 'Synthetic Winter Promo']);
  await page.getByRole('button', { name: 'Undo' }).last().click();
  await expect(names(page)).toContainText(['Synthetic Autumn Film']);
  expect(state.writes.filter(write => write.body.archived !== undefined).map(write => write.body.archived)).toEqual([true, false]);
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
