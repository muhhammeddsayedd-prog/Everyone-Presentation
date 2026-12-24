import { expect, test, type Page, type Route } from '@playwright/test';

// c25 private projects (owner 2026-12-24): the Projects page's "Which projects" dropdown and Sort, Hide for me / Show
// again, archive only for the owner, the owner mark; the invite modal (colleague added at once vs guest link with a
// required 30-day end and no Manager); the Owner badge and Transfer ownership; the bell's access notices; and
// Settings → People for admins only. Every record is invented and the API is mocked from the c25 contract
// (docs/audits/2026-12-24-c25-private-access-spec.md); this is not live-backend evidence.
const id = (n: number) => `c2500000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const stamp = '2026-12-24T09:00:00.000Z';
const me = { id: id(900), name: 'Nadia Producer', email: 'nadia@everyone.film' };
const other = { principal_id: id(901), name: 'Omar Lead' };
const done = { is_new: false, welcome_completed_at: stamp, checklist_dismissed_at: stamp, tours: { workspace: stamp, cast: stamp, presentation: stamp, share: stamp, library: stamp }, dismissed_tips: [], row_version: 3, updated_at: stamp };

type Row = { id: string; name: string; mine: boolean; hidden: boolean; archived: boolean; role: 'viewer' | 'editor' | 'manager'; version: number };
const err = (route: Route, status: number, code: string, message: string) => route.fulfill({ status, json: { request_id: 'synthetic-c25', error: { code, message, details: {}, retryable: false } } });

async function mock(page: Page, options: { admin?: boolean } = {}) {
  const errors: string[] = []; const writes: { path: string; body: Record<string, unknown> }[] = []; const folderQueries: URLSearchParams[] = [];
  page.on('pageerror', error => errors.push(error.message));
  const rows: Row[] = [
    { id: id(1), name: 'Synthetic Harbour Film', mine: true, hidden: false, archived: false, role: 'manager', version: 1 },
    { id: id(2), name: 'Synthetic Desert Promo', mine: false, hidden: false, archived: false, role: 'editor', version: 1 },
    { id: id(3), name: 'Synthetic Quiet Teaser', mine: false, hidden: true, archived: false, role: 'viewer', version: 1 },
  ];
  const folderDto = (row: Row) => ({ id: row.id, name: row.name, presentation_type: 'casting', client_id: null, client_name: 'Synthetic Client', client_logo_asset_id: null, row_version: 1,
    client_row_version: null, casting_workspace_id: null, can_edit: row.role !== 'viewer',
    folder: { color_key: null, pinned: false, pinned_at: null, archived: row.archived, archived_at: null, group_id: null, sort_key: null, row_version: row.version, shared_row_version: row.version, hidden: row.hidden },
    workspace_updated_at: null, presentations: [], presentation_count: 0, matched_presentation_ids: [], labels: [],
    access: { role: row.role, source: row.mine ? 'creator' : 'invitation', is_owner: row.mine, owner: row.mine ? { principal_id: me.id, name: me.name } : { principal_id: other.principal_id, name: other.name },
      can_manage: row.role === 'manager', can_archive: row.mine } });
  // Members of the Harbour project: me (owner), a colleague and a guest.
  let ownerId = me.id; let ownerVersion = 4;
  const member = (principal: string, name: string, kind: 'internal' | 'external', role: string, extra: Record<string, unknown> = {}) => ({ principal_id: principal, name, email: `${name.split(' ')[0].toLowerCase()}@${kind === 'internal' ? 'everyone.film' : 'example.invalid'}`,
    kind, role, expires_at: kind === 'external' ? '2027-01-23T21:59:00.000Z' : null, status: 'active', source: 'invitation', invited_by: { id: me.id, name: me.name }, last_active_at: stamp, row_version: 1,
    is_self: principal === me.id, is_owner: principal === ownerId, can_change_role: principal !== ownerId, can_change_expiry: principal !== ownerId, can_revoke: principal !== ownerId,
    can_transfer: principal !== ownerId && kind === 'internal', ...extra });
  const members = () => ({ project_id: id(1), can_manage: true, invitations: [], owner: { principal_id: ownerId, name: ownerId === me.id ? me.name : other.name, row_version: ownerVersion },
    members: [member(me.id, me.name, 'internal', 'manager'), member(other.principal_id, other.name, 'internal', 'editor'), member(id(902), 'Gina Guest', 'external', 'viewer')] });
  const notices = [
    { id: id(701), kind: 'access_added', created_at: stamp, read_at: null, project: { id: id(2), name: 'Synthetic Desert Promo' }, actor: { name: other.name }, detail: { role: 'editor' } },
    { id: id(702), kind: 'ownership_transferred', created_at: stamp, read_at: null, project: { id: id(1), name: 'Synthetic Harbour Film' }, actor: { name: other.name }, detail: {} },
    { id: id(703), kind: 'access_removed', created_at: stamp, read_at: stamp, project: { id: id(4), name: 'Synthetic Old Spot' }, actor: { name: other.name }, detail: {} },
  ];
  const people = [
    { principal_id: me.id, name: me.name, email: me.email, kind: 'internal', is_admin: true, last_active_at: stamp, project_count: 2, owned_count: 1, guest_ends_at: null },
    { principal_id: other.principal_id, name: other.name, email: 'omar@everyone.film', kind: 'internal', is_admin: false, last_active_at: stamp, project_count: 3, owned_count: 2, guest_ends_at: null },
    { principal_id: id(903), name: 'Rami Colleague', email: 'rami@everyone.film', kind: 'internal', is_admin: false, last_active_at: null, project_count: 1, owned_count: 0, guest_ends_at: null },
    { principal_id: id(902), name: 'Gina Guest', email: 'gina@example.invalid', kind: 'external', is_admin: false, last_active_at: stamp, project_count: 1, owned_count: 0, guest_ends_at: '2027-01-23T21:59:00.000Z' },
  ];
  await page.route('**/api/**', async (route: Route) => {
    const request = route.request(); const url = new URL(request.url()); const path = url.pathname; const method = request.method();
    const ok = (data: unknown, status = 200, extra: Record<string, unknown> = {}) => route.fulfill({ status, json: { request_id: 'synthetic-c25', data, ...extra } });
    const body = method === 'GET' ? {} : (request.postDataJSON() ?? {}) as Record<string, unknown>;
    if (method !== 'GET') writes.push({ path, body });
    if (path === '/api/session') return ok({ mode: 'supabase', actor: { id: me.id, name: me.email, display_name: me.name, email: me.email, kind: 'internal',
      capabilities: ['projects.read', 'projects.write', 'workspaces.read', 'workspaces.write', 'settings.manage', 'presentations.generate', 'review_links.manage'], upload_purposes: [] }, actors: [] });
    if (path === '/api/v1/me/onboarding') return ok(done);
    if (path === '/api/v1/me/access') return ok({ principal_id: me.id, kind: 'internal', is_admin: Boolean(options.admin) });
    if (path === '/api/v1/presentation-types') return ok([{ key: 'casting', label: 'Casting', status: 'available' }]);
    if (path === '/api/v1/audience-presets') return ok([]);
    if (path === '/api/v1/settings') return ok({ template_version: '1.4.7', default_timezone: 'Africa/Cairo', default_review_expiry_days: 30, models: {}, row_version: 1 });
    if (path === '/api/v1/project-folders') {
      folderQueries.push(url.searchParams);
      const filter = url.searchParams.get('filter') ?? 'all'; const sort = url.searchParams.get('sort') ?? 'manual';
      const shown = rows.filter(row => !row.archived && (filter === 'hidden' ? row.hidden : !row.hidden) && (filter === 'mine' ? row.mine : filter === 'shared' ? !row.mine : true));
      if (sort === 'name') shown.sort((a, b) => a.name.localeCompare(b.name));
      return ok(shown.map(folderDto), 200, { page: { next_cursor: null } });
    }
    if (path === '/api/v1/project-groups') return ok([], 200, { page: { next_cursor: null } });
    const folder = /^\/api\/v1\/projects\/([^/]+)\/folder$/u.exec(path);
    if (folder && method === 'PATCH') {
      const row = rows.find(item => item.id === folder[1])!;
      if ('archived' in body && !row.mine) return err(route, 403, 'OWNER_REQUIRED', 'Only the owner or an admin can archive this project.');
      if ('hidden' in body) row.hidden = Boolean(body.hidden);
      if ('archived' in body) { row.archived = Boolean(body.archived); row.version += 1; }
      return ok(folderDto(row));
    }
    if (path === `/api/v1/projects/${id(1)}`) return ok({ ...folderDto(rows[0]) });
    if (path === `/api/v1/projects/${id(1)}/access`) return ok({ project_id: id(1), status: 'active', project_name: rows[0].name, role: 'manager', expires_at: null, inviter: null });
    if (path === `/api/v1/projects/${id(1)}/members`) return ok(members());
    if (path === `/api/v1/projects/${id(1)}/owner` && method === 'POST') {
      if (body.row_version !== ownerVersion) return err(route, 409, 'STALE_RESOURCE_VERSION', 'Stale.');
      ownerId = String(body.principal_id); ownerVersion += 1; return ok(members());
    }
    if (path === `/api/v1/projects/${id(1)}/invitations` && method === 'POST') {
      const email = String(body.email);
      const team = email.endsWith('@everyone.film');
      if (!team && body.role === 'manager') return err(route, 400, 'GUEST_ROLE_LIMIT', 'Guests can be viewer or editor.');
      if (!team && !body.access_expires_at) return err(route, 400, 'GUEST_END_REQUIRED', 'Guests need an end.');
      const invitation = { id: id(300 + writes.length), project_id: id(1), email, label: team ? 'team' : 'guest', role: body.role, access_expires_at: team ? null : body.access_expires_at,
        invite_expires_at: '2027-01-07T09:00:00.000Z', status: team && email.startsWith('rami') ? 'accepted' : 'pending', message: null, invited_by: { id: me.id, name: me.name }, created_at: stamp, accepted_at: null, row_version: 1 };
      if (team && email.startsWith('rami')) return ok({ invitation, invite_url: null, delivery: 'added', member: member(id(903), 'Rami Colleague', 'internal', String(body.role)) }, 201);
      return ok({ invitation, invite_url: `http://127.0.0.1/invite/synthetic-${writes.length}`, delivery: 'link', email_sent: !email.startsWith('nomail') }, 201);
    }
    if (path === `/api/v1/projects/${id(1)}/invite-scopes`) return ok({ folder: null, workspace: { id: id(1), name: rows[0].name, can_invite: true }, presentations: [] });
    if (path === '/api/v1/notifications' && method === 'GET') return route.fulfill({ json: { request_id: 'synthetic-c25', data: notices, unread_count: notices.filter(item => !item.read_at).length, page: { next_cursor: null } } });
    if (path === '/api/v1/notifications/read' && method === 'POST') { for (const item of notices) item.read_at = stamp; return ok({ unread_count: 0 }); }
    if (path === '/api/v1/admin/people') {
      if (!options.admin) return err(route, 403, 'ADMIN_REQUIRED', 'Admins only.');
      const kind = url.searchParams.get('kind') ?? 'all'; const q = (url.searchParams.get('q') ?? '').toLowerCase();
      return ok(people.filter(person => (kind === 'all' || (kind === 'team') === (person.kind === 'internal')) && (!q || `${person.name} ${person.email}`.toLowerCase().includes(q))), 200, { page: { next_cursor: null } });
    }
    const person = /^\/api\/v1\/admin\/people\/([^/]+)$/u.exec(path);
    if (person) { const found = people.find(item => item.principal_id === person[1])!;
      return ok({ person: found, access: [{ type: 'project', id: id(2), name: 'Synthetic Desert Promo', role: 'manager', source: 'creator', expires_at: null, invited_by: null, is_owner: true }], activity: [] }); }
    if (/^\/api\/v1\/admin\/people\/[^/]+\/transfer-projects$/u.test(path)) return ok({ moved: 2 });
    if (/^\/api\/v1\/admin\/people\/[^/]+\/remove$/u.test(path)) return body.transfer_to ? ok({ moved: 2, ended_projects: 3, ended_grants: 0 }) : err(route, 409, 'TRANSFER_TARGET_REQUIRED', 'Choose who receives them.');
    if (path === '/api/v1/admin/guests') return ok([{ principal_id: id(902), name: 'Gina Guest', email: 'gina@example.invalid', last_active_at: stamp, last_opened_at: stamp,
      access: [{ type: 'project', id: id(1), name: 'Synthetic Harbour Film', role: 'viewer', source: 'invitation', expires_at: '2027-01-23T21:59:00.000Z', invited_by: { id: me.id, name: me.name }, is_owner: false }] }], 200, { page: { next_cursor: null } });
    return err(route, 404, 'RESOURCE_NOT_FOUND', 'Synthetic route unavailable');
  });
  return { errors, writes, folderQueries, rows };
}

const names = (page: Page) => page.locator('.folder-grid .fc:not(.fc-group) h2');
const folder = (page: Page, name: string) => page.locator('.folder-grid .fc').filter({ has: page.getByRole('heading', { name, exact: true }) });

test('the view dropdown and Sort choose which projects and their order, and are kept in this browser', async ({ page }) => {
  const state = await mock(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/projects');
  await expect(names(page)).toHaveText(['Synthetic Harbour Film', 'Synthetic Desert Promo']);
  // Default: All, Last edited.
  expect(state.folderQueries.at(-1)?.get('filter')).toBe('all');
  expect(state.folderQueries.at(-1)?.get('sort')).toBe('last_edited');
  // The Filters panel note (the panel may be closed): the private-projects copy replaces the team-shared one.
  await expect(page.getByText(/Projects are private to the people invited to them/u)).toBeAttached();
  await expect(page.getByText(/shared with the team/u)).toHaveCount(0);
  // Not mine: the owner's name is on the folder; mine has no mark.
  await expect(folder(page, 'Synthetic Desert Promo').locator('.fc-owner')).toContainText(other.name);
  await expect(folder(page, 'Synthetic Harbour Film').locator('.fc-owner')).toHaveCount(0);

  await page.getByRole('button', { name: 'Which projects: All' }).click();
  await page.getByRole('menuitemradio', { name: 'My projects' }).click();
  await expect(names(page)).toHaveText(['Synthetic Harbour Film']);
  expect(state.folderQueries.at(-1)?.get('filter')).toBe('mine');
  await page.getByRole('button', { name: 'Which projects: My projects' }).click();
  await page.getByRole('menuitemradio', { name: 'Shared with me' }).click();
  await expect(names(page)).toHaveText(['Synthetic Desert Promo']);

  await page.getByRole('button', { name: 'Sort: Last edited' }).click();
  await expect(page.getByRole('menuitemradio', { name: 'My order' })).toBeVisible();
  await page.getByRole('menuitemradio', { name: 'Name A–Z' }).click();
  await expect.poll(() => state.folderQueries.at(-1)?.get('sort')).toBe('name');
  await page.screenshot({ path: 'test-results/c25-projects-choices.png' });

  await page.reload();
  await expect(page.getByRole('button', { name: 'Which projects: Shared with me' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sort: Name A–Z' })).toBeVisible();
  // An empty view says why, with a way back.
  await page.getByRole('button', { name: 'Which projects: Shared with me' }).click();
  await page.getByRole('menuitemradio', { name: 'Hidden' }).click();
  await expect(names(page)).toHaveText(['Synthetic Quiet Teaser']);
  expect(state.errors).toEqual([]);
});

test('Hide for me and Show again for everyone; Archive for everyone only for the owner', async ({ page }) => {
  const state = await mock(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/projects');
  await expect(names(page)).toHaveCount(2);
  const menu = (title: string) => page.getByRole('toolbar', { name: title });

  // Not the owner: Hide for me, no archive.
  await folder(page, 'Synthetic Desert Promo').click({ button: 'right' });
  await expect(menu('Synthetic Desert Promo').getByRole('button', { name: 'Hide for me' })).toBeVisible();
  await expect(menu('Synthetic Desert Promo').getByRole('button', { name: /Archive/u })).toHaveCount(0);
  // Not a Manager: no grouping offered either.
  await expect(menu('Synthetic Desert Promo').getByRole('button', { name: /group/iu })).toHaveCount(0);
  await menu('Synthetic Desert Promo').getByRole('button', { name: 'Hide for me' }).click();
  await expect(names(page)).toHaveText(['Synthetic Harbour Film']);
  expect(state.writes.at(-1)).toEqual({ path: `/api/v1/projects/${id(2)}/folder`, body: { row_version: 1, hidden: true } });

  // The owner: Archive for everyone, with a confirmation that says so.
  await page.keyboard.press('Escape');
  await folder(page, 'Synthetic Harbour Film').click({ button: 'right' });
  await expect(menu('Synthetic Harbour Film').getByRole('button', { name: 'Move to group…' })).toBeVisible();
  await menu('Synthetic Harbour Film').getByRole('button', { name: 'Archive for everyone…' }).click();
  const confirm = page.getByRole('alertdialog', { name: 'Archive Synthetic Harbour Film for everyone?' });
  await expect(confirm).toContainText('Hide for me');
  await confirm.getByRole('button', { name: 'Archive for everyone' }).click();
  await expect.poll(() => state.writes.at(-1)?.body).toEqual({ row_version: 1, archived: true });

  // Show again from Hidden.
  await page.getByRole('button', { name: 'Which projects: All' }).click();
  await page.getByRole('menuitemradio', { name: 'Hidden' }).click();
  await expect(names(page)).toHaveText(['Synthetic Desert Promo', 'Synthetic Quiet Teaser']);
  await folder(page, 'Synthetic Desert Promo').click({ button: 'right' });
  await menu('Synthetic Desert Promo').getByRole('button', { name: 'Show again' }).click();
  await expect(names(page)).toHaveText(['Synthetic Quiet Teaser']);
  expect(state.writes.at(-1)).toEqual({ path: `/api/v1/projects/${id(2)}/folder`, body: { row_version: 1, hidden: false } });
  expect(state.errors).toEqual([]);
});

test('inviting: a colleague is added at once; a guest gets a link, a 30-day end by default and no Manager role', async ({ page }) => {
  const state = await mock(page);
  await page.goto(`/projects/${id(1)}`);
  await page.locator('[data-members-panel]').getByRole('button', { name: 'Invite people' }).click();
  const dialog = page.getByRole('dialog', { name: 'Invite people' });
  const role = dialog.getByRole('combobox', { name: 'Role', exact: true });

  // A colleague: Manager is offered and team access doesn't end.
  await dialog.getByLabel('Email addresses').fill('rami@everyone.film');
  await expect(role.locator('option')).toHaveText(['Viewer', 'Editor', 'Manager']);
  await expect(dialog.getByText("Team access doesn't end")).toBeVisible();
  await role.selectOption('manager');
  await dialog.getByRole('button', { name: 'Invite', exact: true }).click();
  const added = dialog.locator('[data-invite-email="rami@everyone.film"]');
  await expect(added.getByText('Added', { exact: true })).toBeVisible();
  await expect(added.getByRole('button', { name: 'Copy link' })).toHaveCount(0);
  expect(state.writes.at(-1)?.body).toMatchObject({ email: 'rami@everyone.film', role: 'manager', access_expires_at: null });

  // A guest: Viewer/Editor only, Guest access ends defaults to 30 days, a copy-link row with the email state.
  await dialog.getByLabel('Email addresses').fill('casting.agent@example.invalid');
  await expect(role.locator('option')).toHaveText(['Viewer', 'Editor']);
  await expect(role).toHaveValue('editor');
  const ends = dialog.getByLabel('Guest access ends');
  await expect(ends).toHaveValue('30');
  await expect(ends.locator('option')).toHaveText(['In 7 days', 'In 30 days', 'In 90 days', 'Until a date']);
  await dialog.getByRole('button', { name: 'Invite', exact: true }).click();
  const guest = dialog.locator('[data-invite-email="casting.agent@example.invalid"]');
  await expect(guest.getByRole('button', { name: 'Copy link' })).toBeVisible();
  await expect(guest.getByText('Email sent')).toBeVisible();
  const body = state.writes.at(-1)!.body;
  expect(body).toMatchObject({ email: 'casting.agent@example.invalid', role: 'editor' });
  const days = (Date.parse(String(body.access_expires_at)) - Date.now()) / 86_400_000;
  expect(days).toBeGreaterThan(29); expect(days).toBeLessThan(31.1);

  // When the email could not be sent, the row says to copy the link.
  await dialog.getByLabel('Email addresses').fill('nomail@example.invalid');
  await dialog.getByRole('button', { name: 'Invite', exact: true }).click();
  await expect(dialog.locator('[data-invite-email="nomail@example.invalid"]').getByText('Email not sent — copy the link')).toBeVisible();
  await page.screenshot({ path: 'test-results/c25-invite.png' });
  expect(state.errors).toEqual([]);
});

test('People list: the Owner badge, no controls on the owner row, guests-only end dates and Transfer ownership', async ({ page }) => {
  const state = await mock(page);
  await page.goto(`/projects/${id(1)}`);
  const panel = page.locator('[data-members-panel]');
  const ownerRow = panel.locator(`[data-member="${me.id}"]`);
  await expect(ownerRow.getByText('Owner', { exact: true }).first()).toBeVisible();
  await expect(ownerRow.getByRole('combobox')).toHaveCount(0);
  await expect(ownerRow.getByRole('button')).toHaveCount(0);
  // Team access never ends: no End date button for the colleague; the guest has one.
  await expect(panel.locator(`[data-member="${other.principal_id}"]`).getByRole('button', { name: 'End date' })).toHaveCount(0);
  await expect(panel.locator(`[data-member="${id(902)}"]`).getByRole('button', { name: 'End date' })).toBeVisible();
  await expect(panel.locator(`[data-member="${id(902)}"]`).getByRole('button', { name: /Transfer ownership/u })).toHaveCount(0);

  await panel.getByRole('button', { name: `Transfer ownership to ${other.name}` }).click();
  const confirm = page.getByRole('alertdialog', { name: `Make ${other.name} the owner?` });
  await expect(confirm).toContainText(`${me.name} stays on the project as a Manager`);
  await confirm.getByRole('button', { name: 'Transfer ownership' }).click();
  await expect.poll(() => state.writes.at(-1)).toEqual({ path: `/api/v1/projects/${id(1)}/owner`, body: { principal_id: other.principal_id, row_version: 4 } });
  await expect(panel.locator(`[data-member="${other.principal_id}"]`).getByText('Owner', { exact: true }).first()).toBeVisible();
  expect(state.errors).toEqual([]);
});

test('the bell shows access notices with links, keeps them unread until Mark all as read', async ({ page }) => {
  const state = await mock(page);
  await page.goto('/projects');
  const bell = page.getByRole('button', { name: /^Notifications, 2 new/u });
  await expect(bell).toBeVisible();
  await bell.click();
  const panel = page.getByRole('dialog', { name: 'Notifications' });
  const list = panel.getByRole('region', { name: 'Access updates' });
  await expect(list.getByText(`${other.name} added you to Synthetic Desert Promo as Editor.`)).toBeVisible();
  await expect(list.getByText(`${other.name} made you the owner of Synthetic Harbour Film.`)).toBeVisible();
  await expect(list.getByText(`${other.name} removed your access to Synthetic Old Spot.`)).toBeVisible();
  await expect(list.getByRole('link', { name: 'Open project' })).toHaveCount(2);
  await panel.getByRole('button', { name: 'Mark all as read' }).click();
  await expect.poll(() => state.writes.at(-1)).toEqual({ path: '/api/v1/notifications/read', body: { all: true } });
  await expect(page.getByRole('button', { name: /^Notifications$/u })).toBeVisible();
  expect(state.errors).toEqual([]);
});

test('Settings → People is shown to admins only', async ({ page }) => {
  await mock(page, { admin: false });
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Audience presets' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'People', exact: true })).toHaveCount(0);
});

test('admins: People lists the firm, a person shows their access; removing someone who owns projects needs a receiver; Guests audit', async ({ page }) => {
  const state = await mock(page, { admin: true });
  await page.goto('/settings');
  const section = page.locator('#people');
  await expect(section.getByRole('heading', { name: 'People', exact: true })).toBeVisible();
  const list = section.getByRole('list', { name: 'People' });
  await expect(list.getByRole('button', { name: /^Open / })).toHaveCount(3);
  await expect(list.getByRole('button', { name: `Open ${me.name}` }).getByText('Admin')).toBeVisible();
  await section.getByRole('group', { name: 'Which people' }).getByRole('button', { name: 'Guests' }).click();
  await expect(list.getByRole('button', { name: /^Open / })).toHaveCount(1);
  await section.getByRole('group', { name: 'Which people' }).getByRole('button', { name: 'All' }).click();
  await expect(list.getByRole('button', { name: /^Open / })).toHaveCount(4);

  await list.getByRole('button', { name: `Open ${other.name}` }).click();
  const dialog = page.getByRole('dialog', { name: other.name });
  await expect(dialog.getByRole('list', { name: `What ${other.name} can open` })).toContainText('Synthetic Desert Promo');
  await dialog.getByRole('button', { name: 'Remove from everything' }).click();
  const remove = dialog.getByRole('button', { name: 'Remove from everything' });
  await expect(remove).toBeDisabled();
  await dialog.getByRole('radiogroup').getByText('Rami Colleague').click();
  await remove.click();
  await expect.poll(() => state.writes.at(-1)).toEqual({ path: `/api/v1/admin/people/${other.principal_id}/remove`, body: { transfer_to: id(903) } });
  await expect(dialog).toHaveCount(0);

  await section.getByRole('tab', { name: 'Guests' }).click();
  const guests = section.getByRole('list', { name: 'Guests' });
  await expect(guests).toContainText('Gina Guest');
  await expect(guests.getByRole('list', { name: 'What Gina Guest can open' })).toContainText(`Invited by ${me.name}`);
  await page.screenshot({ path: 'test-results/c25-admin-guests.png' });
  expect(state.errors).toEqual([]);
});
