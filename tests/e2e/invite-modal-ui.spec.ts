import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

// Synthetic browser acceptance for the invite modal redesign (work package L): scope breadcrumb, email chips (paste
// many), one row with role and Invite, the message kept closed, five people then "+N more" opening Manage access, and a
// modal that never scrolls from 360 to 1920px wide with 50 members. Every record is invented and the API is mocked from
// the published contracts (m47 members, m69g scopes); this is not live-backend evidence.
const id = (n: number) => `c4700000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const project = { id: id(1), name: 'Synthetic Ramadan Film', client_id: null, client_name: 'Synthetic Client', client_logo_asset_id: null, row_version: 1,
  client_row_version: null, casting_workspace_id: null, can_edit: true, presentation_type: 'casting' };
const folder = { id: id(2), name: 'Synthetic Autumn Folder' };
const series = { id: id(3), title: 'Synthetic Final Cast' };
const stamp = '2026-12-08T10:00:00.000Z';
const manager = { id: id(901), name: 'Mona Manager' };
const done = { is_new: false, welcome_completed_at: stamp, checklist_dismissed_at: stamp, tours: { workspace: stamp, cast: stamp, presentation: stamp, share: stamp, library: stamp }, dismissed_tips: [], row_version: 3, updated_at: stamp };
const member = (n: number) => ({ principal_id: id(1000 + n), name: `Synthetic Person ${n}`, email: `person${n}@example.invalid`, kind: n % 3 ? 'external' : 'internal', role: n % 2 ? 'viewer' : 'editor',
  expires_at: null, status: 'active', source: 'invitation', invited_by: manager, last_active_at: stamp, row_version: 1, is_self: false, can_change_role: true, can_change_expiry: true, can_revoke: true });
const self = { ...member(0), principal_id: manager.id, name: manager.name, email: 'mona@everyone.film', kind: 'internal', role: 'manager', source: 'creator', is_self: true, can_change_role: false, can_change_expiry: false, can_revoke: false };
const membersOf = (count: number) => ({ project_id: project.id, can_manage: true, invitations: [], members: [self, ...Array.from({ length: count - 1 }, (_, index) => member(index + 1))] });
const scopeAccess = (scope: { type: string; id: string; name: string }) => ({ scope, can_manage: true, invitations: [], people: [{ grant_id: id(500), principal_id: id(501), name: 'Synthetic Folder Guest',
  email: 'fg@example.invalid', kind: 'external', role: 'viewer', expires_at: null, status: 'active', invited_by: manager, row_version: 1, is_self: false, can_revoke: true }] });

async function mock(page: Page, count = 50) {
  const errors: string[] = []; const posts: { path: string; body: Record<string, unknown> }[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/**', async (route: Route) => {
    const request = route.request(); const path = new URL(request.url()).pathname; const method = request.method();
    const ok = (data: unknown, status = 200) => route.fulfill({ status, json: { request_id: 'synthetic-invite-modal', data } });
    if (path === '/api/session') return ok({ mode: 'supabase', actor: { id: manager.id, name: 'mona@everyone.film', kind: 'internal',
      capabilities: ['projects.read', 'projects.write', 'workspaces.read', 'workspaces.write', 'cast.read', 'cast.upload', 'cast.write', 'presentations.generate', 'review_links.manage'], upload_purposes: [] }, actors: [] });
    if (path === '/api/v1/me/onboarding') return ok(done);
    if (path === `/api/v1/projects/${project.id}`) return ok(project);
    if (path === `/api/v1/projects/${project.id}/access`) return ok({ project_id: project.id, status: 'active', project_name: project.name, role: 'manager', expires_at: null, inviter: null });
    if (path === `/api/v1/projects/${project.id}/members`) return ok(membersOf(count));
    if (path === `/api/v1/projects/${project.id}/invite-scopes`) return ok({ folder: { ...folder, can_invite: true }, workspace: { id: project.id, name: project.name, can_invite: true },
      presentations: [{ ...series, can_invite: true }] });
    if (path === `/api/v1/folders/${folder.id}/access`) return ok(scopeAccess({ type: 'folder', ...folder }));
    if (path === `/api/v1/presentation-series/${series.id}/access`) return ok(scopeAccess({ type: 'presentation', id: series.id, name: series.title }));
    if (path.endsWith('/invitations') && method === 'POST') {
      const body = request.postDataJSON() as Record<string, unknown>; posts.push({ path, body });
      return ok({ invitation: { id: id(300 + posts.length), email: body.email, label: 'guest', role: body.role, access_expires_at: body.access_expires_at, invite_expires_at: '2026-12-22T10:00:00.000Z',
        status: 'pending', message: null, invited_by: manager, created_at: stamp, accepted_at: null, row_version: 1 }, invite_url: `http://127.0.0.1/invite/synthetic-${posts.length}` }, 201);
    }
    return route.fulfill({ status: 404, json: { request_id: 'synthetic-invite-modal', error: { code: 'RESOURCE_NOT_FOUND', message: 'Synthetic route unavailable', details: {}, retryable: false } } });
  });
  return { errors, posts };
}

async function open(page: Page): Promise<Locator> {
  await page.goto(`/projects/${project.id}`);
  await page.locator('[data-members-panel]').getByRole('button', { name: 'Invite people' }).click();
  const dialog = page.getByRole('dialog', { name: 'Invite people' });
  await expect(dialog.getByRole('list', { name: 'People with access' })).toBeVisible();
  return dialog;
}

/** The modal and its body: no scrollbar anywhere but the inner lists. */
async function expectNoModalScroll(dialog: Locator) {
  // Measure the settled layout: wait for the entry animations (not the endless loading pulse).
  await dialog.evaluate(element => Promise.all(element.getAnimations({ subtree: true }).filter(item => item.effect?.getTiming().iterations !== Infinity).map(item => item.finished)));
  const box = await dialog.evaluate(element => {
    const body = element.querySelector('.rsp-modal-body') as HTMLElement;
    return { body: body.scrollHeight - body.clientHeight, modal: element.scrollHeight - element.clientHeight, height: element.getBoundingClientRect().height };
  });
  expect(box.body, 'the modal body does not scroll').toBeLessThanOrEqual(1);
  expect(box.modal, 'the modal does not scroll').toBeLessThanOrEqual(1);
  return box.height;
}

test('pasting many addresses makes chips; Backspace and the chip button remove them', async ({ page }) => {
  const { errors } = await mock(page, 3);
  const dialog = await open(page);
  const field = dialog.getByLabel('Email addresses');
  await expect(field).toBeFocused();
  await page.evaluate(() => {
    const input = document.activeElement as HTMLInputElement; const data = new DataTransfer();
    data.setData('text/plain', 'One@Example.invalid; two@example.invalid\nthree@example.invalid, not-an-email one@example.invalid');
    input.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  const chips = dialog.getByRole('list', { name: 'Addresses to invite' }).getByRole('listitem');
  await expect(chips).toHaveText(['one@example.invalid', 'two@example.invalid', 'three@example.invalid', 'not-an-email']);
  await expect(chips.nth(3)).toHaveAttribute('data-invalid', 'true');
  await expect(dialog.getByRole('button', { name: 'Invite 4' })).toBeVisible();
  await dialog.getByRole('button', { name: 'Invite 4' }).click();
  await expect(dialog.getByRole('alert')).toHaveText('Check this address: not-an-email');
  await field.press('Backspace');
  await expect(chips).toHaveCount(3);
  await dialog.getByRole('button', { name: 'Remove two@example.invalid' }).click();
  await expect(chips).toHaveText(['one@example.invalid', 'three@example.invalid']);
  // Typing a separator turns the address into a chip; the rest stays in the box.
  await field.pressSequentially('four@example.invalid, fi');
  await expect(chips).toHaveCount(3);
  await expect(field).toHaveValue('fi');
  expect(errors).toEqual([]);
});

test('the breadcrumb picks the scope; a presentation invite is view-only and goes to the presentation', async ({ page }) => {
  const { errors, posts } = await mock(page, 3);
  const dialog = await open(page);
  const crumbs = dialog.getByRole('radiogroup', { name: 'Invite to' });
  await expect(crumbs.getByRole('radio')).toHaveCount(3);
  await expect(crumbs).toContainText(folder.name);
  await expect(crumbs).toContainText(project.name);
  await expect(crumbs).toContainText(series.title);
  await expect(crumbs.getByRole('radio', { name: `Workspace ${project.name}` })).toBeChecked();

  await crumbs.getByRole('radio', { name: `Folder ${folder.name}` }).check();
  await expect(dialog.getByText('Synthetic Folder Guest')).toBeVisible();
  await expect(dialog.locator('.invite-crumb[data-covered]')).toHaveCount(2);

  await crumbs.getByRole('radio', { name: `Presentation ${series.title}` }).check();
  await expect(dialog.getByText('Can view')).toBeVisible();
  await expect(dialog.getByRole('combobox', { name: 'Role', exact: true })).toHaveCount(0);
  await dialog.getByLabel('Email addresses').fill('client@example.invalid');
  await dialog.getByRole('button', { name: 'Invite', exact: true }).click();
  await expect(dialog.locator('[data-invite-email="client@example.invalid"]')).toBeVisible();
  expect(posts).toEqual([{ path: `/api/v1/presentation-series/${series.id}/invitations`, body: expect.objectContaining({ email: 'client@example.invalid', role: 'viewer' }) }]);
  expect(errors).toEqual([]);
});

test('five people show, then +45 more opens Manage access with the whole list', async ({ page }) => {
  const { errors } = await mock(page, 50);
  const dialog = await open(page);
  await expect(dialog.getByRole('list', { name: 'People with access' }).getByRole('listitem')).toHaveCount(5);
  await dialog.getByRole('button', { name: /\+45 more/u }).click();
  await expect(page.getByRole('dialog', { name: 'Manage access' })).toBeVisible();
  const manage = page.getByRole('dialog', { name: 'Manage access' });
  await expect(manage.locator('[data-member]')).toHaveCount(50);
  await expect(manage.getByRole('button', { name: 'Invite people' })).toHaveCount(0);
  await expectNoModalScroll(manage);
  await manage.getByRole('button', { name: 'Back' }).click();
  await expect(page.getByRole('dialog', { name: 'Invite people' }).getByLabel('Email addresses')).toBeVisible();
  expect(errors).toEqual([]);
});

for (const viewport of [{ width: 360, height: 740 }, { width: 768, height: 1024 }, { width: 1280, height: 720 }, { width: 1920, height: 1080 }]) {
  test(`the modal never scrolls at ${viewport.width}×${viewport.height} with 50 members, links and a message`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const { errors } = await mock(page, 50);
    const dialog = await open(page);
    const phone = viewport.width < 600;
    await dialog.getByRole('button', { name: 'Add a message' }).click();
    await dialog.getByLabel('Message (optional)').fill('See you on set.');
    await dialog.getByLabel('Email addresses').fill(Array.from({ length: 12 }, (_, index) => `crew${index}@example.invalid`).join(', '));
    // The inline Invite on wide screens; the sticky footer Invite on phones (both submit the same form).
    const invite = dialog.getByRole('button', { name: 'Invite 12' });
    await expect(invite).toHaveCount(1);
    await expect(invite).toBeInViewport();
    expect(await invite.evaluate(element => Boolean(element.closest('.rsp-modal-foot')))).toBe(phone);
    let height = await expectNoModalScroll(dialog);
    if (!phone) expect(height).toBeLessThanOrEqual(viewport.height * 0.8 + 1);
    if (viewport.width >= 768) expect(await dialog.evaluate(element => element.getBoundingClientRect().width)).toBeLessThanOrEqual(640);
    await invite.click();
    await expect(dialog.getByRole('heading', { name: 'Invite links' })).toBeVisible();
    await expect(dialog.locator('[data-invite-email]')).toHaveCount(12);
    height = await expectNoModalScroll(dialog);
    if (!phone) expect(height).toBeLessThanOrEqual(viewport.height * 0.8 + 1);
    await expect(dialog.getByRole('button', { name: /\+45 more/u })).toBeInViewport();
    expect(errors).toEqual([]);
  });
}
