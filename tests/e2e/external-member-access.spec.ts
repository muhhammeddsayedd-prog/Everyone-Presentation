import { expect, test, type Page } from '@playwright/test';
import { NAMES, P, studio, W } from './slide-editor-model';

// c16 (owner report: a person invited with the copy link signs in, but "the full part wasn't working"). Every external
// person holds the same capabilities, workspaces.write included, while central writes only for editor and manager
// memberships, and the Cast Library is team-only (403 LIBRARY_UNAVAILABLE). So an external viewer gets the read-only
// workspace, an external editor still edits, and neither is offered the Library. Synthetic data and an in-memory
// server only; every person and id is invented.
test.use({ actionTimeout: 10000 });

const cast = `/projects/${P}/casting/${W}/shortlist`;
const card = (page: Page, name: string) => page.getByRole('button', { name: new RegExp(`^${name}(, (Main|Backup))?\\. Open actions$`) });
async function openSlot(page: Page, slot: RegExp) { await page.getByRole('navigation', { name: 'Slides' }).getByRole('button', { name: slot }).first().click(); }
async function openPeoplePanel(page: Page) {
  await page.getByRole('button', { name: 'Project settings' }).click();
  await page.getByRole('dialog', { name: 'Project settings' }).getByRole('button', { name: /^People & uploads/ }).click();
  const sheet = page.getByRole('dialog', { name: 'People in this project' }); await expect(sheet).toBeVisible(); return sheet;
}

test('external viewer: the workspace is read-only, with no Library and no writes', async ({ page }) => {
  const model = await studio(page, { external: 'viewer' }); await page.goto(cast);
  await openSlot(page, /Father/);
  await expect(card(page, NAMES[0])).toBeVisible();
  // No "+" card on the slot and the slide actions say why.
  await expect(page.getByRole('button', { name: 'Add person to Father' })).toHaveCount(0);
  const thumb = page.getByRole('navigation', { name: 'Slides' }).getByRole('button', { name: /Father/ }).first();
  await thumb.click({ button: 'right' });
  const eye = page.locator('.se-actionbar:not([data-docked]) .se-actionbar-btn').first();
  await expect(eye).toHaveAttribute('aria-disabled', 'true');
  await expect(eye).toHaveAccessibleName(/You can view this workspace, but not change it/);
  await page.keyboard.press('Escape');
  // The tray offers no adding and never mentions the Library.
  await expect(page.getByRole('button', { name: /^Add here: / }).first()).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Upload or add people' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Upload or add from Library' })).toHaveCount(0);
  // The People panel lists the project only: no Library tab, uploads, manual add, removal or library links.
  const sheet = await openPeoplePanel(page);
  await expect(sheet.getByRole('tab', { name: /In this project/ })).toHaveAttribute('aria-selected', 'true');
  for (const name of ['Choose from Library', 'Upload new candidates', 'Add manually']) await expect(sheet.getByRole('button', { name })).toHaveCount(0);
  await expect(sheet.getByRole('tab', { name: 'Choose from Library' })).toHaveCount(0);
  await expect(sheet.getByRole('link', { name: 'Open Processing' })).toHaveCount(0);
  await expect(sheet.locator('a[href^="/library"]')).toHaveCount(0);
  // Switching lanes does not try to save the last lane (a viewer's write would be refused).
  await page.keyboard.press('Escape');
  await page.goto(`/projects/${P}/casting/${W}/final`);
  await expect(page.getByRole('region', { name: /Final/ }).first()).toBeVisible();
  // c25: the only call a viewer sends is the guest-audit visit note (POST /projects/{id}/opened, no project change).
  const isOpenNote = (write: { method: string; path: string }) => write.method === 'POST' && write.path === `/api/v1/projects/${P}/opened`;
  expect(model.writes.some(isOpenNote)).toBe(true);
  expect(model.writes.filter(write => write.method !== 'GET' && !isOpenNote(write))).toEqual([]);
  expect(model.refused).toEqual([]);
  expect(model.errors).toEqual([]);
});

test('external editor: still edits, from the project only, with no Library tab or link', async ({ page }) => {
  const model = await studio(page, { external: 'editor' }); await page.goto(`/projects/${P}/casting/${W}/final`);
  await openSlot(page, /Father/);
  await page.getByRole('button', { name: 'Add person to Father' }).click();
  const picker = page.getByRole('dialog', { name: 'Add person to Father' });
  await expect(picker.getByRole('tab', { name: /In project/ })).toBeVisible();
  await expect(picker.getByRole('tab', { name: 'Cast Library' })).toHaveCount(0);
  await picker.getByRole('button', { name: new RegExp(NAMES[2]) }).click();
  await expect(card(page, NAMES[2])).toBeVisible();
  expect(model.writes.filter(write => write.method === 'POST' && write.path.endsWith('/assignments'))).toHaveLength(1);
  // The profile panel opens, without a link to the team-only full page.
  await card(page, NAMES[2]).click();
  await page.getByRole('toolbar', { name: new RegExp(`^Actions for ${NAMES[2]}`) }).getByRole('button', { name: 'Open profile' }).click();
  const profile = page.getByRole('dialog', { name: /Profile/ }); await expect(profile).toBeVisible();
  await expect(profile.getByRole('link', { name: 'Open full page' })).toHaveCount(0);
  await expect(profile.locator('a[href^="/library"]')).toHaveCount(0);
  await page.keyboard.press('Escape');
  // The People panel keeps Add manually but has no Library tab.
  const sheet = await openPeoplePanel(page);
  await expect(sheet.getByRole('button', { name: 'Add manually' })).toBeVisible();
  await expect(sheet.getByRole('tab', { name: 'Choose from Library' })).toHaveCount(0);
  expect(model.refused).toEqual([]);
  expect(model.errors).toEqual([]);
});

test('team member: the Library tabs and full-page link are unchanged', async ({ page }) => {
  const model = await studio(page); await page.goto(`/projects/${P}/casting/${W}/final`);
  await openSlot(page, /Father/);
  await page.getByRole('button', { name: 'Add person to Father' }).click();
  await expect(page.getByRole('dialog', { name: 'Add person to Father' }).getByRole('tab', { name: 'Cast Library' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Upload or add from Library' })).toBeVisible();
  const sheet = await openPeoplePanel(page);
  await expect(sheet.getByRole('tab', { name: 'Choose from Library' })).toBeVisible();
  expect(model.errors).toEqual([]);
});
