import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { id, P, R1, R2, S1, S2, S4, studio, W } from './slide-editor-model';

// Package M (item 13): + above and below a slide in the strip adds a slide of the same role there. A slide with cast asks
// who to carry over (package I's popup, Carry cast over: none ticked, Select all); an empty slide is added at once. One
// Undo removes the new slide and its carried cast. Synthetic data only.
test.use({ actionTimeout: 10000 });
const url = `/projects/${P}/casting/${W}/shortlist`;
const rail = (page: Page) => page.getByRole('navigation', { name: 'Slides' });
const thumb = (page: Page, name: RegExp) => rail(page).getByRole('button', { name }).first();
/** Slide names in strip order (each slide's "Add a slide above …" button carries its exact name). */
const railNames = async (page: Page) => (await rail(page).locator('.se-insert[data-edge="top"]').evaluateAll(nodes => nodes.map(node => node.getAttribute('aria-label') ?? ''))).map(text => text.replace(/^Add a slide above /u, ''));

type Model = Awaited<ReturnType<typeof studio>>;
/** The server side of organise_slides duplicate_slot_id, as the journey does it against the model: the role gets one
 * more slot with the next label, placed before or after the source, and the carried cast are copied into the Selection
 * with their slide wording and notes. */
async function serveInsert(page: Page, model: Model) {
  const requests: Record<string, unknown>[] = []; let n = 700;
  await page.route(`**/api/v1/workspaces/${W}/slide-changes`, async route => {
    const input = route.request().postDataJSON() as { duplicate_slot_id: string; duplicate_position: 'before' | 'after'; carry_assignment_ids: string[] };
    requests.push(input);
    const source = model.slots.find(slot => slot.id === input.duplicate_slot_id)!; const role = model.roles.find(item => item.id === source.role_id)!;
    const mine = model.slots.filter(slot => slot.role_id === role.id && !slot.archived).sort((a, b) => a.sort_order - b.sort_order);
    const created = { id: id(n++), role_id: role.id, label: `${role.name} ${mine.length + 1}`, sort_order: mine.length, row_version: 1, archived: false, hidden: false };
    model.slots.push(created);
    const order = mine.map(slot => slot.id); order.splice(order.indexOf(source.id) + (input.duplicate_position === 'before' ? 0 : 1), 0, created.id);
    order.forEach((slotId, at) => { model.slots.find(slot => slot.id === slotId)!.sort_order = at; });
    role.headcount = mine.length + 1; role.row_version++;
    const carried = input.carry_assignment_ids.map((from, at) => {
      const was = model.live().find(row => row.id === from)!;
      const row = { ...was, id: id(n++), slot_id: created.id, position: 'option' as const, shortlist_included: false, final_included: false, sort_order: at, row_version: 1, slide_wording: { ...was.slide_wording } };
      model.rows.push(row); return { from_assignment_id: from, assignment_id: row.id, workspace_candidate_id: row.workspace_candidate_id };
    });
    model.bump();
    await route.fulfill({ json: { request_id: 'synthetic-m', data: { status: 'applied', summary: 'Done.', applied: [], carried, next_actions: [],
      slide: { slot_id: created.id, role_id: role.id, label: created.label, position: input.duplicate_position, source_slot_id: source.id } } } });
  });
  return requests;
}

test('mouse: the + below an empty slide adds a slide of its role right after it; Undo in the toast takes it away', async ({ page }) => {
  const model = await studio(page, { slides: true }); const requests = await serveInsert(page, model); await page.goto(url);
  await expect(thumb(page, /Kid 1/)).toBeVisible();
  const below = rail(page).getByRole('button', { name: 'Add a slide below Kids · Kid 1' });
  // Shown only on hover or focus (faded out and not clickable otherwise).
  await expect(below).toHaveCSS('opacity', '0'); await expect(below).toHaveCSS('pointer-events', 'none');
  await thumb(page, /Kid 1/).hover();
  await expect(below).toHaveCSS('opacity', '1');
  await below.click();
  await expect(page.getByRole('dialog')).toHaveCount(0); // empty slide: no popup
  await expect.poll(() => requests).toEqual([{ duplicate_slot_id: S2, duplicate_position: 'after', carry_assignment_ids: [] }]);
  await expect(thumb(page, /Kids 3/)).toBeVisible();
  await expect.poll(async () => (await railNames(page)).filter(name => name.startsWith('Kids'))).toEqual(['Kids · Kid 1', 'Kids 3', 'Kids · Kid 2']);
  expect(model.roles.find(role => role.id === R2)!.headcount).toBe(3);
  await page.locator('.toast', { hasText: 'New empty slide added below Kid 1' }).getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => model.writes.find(item => item.path === `/api/v1/roles/${R2}/slots/resize`)?.body).toMatchObject({ desired_count: 2, retire_slot_ids: [expect.any(String)] });
  await expect(thumb(page, /Kids 3/)).toHaveCount(0);
  expect(model.errors).toEqual([]);
});

test('a slide with cast opens Carry cast over: none ticked, Select all, carried people start in the Selection; one Undo removes slide and cast', async ({ page }) => {
  const model = await studio(page, { slides: true }); const requests = await serveInsert(page, model); await page.goto(url);
  model.live().find(row => row.id === id(51))!.slide_wording = { name_or_id: 'Synthetic Two (stage name)' };
  await thumb(page, /Father/).hover();
  await rail(page).getByRole('button', { name: 'Add a slide above Father' }).click();
  const dialog = page.getByRole('dialog', { name: 'Carry cast over' });
  await expect(dialog).toContainText('A new Father slide above Father');
  const boxes = dialog.getByRole('checkbox', { name: /^Carry .* over$/u });
  await expect(boxes).toHaveCount(2);
  for (const box of await boxes.all()) await expect(box).not.toBeChecked();
  const all = dialog.getByRole('checkbox', { name: 'Select all' });
  await all.check(); for (const box of await boxes.all()) await expect(box).toBeChecked();
  await all.uncheck(); for (const box of await boxes.all()) await expect(box).not.toBeChecked();
  await expect(dialog.getByRole('button', { name: 'Add empty slide' })).toBeVisible();
  expect((await new AxeBuilder({ page }).include('.rsp-modal').analyze()).violations.filter(item => ['serious', 'critical'].includes(item.impact ?? ''))).toEqual([]);
  await boxes.nth(1).check();
  await dialog.getByRole('button', { name: 'Add slide with 1' }).click();
  await expect(dialog).toHaveCount(0);
  await expect.poll(() => requests).toEqual([{ duplicate_slot_id: S1, duplicate_position: 'before', carry_assignment_ids: [id(51)] }]);
  const newSlide = rail(page).getByRole('button', { name: 'Add a slide above Father 2', exact: true });
  await expect(newSlide).toHaveCount(1);
  await expect.poll(async () => (await railNames(page)).slice(0, 2)).toEqual(['Father 2', 'Father']);
  const carried = model.live().filter(row => row.slot_id !== S1 && row.workspace_candidate_id === model.live().find(item => item.id === id(51))!.workspace_candidate_id);
  expect(carried).toHaveLength(1); expect(carried[0]).toMatchObject({ shortlist_included: false, final_included: false, slide_wording: { name_or_id: 'Synthetic Two (stage name)' } });
  // One Undo (Ctrl+Z here): the new slide and the person carried onto it go.
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
  await expect(newSlide).toHaveCount(0);
  await expect.poll(() => model.writes.some(item => item.path === `/api/v1/roles/${R1}/slots/resize`)).toBe(true);
  expect(model.live().filter(row => row.slot_id === carried[0].slot_id)).toHaveLength(0);
  expect(model.roles.find(role => role.id === R1)!.headcount).toBe(1);
  expect(model.errors).toEqual([]);
});

test('keyboard: Tab from the current slide reaches its + buttons; Escape cancels the popup without a change; the action bar has both', async ({ page }) => {
  const model = await studio(page, { slides: true }); const requests = await serveInsert(page, model); await page.goto(url);
  await thumb(page, /Father/).click();
  await page.keyboard.press('Tab');
  const above = rail(page).getByRole('button', { name: 'Add a slide above Father' });
  await expect(above).toBeFocused(); await expect(above).toHaveCSS('opacity', '1');
  await page.keyboard.press('Tab');
  await expect(rail(page).getByRole('button', { name: 'Add a slide below Father' })).toBeFocused();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Carry cast over' }); await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0);
  expect(requests).toEqual([]);
  // Shift+F10 on a slide: the action bar offers Add slide above / below (the touch path).
  await thumb(page, /Kid 2/).click(); await page.keyboard.press('Shift+F10');
  const bar = page.locator('.se-actionbar'); await expect(bar.getByRole('button', { name: 'Add slide above' })).toBeVisible();
  await bar.getByRole('button', { name: 'Add slide below' }).click();
  await expect.poll(() => requests).toEqual([{ duplicate_slot_id: S4, duplicate_position: 'after', carry_assignment_ids: [] }]);
  await expect(thumb(page, /Kids 3/)).toBeVisible();
  expect(model.errors).toEqual([]);
});

test.describe('touch', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 1280, height: 900 } });
  test('no hover +: the slide action bar (long press) adds the slide', async ({ page }) => {
    const model = await studio(page, { slides: true }); const requests = await serveInsert(page, model); await page.goto(url);
    await expect(thumb(page, /Kid 1/)).toBeVisible();
    expect(await page.evaluate(() => matchMedia('(hover: none), (pointer: coarse)').matches)).toBe(true);
    await expect(rail(page).locator('.se-insert').first()).toBeHidden();
    // A long press opens the context bar like a right click.
    await thumb(page, /Kid 1/).dispatchEvent('contextmenu', { clientX: 120, clientY: 200, bubbles: true });
    await page.locator('.se-actionbar').getByRole('button', { name: 'Add slide above' }).tap();
    await expect.poll(() => requests).toEqual([{ duplicate_slot_id: S2, duplicate_position: 'before', carry_assignment_ids: [] }]);
    await expect(thumb(page, /Kids 3/)).toBeVisible();
    expect(model.errors).toEqual([]);
  });
});

test('viewers get no + and no Add slide action', async ({ page }) => {
  await studio(page, { slides: true, readOnly: true }); await page.goto(url);
  await thumb(page, /Kid 1/).hover();
  await expect(rail(page).locator('.se-insert')).toHaveCount(0);
  await thumb(page, /Kid 1/).click({ button: 'right' });
  await expect(page.locator('.se-actionbar').first()).toBeVisible();
  await expect(page.getByRole('button', { name: /^Add slide/ })).toHaveCount(0);
});
