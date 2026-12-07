import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { id, NAMES, P, studio, W } from './slide-editor-model';

// Owner decisions 2026-12-02 / 2026-12-07 (m69d): no steps. One workspace with three presentations — Selection
// (everyone cast, stored id shortlist), Shortlist (starred from it, stored id selection) and Final (pushed on from the
// Shortlist, each Main or Backup) — and every action on the slides or in the slide bar. The URL keeps the stored ids,
// so old links open the same people. Synthetic in-memory model: Actor One is in Final as Main; Actor Two is in the
// Selection only.
test.use({ actionTimeout: 10000 });
const lane = (name: string) => `/projects/${P}/casting/${W}/${name}`;
const card = (page: Page, name: string) => page.getByRole('button', { name: new RegExp(`^${name}(, (Main|Backup))?\\. Open actions$`) });
async function openSlot(page: Page, slot: RegExp) { await page.getByRole('navigation', { name: 'Slides' }).getByRole('button', { name: slot }).first().click(); }
const tabs = (page: Page) => page.getByRole('navigation', { name: 'Presentations' });
const bar = (page: Page) => page.getByRole('toolbar', { name: 'Project and sharing' });
async function shareMenu(page: Page, title: string) { await bar(page).getByRole('button', { name: `Share the ${title}` }).click(); const menu = page.getByRole('dialog', { name: `Share options · ${title}` }); await expect(menu).toBeVisible(); return menu; }

test('no step bar and no band: three presentations in the slide bar, everything else in two menus', async ({ page }) => {
  const model = await studio(page); await page.goto(lane('shortlist'));
  await expect(page.getByRole('region', { name: /Cast Selection · slides/ })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Casting workspace steps' })).toHaveCount(0);
  await expect(tabs(page).getByRole('link')).toHaveText(['Selection, 2 people', 'Shortlist, 1 person', 'Final, 1 person']);
  await expect(tabs(page).getByRole('link', { name: /^Selection/ })).toHaveAttribute('aria-current', 'page');
  const share = await shareMenu(page, 'Cast Selection');
  await expect(share.getByRole('button', { name: /^Generate/ })).toHaveCount(0);
  await expect(share.getByRole('button', { name: /^Download/ })).toBeEnabled();
  await expect(share.getByRole('button', { name: /^Review link/ })).toBeVisible();
  await page.keyboard.press('Escape'); await expect(share).toHaveCount(0);
  await bar(page).getByRole('button', { name: 'Project settings' }).click();
  const settings = page.getByRole('dialog', { name: 'Project settings' });
  await expect(settings.getByRole('button', { name: /^People & uploads/ })).toBeVisible();
  await expect(settings.getByRole('button', { name: /^Brief & sources/ })).toBeVisible();
  await expect(settings.getByRole('button', { name: /^Project & logos/ })).toBeVisible();
  await page.keyboard.press('Escape');
  const axe = await new AxeBuilder({ page }).include('.slide-editor').include('.frame-top-slot').analyze();
  expect(axe.violations.filter(item => ['serious', 'critical'].includes(item.impact ?? ''))).toEqual([]);
  expect(model.errors).toEqual([]);
});

test('each lane shows its own people: Selection everyone, Shortlist the starred, Final the pushed on; Main/Backup only in Final', async ({ page }) => {
  const model = await studio(page);
  await page.goto(lane('shortlist')); await openSlot(page, /Father/);
  await expect(card(page, NAMES[0])).toBeVisible(); await expect(card(page, NAMES[1])).toBeVisible();
  // Outside Final nobody is labelled Main or Backup.
  await expect(card(page, NAMES[0])).toHaveAccessibleName(`${NAMES[0]}. Open actions`);
  await tabs(page).getByRole('link', { name: /^Shortlist/ }).click();
  await expect(page).toHaveURL(new RegExp(`/casting/${W}/selection$`));
  await expect(page.getByRole('region', { name: /Cast Shortlist · slides/ })).toBeVisible(); await openSlot(page, /Father/);
  await expect(card(page, NAMES[0])).toBeVisible(); await expect(card(page, NAMES[1])).toHaveCount(0);
  await tabs(page).getByRole('link', { name: /Final/ }).click(); await openSlot(page, /Father/);
  await expect(page.getByRole('region', { name: /Final Cast · slides/ })).toBeVisible();
  await expect(card(page, NAMES[0])).toHaveAccessibleName(`${NAMES[0]}, Main. Open actions`); await expect(card(page, NAMES[1])).toHaveCount(0);
  // The chosen lane is remembered for the next visit (a per-user preference).
  await expect.poll(() => model.activeOutput()).toBe('final');
  expect(model.errors).toEqual([]);
});

test('the star moves a person one lane up: Selection → Shortlist → Final (Backup, as the slot has a Main); Final takes them out — each with Undo', async ({ page }) => {
  const model = await studio(page); await page.goto(lane('shortlist')); await openSlot(page, /Father/);
  await card(page, NAMES[1]).click();
  const inSelection = page.getByRole('toolbar', { name: `Actions for ${NAMES[1]}, Father` });
  await expect(inSelection.getByRole('button', { name: 'Main', exact: true })).toHaveCount(0);
  await inSelection.getByRole('button', { name: 'Add to Shortlist' }).click();
  await expect(tabs(page).getByRole('link', { name: /^Shortlist/ })).toHaveText('Shortlist, 2 people');
  expect(model.live().find(row => row.id === id(51))).toMatchObject({ shortlist_included: true, final_included: false });

  await tabs(page).getByRole('link', { name: /^Shortlist/ }).click(); await expect(page).toHaveURL(/\/selection$/); await openSlot(page, /Father/);
  await card(page, NAMES[1]).click();
  await page.getByRole('toolbar', { name: `Actions for ${NAMES[1]}, Father` }).getByRole('button', { name: 'Push to Final' }).click();
  await expect(tabs(page).getByRole('link', { name: /Final/ })).toHaveText('Final, 2 people');
  expect(model.live().find(row => row.id === id(51))).toMatchObject({ final_included: true, position: 'backup' });
  expect(model.live().find(row => row.id === id(50))).toMatchObject({ final_included: true, position: 'main' });

  await tabs(page).getByRole('link', { name: /Final/ }).click(); await expect(page).toHaveURL(/\/final$/); await openSlot(page, /Father/);
  await expect(card(page, NAMES[1])).toHaveAccessibleName(`${NAMES[1]}, Backup. Open actions`);
  await card(page, NAMES[1]).click();
  const final = page.getByRole('toolbar', { name: `Actions for ${NAMES[1]}, Father` });
  await expect(final.getByRole('button', { name: 'Option', exact: true })).toHaveCount(0);
  // Several Mains: making Actor Two Main keeps Actor One Main.
  await final.getByRole('button', { name: 'Main', exact: true }).click();
  await expect(card(page, NAMES[1])).toHaveAccessibleName(`${NAMES[1]}, Main. Open actions`);
  expect(model.live().filter(row => row.position === 'main').map(row => row.id).sort()).toEqual([id(50), id(51)].sort());
  // The actions stay open after Main; open them again only if they closed.
  const again = page.getByRole('toolbar', { name: `Actions for ${NAMES[1]}, Father` });
  if (!await again.isVisible()) await card(page, NAMES[1]).click();
  await again.getByRole('button', { name: /Remove from Final/ }).click();
  await expect(card(page, NAMES[1])).toHaveCount(0);
  expect(model.live().find(row => row.id === id(51))).toMatchObject({ final_included: false, shortlist_included: true });
  await page.keyboard.press('Control+z');
  await expect(card(page, NAMES[1])).toBeVisible();
  expect(model.errors).toEqual([]);
});
test('adding on the Shortlist picks the person; the picker offers people already on the slide and marks them “On this slide”', async ({ page }) => {
  const model = await studio(page); await page.goto(lane('selection')); await openSlot(page, /Father/);
  await page.getByRole('button', { name: 'Add person to Father' }).click();
  const picker = page.getByRole('dialog', { name: 'Add person to Father' });
  // Item 11: someone already on this slide cannot be added again.
  await expect(picker.getByRole('button', { name: new RegExp(`${NAMES[0]}.*On this slide`) })).toBeDisabled();
  const waiting = picker.getByRole('region', { name: 'Already on this slide in another lane' });
  await waiting.getByRole('button', { name: new RegExp(NAMES[1]) }).click();
  await expect(card(page, NAMES[1])).toBeVisible();
  expect(model.writes.filter(write => write.method === 'POST' && write.path.endsWith('/assignments'))).toHaveLength(0);
  expect(model.live().find(row => row.id === id(51))?.shortlist_included).toBe(true);
  // A new person added here is picked straight away.
  await page.getByRole('button', { name: 'Add person to Father' }).click();
  await page.getByRole('dialog', { name: 'Add person to Father' }).getByRole('button', { name: new RegExp(NAMES[2]) }).click();
  await expect(card(page, NAMES[2])).toBeVisible();
  expect(model.writes.find(write => write.method === 'POST' && write.path.endsWith('/assignments'))?.body).toMatchObject({ shortlist_included: true });
  expect(model.errors).toEqual([]);
});

test('Share opens the link popup for this presentation; a lane without sharing yet offers to start, no Generate needed', async ({ page }) => {
  const model = await studio(page, { series: true }); await page.goto(lane('shortlist'));
  await (await shareMenu(page, 'Cast Selection')).getByRole('button', { name: /^Review link/ }).click();
  const share = page.getByRole('dialog', { name: 'Share the Cast Selection' });
  await expect(share.getByRole('heading', { name: 'Ready to share' })).toBeVisible();
  await expect(share.getByRole('button', { name: 'Start sharing' })).toBeEnabled();
  await share.getByRole('button', { name: 'Done' }).click();
  await tabs(page).getByRole('link', { name: /^Shortlist/ }).click();
  const menu = await shareMenu(page, 'Cast Shortlist');
  // Download is always offered (PDF, PowerPoint or Keynote of the lane as it is now).
  await expect(menu.getByRole('button', { name: /^Download/ })).toBeEnabled();
  await menu.getByRole('button', { name: /^Review link/ }).click();
  await expect(page.getByRole('dialog', { name: 'Share the Cast Shortlist' }).getByText(/review link/i).first()).toBeVisible();
  await page.getByRole('dialog', { name: 'Share the Cast Shortlist' }).getByRole('button', { name: 'Done' }).click();
  expect(model.errors).toEqual([]);
});

test('guest feedback shows on the cards of the shared presentation, and comments open from the card', async ({ page }) => {
  const model = await studio(page, { series: true }); await page.goto(lane('selection')); await openSlot(page, /Father/);
  await expect(page.getByLabel(`Guest feedback on ${NAMES[0]}`)).toContainText('Like · 2');
  await card(page, NAMES[0]).click();
  await page.getByRole('toolbar', { name: `Actions for ${NAMES[0]}, Father` }).getByRole('button', { name: /Guest feedback \(1\)/ }).click();
  const thread = page.getByRole('dialog', { name: /Guest feedback/ });
  await expect(thread.getByText('Love the energy.')).toBeVisible();
  await thread.getByRole('textbox', { name: 'Message' }).fill('Checking availability.'); await thread.getByRole('button', { name: 'Add note' }).click();
  await expect.poll(() => model.comments.length).toBe(2);
  // Hiding feedback takes the badges off the cards.
  const menu = await shareMenu(page, 'Cast Shortlist');
  await menu.getByRole('switch', { name: /Guest feedback on the slides/ }).uncheck();
  await expect(page.getByLabel(`Guest feedback on ${NAMES[0]}`)).toHaveCount(0);
  expect(model.errors).toEqual([]);
});

test('the cover note belongs to each presentation; the title edits the central project', async ({ page }) => {
  const model = await studio(page); await page.goto(lane('final'));
  await page.getByRole('button', { name: 'Cover note', exact: true }).click();
  await page.getByRole('dialog', { name: 'Cover note' }).getByRole('textbox').fill('Pending availability.');
  await page.getByRole('dialog', { name: 'Cover note' }).getByRole('button', { name: 'Save note' }).click();
  await expect.poll(() => model.laneNote('final')).toBe('Pending availability.');
  expect(model.writes.find(write => write.method === 'POST' && write.path === '/api/v1/presentation-series')?.body).toMatchObject({ output_type: 'final', workspace_id: W });
  expect(model.laneNote('shortlist')).toBeNull();
  await page.getByRole('button', { name: /Cover title: .*Edit the project/ }).click();
  await expect(page.getByRole('dialog', { name: 'Project record' })).toBeVisible();
  expect(model.errors).toEqual([]);
});

test('former step addresses open the last presentation; roles, captions and notes are edited on the slide', async ({ page }) => {
  const model = await studio(page, { activeOutput: 'final' });
  await page.goto(`/projects/${P}/casting/${W}/specs`);
  await expect(page).toHaveURL(new RegExp(`/casting/${W}/final$`));
  await page.goto(`/projects/${P}/casting/${W}/presentations?series_id=${id(60)}`);
  await expect(page).toHaveURL(new RegExp(`/casting/${W}/final$`));
  await tabs(page).getByRole('link', { name: /^Selection/ }).click(); await openSlot(page, /Father/);
  await page.getByRole('button', { name: 'Role: Father. Edit' }).click();
  await expect(page.getByRole('dialog', { name: 'Role Father' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: `Caption of ${NAMES[1]}. Edit name` }).click();
  await expect(page.getByRole('dialog', { name: `Caption of ${NAMES[1]}` })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Slide note', exact: true })).toBeVisible();
  expect(model.errors).toEqual([]);
});
