import { expect, test, type Page } from '@playwright/test';
import { CAND, NAMES, P, R1, R2, S1, S2, W } from './slide-editor-model';
import { openPeople, people } from './slide-editor-people-model';

// Package I (item 10): Add to role from side panels: one profile, a group, a multi-selection and a mixed group, with
// one request and one undo per batch. Synthetic data and an in-memory server only. In the model, people 1 and 2 are on
// the Father slide already; person 3 is not in the project yet.
test.use({ actionTimeout: 10000 });

const dock = (page: Page) => page.getByRole('button', { name: /^Minimized panels, \d+$/u });
const profile = (n: number) => `Profile · ${NAMES[n]}`;
type Move = { candidate_id?: string; slot_id?: string; role_id?: string; lane?: string; remove?: boolean; assignment_id?: string; override_requirements?: boolean };

/** The Studio model plus the two things the popup adds: the project list and casting-moves (Claude's cast_people). */
async function setup(page: Page) {
  const model = await people(page);
  const batches: { add_only?: boolean; moves: Move[]; key: string | null }[] = []; let next = 500;
  await page.route('**/api/v1/**', async route => {
    const request = route.request(); const url = new URL(request.url()); const path = url.pathname; const method = request.method();
    if (method === 'GET' && path === '/api/v1/projects') return route.fulfill({ json: { request_id: 'synthetic-atr', page: { next_cursor: null }, data: [
      { id: P, name: 'Synthetic Summer Campaign', client_id: null, client_name: 'Synthetic Client', client_logo_asset_id: null, row_version: 1, client_row_version: 1, casting_workspace_id: W, can_edit: true },
      { id: 'synthetic-empty-project', name: 'Synthetic Empty Project', client_id: null, client_name: null, client_logo_asset_id: null, row_version: 1, client_row_version: null, casting_workspace_id: null, can_edit: true }] } });
    if (method === 'POST' && path === `/api/v1/workspaces/${W}/casting-moves`) {
      const body = request.postDataJSON() as { add_only?: boolean; moves: Move[] }; batches.push({ ...body, key: request.headers()['idempotency-key'] ?? null });
      const results = body.moves.map((move, index) => move.remove ? { move: index, status: 'removed', assignment_id: move.assignment_id }
        : { move: index, status: 'placed', assignment_id: `synthetic-assignment-${next++}`, slot_id: move.slot_id, slot: 'Slide', already_on_slide: false, lane: 'pool', position: null });
      return route.fulfill({ json: { request_id: 'synthetic-atr', data: { summary: 'ok', results, lanes: { pool: 1, picked: 0, final: 0 }, next_actions: [] } } });
    }
    return route.fallback();
  });
  return { model, batches };
}
async function openProfile(page: Page, n: number) {
  const panel = page.getByRole('dialog', { name: 'People in this project' });
  await panel.getByRole('tab', { name: 'Choose from Library' }).click();
  await panel.getByRole('button', { name: `Open profile: ${NAMES[n]}` }).click();
  await expect(page.getByRole('dialog', { name: profile(n) })).toBeVisible();
}
async function chooseProject(popup: ReturnType<Page['getByRole']>) {
  await popup.getByRole('option', { name: /Synthetic Summer Campaign/u }).click();
  await expect(popup.getByRole('button', { name: /^Set all to Father/u })).toBeVisible();
}

test('one profile: the panel header opens the popup; a slide the person is on is not offered; one request, one undo', async ({ page }) => {
  const { model, batches } = await setup(page); await openPeople(page); await openProfile(page, 0);
  await page.getByRole('dialog', { name: profile(0) }).getByRole('button', { name: `Add ${NAMES[0]} to a role` }).click();
  const popup = page.getByRole('dialog', { name: 'Add 1 cast member to a role' }); await expect(popup).toBeVisible();
  // A project without a presentation cannot be chosen.
  await expect(popup.getByRole('option', { name: /Synthetic Empty Project/u })).toHaveAttribute('aria-disabled', 'true');
  await chooseProject(popup);
  // Person 1 is on the Father slide already: that slide is disabled for them; Kids is fine.
  const select = popup.getByRole('combobox', { name: `Role for ${NAMES[0]}` });
  await expect(select.locator(`option[value="${S1}"]`)).toBeDisabled();
  await expect(popup.getByText('In this presentation · Father')).toBeVisible();
  await popup.getByRole('button', { name: /^Set all to Kids/u }).click();
  await expect(select).toHaveValue(S2);
  await expect(popup.getByText('1 to Kids')).toBeVisible();
  await popup.getByRole('button', { name: 'Add 1' }).click();
  await expect(popup.getByRole('heading', { name: 'Added 1 person' })).toBeVisible();
  expect(batches).toHaveLength(1);
  expect(batches[0]).toMatchObject({ add_only: true, moves: [{ candidate_id: CAND[0], slot_id: S2, role_id: R2 }] });
  expect(batches[0].key).toMatch(/^[0-9a-f-]{36}$/u);
  // One undo takes the whole batch back.
  await popup.getByRole('button', { name: 'Undo' }).click();
  await expect(popup.getByText('Undone. Nobody from this batch is on those slides now.')).toBeVisible();
  expect(batches[1].moves).toEqual([{ remove: true, assignment_id: 'synthetic-assignment-500' }]);
  expect(model.errors).toEqual([]);
});

test('a mixed group: only cast profiles go in, each person their own role, the other panel stays in its group', async ({ page }) => {
  const { model, batches } = await setup(page); await openPeople(page);
  for (const n of [0, 1, 2]) { await openProfile(page, n); await page.getByRole('button', { name: `Minimize ${profile(n)}` }).click(); }
  await page.getByRole('button', { name: 'Minimize People in this project' }).click();
  await expect(dock(page)).toHaveAccessibleName('Minimized panels, 4');
  // Group all four in the list.
  await dock(page).click(); const list = page.getByRole('dialog', { name: /^Minimized/u });
  const cards = list.getByRole('option');
  await cards.first().click({ modifiers: ['Control'] }); await cards.last().click({ modifiers: ['Shift'] });
  await list.getByRole('toolbar', { name: '4 panels selected' }).getByRole('button', { name: 'Group 4' }).click();
  const group = list.getByRole('option', { name: /group of 4/u }); await group.click({ button: 'right' });
  const bar = page.getByRole('toolbar', { name: /Group 1/u });
  await bar.getByRole('button', { name: /^Add 3 to role \(1 other panel stays\)/u }).click();

  const popup = page.getByRole('dialog', { name: 'Add 3 cast to roles' });
  await expect(popup).toContainText('1 panel is not a cast profile and was left as it is.');
  await chooseProject(popup);
  // Send people 1 and 2 to Kids together (ticked), person 3 to Father.
  await popup.getByRole('checkbox', { name: `Select ${NAMES[0]}` }).check();
  await popup.getByRole('checkbox', { name: `Select ${NAMES[1]}` }).check();
  await popup.getByRole('button', { name: /^Set 2 selected to Kids/u }).click();
  await popup.getByRole('combobox', { name: `Role for ${NAMES[2]}` }).selectOption(S1);
  await expect(popup.getByText('2 to Kids, 1 to Father')).toBeVisible();
  await popup.getByRole('button', { name: 'Add 3' }).click();
  await expect(popup.getByRole('heading', { name: 'Added 3 people' })).toBeVisible();
  expect(batches).toHaveLength(1);
  expect(batches[0].moves.map(move => [move.candidate_id, move.slot_id, move.role_id])).toEqual([[CAND[0], S2, R2], [CAND[1], S2, R2], [CAND[2], S1, R1]]);
  // Closing the added panels leaves the People panel minimized (its group dissolved, it is alone now).
  await popup.getByRole('button', { name: 'Close the added side panels' }).click();
  await expect(dock(page)).toHaveAccessibleName('Minimized panels, 1');
  // The batch keeps one Undo in a toast after the popup closes.
  await page.locator('.toast-region').getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => batches.length).toBe(2);
  expect(batches[1].moves).toHaveLength(3); expect(batches[1].add_only).toBeUndefined();
  expect(model.errors).toEqual([]);
});

test('no Add to role on panels that are not cast profiles; a multi-selection of profiles gets it', async ({ page }) => {
  await setup(page); await openPeople(page);
  await expect(page.getByRole('dialog', { name: 'People in this project' }).getByRole('button', { name: /to a role$/u })).toHaveCount(0);
  for (const n of [0, 1]) { await openProfile(page, n); await page.getByRole('button', { name: `Minimize ${profile(n)}` }).click(); }
  await page.getByRole('button', { name: 'Minimize People in this project' }).click();
  await dock(page).click(); const list = page.getByRole('dialog', { name: /^Minimized/u });
  await list.getByRole('option', { name: /^People in this project/u }).click({ button: 'right' });
  const lone = page.getByRole('toolbar', { name: /People in this project/u });
  await expect(lone.getByRole('button', { name: /Open/u }).first()).toBeVisible();
  await expect(lone.getByRole('button', { name: /to role/u })).toHaveCount(0);
  // Escape closes the bar and the list; open the list again.
  await page.keyboard.press('Escape'); await expect(list).toHaveCount(0); await dock(page).click();
  await list.getByRole('option', { name: new RegExp(`^${profile(0)}`, 'u') }).click({ modifiers: ['Control'] });
  await list.getByRole('option', { name: new RegExp(`^${profile(1)}`, 'u') }).click({ modifiers: ['Control'] });
  await list.getByRole('toolbar', { name: '2 panels selected' }).getByRole('button', { name: /^Add 2 to role/u }).click();
  await expect(page.getByRole('dialog', { name: 'Add 2 cast to roles' })).toBeVisible();
});

for (const width of [360, 768, 1440]) {
  test(`the popup at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width < 600 ? 780 : 900 });
    await setup(page); await openPeople(page);
    for (const n of [0, 1, 2]) { await openProfile(page, n); await page.getByRole('button', { name: `Minimize ${profile(n)}` }).click(); }
    await page.getByRole('button', { name: 'Minimize People in this project' }).click();
    await dock(page).click(); const list = page.getByRole('dialog', { name: /^Minimized/u });
    for (const n of [0, 1, 2]) await list.getByRole('option', { name: new RegExp(`^${profile(n)}`, 'u') }).click({ modifiers: ['Control'] });
    await list.getByRole('toolbar', { name: '3 panels selected' }).getByRole('button', { name: /^Add 3 to role/u }).click();
    const popup = page.getByRole('dialog', { name: 'Add 3 cast to roles' }); await chooseProject(popup);
    await popup.getByRole('button', { name: /^Set all to Kids/u }).click();
    const box = (await popup.boundingBox())!;
    if (width < 768) { expect(box.width).toBe(width); } else { expect(box.width).toBeLessThanOrEqual(880); }
    // Nothing spills sideways.
    expect(await popup.evaluate(node => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
    await page.screenshot({ path: `test-results/add-to-role-${width}.png` });
  });
}
