import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { createProfileFixture } from '../../packages/domain/src/profile-fixture.ts';

// Synthetic only. Candidate page routes are controlled; the profile endpoints are served by the real profile fixture
// (packages/domain/src/profile-fixture.ts, the same rules as m26), so edits behave as they do against the database.
const candidate = 'a4f00000-0000-4000-8000-000000000001';
const facts = { name: 'Synthetic Layla', casting_id: 'SYN-A4-001', age_or_range: '28', stated_gender: 'Female', height_measurements: 'Height: 168; weight: 55. Units not stated.',
  languages: ['Arabic', 'English'], accents: [], skills_experience: null, city: 'Dubai', previous_projects_roles: null, classification: null };

async function open(page: Page, capabilities: string[]) {
  const store = createProfileFixture(); const patches: { body: Record<string, unknown>; key: string | undefined }[] = [];
  const actor = { principal_id: 'c10e0000-0000-4000-8000-0000000000aa' };
  await page.route('**/api/**', async route => {
    const request = route.request(); const path = new URL(request.url()).pathname;
    const ok = (data: unknown) => route.fulfill({ json: { request_id: 'synthetic-profile', data } });
    const list = (data: unknown[]) => route.fulfill({ json: { request_id: 's', data, page: { next_cursor: null } } });
    if (path === '/api/session') return ok({ mode: 'supabase', actor: { id: 'synthetic-producer', name: 'Synthetic Producer', capabilities, upload_purposes: [] }, actors: [] });
    if (path === `/api/v1/candidates/${candidate}`) return ok({ id: candidate, facts, row_version: 1, review_status: 'unreviewed', reviewed_at: null, reviewed_by: null, possible_duplicate: false,
      merged_into_candidate_id: null, archived: false, source_kind: 'archive', created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z' });
    if (path === `/api/v1/candidates/${candidate}/profile` && request.method() === 'GET') return ok(await store.getCandidateProfile(actor, candidate));
    if (path === `/api/v1/candidates/${candidate}/profile` && request.method() === 'PATCH') {
      const body = request.postDataJSON(); const key = request.headers()['idempotency-key']; patches.push({ body, key });
      try { return ok(await store.updateCandidateProfile(actor, candidate, body, { idempotencyKey: key })); }
      catch (error) { const e = error as { code?: string; message?: string; status?: number }; return route.fulfill({ status: e.status ?? 422, json: { error: { code: e.code, message: e.message, details: {}, retryable: false } } }); }
    }
    if (path === `/api/v1/candidates/${candidate}/observations`) return ok({ candidate_id: candidate, supplied: { archive: null, facts: null }, media: [] });
    if (path.endsWith('/supporting-files') || path.endsWith('/media') || path.endsWith('/duplicates') || path.endsWith('/photos')) return list([]);
    return route.fulfill({ status: 404, json: { error: { code: 'CONTROLLED_ROUTE_UNAVAILABLE', message: 'Synthetic route unavailable.' } } });
  });
  await page.goto(`/library/cast/${candidate}`);
  return { patches, panel: page.getByRole('region', { name: 'Profile' }) };
}

test('profile shows values with units, sources and evidence; willingness is marked internal', async ({ page }) => {
  const { panel } = await open(page, ['cast.read']);
  const body = panel.getByRole('region', { name: 'Body measurements' });
  await expect(body.locator('[data-profile-field="height_cm"]')).toContainText('168 cm');
  await expect(body.locator('[data-profile-field="height_cm"]')).toContainText('Read from the height/measurements text');
  await expect(body.locator('[data-profile-field="height_cm"]')).toContainText('Shown on slides');
  await expect(body.locator('[data-profile-field="weight_kg"]')).toContainText('55 kg');
  await expect(body).toContainText('Not provided');
  const languages = panel.getByRole('region', { name: 'Languages and voice' });
  await expect(languages.locator('[data-profile-field="dialects"]')).toContainText('Gulf');
  await expect(languages.locator('[data-profile-field="dialects"]')).toContainText('“I speak with a Gulf dialect.”');
  await expect(panel.getByRole('region', { name: 'Identity' }).locator('[data-profile-field="name_ar"]')).toContainText('ليلى');
  await expect(panel.getByRole('region', { name: 'Willingness' })).toContainText('Internal');
  // Read-only actors see no edit controls.
  await expect(panel.getByRole('button', { name: 'Edit' })).toHaveCount(0);
});

test('editing converts ft/in and lb, saves sizes, marks Not provided, and the staff value wins', async ({ page }) => {
  const { panel, patches } = await open(page, ['cast.read', 'cast.write']);
  const body = panel.getByRole('region', { name: 'Body measurements' });
  await body.getByRole('button', { name: 'Edit' }).click();
  const form = body.getByRole('form', { name: 'Edit Body measurements' });
  const height = form.locator('[data-profile-editor="height_cm"]');
  await height.getByRole('button', { name: 'Enter in ft/in' }).click();
  await height.getByLabel('Height feet').fill('5'); await height.getByLabel('Height inches').fill('10');
  const weight = form.locator('[data-profile-editor="weight_kg"]');
  await weight.getByRole('button', { name: 'Enter in lb' }).click();
  await weight.getByLabel('Weight (kg)').fill('160');
  await form.locator('[data-profile-editor="chest_cm"]').getByRole('button', { name: 'Not provided' }).click();
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(panel.getByRole('status')).toContainText('Profile saved.');
  expect(patches).toHaveLength(1);
  expect(patches[0].body).toEqual({ row_version: 1, changes: [
    { key: 'height_cm', action: 'set', value: 177.8, raw: '5\'10"' }, { key: 'weight_kg', action: 'set', value: 72.6, raw: '160 lb' }, { key: 'chest_cm', action: 'not_provided' }] });
  expect(patches[0].key).toMatch(/^[0-9a-f-]{36}$/u);
  await expect(body.locator('[data-profile-field="height_cm"]')).toContainText('177.8 cm');
  await expect(body.locator('[data-profile-field="height_cm"]')).toContainText('Entered by staff');
  await expect(body.locator('[data-profile-field="weight_kg"]')).toContainText('72.6 kg');
  // Sizes keep their system.
  const sizes = panel.getByRole('region', { name: 'Clothing sizes' });
  await sizes.getByRole('button', { name: 'Edit' }).click();
  const shoe = sizes.locator('[data-profile-editor="shoe_size"]');
  await shoe.getByLabel('Shoe size system').selectOption('eu');
  await shoe.getByLabel('Shoe', { exact: true }).fill('42');
  await sizes.getByRole('button', { name: 'Save' }).click();
  await expect(sizes.locator('[data-profile-field="shoe_size"]')).toContainText('EU 42');
  expect(patches[1].body).toEqual({ row_version: 2, changes: [{ key: 'shoe_size', action: 'set', value: { system: 'eu', value: 42 } }] });
  // Reverting the staff height brings the parsed text value back.
  await body.getByRole('button', { name: 'Edit' }).click();
  await body.locator('[data-profile-editor="height_cm"]').getByRole('button', { name: /Use read from the height\/measurements text/u }).click();
  await body.getByRole('button', { name: 'Save' }).click();
  await expect(body.locator('[data-profile-field="height_cm"]')).toContainText('168 cm');
});

test('invalid values are explained inline and nothing is sent', async ({ page }) => {
  const { panel, patches } = await open(page, ['cast.read', 'cast.write']);
  const body = panel.getByRole('region', { name: 'Body measurements' });
  await body.getByRole('button', { name: 'Edit' }).click();
  await body.locator('[data-profile-editor="height_cm"]').getByLabel('Height (cm)').fill('400');
  await body.getByRole('button', { name: 'Save' }).click();
  await expect(body.locator('[data-profile-editor="height_cm"]').getByRole('alert')).toContainText('from 40 to 230');
  expect(patches).toHaveLength(0);
});

test('profile panel has no detectable accessibility violations', async ({ page }) => {
  const { panel } = await open(page, ['cast.read', 'cast.write']);
  await expect(panel.locator('[data-profile-field="height_cm"]')).toBeVisible();
  await panel.getByRole('region', { name: 'Body measurements' }).getByRole('button', { name: 'Edit' }).click();
  const results = await new AxeBuilder({ page }).include('[aria-labelledby]').analyze();
  const own = results.violations.filter(violation => violation.nodes.some(node => node.target.join(' ').includes('profile')));
  expect(own, JSON.stringify(own.map(violation => ({ id: violation.id, nodes: violation.nodes.map(node => node.target) })), null, 1)).toEqual([]);
  await page.screenshot({ path: '.local/c10-profile-panel.png', fullPage: true });
});
