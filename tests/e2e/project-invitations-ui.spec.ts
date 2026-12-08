import { expect, test, type Page, type Route } from '@playwright/test';

// Synthetic browser acceptance for project invitations (cycle 12, m47): invite -> copy-once link, the accept page
// (mocked sign-in state), guest navigation without the library or Settings, and the access-ended screen. Every record
// is invented and the API is mocked from the published contracts; this is not live-backend evidence.
const id = (n: number) => `c4600000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const project = { id: id(1), name: 'Synthetic Invite Project', client_id: null, client_name: 'Synthetic Client', client_logo_asset_id: null, row_version: 1,
  client_row_version: null, casting_workspace_id: null, can_edit: true, presentation_type: 'casting' };
const token = 'Synthetic_Invite_Token_0123456789abcdefghij'; // 43 base64url characters
const stamp = '2026-12-05T10:00:00.000Z';
const manager = { id: id(901), name: 'Mona Manager' };
const invitation = (email: string) => ({ id: id(301), project_id: project.id, email, label: email.endsWith('@everyone.film') ? 'team' : 'guest', role: 'editor',
  access_expires_at: '2027-01-04T21:59:00.000Z', invite_expires_at: '2026-12-19T10:00:00.000Z', status: 'pending', message: null, invited_by: manager, created_at: stamp, accepted_at: null, row_version: 1 });
const members = { project_id: project.id, can_manage: true, invitations: [], members: [{ principal_id: manager.id, name: manager.name, email: 'mona@everyone.film', kind: 'internal',
  role: 'manager', expires_at: null, status: 'active', source: 'creator', invited_by: null, last_active_at: stamp, row_version: 1, is_self: true, can_change_role: false,
  can_change_expiry: false, can_revoke: false }] };
const done = { is_new: false, welcome_completed_at: stamp, checklist_dismissed_at: stamp, tours: { workspace: stamp, cast: stamp, presentation: stamp, share: stamp, library: stamp }, dismissed_tips: [], row_version: 3, updated_at: stamp };

type Options = { kind?: 'internal' | 'external'; access?: Record<string, unknown>; preview?: Record<string, unknown> };
async function mock(page: Page, options: Options = {}) {
  const errors: string[] = []; const invites: Record<string, unknown>[] = []; const accepted: unknown[] = []; const lookups: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/**', async (route: Route) => {
    const request = route.request(); const url = new URL(request.url()); const path = url.pathname; const method = request.method();
    const ok = (data: unknown, status = 200) => route.fulfill({ status, json: { request_id: 'synthetic-invite', data } });
    if (path === '/api/session') return ok({ mode: 'supabase', actor: { id: manager.id, name: options.kind === 'external' ? 'gina@example.invalid' : 'mona@everyone.film', kind: options.kind ?? 'internal',
      capabilities: ['projects.read', 'workspaces.read', 'workspaces.write', 'cast.read', 'cast.upload', 'cast.write', 'presentations.generate', 'review_links.manage', ...(options.kind === 'external' ? [] : ['projects.write'])], upload_purposes: [] }, actors: [] });
    if (path === '/api/v1/me/onboarding') return ok(done);
    if (path === `/api/v1/projects/${project.id}`) return ok(project);
    if (path === `/api/v1/projects/${project.id}/access`) return ok(options.access ?? { project_id: project.id, status: 'active', project_name: project.name, role: 'manager', expires_at: null, inviter: null });
    if (path === `/api/v1/projects/${project.id}/members`) return ok(members);
    if (path === `/api/v1/projects/${project.id}/invitations` && method === 'POST') {
      expect(request.headers()['idempotency-key']).toBeTruthy();
      const body = request.postDataJSON() as Record<string, unknown>; invites.push(body);
      return ok({ invitation: invitation(String(body.email)), invite_url: `http://127.0.0.1/invite/${token.slice(0, -2)}${String(invites.length).padStart(2, '0')}` }, 201);
    }
    if (path === '/api/v1/invitations/lookup') {
      expect(url.search).toBe(''); lookups.push(request.headers()['x-invite-token'] ?? '');
      return ok(options.preview ?? {});
    }
    if (path === '/api/v1/invitations/accept' && method === 'POST') {
      accepted.push(request.postDataJSON());
      return ok({ project_id: project.id, role: 'editor', expires_at: '2027-01-04T21:59:00.000Z', kind: 'external', invitation_id: id(301) });
    }
    if (path === '/api/auth/google' && method === 'POST') { accepted.push({ google: request.postDataJSON() }); return ok({ url: 'https://synthetic-auth.example.invalid/auth/v1/authorize?provider=google' }); }
    return route.fulfill({ status: 404, json: { request_id: 'synthetic-invite', error: { code: 'RESOURCE_NOT_FOUND', message: 'Synthetic route unavailable', details: {}, retryable: false } } });
  });
  return { errors, invites, accepted, lookups };
}
const preview = (overrides: Record<string, unknown> = {}) => ({ project: { id: project.id, name: project.name }, inviter_name: manager.name, role: 'editor', label: 'guest',
  email_hint: 'g***@example.invalid', access_expires_at: '2027-01-04T21:59:00.000Z', invite_expires_at: '2026-12-19T10:00:00.000Z', status: 'pending',
  message: 'Welcome to the shoot.', signed_in: false, email_matches: null, ...overrides });

test('a manager invites two people from the project page and copies each link once', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const { errors, invites } = await mock(page);
  await page.goto(`/projects/${project.id}`);
  const panel = page.locator('[data-members-panel]');
  await expect(panel.getByRole('heading', { name: 'Members' })).toBeVisible();
  await expect(panel.getByText('Mona Manager (you)')).toBeVisible();
  await panel.getByRole('button', { name: 'Invite people' }).click();
  const dialog = page.getByRole('dialog', { name: 'Invite people' });
  await dialog.getByLabel('Email addresses').fill('Guest@Example.invalid, crew@everyone.film');
  await expect(dialog.getByRole('list', { name: 'Addresses to invite' }).getByRole('listitem')).toHaveCount(1);
  await dialog.getByRole('combobox', { name: 'Role', exact: true }).selectOption('viewer');
  await dialog.getByLabel('Access ends').selectOption('90');
  await expect(dialog.getByLabel('Message (optional)')).toBeHidden();
  await dialog.getByRole('button', { name: 'Add a message' }).click();
  await dialog.getByLabel('Message (optional)').fill('See you on set.');
  await dialog.getByRole('button', { name: 'Invite 2' }).click();
  await expect(dialog.getByRole('heading', { name: 'Invite links' })).toBeVisible();
  expect(invites).toHaveLength(2);
  expect(invites[0]).toMatchObject({ email: 'guest@example.invalid', role: 'viewer', message: 'See you on set.' });
  expect(typeof invites[0].access_expires_at).toBe('string');
  const guestRow = dialog.locator('[data-invite-email="guest@example.invalid"]');
  await expect(guestRow.getByText('Guest', { exact: true })).toBeVisible();
  await expect(dialog.locator('[data-invite-email="crew@everyone.film"]').getByText('Team', { exact: true })).toBeVisible();
  await guestRow.getByRole('button', { name: 'Copy link' }).click();
  await expect(guestRow.getByRole('button', { name: 'Copied' })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/\/invite\/[A-Za-z0-9_-]{43}$/u);
  expect(errors).toEqual([]);
});

test('the accept page hides the token from the address bar and offers Google or an email link', async ({ page }) => {
  const { errors, lookups, accepted } = await mock(page, { preview: preview() });
  await page.goto(`/invite/${token}`);
  await expect(page.getByRole('heading', { name: `Mona Manager invited you to ${project.name}` })).toBeVisible();
  await expect(page).toHaveURL(/\/invite$/u);
  // Development mode may run the effect twice; every lookup sends the token in the header only.
  expect(lookups.length).toBeGreaterThan(0); expect(lookups.every(value => value === token)).toBe(true);
  await expect(page.getByText('Welcome to the shoot.')).toBeVisible();
  await expect(page.getByText('Guest · g***@example.invalid')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Email me a sign-in link' })).toBeVisible();
  await page.getByRole('button', { name: 'Continue with Google' }).click();
  await expect.poll(() => accepted).toContainEqual({ google: { next: '/invite' } });
  expect(errors).toEqual([]);
});

test('a signed-in invitee accepts; a different account is told which address to use', async ({ page }) => {
  const matching = await mock(page, { preview: preview({ signed_in: true, email_matches: true }) });
  await page.goto(`/invite/${token}`);
  await page.getByRole('button', { name: 'Accept invitation' }).click();
  await expect(page.getByRole('heading', { name: 'You’re in' })).toBeVisible();
  expect(matching.accepted).toEqual([{ token }]);
  await expect(page.getByRole('link', { name: 'Open the project' })).toHaveAttribute('href', `/projects/${project.id}`);
  // The token is gone from storage once accepted: /invite now has nothing to open.
  await page.goto('/invite');
  await expect(page.getByRole('heading', { name: 'No invitation here' })).toBeVisible();

  await page.unroute('**/api/**');
  await mock(page, { preview: preview({ signed_in: true, email_matches: false }) });
  await page.goto(`/invite/${token}`);
  await expect(page.getByRole('alert').filter({ hasText: 'This invitation is for g***@example.invalid' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Accept invitation' })).toBeDisabled();
});

test('guests have no Library or Settings in the top bar and those routes stay closed', async ({ page }) => {
  const { errors } = await mock(page, { kind: 'external' });
  await page.goto(`/projects/${project.id}`);
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  await expect(nav.getByRole('link', { name: 'Projects' })).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Library' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Settings', exact: true })).toHaveCount(0);
  await page.goto('/library');
  await expect(page.getByRole('heading', { name: 'Not available for guests' })).toBeVisible();
  await page.goto('/library/cast');
  await expect(page.getByRole('heading', { name: 'Not available for guests' })).toBeVisible();
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Not available for guests' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('an ended membership shows a calm screen naming the date and who to ask', async ({ page }) => {
  const { errors } = await mock(page, { kind: 'external', access: { project_id: project.id, status: 'expired', project_name: project.name, role: 'editor',
    expires_at: '2026-12-01T21:59:00.000Z', inviter: manager } });
  await page.goto(`/projects/${project.id}`);
  await expect(page.getByRole('heading', { name: 'Your access has ended' })).toBeVisible();
  await expect(page.getByText('ended on 1 Dec 2026. Ask Mona Manager to extend it.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Go to Home' })).toBeVisible();
  expect(errors).toEqual([]);
});
