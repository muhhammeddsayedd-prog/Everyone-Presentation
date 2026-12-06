import { expect, test } from '@playwright/test';

// Deterministic UI fixtures, distinct from real-provider/owner acceptance.
const authorizationId = 'abcdefghijklmnopqrstuvwxyz234567';
const clientId = '30000000-0000-4000-8000-000000000001';
const consent = { state: 'consent', authorization_id: authorizationId, client: { id: clientId, name: 'Synthetic Claude Code', website: 'https://client.example.invalid' },
  account_email: 'synthetic-owner@example.invalid', scopes: ['openid'] };
test.use({ viewport: { width: 1280, height: 900 } });

test('desktop consent shows verified client/permissions and keyboard approval returns through the provider-supplied URL', async ({ page }, testInfo) => {
  const calls: string[] = []; const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/oauth/authorization', route => {
    const body = route.request().postDataJSON(); calls.push(body.action);
    expect(Object.keys(body).sort()).toEqual(['action', 'authorization_id', 'request_id']);
    return route.fulfill({ json: { request_id: body.request_id, data: body.action === 'details' ? consent
      : { state: 'redirect', authorization_id: authorizationId, redirect_url: 'http://127.0.0.1:3100/oauth-client-callback?code=synthetic-only-code' } } });
  });
  await page.route('**/oauth-client-callback?*', route => route.fulfill({ contentType: 'text/html', body: '<h1>Synthetic client received the redirect</h1>' }));
  await page.goto(`/oauth/consent?authorization_id=${authorizationId}`);
  await expect(page.getByText('Requested by Synthetic Claude Code', { exact: true })).toBeVisible();
  await expect(page.getByText('synthetic-owner@example.invalid', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Let Synthetic Claude Code work in your Studio' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'What this connection can do' }).getByRole('listitem')).toHaveCount(2);
  await expect(page.getByRole('button', { name: 'Deny connection', exact: true })).toBeVisible();
  const approve = page.getByRole('button', { name: 'Approve connection', exact: true });
  await approve.focus(); await expect(approve).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath('desktop-consent.png'), fullPage: true });
  await approve.press('Enter');
  await expect(page.getByRole('heading', { name: 'Synthetic client received the redirect' })).toBeVisible();
  expect(calls).toEqual(['details', 'approve']); expect(errors).toEqual([]);
});

test('desktop uncertain consent checks status without sending another approval', async ({ page }) => {
  const actions: string[] = [];
  await page.route('**/api/oauth/authorization', route => {
    const body = route.request().postDataJSON(); actions.push(body.action);
    return route.fulfill({ status: body.action === 'approve' ? 202 : 200,
      json: { request_id: body.request_id, data: body.action === 'approve' ? { state: 'uncertain', authorization_id: authorizationId } : consent } });
  });
  await page.goto(`/oauth/consent?authorization_id=${authorizationId}`);
  await page.getByRole('button', { name: 'Approve connection', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Approve connection', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Check authorization status', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Check authorization status', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve connection', exact: true })).toHaveCount(0);
  expect(actions).toEqual(['details', 'approve', 'details']);
});

test('signed-out consent shows the Google-only sign-in stage and returns to this same request', async ({ page }) => {
  const starts: unknown[] = [];
  await page.route('**/api/oauth/authorization', route => route.fulfill({ status: 401, json: { error: { code: 'AUTH_REQUIRED' } } }));
  await page.route('**/api/auth/google', route => { starts.push(route.request().postDataJSON());
    return route.fulfill({ json: { request_id: 'synthetic', data: { url: 'https://synthetic-auth.example.invalid/authorize' } } }); });
  await page.route('https://synthetic-auth.example.invalid/**', route => route.fulfill({ contentType: 'text/html', body: '<h1>Synthetic Google</h1>' }));
  await page.goto(`/oauth/consent?authorization_id=${authorizationId}`);
  const stage = page.getByRole('region', { name: 'Sign in to Everyone Presentation Studio', exact: true });
  await expect(stage.getByText('Connect Claude', { exact: true })).toBeVisible();
  await expect(stage.getByRole('textbox')).toHaveCount(0);
  await stage.getByRole('button', { name: 'Continue with Google', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Synthetic Google' })).toBeVisible();
  expect(starts).toEqual([{ next: `/oauth/consent?authorization_id=${authorizationId}` }]);
});

test('a failed Google return keeps the request and says so', async ({ page }) => {
  await page.route('**/api/oauth/authorization', route => route.fulfill({ status: 401, json: { error: { code: 'AUTH_REQUIRED' } } }));
  await page.goto(`/oauth/consent?authorization_id=${authorizationId}&auth=failed`);
  await expect(page.getByRole('region').getByRole('alert')).toContainText('Sign-in could not be completed.');
  await expect(page.getByRole('button', { name: 'Continue with Google', exact: true })).toBeVisible();
});

test('caller-supplied client names and redirects cannot become consent metadata', async ({ page }) => {
  let calls = 0;
  await page.route('**/api/oauth/**', route => { calls++; return route.fulfill({ status: 500, body: '' }); });
  await page.goto(`/oauth/consent?authorization_id=${authorizationId}&client_name=Forged%20client&redirect=https://evil.invalid`);
  await expect(page.getByRole('region').getByRole('alert')).toContainText('This connection request is unavailable.');
  await expect(page.getByText('Forged client')).toHaveCount(0); expect(calls).toBe(0);
});

test('a reconnect refused by server authority checks offers no approval or automatic redirect', async ({ page }) => {
  await page.route('**/api/oauth/authorization', route => route.fulfill({ status: 503,
    json: { error: { code: 'OAUTH_PROVIDER_RESPONSE_INVALID' } } }));
  await page.goto(`/oauth/consent?authorization_id=${authorizationId}`);
  await expect(page.getByRole('region', { name: 'Connect to Everyone' }).getByRole('alert')).toContainText('This connection request could not be verified.');
  await expect(page.getByRole('button', { name: 'Approve connection', exact: true })).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/oauth/consent\\?authorization_id=${authorizationId}$`));
});

test('a server-verified redirect-only reconnect returns automatically without another approval', async ({ page }) => {
  const actions: string[] = [];
  await page.route('**/api/oauth/authorization', route => {
    const body = route.request().postDataJSON(); actions.push(body.action);
    return route.fulfill({ json: { request_id: body.request_id, data: { state: 'redirect', authorization_id: authorizationId,
      redirect_url: 'http://127.0.0.1:3100/oauth-client-callback?code=synthetic-only-reconnect-code&state=synthetic-only-state' } } });
  });
  await page.route('**/oauth-client-callback?*', route => route.fulfill({ contentType: 'text/html', body: '<h1>Synthetic reconnect received</h1>' }));
  await page.goto(`/oauth/consent?authorization_id=${authorizationId}`);
  await expect(page.getByRole('heading', { name: 'Synthetic reconnect received' })).toBeVisible();
  expect(actions).toEqual(['details']);
});

test('an overlapping details check can recover a ready consent without being treated as an uncertain decision', async ({ page }) => {
  const actions: string[] = [];
  await page.route('**/api/oauth/authorization', route => {
    const body = route.request().postDataJSON(); actions.push(body.action);
    return actions.length === 1 ? route.fulfill({ status: 409, json: { error: { code: 'OAUTH_AUTHORIZATION_IN_PROGRESS' } } })
      : route.fulfill({ json: { request_id: body.request_id, data: consent } });
  });
  await page.goto(`/oauth/consent?authorization_id=${authorizationId}`);
  await page.getByRole('button', { name: 'Check authorization status', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Approve connection', exact: true })).toBeVisible();
  expect(actions).toEqual(['details', 'details']);
});

test('duplicate authorization query selectors are rejected before a provider request', async ({ page }) => {
  let calls = 0;
  await page.route('**/api/oauth/**', route => { calls++; return route.fulfill({ status: 500, body: '' }); });
  await page.goto(`/oauth/consent?authorization_id=${authorizationId}&authorization_id=${authorizationId}`);
  await expect(page.getByRole('region').getByRole('alert')).toContainText('This connection request is unavailable.');
  expect(calls).toEqual(0);
});

test('a connector added without the Client ID gets the fix, with each site ID to copy', async ({ page }) => {
  await page.route('**/api/oauth/authorization', route => route.fulfill({ status: 409, json: { error: { code: 'OAUTH_AUTHORIZATION_NOT_CONSENTABLE' } } }));
  await page.goto(`/oauth/consent?authorization_id=${authorizationId}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Add the Client ID in Claude' })).toBeVisible();
  const ids = page.getByRole('list', { name: 'Client ID for each site' });
  await expect(ids.getByRole('listitem')).toHaveCount(3);
  await expect(ids).toContainText('f35e9c7f-1521-49da-b76c-11a04f6ec130');
  await expect(page.getByRole('button', { name: 'Copy the Slides Client ID' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Approve connection' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Check authorization status' })).toHaveCount(0);
});
