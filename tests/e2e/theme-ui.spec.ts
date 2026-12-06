import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

// Light / dark (owner 2026-12-06): a filled sun/moon button right beside the account. Its disc is always opposite to
// the page and its glyph opposite to the disc; it shows the mode it switches to. Dark is the default; the choice is
// saved for the user (PATCH /api/v1/me/preferences) and cached in this browser so the page opens in it without a
// flash. Synthetic session and an in-memory preferences record only.

type Prefs = { theme: 'dark' | 'light'; row_version: number; updated_at: string | null };
async function mock(page: Page, start: Prefs = { theme: 'dark', row_version: 0, updated_at: null }, options: { failPatch?: boolean } = {}) {
  const state = { prefs: { ...start }, patches: [] as { body: Record<string, unknown>; key: string | undefined }[] };
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/**', async route => {
    const request = route.request(); const url = new URL(request.url());
    const ok = (data: unknown) => route.fulfill({ json: { request_id: 'synthetic-theme', data } });
    if (url.pathname === '/api/session') return ok({ mode: 'supabase', actor: { id: 'synthetic-theme-producer', name: 'Synthetic Producer', capabilities: ['projects.read', 'projects.write', 'workspaces.read', 'cast.read'], upload_purposes: [] },
      actors: [], preferences: { theme: state.prefs.theme, row_version: state.prefs.row_version } });
    if (url.pathname === '/api/v1/me/preferences') {
      if (request.method() === 'GET') return ok(state.prefs);
      const body = request.postDataJSON() as Record<string, unknown>;
      state.patches.push({ body, key: request.headers()['idempotency-key'] });
      if (options.failPatch) return route.fulfill({ status: 503, json: { error: { code: 'DEPENDENCY_UNAVAILABLE', message: 'Synthetic outage.' } } });
      if (body.row_version !== state.prefs.row_version) return route.fulfill({ status: 409, json: { error: { code: 'STALE_RESOURCE_VERSION', message: 'Changed elsewhere.' } } });
      state.prefs = { theme: body.theme as Prefs['theme'], row_version: state.prefs.row_version + 1, updated_at: '2026-12-06T10:00:00Z' };
      return ok(state.prefs);
    }
    if (url.pathname === '/api/v1/projects' || url.pathname === '/api/v1/clients') return route.fulfill({ json: { request_id: 'synthetic-theme', data: [], page: { next_cursor: null } } });
    if (url.pathname === '/api/v1/presentation-types') return ok([{ key: 'casting', label: 'Casting', status: 'available' }]);
    return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Synthetic route unavailable.' } } });
  });
  return { state, errors };
}

const toggle = (page: Page) => page.locator('.frame-top-end .theme-toggle');
const colours = (page: Page) => toggle(page).evaluate(element => {
  const button = getComputedStyle(element); const page = getComputedStyle(document.body);
  return { disc: button.backgroundColor, glyph: button.color, ground: page.backgroundColor, text: page.color };
});

test('the theme button sits right beside the account and is the opposite of the page in both themes', async ({ page }) => {
  const { state, errors } = await mock(page);
  await page.goto('/projects');
  const button = page.getByRole('button', { name: 'Switch to light mode', exact: true });
  await expect(button).toBeVisible();
  // Immediately before the account button, in the same group.
  expect(await button.evaluate(element => { const next = element.nextElementSibling; return next?.matches('[aria-label]') ? next.getAttribute('aria-label') : next?.querySelector('[aria-label^="Account:"]')?.getAttribute('aria-label'); })).toBe('Account: Synthetic Producer');
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', /.*/);
  await expect(button.locator('[data-glyph="sun"]')).toBeVisible();
  let seen = await colours(page);
  expect(seen).toEqual({ disc: 'rgb(255, 255, 255)', glyph: 'rgb(0, 0, 0)', ground: 'rgb(0, 0, 0)', text: 'rgb(255, 255, 255)' });

  await button.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  const back = page.getByRole('button', { name: 'Switch to dark mode', exact: true });
  await expect(back.locator('[data-glyph="moon"]')).toBeVisible();
  await expect.poll(() => colours(page)).toEqual({ disc: 'rgb(0, 0, 0)', glyph: 'rgb(255, 255, 255)', ground: 'rgb(244, 244, 241)', text: 'rgb(11, 11, 12)' });
  // Saved for the user with the revision it read and a fresh idempotency key.
  await expect.poll(() => state.patches.length).toBe(1);
  expect(state.patches[0].body).toEqual({ row_version: 0, theme: 'light' });
  expect(state.patches[0].key?.length).toBeGreaterThanOrEqual(16);
  expect(await page.evaluate(() => localStorage.getItem('eps.theme.v1'))).toBe('light');

  await back.click();
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', /.*/);
  await expect.poll(() => state.patches.map(patch => patch.body)).toEqual([{ row_version: 0, theme: 'light' }, { row_version: 1, theme: 'dark' }]);
  expect(await page.evaluate(() => localStorage.getItem('eps.theme.v1'))).toBeNull();
  seen = await colours(page);
  expect(seen.disc).toBe('rgb(255, 255, 255)');
  expect(errors).toEqual([]);
});

test('a saved light theme paints before the app starts, and the server choice wins over this browser', async ({ page }) => {
  await mock(page, { theme: 'light', row_version: 3, updated_at: '2026-12-05T10:00:00Z' });
  // This browser remembers light: the attribute is already set when the document is parsed (no dark flash).
  await page.addInitScript(() => { localStorage.setItem('eps.theme.v1', 'light');
    document.addEventListener('DOMContentLoaded', () => { (window as unknown as { themeAtParse: string | null }).themeAtParse = document.documentElement.getAttribute('data-theme'); }); });
  await page.goto('/projects');
  expect(await page.evaluate(() => (window as unknown as { themeAtParse: string | null }).themeAtParse)).toBe('light');
  await expect(page.getByRole('button', { name: 'Switch to dark mode', exact: true })).toBeVisible();
  // The browser bar follows the page (every theme-color tag Next writes is updated).
  expect(await page.locator('meta[name="theme-color"]').evaluateAll(tags => tags.map(tag => tag.getAttribute('content')))).not.toContain('#000000');
});

test('another device chose dark: the session read brings this browser back to dark', async ({ page }) => {
  await mock(page, { theme: 'dark', row_version: 4, updated_at: '2026-12-06T09:00:00Z' });
  await page.addInitScript(() => localStorage.setItem('eps.theme.v1', 'light'));
  await page.goto('/projects');
  await expect(page.getByRole('button', { name: 'Switch to light mode', exact: true })).toBeVisible();
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', /.*/);
  expect(await page.evaluate(() => localStorage.getItem('eps.theme.v1'))).toBeNull();
});

test('when saving fails the previous theme comes back and the reason is shown', async ({ page }) => {
  await mock(page, undefined, { failPatch: true });
  await page.goto('/projects');
  await page.getByRole('button', { name: 'Switch to light mode', exact: true }).click();
  await expect(page.getByText(/Your theme was not saved/u)).toBeVisible();
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', /.*/);
  await expect(page.getByRole('button', { name: 'Switch to light mode', exact: true })).toBeVisible();
});

test('the Profile page Appearance choice switches and saves the same theme', async ({ page }) => {
  const { state } = await mock(page);
  await page.route('**/api/v1/me/profile', route => route.fulfill({ json: { request_id: 'synthetic-theme', data: { display_name: 'Synthetic Producer', full_name: null, job_title: null, department: null, phone: null, location: null, bio: null,
    email: 'producer@example.invalid', provider: 'google', last_sign_in_at: null, google_picture_url: null, has_photo: false, photo_updated_at: null, is_prefilled: false, row_version: 1, updated_at: null } } }));
  await page.goto('/profile');
  const group = page.getByRole('group', { name: 'Theme' });
  await expect(group.getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'true');
  await group.getByRole('button', { name: 'Light' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(group.getByRole('button', { name: 'Light' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Switch to dark mode', exact: true })).toBeVisible();
  await expect.poll(() => state.patches.map(patch => patch.body)).toEqual([{ row_version: 0, theme: 'light' }]);
});

test('light grows out of the toggle and contracts back into it on the way to dark', async ({ page }) => {
  await mock(page);
  await page.goto('/projects');
  const reveal = async (name: string) => { await expect(page.getByRole('button', { name, exact: true })).toBeVisible(); return page.evaluate(async label => {
    const button = document.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
    if (!button) throw new Error(`no ${label} button`);
    button.click();
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const direction = document.documentElement.getAttribute('data-theme-switching');
    const animated = document.getAnimations()
      .filter(animation => String((animation as CSSAnimation).animationName ?? '') === 'theme-reveal')
      .map(animation => ({ pseudo: (animation.effect as KeyframeEffect | null)?.pseudoElement ?? null, direction: (animation.effect as KeyframeEffect | null)?.getTiming().direction ?? null }));
    return { direction, animated };
  }, name); };
  const toLight = await reveal('Switch to light mode');
  expect(toLight).toEqual({ direction: 'expand', animated: [{ pseudo: '::view-transition-new(root)', direction: 'normal' }] });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('html')).not.toHaveAttribute('data-theme-switching', /.*/);
  const toDark = await reveal('Switch to dark mode');
  expect(toDark).toEqual({ direction: 'contract', animated: [{ pseudo: '::view-transition-old(root)', direction: 'reverse' }] });
  await expect(page.locator('html')).not.toHaveAttribute('data-theme', /.*/);
});

test.describe('reduced motion', () => {
  test.use({ reducedMotion: 'reduce' });
  test('the theme changes at once, with no reveal animation', async ({ page }) => {
    await mock(page);
    await page.goto('/projects');
    await page.getByRole('button', { name: 'Switch to light mode', exact: true }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    expect(await page.evaluate(() => document.getAnimations().filter(animation => String((animation as CSSAnimation).animationName ?? '').includes('theme-reveal')).length)).toBe(0);
  });
});

test('light mode keeps the forced-dark areas dark and passes the WCAG AA checks in the top bar and page', async ({ page }) => {
  const { errors } = await mock(page, { theme: 'light', row_version: 1, updated_at: '2026-12-06T09:00:00Z' });
  await page.addInitScript(() => localStorage.setItem('eps.theme.v1', 'light'));
  await page.goto('/projects');
  await expect(page.getByRole('button', { name: 'Switch to dark mode', exact: true })).toBeVisible();
  // A forced-dark area (the class every overlay on photos and video uses) keeps the dark tokens inside a light page.
  const island = await page.evaluate(() => { const element = document.createElement('div'); element.className = 'theme-dark'; document.body.append(element);
    const style = getComputedStyle(element); const result = { bg: style.getPropertyValue('--color-bg').trim(), text: style.color }; element.remove(); return result; });
  expect(island).toEqual({ bg: '#000', text: 'rgb(255, 255, 255)' });
  const audit = await new AxeBuilder({ page }).include('.frame-top').include('main').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(audit.violations).toEqual([]);
  expect(errors).toEqual([]);
});
