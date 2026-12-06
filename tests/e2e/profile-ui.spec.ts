import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

// Synthetic browser acceptance for the Profile page and the account menu (owner 2026-12-06). Synthetic users only.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
type Profile = Record<string, unknown> & { row_version: number };
const fresh: Profile = { display_name: 'Alex Producer', full_name: 'Alex Producer', job_title: null, department: null, phone: null, location: null, bio: null,
  email: 'alex@example.test', provider: 'google', last_sign_in_at: '2026-12-06T09:00:00.000Z', google_picture_url: 'https://lh3.googleusercontent.com/a/synthetic=s96-c',
  has_photo: false, photo_updated_at: null, is_prefilled: true, row_version: 0, updated_at: null };

async function mock(page: Page, options: { stale?: boolean } = {}) {
  const errors: string[] = []; const patches: unknown[] = []; let uploads = 0;
  let profile: Profile = { ...fresh };
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/**', async route => {
    const request = route.request(); const url = new URL(request.url());
    const ok = (data: unknown) => route.fulfill({ json: { request_id: 'synthetic-profile', data } });
    if (url.pathname === '/api/session') return ok({ mode: 'supabase', actor: { id: 'synthetic-profile-user', name: 'alex@example.test', display_name: profile.display_name, email: 'alex@example.test',
      photo_url: profile.has_photo ? `/api/v1/me/profile/photo?v=${profile.photo_updated_at}` : '/api/v1/me/profile/photo?v=google', capabilities: ['projects.read'], upload_purposes: [] }, actors: [] });
    if (url.pathname === '/api/v1/me/profile/photo' && request.method() === 'GET') return route.fulfill({ body: PNG, contentType: 'image/png' });
    if (url.pathname === '/api/v1/me/profile/photo' && request.method() === 'PUT') {
      uploads += 1; const at = '2026-12-06T12:00:00.000Z';
      profile = { ...profile, has_photo: true, photo_updated_at: at, is_prefilled: false, row_version: profile.row_version + 1, updated_at: at };
      return ok(profile);
    }
    if (url.pathname === '/api/v1/me/profile' && request.method() === 'PATCH') {
      const body = request.postDataJSON() as Profile; patches.push(body);
      if (options.stale) return route.fulfill({ status: 409, json: { request_id: 'synthetic-profile', error: { code: 'STALE_RESOURCE_VERSION', message: 'Changed elsewhere.' } } });
      const fields: Record<string, unknown> = { ...body }; delete fields.row_version;
      profile = { ...profile, ...fields, is_prefilled: false, row_version: profile.row_version + 1, updated_at: '2026-12-06T12:01:00.000Z' };
      return ok(profile);
    }
    if (url.pathname === '/api/v1/me/profile') return ok(profile);
    return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Synthetic route unavailable.' } } });
  });
  return { errors, patches, uploads: () => uploads };
}

test('the profile is filled from Google; saving shows only while there are changes and sends only what changed', async ({ page }) => {
  const { errors, patches } = await mock(page);
  await page.goto('/profile');
  await expect(page.getByRole('heading', { name: 'Profile', level: 1 })).toBeVisible();
  await expect(page.getByText('Filled from your Google account. Edit anything and save.')).toBeVisible();
  await expect(page.getByLabel('Display name')).toHaveValue('Alex Producer');
  await expect(page.getByText('alex@example.test').first()).toBeVisible();
  const bar = page.getByRole('region', { name: 'Unsaved profile changes' });
  await expect(bar).toHaveCount(0);
  await page.getByLabel('Job title').fill('Casting producer');
  await expect(bar).toContainText('1 unsaved change');
  await page.getByLabel('Job title').fill('');
  await expect(bar).toHaveCount(0);
  await page.getByLabel('Job title').fill('Casting producer');
  await page.getByLabel('Location').fill('Cairo');
  await bar.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Profile saved' })).toBeVisible();
  expect(patches).toEqual([{ row_version: 0, job_title: 'Casting producer', location: 'Cairo' }]);
  await expect(page.getByText('Filled from your Google account.')).toHaveCount(0);
  const audit = await new AxeBuilder({ page }).include('.profile-page').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(audit.violations).toEqual([]);
  expect(errors).toEqual([]);
});

test('changing the photo uploads it at once and the top-bar account photo follows', async ({ page }) => {
  const { errors, uploads } = await mock(page);
  await page.goto('/profile');
  await expect(page.locator('.avatar-button img')).toHaveAttribute('src', '/api/v1/me/profile/photo?v=google');
  await page.locator('.profile-photo-wrap input[type="file"]').setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: PNG });
  await expect(page.getByText('Profile photo updated.')).toBeVisible();
  expect(uploads()).toBe(1);
  await expect(page.locator('.avatar-button img')).toHaveAttribute('src', /v=2026-12-06T12%3A00|v=2026-12-06T12:00/u);
  await expect(page.getByRole('button', { name: 'Remove photo' })).toBeVisible();
  // A wrong file type is refused before anything is sent.
  await page.locator('.profile-photo-wrap input[type="file"]').setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('synthetic') });
  await expect(page.getByText('Choose a PNG, JPEG or WebP image.')).toBeVisible();
  expect(uploads()).toBe(1);
  expect(errors).toEqual([]);
});

test('a profile changed in another tab asks to reload instead of overwriting', async ({ page }) => {
  const { errors } = await mock(page, { stale: true });
  await page.goto('/profile');
  await page.getByLabel('Department').fill('Casting');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Your profile changed in another tab.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Reload profile' })).toBeVisible();
  expect(errors).toEqual([]);
});
