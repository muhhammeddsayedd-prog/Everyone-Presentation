import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { CAND, id, NAMES, P, POOL, S1, S2, studio, W } from './slide-editor-model';

// Cycle 11 (C11-001): casting happens on the slides. Synthetic browser acceptance with an in-memory server model;
// every person, project and id is invented.
test.use({ actionTimeout: 10000 });
// One workspace (2026-12-02): the stored lane 'shortlist' holds everyone cast, as Cast mode did. Since m69d (27231051)
// it is printed Cast Selection, and Main/Backup exist only in Final: there the card names the position, elsewhere the
// person only. In the model Actor One is in Final as Main; Actor Two is in the Selection only.
const cast = `/projects/${P}/casting/${W}/shortlist`;
const final = `/projects/${P}/casting/${W}/final`;
const card = (page: Page, name: string) => page.getByRole('button', { name: new RegExp(`^${name}(, (Main|Backup))?\\. Open actions$`) });
async function openSlot(page: Page, slot: RegExp) { await page.getByRole('navigation', { name: 'Slides' }).getByRole('button', { name: slot }).first().click(); }

test('Cast mode is the deck: no side panel, people are cards on their slot slide', async ({ page }) => {
  const model = await studio(page); await page.goto(cast);
  await expect(page.getByRole('region', { name: /Cast Selection · slides/ })).toBeVisible();
  await expect(page.locator('.config-panel')).toHaveCount(0);
  await openSlot(page, /Father/);
  await expect(card(page, NAMES[0])).toBeVisible(); await expect(card(page, NAMES[1])).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add person to Father' })).toBeVisible();
  const axe = await new AxeBuilder({ page }).include('.slide-editor').analyze();
  expect(axe.violations.filter(item => ['serious', 'critical'].includes(item.impact ?? ''))).toEqual([]);
  expect(model.errors).toEqual([]);
});

test('positions change from the card toolbar, with Undo', async ({ page }) => {
  // Main/Backup are chosen in Final only (m69d, 27231051); Actor One is its Main.
  const model = await studio(page); await page.goto(final); await openSlot(page, /Father/);
  await card(page, NAMES[0]).click();
  const toolbar = page.getByRole('toolbar', { name: `Actions for ${NAMES[0]}, Father` });
  await toolbar.getByRole('button', { name: 'Backup', exact: true }).click();
  await expect(card(page, NAMES[0])).toHaveAccessibleName(`${NAMES[0]}, Backup. Open actions`);
  expect(model.writes.find(write => write.method === 'PATCH')?.body).toMatchObject({ position: 'backup', row_version: 1 });
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(card(page, NAMES[0])).toHaveAccessibleName(`${NAMES[0]}, Main. Open actions`);
  // The toolbar stays open for the next action. Main goes through the slot's Main choice (PUT …/main).
  await page.getByRole('toolbar', { name: `Actions for ${NAMES[0]}, Father` }).getByRole('button', { name: 'Backup', exact: true }).click();
  await expect(card(page, NAMES[0])).toHaveAccessibleName(`${NAMES[0]}, Backup. Open actions`);
  await page.getByRole('toolbar', { name: `Actions for ${NAMES[0]}, Father` }).getByRole('button', { name: 'Main', exact: true }).click();
  await expect(card(page, NAMES[0])).toHaveAccessibleName(`${NAMES[0]}, Main. Open actions`);
  expect(model.writes.some(write => write.method === 'PUT' && write.path.endsWith('/main'))).toBe(true);
});

test('the + card adds someone from the project to this slot', async ({ page }) => {
  // In Final the picker chooses Main or Backup (m69d, 27231051).
  const model = await studio(page); await page.goto(final); await openSlot(page, /Father/);
  await page.getByRole('button', { name: 'Add person to Father' }).click();
  const picker = page.getByRole('dialog', { name: 'Add person to Father' });
  await expect(picker.getByRole('button', { name: new RegExp(NAMES[2]) })).toBeEnabled();
  // Someone already on this slide is listed but cannot be added twice (27231051: 'On this slide', Add off).
  await expect(picker.getByRole('button', { name: new RegExp(NAMES[0]) })).toBeDisabled();
  await picker.getByRole('group', { name: 'Main or Backup' }).getByRole('button', { name: 'Backup' }).click();
  await picker.getByRole('button', { name: new RegExp(NAMES[2]) }).click();
  await expect(card(page, NAMES[2])).toHaveAccessibleName(`${NAMES[2]}, Backup. Open actions`);
  expect(model.writes.filter(write => write.method === 'POST' && write.path.endsWith('/assignments'))).toHaveLength(1);
});

test('hovering + previews one more person: a card of the same size while the others make room', async ({ page }) => {
  const model = await studio(page); await page.goto(cast); await openSlot(page, /Father/);
  const plus = page.getByRole('button', { name: 'Add person to Father' });
  const photos = page.locator('.se-slide .stage-slide-canvas :is(.ef-role-frame, .ef-role-placeholder)');
  const before = await photos.first().boundingBox();
  await plus.hover();
  const ghost = page.locator('.se-add[data-open] .se-add-card');
  await expect(ghost).toBeVisible();
  await page.waitForTimeout(800);
  const size = (await ghost.boundingBox())!; const after = (await photos.first().boundingBox())!;
  expect(Math.abs(after.width - size.width)).toBeLessThan(2);
  expect(Math.abs(after.height - size.height)).toBeLessThan(2);
  expect(after.x).not.toBeCloseTo(before!.x, 0);
  // Every card on the page shares the ghost's size and they all sit inside the slide.
  const slide = (await page.locator('.se-slide').boundingBox())!;
  for (const box of [...await Promise.all((await photos.all()).map(item => item.boundingBox())), size]) {
    expect(Math.abs(box!.width - size.width)).toBeLessThan(2);
    expect(box!.x).toBeGreaterThanOrEqual(slide.x - 1); expect(box!.x + box!.width).toBeLessThanOrEqual(slide.x + slide.width + 1);
  }
  // Leaving puts the page back.
  await page.mouse.move(slide.x + 10, slide.y + 10);
  await expect(page.locator('.se-add[data-open]')).toHaveCount(0);
  await page.waitForTimeout(600);
  expect((await photos.first().boundingBox())!.x).toBeCloseTo(before!.x, 0);
  expect(model.errors).toEqual([]);
});

test('with reduced motion the preview still shows the next place, without animation or sparks', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const model = await studio(page); await page.goto(cast); await openSlot(page, /Father/);
  await page.getByRole('button', { name: 'Add person to Father' }).hover();
  await expect(page.locator('.se-add[data-open] .se-add-card')).toBeVisible();
  const photos = page.locator('.se-slide .stage-slide-canvas :is(.ef-role-frame, .ef-role-placeholder)');
  await expect.poll(() => photos.first().evaluate(element => (element as HTMLElement).style.transition)).toBe('none');
  await page.getByRole('button', { name: 'Add person to Father' }).click();
  await expect(page.getByRole('dialog', { name: 'Add person to Father' })).toBeVisible();
  await expect(page.locator('canvas[aria-hidden="true"]')).toHaveCount(0);
  expect(model.errors).toEqual([]);
});

test('remove asks first, keeps the person in the project and can be undone', async ({ page }) => {
  const model = await studio(page); await page.goto(cast); await openSlot(page, /Father/);
  await card(page, NAMES[1]).click();
  await page.getByRole('button', { name: 'Remove from Father' }).click();
  await page.getByRole('button', { name: 'Remove from slot' }).click();
  await expect(card(page, NAMES[1])).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(card(page, NAMES[1])).toBeVisible();
  expect(model.live().filter(row => row.slot_id === S1)).toHaveLength(2);
});

test('move to another slide adds there first, then removes here', async ({ page }) => {
  const model = await studio(page); await page.goto(cast); await openSlot(page, /Father/);
  await card(page, NAMES[1]).click();
  await page.getByRole('button', { name: 'Move to another slide' }).click();
  await page.getByRole('dialog', { name: `Move ${NAMES[1]}` }).getByRole('button', { name: /Kid/ }).click();
  await expect(card(page, NAMES[1])).toHaveCount(0);
  const order = model.writes.filter(write => write.method === 'POST' && /\/assignments(\/[^/]+\/remove)?$/u.test(write.path)).map(write => write.path.endsWith('/remove') ? 'remove' : 'create');
  expect(order).toEqual(['create', 'remove']);
  expect(model.live().find(row => row.workspace_candidate_id === POOL[1])?.slot_id).toBe(S2);
});

test('keyboard reorder on the slide (Alt+→) saves the slot order', async ({ page }) => {
  const model = await studio(page); await page.goto(cast); await openSlot(page, /Father/);
  await card(page, NAMES[0]).focus(); await page.keyboard.press('Alt+ArrowRight');
  await expect.poll(() => model.writes.find(write => write.method === 'PUT' && write.path.endsWith('/order'))?.body.assignment_ids_by_slot).toEqual({ [S1]: [id(51), id(50)] });
});

test('an uncertain save offers "Retry same change" with the same idempotency key', async ({ page }) => {
  // Backup is a Final choice since m69d (27231051).
  const model = await studio(page, { failPatchOnce: true }); await page.goto(final); await openSlot(page, /Father/);
  await card(page, NAMES[0]).click();
  await page.getByRole('toolbar', { name: `Actions for ${NAMES[0]}, Father` }).getByRole('button', { name: 'Backup', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'may not have saved' })).toBeVisible();
  await page.getByRole('button', { name: 'Retry same change' }).click();
  await expect(card(page, NAMES[0])).toHaveAccessibleName(`${NAMES[0]}, Backup. Open actions`);
  const patches = model.writes.filter(write => write.method === 'PATCH');
  expect(patches).toHaveLength(2); expect(patches[0].key).toBeTruthy(); expect(patches[1].key).toBe(patches[0].key);
});

test('the former Casting step opens the last presentation', async ({ page }) => {
  await studio(page); await page.goto(`/projects/${P}/casting/${W}/organize`);
  await expect(page).toHaveURL(new RegExp(`/casting/${W}/selection$`));
});

test('the people tray adds someone who is on no slide, sorted by fit', async ({ page }) => {
  const model = await studio(page); await page.goto(cast); await openSlot(page, /Father/);
  const tray = page.getByRole('region', { name: 'People tray' });
  await tray.getByRole('button', { name: `Add here: ${NAMES[2]} to Father` }).click();
  await expect(card(page, NAMES[2])).toHaveAccessibleName(`${NAMES[2]}. Open actions`);
  await expect(tray).toContainText('Everyone in the project is on a slide');
  expect(model.live().some(row => row.workspace_candidate_id === POOL[2] && row.slot_id === S1)).toBe(true);
});

test('off a slot slide the tray offers Add to…, a list of slots, instead of a disabled button', async ({ page }) => {
  const model = await studio(page); await page.goto(cast);
  const tray = page.getByRole('region', { name: 'People tray' });
  // The cover is open: no card shows a dead button.
  await expect(tray.locator('.se-tray-add:disabled')).toHaveCount(0);
  await tray.getByRole('button', { name: `Add to… a slot: ${NAMES[2]}` }).click();
  const slots = tray.getByRole('list', { name: `Slots for ${NAMES[2]}` });
  await expect(slots.getByRole('button')).toHaveCount(2);
  await slots.getByRole('button', { name: /Kid 1/ }).click();
  // The person lands on that slot and its slide opens.
  await expect(card(page, NAMES[2])).toHaveAccessibleName(`${NAMES[2]}. Open actions`);
  await expect(page.locator('.se-title b')).toContainText('Kid');
  expect(model.live().some(row => row.workspace_candidate_id === POOL[2] && row.slot_id === S2)).toBe(true);
});

test('a tray card without a project frame shows the archive photo, not a placeholder icon', async ({ page }) => {
  await studio(page);
  await page.route(`**/api/v1/candidates/${CAND[2]}/photos`, route => route.fulfill({ json: { request_id: 'synthetic-c11', data: [{ id: id(95), position: 1, cover: true, width: 800, height: 1000, asset_id: id(96), thumb_asset_id: id(97) }], page: { next_cursor: null } } }));
  await page.goto(cast); await openSlot(page, /Father/);
  const tray = page.getByRole('region', { name: 'People tray' });
  const picture = tray.locator('.se-tray-card', { hasText: NAMES[2] }).locator('.se-tray-picture');
  await expect(picture.locator('img')).toHaveAttribute('src', `/api/v1/candidate-photos/${id(97)}/content`);
  await expect(picture.locator('.icon')).toHaveCount(0);
});

test('the people tray is a panel on the right that collapses like the slide strip and stays collapsed', async ({ page }) => {
  await studio(page); await page.goto(cast); await openSlot(page, /Father/);
  const editor = page.locator('.slide-editor'); const tray = page.getByRole('region', { name: 'People tray' });
  const canvas = await page.getByRole('region', { name: /^Slide 2 of 4: Father/ }).boundingBox(); const side = await page.locator('.se-side').boundingBox();
  expect(side!.x).toBeGreaterThanOrEqual(canvas!.x + canvas!.width);
  await expect(tray.getByRole('button', { name: `Add here: ${NAMES[2]} to Father` })).toBeVisible();
  await tray.getByRole('button', { name: 'Hide the people panel' }).click();
  await expect(editor).toHaveAttribute('data-side', 'collapsed');
  await expect(tray.getByRole('list')).toHaveCount(0);
  await expect.poll(async () => (await page.locator('.se-side').boundingBox())!.width).toBeLessThanOrEqual(80);
  // The slide strip keeps its own state.
  await expect(editor).toHaveAttribute('data-rail', 'open');
  await page.reload(); await openSlot(page, /Father/);
  await expect(editor).toHaveAttribute('data-side', 'collapsed');
  await page.getByRole('button', { name: 'Show the people panel' }).click();
  await expect(editor).toHaveAttribute('data-side', 'open');
  await expect(tray.getByRole('button', { name: `Add here: ${NAMES[2]} to Father` })).toBeVisible();
});

test('card shortcuts: B makes the focused person Backup; the strip collapses and expands', async ({ page }) => {
  // M/B are Final's shortcuts since m69d (27231051).
  const model = await studio(page); await page.goto(final); await openSlot(page, /Father/);
  await card(page, NAMES[0]).focus(); await page.keyboard.press('b');
  await expect(card(page, NAMES[0])).toHaveAccessibleName(`${NAMES[0]}, Backup. Open actions`);
  expect(model.writes.some(write => write.method === 'PATCH' && write.body.position === 'backup')).toBe(true);
  await page.getByRole('button', { name: 'Hide the slide strip' }).click();
  await expect(page.locator('.slide-editor')).toHaveAttribute('data-rail', 'collapsed');
  await page.getByRole('navigation', { name: 'Slides' }).getByRole('button', { name: /^Slide 3 of 4: Kid/ }).click();
  await expect(page.getByRole('button', { name: 'Add person to Kid 1' })).toBeVisible();
  await page.getByRole('button', { name: 'Show the slide strip' }).click();
  await expect(page.locator('.slide-editor')).toHaveAttribute('data-rail', 'open');
});

test('All pages is a gallery: one card per page, opening one returns to the slide', async ({ page }) => {
  await studio(page); await page.goto(cast);
  await page.getByRole('button', { name: 'All pages' }).click();
  await expect(page.getByRole('list', { name: 'All pages in print order' }).getByRole('listitem')).toHaveCount(4);
  await page.getByRole('list', { name: 'All pages in print order' }).getByRole('button', { name: /^Slide 2 of 4: Father\b/ }).click();
  await expect(card(page, NAMES[0])).toBeVisible();
});

test('the Cast Library tab pages through the whole library, not just the first page', async ({ page }) => {
  const model = await studio(page); const cursors: (string | null)[] = [];
  // 55 invented library people served 40 at a time; the later route wins over the model's.
  const person = (n: number) => ({ id: `00000000-0000-4000-8000-${String(900000 + n).padStart(12, '0')}`, facts: { name: `Library Person ${String(n).padStart(2, '0')}`, casting_id: null, age_or_range: null, stated_gender: null,
    height_measurements: null, city: null, languages: [], accents: [], skills: [], previous_projects: [], notes: null }, review_status: 'reviewed', reviewed_at: null, reviewed_by: null, search_match: null,
    possible_duplicate: false, merged_into_candidate_id: null, archived: false, row_version: 1, created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z', name_ar: null, talent_type: 'talent',
    tape_count: 0, portrait_photo: null, portrait_frame_asset_id: null, processing: false, membership: null });
  await page.route(url => url.pathname === '/api/v1/candidates', route => {
    const url = new URL(route.request().url()); const cursor = url.searchParams.get('cursor'); cursors.push(cursor);
    const start = cursor === 'page-2' ? 40 : 0; const limit = Number(url.searchParams.get('limit')); const rows = Array.from({ length: 55 }, (_, n) => person(n + 1)).slice(start, start + limit);
    return route.fulfill({ json: { request_id: 'synthetic-c11', data: rows, page: { next_cursor: start + limit < 55 ? 'page-2' : null } } });
  });
  await page.goto(cast); await openSlot(page, /Father/);
  await page.getByRole('button', { name: 'Add person to Father' }).click();
  const picker = page.getByRole('dialog', { name: 'Add person to Father' });
  await picker.getByRole('tab', { name: 'Cast Library' }).click();
  await expect(picker.getByRole('button', { name: /Library Person 40/ })).toBeVisible();
  await picker.locator('.se-picker-scroll').evaluate(list => { list.scrollTop = list.scrollHeight; });
  await expect(picker.getByRole('button', { name: /Library Person 55/ })).toBeVisible();
  await expect(picker.getByRole('button', { name: 'Show more' })).toHaveCount(0);
  expect(cursors.filter(Boolean)).toEqual(['page-2']);
  expect(model.errors).toEqual([]);
});
