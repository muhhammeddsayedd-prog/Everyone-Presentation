import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { NAMES, P, POOL, S2, S3, studio, W } from './slide-editor-model';
import { openPeople, people } from './slide-editor-people-model';

// Package K: project availability (cast card dot, card toolbar, side panels, one or several people) and the
// Cmd/Ctrl+G group shortcut (slides, side panels) with its tooltips and the "?" list. Synthetic data, in-memory server.
test.use({ actionTimeout: 10000 });
const cast = `/projects/${P}/casting/${W}/shortlist`;
const ctrl = process.platform === 'darwin' ? 'Meta' : 'Control';
const rail = (page: Page) => page.getByRole('navigation', { name: 'Slides' });
const thumb = (page: Page, name: RegExp) => rail(page).getByRole('button', { name }).first();
const serious = async (page: Page, selector: string) => (await new AxeBuilder({ page }).include(selector).analyze()).violations.filter(item => ['serious', 'critical'].includes(item.impact ?? ''));
const shot = async (page: Page, name: string) => { await page.waitForTimeout(450); await page.screenshot({ path: `test-results/wp-k-${name}.png` }); };

test('a cast card shows its project availability as a dot; the card toolbar sets it with dates and an internal note', async ({ page }) => {
  const model = await studio(page, { availability: { [POOL[0]]: 'not_available' } }); await page.goto(cast);
  await rail(page).getByRole('button', { name: /Father/ }).first().click();
  const card = page.getByRole('button', { name: new RegExp(`^${NAMES[0]}, .*Not available\\. Open actions$`) });
  await expect(card).toBeVisible();
  await expect(card.locator('.avail-dot')).toHaveAttribute('data-status', 'not_available');
  await expect(card.locator('.avail-dot')).toHaveAttribute('title', /Changed by Synthetic Producer/);
  await card.click();
  await page.getByRole('toolbar', { name: `Actions for ${NAMES[0]}, Father` }).getByRole('button', { name: /^Availability: Not available/ }).click();
  const editor = page.getByRole('dialog', { name: new RegExp(`Availability: Not available · ${NAMES[0]}`) });
  await expect(editor.getByRole('radio', { name: 'Not available' })).toHaveAttribute('aria-checked', 'true');
  await editor.getByRole('radio', { name: 'Available', exact: true }).click();
  await editor.getByLabel(/^From/).fill('2027-01-12'); await editor.getByLabel(/^Until/).fill('2027-01-20');
  await editor.getByLabel(/^Note/).fill('Travelling the week before');
  expect(await serious(page, '.avail-editor')).toEqual([]);
  await shot(page, 'card-editor-1440');
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText(`${NAMES[0]}: Available.`)).toBeVisible();
  const write = model.writes.find(item => item.path === `/api/v1/workspaces/${W}/availability`);
  expect(write?.body).toEqual({ workspace_candidate_ids: [POOL[0]], status: 'available', note: 'Travelling the week before', available_from: '2027-01-12', available_until: '2027-01-20' });
  expect(write?.key).toBeTruthy();
  await expect(page.getByRole('button', { name: new RegExp(`^${NAMES[0]}, .*Available · 12 Jan 2027 – 20 Jan 2027\\. Open actions$`) }).locator('.avail-dot')).toHaveAttribute('data-status', 'available');
  expect(model.errors).toEqual([]);
});

test('Ctrl/Cmd+G groups the chosen slides into a copy, Ctrl/Cmd+Shift+G ungroups it; nothing happens while typing; tooltips and "?" show the keys', async ({ page }) => {
  const model = await studio(page, { slides: true }); await page.goto(cast);
  await thumb(page, /Kid 1/).click(); await thumb(page, /Mother/).click({ modifiers: [ctrl] });
  const bar = page.getByRole('toolbar', { name: '2 slides' });
  await expect(bar.getByRole('button', { name: 'Group 2 slides into a copy' })).toHaveAttribute('aria-keyshortcuts', 'Control+G Meta+G');
  await bar.getByRole('button', { name: 'Group 2 slides into a copy' }).hover();
  await expect(bar.locator('.se-actionbar-tip kbd').first()).toHaveText(process.platform === 'darwin' ? '⌘G' : 'Ctrl+G');
  await shot(page, 'slides-tooltip-1440');

  // While typing, the keys belong to the text field.
  await page.evaluate(() => { const field = document.createElement('input'); field.id = 'wpk-typing'; field.setAttribute('aria-label', 'Typing test'); document.body.append(field); });
  await page.locator('#wpk-typing').focus(); await page.keyboard.press(`${ctrl}+g`);
  await page.waitForTimeout(300);
  expect(model.writes.filter(item => item.path === `/api/v1/workspaces/${W}/copies`)).toHaveLength(0);
  await page.evaluate(() => document.getElementById('wpk-typing')?.remove());

  await thumb(page, /Mother/).focus(); await page.keyboard.press(`${ctrl}+g`);
  await expect(thumb(page, /Copy 1/)).toBeVisible();
  expect(model.writes.find(item => item.method === 'POST' && item.path === `/api/v1/workspaces/${W}/copies`)?.body.slot_ids).toEqual([S2, S3]);
  await thumb(page, /Copy 1/).click(); await page.keyboard.press(`${ctrl}+Shift+G`);
  await expect(thumb(page, /Copy 1/)).toHaveCount(0);
  expect(model.writes.some(item => item.method === 'POST' && /\/api\/v1\/copies\/[^/]+\/ungroup$/u.test(item.path))).toBe(true);

  // "?" in the editor lists the group keys with the editor's own shortcuts.
  await page.locator('body').click({ position: { x: 2, y: 2 } }); await page.keyboard.press('?');
  const list = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
  await expect(list).toContainText('Group the selected folders, side panels or slides'); await expect(list).toContainText('Ungroup');
  expect(model.errors).toEqual([]);
});

test('side panels: availability for several profiles at once, and Ctrl/Cmd+G groups the chosen panels (Shift ungroups)', async ({ page }) => {
  const model = await people(page); await openPeople(page);
  const panel = page.getByRole('dialog', { name: 'People in this project' });
  await panel.getByRole('tab', { name: 'Choose from Library' }).click();
  for (const n of [0, 1]) {
    await panel.getByRole('button', { name: `Open profile: ${NAMES[n]}` }).click();
    await page.getByRole('button', { name: `Minimize Profile · ${NAMES[n]}` }).click();
  }
  await page.getByRole('button', { name: /^Minimized panels, \d+$/u }).click();
  const list = page.getByRole('dialog', { name: /^Minimized/u });
  const option = (name: string) => list.getByRole('option', { name: new RegExp(`^Profile · ${name}`, 'u') });
  await option(NAMES[0]).click({ modifiers: [ctrl] }); await option(NAMES[1]).click({ modifiers: [ctrl] });
  const bar = list.getByRole('toolbar', { name: '2 panels selected' });
  await bar.getByRole('button', { name: 'Availability · 2 people' }).click();
  const editor = page.getByRole('dialog', { name: 'Availability · 2 people' });
  await editor.getByRole('radio', { name: 'Checking' }).click();
  await shot(page, 'panels-editor-1440');
  await editor.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('2 people: Checking.')).toBeVisible();
  const write = model.writes.find(item => item.path === `/api/v1/workspaces/${W}/availability`);
  // Several people: an untouched note or date is not sent, so each person keeps their own.
  expect(write?.body).toEqual({ workspace_candidate_ids: [POOL[0], POOL[1]], status: 'checking' });

  // The two stay selected after saving: group them with the keyboard, then ungroup.
  await expect(list).toBeVisible(); await expect(list.locator('.sp-card[data-selected]')).toHaveCount(2);
  await option(NAMES[1]).focus(); await page.keyboard.press(`${ctrl}+g`);
  await expect(list.locator('.sp-card[data-kind="group"]')).toHaveCount(1);
  await list.locator('.sp-card[data-kind="group"]').focus(); await page.keyboard.press(`${ctrl}+Shift+G`);
  await expect(list.locator('.sp-card[data-kind="group"]')).toHaveCount(0);
  expect(model.errors).toEqual([]);
});

test('availability looks right on a phone, a tablet and a desktop', async ({ page }) => {
  await studio(page, { availability: { [POOL[0]]: 'checking', [POOL[1]]: 'available' } });
  for (const [width, height] of [[360, 780], [768, 1024], [1440, 900]] as const) {
    await page.setViewportSize({ width, height }); await page.goto(cast);
    await rail(page).getByRole('button', { name: /Father/ }).first().click().catch(() => undefined);
    const card = page.getByRole('button', { name: new RegExp(`^${NAMES[0]}, .*Checking\\. Open actions$`) });
    // Opened from the keyboard (on a phone the slide is small and page badges sit over the card corners).
    await expect(card).toBeVisible(); await card.focus(); await page.keyboard.press('Enter');
    await page.getByRole('button', { name: /^Availability: Checking/ }).click();
    const editor = page.locator('.avail-editor'); await expect(editor).toBeVisible();
    const box = await editor.boundingBox(); expect(box && box.x >= 0 && box.x + box.width <= width + 1).toBe(true);
    await shot(page, `card-editor-${width}`);
    await page.keyboard.press('Escape');
  }
});
