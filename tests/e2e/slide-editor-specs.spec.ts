import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { P, R1, R2, studio, W } from './slide-editor-model';

// Cycle 11 (C11-001): role names and requirements are edited where the role prints. Synthetic data only.
test.use({ actionTimeout: 10000 });
const specs = `/projects/${P}/casting/${W}/shortlist`;
async function openSlot(page: Page, slot: RegExp) { await page.getByRole('navigation', { name: 'Slides' }).getByRole('button', { name: slot }).first().click(); }

test('the role name is editable on its slide and its requirements show where people are added', async ({ page }) => {
  const model = await studio(page); await page.goto(specs);
  await expect(page.locator('.config-panel')).toHaveCount(0);
  await openSlot(page, /Father/);
  await expect(page.getByRole('button', { name: 'Role: Father. Edit' })).toBeVisible();
  // One workspace: no band over the cards; the requirements show in the people picker (and the role sheet).
  await expect(page.locator('.se-band')).toHaveCount(0);
  await page.getByRole('button', { name: 'Add person to Father' }).click();
  // The requirements sit behind the picker's settings icon: its tooltip says who fits.
  const requirements = page.getByRole('dialog', { name: 'Add person to Father' }).getByRole('button', { name: /^(Set|Edit) requirements$/ });
  await expect(requirements).toHaveAttribute('title', /Who fits|everyone fits/); await page.keyboard.press('Escape');
  const axe = await new AxeBuilder({ page }).include('.slide-editor').analyze();
  expect(axe.violations.filter(item => ['serious', 'critical'].includes(item.impact ?? ''))).toEqual([]);
  expect(model.errors).toEqual([]);
});

test('rename a role on its slide, then undo', async ({ page }) => {
  const model = await studio(page); await page.goto(specs); await openSlot(page, /Father/);
  await page.getByRole('button', { name: 'Role: Father. Edit' }).click();
  const dialog = page.getByRole('dialog', { name: 'Role Father' });
  await dialog.getByLabel('Name on every slide of this role').fill('Young father');
  await dialog.getByRole('button', { name: 'Save name' }).click();
  await expect(page.getByRole('button', { name: 'Role: Young father. Edit' })).toBeVisible();
  expect(model.roles.find(role => role.id === R1)?.name).toBe('Young father');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('button', { name: 'Role: Father. Edit' })).toBeVisible();
});

test('move a role later in the deck from its slide', async ({ page }) => {
  const model = await studio(page); await page.goto(specs); await openSlot(page, /Father/);
  await page.getByRole('button', { name: 'Role: Father. Edit' }).click();
  await page.getByRole('dialog', { name: 'Role Father' }).getByRole('button', { name: 'Later' }).click();
  await expect.poll(() => model.writes.find(write => write.method === 'PUT' && write.path.endsWith('/order'))?.body.role_ids).toEqual([R2, R1]);
});

test('a project with no roles is not a dead slide: the start card adds the first role, and the collapsed strip keeps +', async ({ page }) => {
  const model = await studio(page);
  // A new manual project: no roles and nobody placed until the first role is added.
  let empty = true;
  await page.route(`**/api/v1/workspaces/${W}/roles*`, route => empty && route.request().method() === 'GET' ? route.fulfill({ json: { request_id: 'synthetic-c11', data: [], page: { next_cursor: null } } }) : route.fallback());
  await page.route(`**/api/v1/workspaces/${W}/assignments*`, route => empty && route.request().method() === 'GET' ? route.fulfill({ json: { request_id: 'synthetic-c11', data: [], page: { next_cursor: null } } }) : route.fallback());
  page.on('request', request => { if (request.method() === 'POST' && request.url().endsWith(`/workspaces/${W}/roles`)) empty = false; });
  await page.goto(specs); await page.getByRole('navigation', { name: 'Slides' }).getByRole('button', { name: /Slide 2 of/ }).first().click();
  const start = page.getByRole('group', { name: 'Start the presentation' });
  await expect(start).toBeVisible();
  await expect(start.getByRole('button', { name: 'Read roles from a brief' })).toBeEnabled();
  // Collapsing the strip keeps a way to add a role.
  await page.getByRole('button', { name: 'Hide the slide strip' }).click();
  await expect(page.getByRole('navigation', { name: 'Slides' }).getByRole('button', { name: 'Add a role' })).toBeVisible();
  await page.getByRole('button', { name: 'Show the slide strip' }).click();
  await start.getByRole('button', { name: 'Add a role' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a role' });
  await dialog.getByLabel('Role name').fill('Neighbour'); await dialog.getByRole('button', { name: 'Add role' }).click();
  await expect(page.getByRole('navigation', { name: 'Slides' }).getByRole('button', { name: /Neighbour/ }).first()).toBeVisible();
  expect(model.roles.some(role => role.name === 'Neighbour')).toBe(true);
  expect(model.errors).toEqual([]);
});

test('+ Role adds a role with its slides at the end', async ({ page }) => {
  const model = await studio(page); await page.goto(specs);
  await page.getByRole('navigation', { name: 'Slides' }).getByRole('button', { name: 'Role', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a role' });
  await dialog.getByLabel('Role name').fill('Neighbour'); await dialog.getByRole('button', { name: 'Add role' }).click();
  await expect(page.getByRole('navigation', { name: 'Slides' }).getByRole('button', { name: /^Slide \d+ of \d+: Neighbour/ })).toBeVisible();
  expect(model.roles.some(role => role.name === 'Neighbour')).toBe(true);
});

test('Brief & sources opens the brief beside the deck', async ({ page }) => {
  await studio(page); await page.goto(specs);
  await page.getByRole('button', { name: 'Project settings' }).click(); await page.getByRole('dialog', { name: 'Project settings' }).getByRole('button', { name: /^Brief & sources/ }).click();
  await expect(page.getByRole('dialog', { name: 'Brief & sources' })).toBeVisible();
});

test('Brief & sources: one chapter open at a time, no step bar over the content, an upload card', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  const model = await studio(page, { briefUpload: true }); await page.goto(specs);
  await page.getByRole('button', { name: 'Project settings' }).click(); await page.getByRole('dialog', { name: 'Project settings' }).getByRole('button', { name: /^Brief & sources/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Brief & sources' });
  const brief = sheet.getByRole('button', { name: /Source brief/ }); const roles = sheet.getByRole('button', { name: /Roles and individual slots/ });
  await expect(brief).toHaveAttribute('aria-expanded', 'true');
  await expect(roles).toHaveAttribute('aria-expanded', 'false');
  // The old step bar ("Continue to Candidates") never shows inside the sheet.
  await expect(sheet.locator('.step-footer')).toHaveCount(0);
  await expect(sheet.getByText('Continue to Candidates')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/c11-sheets/brief-1600.png' });
  await roles.click();
  await expect(roles).toHaveAttribute('aria-expanded', 'true');
  await expect(brief).toHaveAttribute('aria-expanded', 'false');
  await expect(sheet.getByRole('heading', { name: 'Add a role' })).toBeVisible();
  await page.screenshot({ path: 'test-results/c11-sheets/brief-roles-1600.png' });
  await sheet.getByRole('button', { name: /General requirements/ }).click();
  await expect(roles).toHaveAttribute('aria-expanded', 'false');
  await expect(sheet.getByLabel('General instructions')).toBeVisible();
  // Collapsing the open chapter is allowed (all closed).
  await sheet.getByRole('button', { name: /General requirements/ }).click();
  await expect(sheet.locator('.sa-section[data-open]')).toHaveCount(0);
  await brief.click();
  const upload = sheet.getByRole('button', { name: 'Upload PDF, DOCX or text' });
  await upload.click();
  await expect(upload).toHaveAttribute('aria-pressed', 'true');
  const drop = sheet.getByRole('button', { name: /Choose document/ }); await expect(drop).toBeVisible();
  // A dropped brief shows as a document tile in the card, ready to process.
  const transfer = await page.evaluateHandle(() => { const data = new DataTransfer(); data.items.add(new File(['Synthetic brief'], 'synthetic-brief.txt', { type: 'text/plain' })); return data; });
  await drop.dispatchEvent('drop', { dataTransfer: transfer });
  await expect(sheet.locator('.source-drop-file')).toContainText('synthetic-brief.txt');
  await expect(sheet.getByRole('button', { name: 'Process document' })).toBeEnabled();
  await page.waitForTimeout(400); await page.screenshot({ path: 'test-results/c11-sheets/brief-upload-1600.png' });
  const axe = await new AxeBuilder({ page }).include('.se-sheet').analyze();
  expect(axe.violations.filter(item => ['serious', 'critical'].includes(item.impact ?? ''))).toEqual([]);
  expect(model.errors).toEqual([]);
});

for (const width of [1920, 1280]) test(`Project & logos is one centred column at ${width}px`, async ({ page }) => {
  await page.setViewportSize({ width, height: 960 });
  await studio(page); await page.goto(specs);
  await page.getByRole('button', { name: 'Project settings' }).click(); await page.getByRole('dialog', { name: 'Project settings' }).getByRole('button', { name: /^Project & logos/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Project & logos' });
  const column = sheet.locator('.project-sheet'); await expect(column).toBeVisible();
  await expect(sheet.getByRole('heading', { name: 'Cover logos' })).toBeVisible();
  // Measure once the sheet has finished sliding in.
  await sheet.evaluate(node => Promise.all(node.getAnimations({ subtree: true }).map(animation => animation.finished)));
  const body = await sheet.locator('.se-sheet-body').boundingBox(); const box = await column.boundingBox();
  expect(Math.abs((box!.x + box!.width / 2) - (body!.x + body!.width / 2))).toBeLessThan(10);
  // Agency and client logos sit side by side.
  const [agency, client] = await Promise.all([sheet.locator('[data-logo-target="agency"]').boundingBox(), sheet.locator('[data-logo-target="client"]').boundingBox()]);
  expect(Math.abs(agency!.y - client!.y)).toBeLessThan(4); expect(client!.x).toBeGreaterThan(agency!.x + agency!.width - 1);
  await page.screenshot({ path: `test-results/c11-sheets/project-${width}.png` });
});
