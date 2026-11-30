import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { id, NAMES, P, S1, SERIES, studio, VS1, W } from './slide-editor-model';

// Cycle 11 (C11-001): Project, Presentation and Share modes on the slides. Synthetic data only.
test.use({ actionTimeout: 10000 });
const mode = (step: string) => `/projects/${P}/casting/${W}/${step}`;
async function openSlot(page: Page, slot: RegExp) { await page.getByRole('navigation', { name: 'Slides' }).getByRole('button', { name: slot }).first().click(); }
const serious = async (page: Page) => (await new AxeBuilder({ page }).include('.slide-editor').analyze()).violations.filter(item => ['serious', 'critical'].includes(item.impact ?? ''));

test('Project mode: the cover title opens the central project record', async ({ page }) => {
  const model = await studio(page); await page.goto(mode('project'));
  await expect(page.locator('.config-panel')).toHaveCount(0);
  await page.getByRole('button', { name: /^Cover title: .*Edit the project$/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Project record' });
  await expect(dialog).toContainText('Saved to the central project');
  expect(await serious(page)).toEqual([]); expect(model.errors).toEqual([]);
});

test('Project mode: + Cover note saves to the series, with Undo', async ({ page }) => {
  const model = await studio(page, { series: true }); await page.goto(mode('project'));
  await page.getByRole('button', { name: 'Cover note' }).click();
  const dialog = page.getByRole('dialog', { name: 'Cover note' });
  await dialog.getByLabel('Prints highlighted under the date').fill('Pending availability for 7–9 Dec');
  await dialog.getByRole('button', { name: 'Save note' }).click();
  await expect.poll(() => model.coverNote()).toBe('Pending availability for 7–9 Dec');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => model.coverNote()).toBe(null);
  expect(model.writes.filter(write => write.path === `/api/v1/presentation-series/${SERIES}`).length).toBe(2);
});

test('Presentation mode: a caption edit is deck wording by default and never touches the Cast Library', async ({ page }) => {
  const model = await studio(page); await page.goto(mode('presentations')); await openSlot(page, /Father/);
  await page.getByRole('button', { name: `Caption of ${NAMES[1]}. Edit name, age or height` }).click();
  const dialog = page.getByRole('dialog', { name: `Caption of ${NAMES[1]}` });
  await expect(dialog.getByRole('radio', { name: /This deck’s wording/ })).toBeChecked();
  await dialog.getByLabel('Name', { exact: true }).fill('Synthetic A. Two');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: 'Caption of Synthetic A. Two. Edit name, age or height' })).toBeVisible();
  expect(model.writes.find(write => write.method === 'PATCH' && write.path === `/api/v1/assignments/${id(51)}`)?.body.slide_wording).toMatchObject({ name_or_id: 'Synthetic A. Two' });
  expect(model.writes.some(write => write.method === 'PATCH' && write.path.startsWith('/api/v1/candidates/'))).toBe(false);
  expect(await serious(page)).toEqual([]);
});

test('Presentation mode: a Cast Library fact is an explicit choice', async ({ page }) => {
  const model = await studio(page); await page.goto(mode('presentations')); await openSlot(page, /Father/);
  await page.getByRole('button', { name: `Caption of ${NAMES[1]}. Edit name, age or height` }).click();
  const dialog = page.getByRole('dialog', { name: `Caption of ${NAMES[1]}` });
  await dialog.getByLabel('Age', { exact: true }).fill('32');
  await dialog.getByRole('radio', { name: /Cast Library fact/ }).check();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => model.candidateFacts[1].age_or_range).toBe('32');
});

test('Presentation mode: Reviewed confirms facts from the chip on the picture', async ({ page }) => {
  const model = await studio(page); await page.goto(mode('presentations')); await openSlot(page, /Father/);
  await page.getByRole('button', { name: 'Facts not reviewed' }).click();
  const dialog = page.getByRole('dialog', { name: `Review facts · ${NAMES[0]}` });
  await expect(dialog).toContainText('does not approve the casting');
  await dialog.getByRole('button', { name: 'Mark reviewed' }).click();
  await expect(page.getByRole('button', { name: 'Facts not reviewed' })).toHaveCount(0);
  expect(model.writes.some(write => write.path.endsWith('/reviewed'))).toBe(true);
});

test('Presentation mode: + Slide note saves to the slot', async ({ page }) => {
  const model = await studio(page); await page.goto(mode('presentations')); await openSlot(page, /Father/);
  await page.getByRole('button', { name: 'Slide note' }).click();
  await page.getByRole('dialog', { name: 'Slide note' }).getByLabel('Prints highlighted on this slot’s last page').fill('Availability pending');
  await page.getByRole('dialog', { name: 'Slide note' }).getByRole('button', { name: 'Save note' }).click();
  await expect.poll(() => model.writes.find(write => write.path === `/api/v1/slots/${S1}`)?.body.presentation_note).toBe('Availability pending');
});

test('Share mode: guest choices and comments sit on the cards; internal notes stay private', async ({ page }) => {
  const model = await studio(page, { series: true }); await page.goto(mode('share')); await openSlot(page, /Father/);
  await expect(page.locator('.se-fb-p', { hasText: 'Preferred · 2' })).toHaveCount(1);
  await expect(page.locator('.se-fb-n', { hasText: 'Not preferred · 2' })).toHaveCount(1);
  await page.getByRole('button', { name: `Feedback on ${NAMES[0]}: 1 comments. Open` }).click();
  const dialog = page.getByRole('dialog', { name: `Feedback on ${NAMES[0]}` });
  await expect(dialog).toContainText('Love the energy.'); await expect(dialog).toContainText('On version 3');
  await dialog.getByLabel('Message').fill('Check her dates before the client call.');
  await dialog.getByRole('button', { name: 'Add note' }).click();
  await expect.poll(() => model.comments.at(-1)).toMatchObject({ visibility: 'internal', version_slide_id: VS1 });
  expect(await serious(page)).toEqual([]);
});
