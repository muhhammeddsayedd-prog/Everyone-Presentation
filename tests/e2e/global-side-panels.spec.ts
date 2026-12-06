import { expect, test, type Page } from '@playwright/test';
import { NAMES } from './slide-editor-model';
import { cast, openPeople, people } from './slide-editor-people-model';

// App-wide side panels (owner 2026-12-06): one set of panels for the whole Studio. The minimized panels button is on
// every signed-in page while something is minimized; profiles open and stay open on any page; a project's panels go
// into the dock when its workspace is left and, opened from elsewhere, take you back to that workspace. Synthetic data
// and an in-memory server only.
test.use({ actionTimeout: 10000 });

const dock = (page: Page) => page.getByRole('button', { name: /^Minimized panels, \d+$/u });
const profileName = (n: number) => `Profile · ${NAMES[n]}`;
/** In-app navigation from the top bar. Open panels are modal and cover it, so the link is clicked in the page itself,
 * as Back or a link inside a panel would navigate. */
const go = (page: Page, name: string) => page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name, exact: true }).evaluate(link => (link as HTMLElement).click());

async function openProfile(page: Page, n: number) {
  const panel = page.getByRole('dialog', { name: 'People in this project' });
  await panel.getByRole('tab', { name: 'Choose from Library' }).click();
  await panel.getByRole('button', { name: `Open profile: ${NAMES[n]}` }).click();
  await expect(page.getByRole('dialog', { name: profileName(n) })).toBeVisible();
}
async function openList(page: Page) {
  await dock(page).click();
  const list = page.getByRole('dialog', { name: /^Minimized/u }); await expect(list).toBeVisible();
  return list;
}

test('leaving a workspace parks its panels in the button, which shows on every page; a project panel takes you back', async ({ page }) => {
  const model = await people(page); await openPeople(page);
  await openProfile(page, 1);
  await page.getByRole('button', { name: `Minimize ${profileName(1)}` }).click();
  await expect(dock(page)).toHaveAccessibleName('Minimized panels, 1');

  // In-app navigation: the People panel (open) belongs to the workspace, so it joins the dock.
  await go(page, 'Projects'); await expect(page).toHaveURL(/\/projects$/u);
  await expect(dock(page)).toHaveAccessibleName('Minimized panels, 2');
  await expect(page.getByRole('dialog', { name: 'People in this project' })).toHaveCount(0);

  // Every page shows the button, also after a full load.
  for (const path of ['/home', '/settings', '/processing', '/profile', '/library', '/library/cast']) {
    await page.goto(path); await expect(dock(page), path).toHaveAccessibleName('Minimized panels, 2');
  }

  // The list says which project a panel belongs to; there is no live copy of it here, so the card describes it.
  const list = await openList(page);
  const people_ = list.getByRole('option', { name: /^People in this project.*opens in the project$/u });
  await expect(people_).toBeVisible();
  await expect(people_.locator('.sp-snap-static')).toContainText('People in this project');
  await expect(people_.locator('.sp-card-project')).toBeVisible();
  // A profile opens right here, on the Library page.
  await list.getByRole('option', { name: new RegExp(`^${profileName(1)}`, 'u') }).click();
  await expect(page.getByRole('dialog', { name: profileName(1) })).toBeVisible();
  await expect(page).toHaveURL(/\/library\/cast$/u);
  await expect(dock(page)).toHaveAccessibleName('Minimized panels, 1');

  // The profile stays open while moving around the Studio.
  await go(page, 'Library'); await expect(page).toHaveURL(/\/library$/u);
  await expect(page.getByRole('dialog', { name: profileName(1) })).toBeVisible();
  await page.getByRole('button', { name: `Minimize ${profileName(1)}` }).click();
  await expect(dock(page)).toHaveAccessibleName('Minimized panels, 2');

  // A project panel opened from elsewhere goes back to its workspace and opens there.
  const again = await openList(page);
  await again.getByRole('option', { name: /^People in this project/u }).click();
  await expect(page).toHaveURL(new RegExp(`${cast.replace(/[/]/gu, '\\/')}$`, 'u'));
  await expect(page.getByRole('dialog', { name: 'People in this project' })).toBeVisible();
  await expect(dock(page)).toHaveAccessibleName('Minimized panels, 1');
  expect(model.errors).toEqual([]);
});

test('a reload elsewhere keeps the arrangement, and the old per-page arrangement is folded in once', async ({ page }) => {
  await people(page);
  // An arrangement saved by the Cast Library page before panels were app-wide.
  await page.addInitScript(() => {
    if (sessionStorage.getItem('seeded')) return; sessionStorage.setItem('seeded', '1');
    localStorage.setItem('eps:sheets:v1:library', JSON.stringify({ v: 1, entries: [{ key: 'profile:old', kind: 'profile', id: 'old-person', label: 'Old person', minimized: true, group: null }],
      stack: [], dock: ['profile:old'], groups: [], nextGroup: 1, view: 'grid' }));
  });
  await page.goto('/home');
  await expect(dock(page)).toHaveAccessibleName('Minimized panels, 1');
  await page.waitForTimeout(400); // written a moment after a change
  expect(await page.evaluate(() => localStorage.getItem('eps:sheets:v1:library'))).toBeNull();
  await page.reload();
  await expect(dock(page)).toHaveAccessibleName('Minimized panels, 1');
  const list = await openList(page);
  await expect(list.getByRole('option', { name: /^Profile · Old person/u })).toBeVisible();
});
