import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { id, NAMES, P, studio, W } from './slide-editor-model';

// Owner decision 2026-12-02: no steps. One workspace with three presentations — Shortlist (everyone cast),
// Selection (picked from it) and Final (picked Main and Backup) — and every action on the slides or in the top band.
// Synthetic in-memory model: Actor One is Main and picked; Actor Two is Option and not picked.
test.use({ actionTimeout: 10000 });
const lane = (name: string) => `/projects/${P}/casting/${W}/${name}`;
const card = (page: Page, name: string) => page.getByRole('button', { name: new RegExp(`^${name}, (Main|Option|Backup)\\. Open actions$`) });
async function openSlot(page: Page, slot: RegExp) { await page.getByRole('navigation', { name: 'Slides' }).getByRole('button', { name: slot }).first().click(); }
const tabs = (page: Page) => page.getByRole('navigation', { name: 'Presentations' });

test('no step bar: three presentations with their own actions, and everything else in the band', async ({ page }) => {
  const model = await studio(page); await page.goto(lane('shortlist'));
  await expect(page.getByRole('region', { name: /Cast Shortlist · slides/ })).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Casting workspace steps' })).toHaveCount(0);
  await expect(tabs(page).getByRole('link')).toHaveText(['Shortlist, 2 people', 'Selection, 1 person', 'Final, 1 person']);
  await expect(tabs(page).getByRole('link', { name: /Shortlist/ })).toHaveAttribute('aria-current', 'page');
  const actions = page.getByRole('toolbar', { name: 'Cast Shortlist actions' });
  await expect(actions.getByRole('button', { name: /Generate/ })).toBeVisible();
  await expect(actions.getByRole('button', { name: 'Share the Cast Shortlist' })).toBeVisible();
  await expect(actions.getByRole('button', { name: /Download: generate the Cast Shortlist first/ })).toBeDisabled();
  const tools = page.getByRole('toolbar', { name: 'Workspace' });
  await expect(tools.getByRole('button', { name: 'People & uploads' })).toBeVisible();
  await expect(tools.getByRole('button', { name: 'Brief & sources' })).toBeVisible();
  await expect(tools.getByRole('button', { name: 'Project & logos' })).toBeVisible();
  const axe = await new AxeBuilder({ page }).include('.slide-editor').include('.frame-top-slot').analyze();
  expect(axe.violations.filter(item => ['serious', 'critical'].includes(item.impact ?? ''))).toEqual([]);
  expect(model.errors).toEqual([]);
});

test('each lane shows its own people: Shortlist everyone, Selection the picked, Final the picked Main and Backup', async ({ page }) => {
  const model = await studio(page);
  await page.goto(lane('shortlist')); await openSlot(page, /Father/);
  await expect(card(page, NAMES[0])).toBeVisible(); await expect(card(page, NAMES[1])).toBeVisible();
  await tabs(page).getByRole('link', { name: /Selection/ }).click();
  await expect(page).toHaveURL(new RegExp(`/casting/${W}/selection$`));
  await expect(page.getByRole('region', { name: /Cast Selection · slides/ })).toBeVisible(); await openSlot(page, /Father/);
  await expect(card(page, NAMES[0])).toBeVisible(); await expect(card(page, NAMES[1])).toHaveCount(0);
  await tabs(page).getByRole('link', { name: /Final/ }).click(); await openSlot(page, /Father/);
  await expect(page.getByRole('region', { name: /Final Cast · slides/ })).toBeVisible();
  await expect(card(page, NAMES[0])).toBeVisible(); await expect(card(page, NAMES[1])).toHaveCount(0);
  // The chosen lane is remembered for the next visit (a per-user preference).
  await expect.poll(() => model.activeOutput()).toBe('final');
  expect(model.errors).toEqual([]);
});

test('Shortlist picks for the Selection; Selection takes people out; Final takes Backup out to Option — each with Undo', async ({ page }) => {
  const model = await studio(page); await page.goto(lane('shortlist')); await openSlot(page, /Father/);
  await card(page, NAMES[1]).click();
  await page.getByRole('toolbar', { name: `Actions for ${NAMES[1]}, Father` }).getByRole('button', { name: 'Pick for the Selection' }).click();
  await expect(tabs(page).getByRole('link', { name: /Selection/ })).toHaveText('Selection, 2 people');
  expect(model.live().find(row => row.id === id(51))?.shortlist_included).toBe(true);

  await tabs(page).getByRole('link', { name: /Selection/ }).click(); await expect(page).toHaveURL(/\/selection$/); await openSlot(page, /Father/);
  await expect(card(page, NAMES[1])).toBeVisible();
  await card(page, NAMES[1]).click();
  const toolbar = page.getByRole('toolbar', { name: `Actions for ${NAMES[1]}, Father` });
  await toolbar.getByRole('button', { name: 'Backup', exact: true }).click();
  await expect(tabs(page).getByRole('link', { name: /Final/ })).toHaveText('Final, 2 people');

  await tabs(page).getByRole('link', { name: /Final/ }).click(); await expect(page).toHaveURL(/\/final$/); await openSlot(page, /Father/);
  await expect(card(page, NAMES[1])).toHaveAccessibleName(`${NAMES[1]}, Backup. Open actions`);
  await card(page, NAMES[1]).click();
  const final = page.getByRole('toolbar', { name: `Actions for ${NAMES[1]}, Father` });
  await expect(final.getByRole('button', { name: 'Option', exact: true })).toHaveCount(0);
  await final.getByRole('button', { name: /Remove from Final/ }).click();
  await expect(card(page, NAMES[1])).toHaveCount(0);
  expect(model.live().find(row => row.id === id(51))).toMatchObject({ position: 'option', shortlist_included: true });
  await page.keyboard.press('Control+z');
  await expect(card(page, NAMES[1])).toBeVisible();
  expect(model.errors).toEqual([]);
});

test('adding in the Selection picks the person; the picker offers people already on the slot’s Shortlist', async ({ page }) => {
  const model = await studio(page); await page.goto(lane('selection')); await openSlot(page, /Father/);
  await page.getByRole('button', { name: 'Add person to Father' }).click();
  const picker = page.getByRole('dialog', { name: 'Add person to Father' });
  const waiting = picker.getByRole('region', { name: 'On the Shortlist for this slot' });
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

test('Share opens the link popup for this presentation; without a saved version it says to generate first', async ({ page }) => {
  const model = await studio(page, { series: true }); await page.goto(lane('shortlist'));
  await page.getByRole('button', { name: 'Share the Cast Shortlist' }).click();
  const share = page.getByRole('dialog', { name: 'Share the Cast Shortlist' });
  await expect(share.getByRole('heading', { name: 'Nothing to share yet' })).toBeVisible();
  await share.getByRole('button', { name: 'Done' }).click();
  await tabs(page).getByRole('link', { name: /Selection/ }).click();
  await expect(page.getByRole('toolbar', { name: 'Cast Selection actions' }).getByText('v3 · ready')).toBeVisible();
  await page.getByRole('button', { name: 'Share the Cast Selection' }).click();
  await expect(page.getByRole('dialog', { name: 'Share the Cast Selection' }).getByText(/review link/i).first()).toBeVisible();
  await page.getByRole('dialog', { name: 'Share the Cast Selection' }).getByRole('button', { name: 'Done' }).click();
  // Download offers the saved version's PDF and PowerPoint.
  await page.getByRole('button', { name: 'Download the Cast Selection' }).click();
  await expect(page.getByRole('menuitem', { name: /PDF · v3/ })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /PowerPoint · v3/ })).toBeVisible();
  expect(model.errors).toEqual([]);
});

test('guest feedback shows on the cards of the shared presentation, and comments open from the card', async ({ page }) => {
  const model = await studio(page, { series: true }); await page.goto(lane('selection')); await openSlot(page, /Father/);
  await expect(page.getByLabel(`Guest feedback on ${NAMES[0]}`)).toContainText('Preferred · 2');
  await card(page, NAMES[0]).click();
  await page.getByRole('toolbar', { name: `Actions for ${NAMES[0]}, Father` }).getByRole('button', { name: /Guest comments \(1\)/ }).click();
  const thread = page.getByRole('dialog', { name: /Guest comments/ });
  await expect(thread.getByText('Love the energy.')).toBeVisible();
  await thread.getByRole('textbox').fill('Checking availability.'); await thread.getByRole('button', { name: 'Add note' }).click();
  await expect.poll(() => model.comments.length).toBe(2);
  // Hiding feedback takes the badges off the cards.
  await page.getByRole('button', { name: 'Hide guest feedback on the slides' }).click();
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
  await tabs(page).getByRole('link', { name: /Shortlist/ }).click(); await openSlot(page, /Father/);
  await page.getByRole('button', { name: 'Role: Father. Edit' }).click();
  await expect(page.getByRole('dialog', { name: 'Role Father' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: `Caption of ${NAMES[1]}. Edit name, age or height` }).click();
  await expect(page.getByRole('dialog', { name: `Caption of ${NAMES[1]}` })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Slide note', exact: true })).toBeVisible();
  expect(model.errors).toEqual([]);
});
