import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { id, NAMES, P, S1, SERIES, studio, VS1, W } from './slide-editor-model';

// Cycle 11 (C11-001): Project, Presentation and Share modes on the slides. Synthetic data only.
test.use({ actionTimeout: 10000 });
// One workspace (2026-12-02): the former modes are all on the slides; the model's saved series is the Selection's.
const LANE: Record<string, string> = { project: 'selection', presentations: 'shortlist', share: 'selection' };
const mode = (step: string) => `/projects/${P}/casting/${W}/${LANE[step] ?? step}`;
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

test('Project mode: agency (lower left) and client (lower right) logos each open their own card; a click outside closes it', async ({ page }) => {
  // With the people panel open on the right, a 1280px slide is narrow enough for the client card to cover the agency
  // spot; switching straight from one card to the other is checked on a wider desktop.
  await page.setViewportSize({ width: 1600, height: 900 });
  const model = await studio(page); await page.goto(mode('project'));
  const agency = page.getByRole('button', { name: 'Add the agency logo' }); const client = page.getByRole('button', { name: 'Add the client logo' });
  await expect(agency).toBeVisible(); await expect(client).toBeVisible();
  const [left, right] = [await agency.boundingBox(), await client.boundingBox()];
  expect(left!.x + left!.width).toBeLessThan(right!.x);
  await agency.click();
  const card = page.getByRole('dialog', { name: 'Agency logo' });
  await expect(card.getByRole('button', { name: /^Upload agency logo/ })).toBeVisible();
  await expect(card.getByRole('tooltip')).toBeHidden();
  await card.getByRole('button', { name: 'About the agency logo' }).hover();
  await expect(card.getByRole('tooltip')).toBeVisible(); await expect(card.getByRole('tooltip')).toContainText('PNG, JPEG or WebP');
  await page.screenshot({ path: 'test-results/logo-card-agency.png' });
  expect(await serious(page)).toEqual([]);
  await page.mouse.click(5, 5);
  await expect(card).toHaveCount(0);
  await client.click();
  const clientCard = page.getByRole('dialog', { name: 'Client logo' });
  await expect(clientCard.getByRole('radio', { name: 'Every slide' })).toBeAttached();
  await page.screenshot({ path: 'test-results/logo-card-client.png' });
  await agency.click();
  await expect(clientCard).toHaveCount(0); await expect(page.getByRole('dialog', { name: 'Agency logo' })).toBeVisible();
  expect(model.errors).toEqual([]);
});

test('Project mode: placed logos replace the + spots (even while pictures load) and their cards offer Replace and Remove', async ({ page }) => {
  const model = await studio(page, { logos: true, mediaDelayMs: 2500 }); await page.goto(mode('project'));
  const agency = page.getByRole('button', { name: 'Agency logo. Replace or remove' }); const client = page.getByRole('button', { name: 'Client logo. Replace or remove' });
  await expect(agency).toBeVisible(); await expect(client).toBeVisible();
  await expect(page.getByRole('button', { name: /^Add the (agency|client) logo$/ })).toHaveCount(0);
  await expect(page.locator('.se-plus-inline')).toHaveCount(0);
  await page.waitForTimeout(3000); // pictures arrive; the spots stay the placed logos
  await expect(agency).toBeVisible(); await expect(page.locator('.se-plus-inline')).toHaveCount(0);
  await agency.click();
  const card = page.getByRole('dialog', { name: 'Agency logo' });
  await expect(card.getByRole('button', { name: 'Replace agency logo' })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Remove agency logo' })).toBeVisible();
  await page.screenshot({ path: 'test-results/logo-card-placed.png' });
  expect(await serious(page)).toEqual([]);
  await card.getByRole('button', { name: 'Remove agency logo' }).click();
  await expect(card.getByRole('button', { name: /^Upload agency logo/ })).toBeVisible();
  await page.mouse.click(5, 5);
  await expect(page.getByRole('button', { name: 'Add the agency logo' })).toBeVisible();
  await expect(client).toBeVisible();
  expect(model.errors).toEqual([]);
});

test('Project mode: uploading a logo shows only a progress bar, then the placed logo with Replace and Remove', async ({ page }) => {
  const model = await studio(page, { uploadDelayMs: 4000 }); await page.goto(mode('project'));
  await page.getByRole('button', { name: 'Add the agency logo' }).click();
  const card = page.getByRole('dialog', { name: 'Agency logo' });
  await card.locator('input[type="file"]').setInputFiles({ name: 'agency.png', mimeType: 'image/png', buffer: Buffer.from([1, 2, 3]) });
  const bar = card.getByRole('progressbar', { name: 'Uploading the agency logo' });
  await expect(bar).toBeVisible();
  await card.screenshot({ path: 'test-results/logo-card-uploading.png' });
  // Owner 2026-12-03: no processing notes while it runs — only the bar.
  // Steps are announced to screen readers only (.sr-only); nothing else in the card names them.
  const shown = () => card.evaluate(node => { const copy = node.cloneNode(true) as Element; copy.querySelectorAll('.sr-only, [role="tooltip"]').forEach(hidden => hidden.remove()); return copy.textContent ?? ''; });
  expect(await shown()).not.toMatch(/Uploading|Creating a private|Checking stored|Applying|stored file is kept|Check and resume/);
  await expect(card.locator('.notice')).toHaveCount(0);
  await expect(bar).toBeVisible(); await page.mouse.click(8, 8); // a click outside does not drop a running upload
  await expect(card).toBeVisible();
  await expect(card.getByRole('button', { name: 'Replace agency logo' })).toBeVisible({ timeout: 10_000 });
  await expect(bar).toHaveCount(0);
  expect(await shown()).not.toMatch(/saved|Applying|stored/);
  await expect(page.getByRole('button', { name: 'Agency logo. Replace or remove' })).toBeVisible();
  expect(model.writes.filter(row => row.path === '/api/v1/uploads')).toHaveLength(1);
  expect(await serious(page)).toEqual([]); expect(model.errors).toEqual([]);
});

test('Project mode: adding a logo turns its + spot into the placed logo at once', async ({ page }) => {
  const model = await studio(page, { clientLogo: true }); await page.goto(mode('project'));
  await page.getByRole('button', { name: 'Add the client logo' }).click();
  const card = page.getByRole('dialog', { name: 'Client logo' });
  await card.getByRole('button', { name: 'Use the client’s saved logo' }).click();
  await expect(card.getByRole('button', { name: 'Remove client logo' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Client logo. Replace or remove' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add the client logo' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add the agency logo' })).toBeVisible();
  expect(model.errors).toEqual([]);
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
  await page.getByRole('button', { name: `Caption of ${NAMES[1]}. Edit name` }).click();
  const dialog = page.getByRole('dialog', { name: `Caption of ${NAMES[1]}` });
  await expect(dialog.getByRole('radio', { name: /This deck’s wording/ })).toBeChecked();
  await dialog.getByLabel('Name', { exact: true }).fill('Synthetic A. Two');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: 'Caption of Synthetic A. Two. Edit name' })).toBeVisible();
  expect(model.writes.find(write => write.method === 'PATCH' && write.path === `/api/v1/assignments/${id(51)}`)?.body.slide_wording).toMatchObject({ name_or_id: 'Synthetic A. Two' });
  expect(model.writes.some(write => write.method === 'PATCH' && write.path.startsWith('/api/v1/candidates/'))).toBe(false);
  expect(await serious(page)).toEqual([]);
});

test('Presentation mode: a Cast Library fact is an explicit choice', async ({ page }) => {
  const model = await studio(page); await page.goto(mode('presentations')); await openSlot(page, /Father/);
  await page.getByRole('button', { name: `Caption of ${NAMES[1]}. Edit name` }).click();
  const dialog = page.getByRole('dialog', { name: `Caption of ${NAMES[1]}` });
  // Owner decision 2026-12-06: the slide prints only the name, so the caption edits only the name.
  await expect(dialog.getByLabel('Age', { exact: true })).toHaveCount(0);
  await dialog.getByLabel('Name', { exact: true }).fill('Synthetic Library Name');
  await dialog.getByRole('radio', { name: /Cast Library fact/ }).check();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => model.candidateFacts[1].name).toBe('Synthetic Library Name');
});

test('Presentation mode: one alerts icon per picture; Reviewed confirms facts from it', async ({ page }) => {
  const model = await studio(page); await page.goto(mode('presentations')); await openSlot(page, /Father/);
  // Owner decision 2026-12-03: no chips on the cards, only a small icon that lists what needs attention.
  await expect(page.getByRole('button', { name: 'Facts not reviewed' })).toHaveCount(0);
  await expect(page.getByText('Height · Not provided')).toHaveCount(0);
  const icon = page.getByRole('button', { name: new RegExp(`^\\d+ alerts? for ${NAMES[0]}$`) });
  await expect(icon).toHaveAttribute('title', /Facts not reviewed/);
  await icon.click();
  const alerts = page.getByRole('dialog', { name: `Alerts · ${NAMES[0]}` });
  await expect(alerts).toContainText('Facts not reviewed'); await expect(alerts).not.toContainText('Height');
  await alerts.getByRole('button', { name: 'Review facts' }).click();
  const dialog = page.getByRole('dialog', { name: `Review facts · ${NAMES[0]}` });
  await expect(dialog).toContainText('does not approve the casting');
  await dialog.getByRole('button', { name: 'Mark reviewed' }).click();
  // Reviewed leaves the list; with nothing else to flag the icon goes away.
  await expect(page.locator(`.se-alert[aria-label$="for ${NAMES[0]}"][title*="Facts not reviewed"]`)).toHaveCount(0);
  expect(model.writes.some(write => write.path.endsWith('/reviewed'))).toBe(true);
});

test('Presentation mode: + Slide note saves to the slot', async ({ page }) => {
  const model = await studio(page); await page.goto(mode('presentations')); await openSlot(page, /Father/);
  await page.getByRole('button', { name: 'Slide note' }).click();
  await page.getByRole('dialog', { name: 'Slide note' }).getByLabel('Prints highlighted on this slot’s last page').fill('Availability pending');
  await page.getByRole('dialog', { name: 'Slide note' }).getByRole('button', { name: 'Save note' }).click();
  await expect.poll(() => model.writes.find(write => write.path === `/api/v1/slots/${S1}`)?.body.presentation_note).toBe('Availability pending');
});

test('Share: guest choices and comments sit on the cards of the shared presentation; internal notes stay private', async ({ page }) => {
  const model = await studio(page, { series: true }); await page.goto(mode('share')); await openSlot(page, /Father/);
  await expect(page.locator('.se-fb-p', { hasText: 'Like · 2' })).toHaveCount(1);
  // Actor Two has guest feedback but is not picked for the Shortlist (stored lane 'selection') now, so no card carries
  // it. Outside Final a card names the person only, with no Main/Backup (m69d, 27231051).
  await expect(page.locator('.se-fb-n', { hasText: 'Dislike · 2' })).toHaveCount(0);
  await page.getByRole('button', { name: `${NAMES[0]}. Open actions`, exact: true }).click();
  await page.getByRole('toolbar', { name: `Actions for ${NAMES[0]}, Father` }).getByRole('button', { name: 'Guest feedback (1)' }).click();
  const dialog = page.getByRole('dialog', { name: `Guest feedback (1) · ${NAMES[0]}` });
  await expect(dialog).toContainText('Love the energy.'); await expect(dialog).toContainText('2 likes');
  await dialog.getByLabel('Message').fill('Check her dates before the client call.');
  await dialog.getByRole('button', { name: 'Add note' }).click();
  await expect.poll(() => model.comments.at(-1)).toMatchObject({ visibility: 'internal', version_slide_id: VS1 });
  expect(await serious(page)).toEqual([]);
});
