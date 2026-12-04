import { expect, test, type Page } from '@playwright/test';
import { NAMES } from './slide-editor-model';
import { openPeople, people } from './slide-editor-people-model';

// Side panels (owner 2026-12-04, sketch "side panel minimizing feature"): several panels open at once, each can be
// minimized into the dock at the bottom right, the dock opens a list of minimized panels (grid or list, live
// previews, Ctrl/Shift selection, right-click actions, groups), and asking for a panel that is already open or
// minimized brings that same panel back. Synthetic data and an in-memory server only.
test.use({ actionTimeout: 10000 });

const dock = (page: Page) => page.getByRole('button', { name: /^Minimized panels, \d+$/u });
const shown = (page: Page) => page.locator('.se-sheet-layer:not([data-minimized]) .se-sheet');
const profileName = (n: number) => `Profile · ${NAMES[n]}`;

/** People panel → Library → a person's profile, which opens in front. */
async function openProfile(page: Page, n: number) {
  const panel = page.getByRole('dialog', { name: 'People in this project' });
  if (await panel.locator('xpath=ancestor::aside[contains(@class,"is-behind")]').count() || await page.locator('.se-sheet.is-behind[data-sheet-title="People in this project"]').count())
    await page.getByRole('button', { name: 'Show People in this project' }).click({ position: { x: 18, y: 320 } });
  await panel.getByRole('tab', { name: 'Choose from Library' }).click();
  await panel.getByRole('button', { name: `Open profile: ${NAMES[n]}` }).click();
  await expect(page.getByRole('dialog', { name: profileName(n) })).toBeVisible();
}
async function minimize(page: Page, name: string) {
  await page.getByRole('button', { name: `Minimize ${name}` }).click();
  await expect(page.getByRole('dialog', { name })).toHaveCount(0);
}
async function openList(page: Page) {
  await dock(page).click();
  const list = page.getByRole('dialog', { name: /^Minimized/u }); await expect(list).toBeVisible();
  return list;
}

test('a minimized profile waits in the dock; asking for it again brings the same panel back, never a copy', async ({ page }) => {
  const model = await people(page); await openPeople(page);
  await openProfile(page, 1);
  await expect(shown(page)).toHaveCount(2);
  await expect(dock(page)).toHaveCount(0); // nothing minimized: no dock at all
  // Scroll the profile, then minimize it.
  await page.getByRole('dialog', { name: profileName(1) }).locator('.se-sheet-body').evaluate(body => { body.scrollTop = 120; });
  await minimize(page, profileName(1));
  await expect(dock(page)).toHaveAccessibleName('Minimized panels, 1');
  await expect(shown(page)).toHaveCount(1);
  // A new profile opens normally; the dock stays as it is.
  await openProfile(page, 2);
  await expect(dock(page)).toHaveAccessibleName('Minimized panels, 1');
  // Person 1 again: the minimized panel comes back (same panel, scroll kept); there is still one panel per person.
  await page.getByRole('button', { name: 'Show People in this project' }).click({ position: { x: 18, y: 320 } });
  await page.getByRole('dialog', { name: 'People in this project' }).getByRole('button', { name: `Open profile: ${NAMES[1]}` }).click();
  const back = page.getByRole('dialog', { name: profileName(1) }); await expect(back).toBeVisible();
  await expect(dock(page)).toHaveCount(0);
  await expect(page.locator('.se-sheet')).toHaveCount(3);
  expect(await back.locator('.se-sheet-body').evaluate(body => body.scrollTop)).toBeGreaterThan(0);
  // Stacked: the newest is in front, and the one behind comes forward on click.
  await expect(page.locator('.se-sheet.is-behind')).toHaveCount(2);
  await page.getByRole('button', { name: `Show ${profileName(2)}` }).click({ position: { x: 18, y: 320 } });
  await expect(page.getByRole('dialog', { name: profileName(2) })).toHaveAttribute('aria-modal', 'true');
  expect(model.errors).toEqual([]);
});

test('the list: grid and list, live previews, Ctrl/Shift selection, a named group that opens and closes together, Undo', async ({ page }) => {
  const model = await people(page); await openPeople(page);
  await openProfile(page, 1); await minimize(page, profileName(1));
  await openProfile(page, 2); await minimize(page, profileName(2));
  await minimize(page, 'People in this project');
  await expect(dock(page)).toHaveAccessibleName('Minimized panels, 3');
  const list = await openList(page);
  const cards = list.getByRole('listbox', { name: 'Minimized panels' }).getByRole('option');
  await expect(cards).toHaveCount(3);
  // Each card is a live copy of its panel.
  await expect(list.locator('.sp-snap .sp-snap-sheet')).toHaveCount(3);
  await expect(list.locator('.sp-snap').first()).toContainText(NAMES[1]);
  await list.getByRole('button', { name: /List/u }).click();
  await expect(list.locator('.sp-cards')).toHaveAttribute('data-view', 'list');
  await list.getByRole('button', { name: /Grid/u }).click();
  // Ctrl + click and Shift + click select; the docked bar groups them.
  await cards.nth(0).click({ modifiers: ['ControlOrMeta'] });
  await cards.nth(2).click({ modifiers: ['Shift'] });
  await expect(list.locator('[role="option"][aria-selected="true"]')).toHaveCount(3);
  await list.getByRole('toolbar', { name: '3 panels selected' }).getByRole('button', { name: 'Group 3' }).click();
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toHaveAccessibleName(/^Group 1, group of 3/u);
  // Right-click: rename the group.
  await cards.first().click({ button: 'right' });
  await page.getByRole('toolbar', { name: 'Group 1' }).getByRole('button', { name: 'Rename group' }).click();
  await list.getByRole('textbox', { name: 'Group name' }).fill('Mothers'); await page.keyboard.press('Enter');
  await expect(cards.first()).toHaveAccessibleName(/^Mothers, group of 3/u);
  // Click: all three open together, the list and the dock go away.
  await cards.first().click();
  await expect(list).toHaveCount(0); await expect(dock(page)).toHaveCount(0);
  await expect(shown(page)).toHaveCount(3);
  // Minimizing one member (the one in front) minimizes the whole group.
  await page.getByRole('button', { name: 'Minimize People in this project' }).click();
  await expect(dock(page)).toHaveAccessibleName('Minimized panels, 3'); await expect(shown(page)).toHaveCount(0);
  // Close the group from the list; Undo brings it back minimized.
  const again = await openList(page);
  await again.getByRole('option').first().click({ button: 'right' });
  await page.getByRole('toolbar', { name: 'Mothers' }).getByRole('button', { name: 'Close Mothers' }).click();
  await expect(dock(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(dock(page)).toHaveAccessibleName('Minimized panels, 3');
  expect(model.errors).toEqual([]);
});

test('keyboard: arrows move, Shift+F10 opens the actions, Delete closes, Enter opens', async ({ page }) => {
  await people(page); await openPeople(page);
  await openProfile(page, 1); await minimize(page, profileName(1));
  await minimize(page, 'People in this project');
  const list = await openList(page); const cards = list.getByRole('option');
  await expect(cards.first()).toBeFocused();
  await page.keyboard.press('ArrowRight'); await expect(cards.nth(1)).toBeFocused();
  await page.keyboard.press('Shift+F10');
  const bar = page.getByRole('toolbar', { name: 'People in this project' }); await expect(bar).toBeVisible();
  await bar.getByRole('button', { name: 'Move earlier' }).click();
  await expect(cards.first()).toHaveAccessibleName(/^People in this project/u);
  await cards.nth(1).focus(); await page.keyboard.press('Delete');
  await expect(cards).toHaveCount(1);
  await cards.first().focus(); await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'People in this project' })).toBeVisible();
  await expect(dock(page)).toHaveCount(0);
});

test('the arrangement survives a reload in this workspace: open, minimized and grouped panels come back', async ({ page }) => {
  await people(page); await openPeople(page);
  await openProfile(page, 1); await minimize(page, profileName(1));
  await openProfile(page, 2); await minimize(page, profileName(2));
  const list = await openList(page); const cards = list.getByRole('option');
  await cards.nth(0).click({ modifiers: ['ControlOrMeta'] }); await cards.nth(1).click({ modifiers: ['ControlOrMeta'] });
  await list.getByRole('button', { name: 'Group 2' }).click();
  await page.keyboard.press('Escape'); await expect(list).toHaveCount(0);
  await page.waitForTimeout(400); // the arrangement is written a moment after a change
  await page.reload();
  await expect(dock(page)).toHaveAccessibleName('Minimized panels, 2');
  await expect(page.getByRole('dialog', { name: 'People in this project' })).toBeVisible();
  const after = await openList(page);
  await expect(after.getByRole('option')).toHaveCount(1);
  await expect(after.getByRole('option').first()).toHaveAccessibleName(/^Group 1, group of 2/u);
});

test('with reduced motion, minimize and restore happen at once with the same result', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await people(page); await openPeople(page);
  await openProfile(page, 1);
  await page.getByRole('button', { name: `Minimize ${profileName(1)}` }).click();
  await expect(dock(page)).toHaveAccessibleName('Minimized panels, 1', { timeout: 500 });
  const list = await openList(page);
  await list.getByRole('option').first().click();
  await expect(page.getByRole('dialog', { name: profileName(1) })).toBeVisible({ timeout: 500 });
});
