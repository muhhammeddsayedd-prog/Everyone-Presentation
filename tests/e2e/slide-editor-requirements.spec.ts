import { expect, test, type Page } from '@playwright/test';
import { NAMES, P, POOL, R2, studio, W } from './slide-editor-model';

// Cycle 11 (m38): role requirements decide who can be cast. Synthetic browser acceptance with the in-memory model;
// people are aged 30, 31 and 32 with no stated gender. Every person, project and id is invented.
test.use({ actionTimeout: 10000 });
const cast = `/projects/${P}/casting/${W}/shortlist`;
async function openSlot(page: Page, slot: RegExp) { await page.getByRole('navigation', { name: 'Slides' }).getByRole('button', { name: slot }).first().click(); }
const person = (scope: ReturnType<Page['getByRole']>, n: number) => scope.getByRole('button', { name: new RegExp(NAMES[n]) });

test('the cast picker lists only people who fit the role; everyone else is one click away and placing them asks first', async ({ page }) => {
  const model = await studio(page, { castFilters: { [R2]: { age: { min: 31, max: 40 } } } });
  await page.goto(cast); await openSlot(page, /Kid/);
  await page.getByRole('button', { name: 'Add person to Kid 1' }).click();
  const picker = page.getByRole('dialog', { name: 'Add person to Kid 1' });
  await expect(picker.getByRole('button', { name: 'Edit requirements' })).toHaveAttribute('title', /31–40/);
  await expect(person(picker, 1)).toBeVisible(); await expect(person(picker, 2)).toBeVisible();
  await expect(person(picker, 0)).toHaveCount(0);
  await picker.getByRole('button', { name: 'Show everyone (1 hidden)' }).click();
  await expect(person(picker, 0)).toContainText("Age doesn't match");
  await person(picker, 0).click();
  await page.getByRole('button', { name: 'Place anyway' }).click();
  // Outside Final a card names the person only (m69d, 27231051).
  await expect(page.getByRole('button', { name: `${NAMES[0]}. Open actions`, exact: true })).toBeVisible();
  const create = model.writes.find(write => write.method === 'POST' && write.path.endsWith('/assignments'));
  expect(create?.body).toMatchObject({ workspace_candidate_id: POOL[0], override_requirements: true });
  // The placed person keeps an editor-only mark, inside their alerts icon.
  await expect(page.getByRole('button', { name: new RegExp(`alerts? for ${NAMES[0]}$`) })).toHaveAttribute('title', /Doesn’t fit/);
  expect(model.errors).toEqual([]);
});

test('placing someone who fits needs no confirmation and sends no override', async ({ page }) => {
  const model = await studio(page, { castFilters: { [R2]: { age: { min: 31, max: 40 } } } });
  await page.goto(cast); await openSlot(page, /Kid/);
  await page.getByRole('button', { name: 'Add person to Kid 1' }).click();
  await person(page.getByRole('dialog', { name: 'Add person to Kid 1' }), 2).click();
  await expect(page.getByRole('button', { name: `${NAMES[2]}. Open actions`, exact: true })).toBeVisible();
  const create = model.writes.find(write => write.method === 'POST' && write.path.endsWith('/assignments'));
  expect(create?.body.override_requirements).toBeUndefined();
});

test('requirements are edited from the picker with dropdowns and chips, and the cast list follows the saved change', async ({ page }) => {
  const model = await studio(page);
  await page.goto(cast); await openSlot(page, /Kid/);
  await page.getByRole('button', { name: 'Add person to Kid 1' }).click();
  let picker = page.getByRole('dialog', { name: 'Add person to Kid 1' });
  await expect(person(picker, 0)).toBeVisible();
  await picker.getByRole('button', { name: 'Set requirements' }).click();
  const sheet = page.getByRole('dialog', { name: /Role · Kids/ });
  // c15 role sheet: a brief card over three tabs; Who fits opens first.
  await expect(sheet.getByRole('tab', { name: /^Who fits/ })).toHaveAttribute('aria-selected', 'true');
  await expect(sheet.getByRole('region', { name: 'Who fits this role' })).toBeVisible();
  await page.screenshot({ path: 'test-results/c13-role-sheet.png' });
  // No free-text requirement boxes for who fits: gender is chips, age is a number range.
  await sheet.getByRole('group', { name: 'Gender' }).getByRole('button', { name: 'Female' }).click();
  await expect.poll(() => model.writes.filter(write => write.method === 'PATCH' && write.path.endsWith(R2)).at(-1)?.body.cast_filters).toEqual({ gender: ['female'] });
  const saved = model.writes.filter(write => write.method === 'PATCH' && write.path.endsWith(R2)).at(-1)!;
  expect((saved.body.requirements as Record<string, unknown>).gender_requirement).toBe('Female');
  await sheet.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Add person to Kid 1' }).click();
  picker = page.getByRole('dialog', { name: 'Add person to Kid 1' });
  // Nobody states a gender, so nobody fits until their profiles say so.
  await expect(picker.getByText('Nobody in the project fits Kids yet.', { exact: false })).toBeVisible();
  await expect(picker.getByRole('button', { name: 'Show everyone (3 hidden)' })).toBeVisible();
  expect(model.errors).toEqual([]);
});

test('the Library tab asks the server for people who fit the role', async ({ page }) => {
  await studio(page, { castFilters: { [R2]: { age: { min: 32, max: 40 } } } });
  const searches: string[] = []; page.on('request', request => { if (request.url().includes('/api/v1/candidates?')) searches.push(request.url()); });
  await page.goto(cast); await openSlot(page, /Kid/);
  await page.getByRole('button', { name: 'Add person to Kid 1' }).click();
  const picker = page.getByRole('dialog', { name: 'Add person to Kid 1' });
  await picker.getByRole('tab', { name: 'Cast Library' }).click();
  await expect(person(picker, 2)).toBeVisible(); await expect(person(picker, 0)).toHaveCount(0);
  await expect(picker.getByRole('button', { name: 'Show everyone (2 hidden)' })).toBeVisible();
  expect(searches.some(url => url.includes(`role_id=${R2}`))).toBe(true);
});

// c15 role sheet (owner 2026-12-10, "Brief card + tabs"): one count control, one-tap answers when the brief gives no
// count, a live fit count and three keyboard tabs. Synthetic role wording only.
test('the role brief card answers How many in one tap, counts who fits and keeps its tabs keyboard-friendly', async ({ page }) => {
  const model = await studio(page, { roles: { [R2]: { name: 'Mother of the Groom', category: 'Main', headcount: null,
    clarifications: [{ field_path: 'headcount', reason: 'Headcount is not known. The single slot is provisional.', resolved: false, source: null }],
    requirements: { age_range: '30-40', appearance_performance: 'GCC lookalike' } } } });
  await page.goto(cast); await openSlot(page, /Kid/);
  await page.getByRole('button', { name: 'Add person to Kid 1' }).click();
  await page.getByRole('dialog', { name: 'Add person to Kid 1' }).getByRole('button', { name: /^(Set|Edit) requirements$/ }).click();
  const sheet = page.getByRole('dialog', { name: /Role · Mother of the Groom/ });
  const card = sheet.getByRole('article', { name: 'Mother of the Groom requirements' });
  // The count is said once ("Not stated"), with four one-tap answers; no stepper until a count exists.
  await expect(card.getByText('Not stated', { exact: true })).toHaveCount(1);
  await expect(card.getByLabel('Required people', { exact: true })).toHaveCount(0);
  await expect(card.getByText(/Count not (stated|provided)/)).toHaveCount(0);
  await card.getByRole('group', { name: 'Required people for Mother of the Groom' }).getByRole('button', { name: '3 people' }).click();
  await expect.poll(() => model.writes.find(write => write.path.endsWith('/slots/resize'))?.body).toMatchObject({ desired_count: 3, retire_slot_ids: [] });
  await expect(card.getByLabel('Required people', { exact: true })).toHaveValue('3');
  await expect(card.getByRole('group', { name: /^Required people for/ })).toHaveCount(0);
  // The brief's age is a one-tap suggestion; once used and saved, the card counts who fits and shows their faces.
  await expect(card.getByRole('button', { name: 'Everyone fits' })).toBeVisible();
  await card.getByRole('button', { name: 'Use Age 30–40 from the brief' }).click();
  await expect(card.getByRole('button', { name: '3 fit' })).toBeVisible();
  await expect(card.locator('.re-face')).toHaveCount(3);
  // Tabs: arrows move between them, and the choice is remembered when the sheet opens again.
  const fits = card.getByRole('tab', { name: /^Who fits/ });
  await fits.focus(); await page.keyboard.press('ArrowRight');
  await expect(card.getByRole('tab', { name: /^On the slides/ })).toBeFocused();
  await expect(card.getByLabel('Appearance and performance', { exact: true })).toHaveValue('GCC lookalike');
  await page.keyboard.press('End');
  await expect(card.getByRole('tab', { name: /^Slots/ })).toHaveAttribute('aria-selected', 'true');
  await expect(card.getByLabel('Label for Kid 1', { exact: true })).toBeVisible();
  await sheet.getByRole('button', { name: 'Close' }).click();
  await page.getByRole('button', { name: 'Add person to Kid 1' }).click();
  await page.getByRole('dialog', { name: 'Add person to Kid 1' }).getByRole('button', { name: /^(Set|Edit) requirements$/ }).click();
  await expect(page.getByRole('dialog', { name: /Role · / }).getByRole('tab', { name: /^Slots/ })).toHaveAttribute('aria-selected', 'true');
  expect(model.errors).toEqual([]);
});
