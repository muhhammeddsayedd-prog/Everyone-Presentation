import { expect, test, type Page } from '@playwright/test';
import { NAMES, P, studio, W } from './slide-editor-model';

// Cycle 11 (2026-12-05): the "+" add-person card keeps its controls on two compact rows (tabs + icon buttons, then
// "Add as") so the people list gets most of the card. Synthetic data only.
test.use({ actionTimeout: 10000, viewport: { width: 1440, height: 900 } });
const cast = `/projects/${P}/casting/${W}/shortlist`;
async function openSlot(page: Page, slot: RegExp) { await page.getByRole('navigation', { name: 'Slides' }).getByRole('button', { name: slot }).first().click(); }
const person = (scope: ReturnType<Page['getByRole']>, n: number) => scope.getByRole('button', { name: new RegExp(NAMES[n]) });
const library = (n: number) => ({ id: `00000000-0000-4000-8000-${String(800000 + n).padStart(12, '0')}`, facts: { name: `Library Person ${String(n).padStart(2, '0')}`, casting_id: null, age_or_range: null, stated_gender: null,
  height_measurements: null, city: null, languages: [], accents: [], skills: [], previous_projects: [], notes: null }, review_status: 'reviewed', reviewed_at: null, reviewed_by: null, search_match: null,
  possible_duplicate: false, merged_into_candidate_id: null, archived: false, row_version: 1, created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z', name_ar: null, talent_type: 'talent',
  tape_count: 0, portrait_photo: null, portrait_frame_asset_id: null, processing: false, membership: null });

async function openPicker(page: Page) {
  await page.goto(cast); await openSlot(page, /Kid/);
  await page.getByRole('button', { name: 'Add person to Kid 1' }).click();
  return page.getByRole('dialog', { name: 'Add person to Kid 1' });
}

test('the list takes most of the card; the controls are icon buttons', async ({ page }) => {
  const model = await studio(page);
  await page.route(url => url.pathname === '/api/v1/candidates', route => route.fulfill({ json: { request_id: 'synthetic-c11', data: Array.from({ length: 30 }, (_, n) => library(n + 1)), page: { next_cursor: null } } }));
  const picker = await openPicker(page);
  await expect(person(picker, 0)).toBeVisible();
  for (const name of ['Search', 'Upload or manage', 'Set requirements']) await expect(picker.getByRole('button', { name, exact: true })).toBeVisible();
  await expect(picker.getByRole('textbox')).toHaveCount(0);
  await expect(picker.getByText('Upload or manage', { exact: true })).toHaveCount(0);
  for (const tab of ['In project', 'Cast Library']) {
    await picker.getByRole('tab', { name: new RegExp(tab) }).click();
    if (tab === 'Cast Library') await expect(picker.getByRole('button', { name: /Library Person 01/ })).toBeVisible();
    const card = (await picker.boundingBox())!; const list = (await picker.locator('.se-picker-scroll').boundingBox())!;
    expect(list.height / card.height).toBeGreaterThan(0.6);
  }
  const rows = picker.locator('.se-picker-scroll .se-list-item');
  const box = (await picker.locator('.se-picker-scroll').boundingBox())!;
  let visible = 0; for (const row of await rows.all()) { const r = await row.boundingBox(); if (r && r.y + r.height <= box.y + box.height + 1) visible++; }
  expect(visible).toBeGreaterThanOrEqual(6);
  expect(model.errors).toEqual([]);
});

test('search opens a bar, Enter hides it and keeps the filter, × clears it, Escape keeps the card open', async ({ page }) => {
  const model = await studio(page); const picker = await openPicker(page);
  await expect(person(picker, 0)).toBeVisible(); await expect(person(picker, 1)).toBeVisible();
  await picker.getByRole('button', { name: 'Search', exact: true }).click();
  const box = picker.getByRole('textbox', { name: 'Search people' });
  await expect(box).toBeFocused();
  await expect(picker.getByRole('button', { name: 'Close search' })).toHaveAttribute('aria-expanded', 'true');
  await box.fill('Two'); await box.press('Enter');
  await expect(picker.getByRole('textbox')).toHaveCount(0);
  await expect(person(picker, 1)).toBeVisible(); await expect(person(picker, 0)).toHaveCount(0);
  const again = picker.getByRole('button', { name: /^Search: “Two”/ });
  await expect(again).toHaveAttribute('data-active', 'true');
  await again.click();
  await expect(picker.getByRole('textbox', { name: 'Search people' })).toHaveValue('Two');
  await picker.getByRole('textbox', { name: 'Search people' }).press('Escape');
  await expect(picker).toBeVisible(); await expect(picker.getByRole('textbox')).toHaveCount(0);
  await picker.getByRole('button', { name: /^Search: “Two”/ }).click();
  await picker.getByRole('button', { name: 'Close search' }).click();
  await expect(person(picker, 0)).toBeVisible(); await expect(person(picker, 1)).toBeVisible();
  await expect(picker.getByRole('button', { name: 'Search', exact: true })).not.toHaveAttribute('data-active', /.*/);
  expect(model.errors).toEqual([]);
});

test('Upload and Requirements open their sheets from the icon buttons', async ({ page }) => {
  await studio(page); let picker = await openPicker(page);
  await picker.getByRole('button', { name: 'Set requirements' }).click();
  await expect(page.getByRole('dialog', { name: /Role · Kids/ })).toBeVisible();
  await page.getByRole('dialog', { name: /Role · Kids/ }).getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Add person to Kid 1' }).click();
  picker = page.getByRole('dialog', { name: 'Add person to Kid 1' });
  await picker.getByRole('button', { name: 'Upload or manage' }).click();
  await expect(picker).toHaveCount(0);
});
