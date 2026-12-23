import { expect, test, type BrowserContext, type Frame, type Page } from '@playwright/test';

/* c23: Studio inside Kylon. Fake Kylon pages (https://kylon-top.test → https://kylon-window.test → Studio) are served by
 * Playwright routes; the window frame uses Kylon's exact sandbox. Signing in uses synthetic answers for the
 * /api/auth/frame/* routes (the fixture server has no central sign-in); their server rules are in
 * tests/server/c23-kylon-embed.test.ts. Deterministic UI fixtures, distinct from real-browser acceptance in Kylon. */
const STUDIO = `http://127.0.0.1:${process.env.EPS_E2E_PORT || 3100}`;
const SANDBOX = 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads';
// Chrome blocks a public page (the fake Kylon hosts) from framing a loopback address; real Kylon and Studio are both public.
test.use({ viewport: { width: 1280, height: 860 }, launchOptions: { args: ['--disable-features=LocalNetworkAccessChecks,BlockInsecurePrivateNetworkRequests'] } });

type Fake = { signedIn: boolean; redeemCalls: number; starts: unknown[]; probeCookies: boolean; finishAfterPolls: number; redeemAnswer?: { status: number; body: unknown } };
async function fakeKylon(context: BrowserContext, path = '/home') {
  await context.route('https://kylon-top.test/**', route => route.fulfill({ contentType: 'text/html', body:
    `<!doctype html><title>Kylon</title><body style="margin:0"><iframe id="window" src="https://kylon-window.test/" style="width:100vw;height:100vh;border:0"></iframe></body>` }));
  await context.route('https://kylon-window.test/**', route => route.fulfill({ contentType: 'text/html', body:
    `<!doctype html><title>Window</title><body style="margin:0"><script>window.__studio=[];addEventListener('message',e=>{if(e.origin===${JSON.stringify(STUDIO)})window.__studio.push(e.data)});</script>
     <iframe id="studio" sandbox="${SANDBOX}" src="${STUDIO}${path}" style="width:100vw;height:100vh;border:0"></iframe></body>` }));
}
async function fakeSignIn(context: BrowserContext, fake: Fake) {
  await context.route('**/api/session', route => route.fulfill({ json: { request_id: 's', data: { mode: 'supabase', actors: [], actor: fake.signedIn
    ? { id: 'synthetic-kylon-user', name: 'Synthetic Kylon User', display_name: 'Synthetic Kylon User', email: 'synthetic@example.invalid', capabilities: ['projects.read'], upload_purposes: [] } : null } } }));
  await context.route('**/api/auth/frame/probe', route => route.fulfill({ json: { request_id: 'p', data: route.request().method() === 'POST' ? { set: true } : { partitioned_cookies: fake.probeCookies } } }));
  await context.route('**/api/auth/frame/start', route => {
    fake.starts.push(route.request().postDataJSON());
    return route.fulfill({ json: { request_id: 'st', data: { url: 'https://google-signin.example.invalid/authorize?synthetic=1', expires_at: '2026-12-23T10:10:00Z' } } });
  });
  await context.route('https://google-signin.example.invalid/**', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html><h1>Synthetic Google</h1>' }));
  await context.route('**/api/auth/frame/redeem', route => {
    fake.redeemCalls += 1;
    if (fake.redeemAnswer) return route.fulfill({ status: fake.redeemAnswer.status, json: fake.redeemAnswer.body });
    if (fake.redeemCalls < fake.finishAfterPolls) return route.fulfill({ status: 202, json: { request_id: 'r', data: { status: 'pending', retry_after_ms: 1500 } } });
    fake.signedIn = true;
    return route.fulfill({ json: { request_id: 'r', data: { status: 'signed_in', cookie_bytes: 3200 } } });
  });
}
// The dev server compiles a page on first visit and may then reload open pages: compile the pop-up pages first.
test.beforeAll(async ({ request }) => { for (const path of ['/auth/frame', '/auth/frame/done?outcome=ready', '/home']) await request.get(`${STUDIO}${path}`); });
async function studioFrame(page: Page): Promise<Frame> {
  await page.goto('https://kylon-top.test/');
  return findStudio(page);
}
async function findStudio(page: Page): Promise<Frame> {
  let found: Frame | undefined;
  await expect.poll(() => { found = page.frames().find(candidate => candidate.url().startsWith(STUDIO)); return Boolean(found); }, { timeout: 30_000 }).toBe(true);
  return found!;
}

test('Studio shows inside Kylon’s sandboxed window and signs in through a pop-up', async ({ page, context }) => {
  const fake: Fake = { signedIn: false, redeemCalls: 0, starts: [], probeCookies: true, finishAfterPolls: 2 };
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await fakeKylon(context); await fakeSignIn(context, fake);
  const studio = await studioFrame(page);
  await expect(studio.getByRole('button', { name: 'Sign in with Google' })).toBeVisible();
  await expect(studio.getByRole('link', { name: 'open Studio in a new tab' })).toHaveAttribute('target', '_blank');

  const popupOpened = context.waitForEvent('page');
  await studio.getByRole('button', { name: 'Sign in with Google' }).click();
  const popup = await popupOpened;
  // The pop-up is Studio's own page, outside the sandbox; it gets the challenge from the window and goes to Google.
  await expect(popup).toHaveURL(/google-signin\.example\.invalid/u, { timeout: 30_000 });
  expect(fake.starts).toHaveLength(1);
  expect(Object.keys(fake.starts[0] as object)).toEqual(['challenge']);
  expect((fake.starts[0] as { challenge: string }).challenge).toMatch(/^[A-Za-z0-9_-]{43}$/u);
  // The window polls, takes the sign-in and reloads signed in.
  await expect.poll(() => fake.signedIn, { timeout: 15_000 }).toBe(true);
  const reloaded = await findStudio(page);
  await expect(reloaded.getByRole('button', { name: 'Sign in with Google' })).toHaveCount(0, { timeout: 15_000 });
  // Studio told the window which page is open (path only).
  const messages = await page.frame({ url: 'https://kylon-window.test/' })!.evaluate(() => (window as unknown as { __studio: unknown[] }).__studio);
  expect(messages).toContainEqual({ type: 'studio:location', href: `${STUDIO}/home`, path: '/home' });
  expect(errors).toEqual([]);
});

test('inside Kylon: no partitioned cookies → new-tab sign-in only; a failed sign-in offers Try again', async ({ page, context }) => {
  const fake: Fake = { signedIn: false, redeemCalls: 0, starts: [], probeCookies: false, finishAfterPolls: 99 };
  await fakeKylon(context); await fakeSignIn(context, fake);
  let studio = await studioFrame(page);
  await expect(studio.locator('.si-error')).toContainText('does not keep Studio’s sign-in inside Kylon');
  await expect(studio.getByRole('button', { name: /Sign in with Google|Try again/u })).toHaveCount(0);
  await expect(studio.getByRole('link', { name: 'open Studio in a new tab' })).toBeVisible();

  fake.probeCookies = true;
  fake.redeemAnswer = { status: 422, body: { request_id: 'r', error: { code: 'FRAME_SIGNIN_FAILED', message: 'Google sign-in was cancelled. Try again when you are ready.' } } };
  await page.reload(); studio = await studioFrame(page);
  const popupOpened = context.waitForEvent('page');
  await studio.getByRole('button', { name: 'Sign in with Google' }).click();
  await (await popupOpened).waitForURL(/google-signin/u, { timeout: 30_000 });
  await expect(studio.locator('.si-error')).toContainText('Google sign-in was cancelled', { timeout: 15_000 });
  await expect(studio.getByRole('button', { name: 'Try again' })).toBeVisible();
});

test('the sign-in pop-up and sensitive pages refuse to be framed; the pop-up needs Studio as its opener', async ({ page, request }) => {
  for (const path of ['/auth/frame', '/oauth/consent', '/invite', '/api/session']) {
    const response = await request.get(`${STUDIO}${path}`, { maxRedirects: 0 });
    expect(response.headers()['content-security-policy'], path).toBe("frame-ancestors 'none'");
    expect(response.headers()['x-frame-options'], path).toBe('DENY');
  }
  const home = await request.get(`${STUDIO}/home`);
  expect(home.headers()['content-security-policy']).toBe('frame-ancestors https://kylon-top.test https://kylon-window.test');
  expect(home.headers()['x-frame-options']).toBeUndefined();
  await page.goto('/auth/frame');
  await expect(page.locator('.si-error')).toContainText('Open this from Studio inside Kylon');
});
