import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { NAMES, P, POOL, studio, W } from './slide-editor-model';

// Frame & picture on the slide (owner 2026-12-03): the picture is framed inside its own frame from the card's action bar,
// and replaced from the profile or from an exact second of the video. Synthetic data and an in-memory server only.
test.use({ actionTimeout: 10000 });
const cast = `/projects/${P}/casting/${W}/shortlist`;
const card = (page: Page, name: string) => page.getByRole('button', { name: new RegExp(`^${name}(, (Main|Option|Backup))?\\. Open actions$`) }); // Package D: the position word shows in Final only
const frameWindow = (page: Page) => page.getByRole('group', { name: new RegExp(`^Picture of ${NAMES[0]} in its frame`) });
const frameBar = (page: Page) => page.getByRole('toolbar', { name: `Framing for ${NAMES[0]}` });
const pictureWrites = (model: Awaited<ReturnType<typeof studio>>) => model.writes.filter(write => write.method === 'PATCH' && write.path === `/api/v1/workspace-candidates/${POOL[0]}`);
async function openFraming(page: Page) {
  await page.getByRole('navigation', { name: 'Slides' }).getByRole('button', { name: /Father/ }).first().click();
  await card(page, NAMES[0]).click();
  await page.getByRole('toolbar', { name: `Actions for ${NAMES[0]}, Father` }).getByRole('button', { name: 'Frame & picture' }).click();
  await expect(frameWindow(page)).toBeVisible();
}
async function drag(page: Page, dx: number, dy: number) {
  const box = (await frameWindow(page).boundingBox())!; const x = box.x + box.width / 2; const y = box.y + box.height / 2;
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + dx / 2, y + dy / 2); await page.mouse.move(x + dx, y + dy); await page.mouse.up();
}

test('Frame & picture frames the picture in place: drag by hand, it saves by itself, Done closes, one Undo', async ({ page }) => {
  const model = await studio(page, { pictures: true }); await page.goto(cast); await openFraming(page);
  await expect(frameBar(page).getByRole('button', { name: 'Auto' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('status').filter({ hasText: 'Automatic framing' })).toBeVisible();
  const axe = await new AxeBuilder({ page }).include('.se-frame-mode').analyze();
  expect(axe.violations.filter(item => ['serious', 'critical'].includes(item.impact ?? ''))).toEqual([]);
  await drag(page, -40, -30);
  await expect(frameBar(page).getByRole('button', { name: 'By hand' })).toHaveAttribute('aria-pressed', 'true');
  // Autosave: no Save button; the change is written in the background and the bar says so.
  await expect(frameBar(page).getByRole('button', { name: 'Save' })).toHaveCount(0);
  await expect.poll(() => pictureWrites(model).length).toBe(1);
  await expect(frameBar(page).getByText('Saved')).toBeVisible();
  const crop = pictureWrites(model)[0].body.portrait_crop as { focal_x: number; focal_y: number; zoom: number };
  expect(Object.keys(crop).sort()).toEqual(['focal_x', 'focal_y', 'zoom']); expect(crop.zoom).toBeGreaterThanOrEqual(1);
  expect(pictureWrites(model)[0].body).not.toHaveProperty('portrait_asset_id');
  await frameBar(page).getByRole('button', { name: 'Done' }).click();
  await expect(frameWindow(page)).toHaveCount(0);
  expect(pictureWrites(model)).toHaveLength(1);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => pictureWrites(model).length).toBe(2);
  expect(pictureWrites(model)[1].body.portrait_crop).toBeNull();
  expect(model.errors).toEqual([]);
});

// Owner 2026-12-04: a person added later shows their first chosen video frame without a pinned picture. Frame & picture
// still frames it in place (Replace stays in the frame bar); the first save pins that frame with the crop in one write.
test('a person without a pinned picture is framed in place on the frame the slide shows', async ({ page }) => {
  const model = await studio(page, { pictures: true });
  Object.assign(model.pool[0], { portrait_asset_id: null, portrait_source: null, media_selection_state: 'unset', selected_candidate_media_id: model.PIC.media, selected_frame_asset_ids: [model.PIC.frame] });
  await page.goto(cast); await openFraming(page);
  await expect(page.getByRole('dialog', { name: `Replace picture · ${NAMES[0]}` })).toHaveCount(0);
  await expect(frameWindow(page).locator('img')).toHaveAttribute('src', new RegExp(`/api/v1/media/${model.PIC.frame}/content`));
  await expect(frameBar(page).getByRole('button', { name: 'Replace' })).toBeEnabled();
  await drag(page, -40, -30);
  await frameBar(page).getByRole('button', { name: 'Done' }).click();
  await expect(frameWindow(page)).toHaveCount(0);
  await expect.poll(() => pictureWrites(model).length).toBe(1);
  expect(pictureWrites(model)[0].body).toMatchObject({ portrait_asset_id: model.PIC.frame, portrait_source: 'frame', media_selection_state: 'pinned' });
  expect(Object.keys(pictureWrites(model)[0].body.portrait_crop as object).sort()).toEqual(['focal_x', 'focal_y', 'zoom']);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => pictureWrites(model).length).toBe(2);
  expect(pictureWrites(model)[1].body).toMatchObject({ portrait_asset_id: null, portrait_source: null, portrait_crop: null });
  expect(model.errors).toEqual([]);
});

// Owner 2026-12-10: double-clicking a person on the slide opens Frame & picture straight away (move, zoom, Replace).
test('double-clicking a person opens Frame & picture with Replace in the frame bar', async ({ page }) => {
  const model = await studio(page, { pictures: true }); await page.goto(cast);
  await page.getByRole('navigation', { name: 'Slides' }).getByRole('button', { name: /Father/ }).first().click();
  await card(page, NAMES[0]).dblclick();
  await expect(frameWindow(page)).toBeVisible();
  await expect(frameBar(page).getByRole('button', { name: 'Replace' })).toBeEnabled();
  await drag(page, -40, -30);
  await expect.poll(() => pictureWrites(model).length).toBe(1);
  await frameBar(page).getByRole('button', { name: 'Done' }).click();
  await expect(frameWindow(page)).toHaveCount(0);
  expect(model.errors).toEqual([]);
});

test('Escape saves and closes; zoom out stops at the whole picture; Auto clears a crop by hand', async ({ page }) => {
  const model = await studio(page, { pictures: true }); model.pool[0].portrait_crop = { focal_x: 0.2, focal_y: 0.3, zoom: 2 };
  await page.goto(cast); await openFraming(page);
  await expect(frameBar(page).getByRole('button', { name: 'By hand' })).toHaveAttribute('aria-pressed', 'true');
  await frameBar(page).getByRole('slider', { name: 'Zoom' }).fill('1');
  await expect(frameBar(page).getByRole('button', { name: 'Zoom out: this is the whole picture' })).toBeDisabled();
  await frameWindow(page).press('Escape');
  await expect(frameWindow(page)).toHaveCount(0);
  await expect.poll(() => pictureWrites(model).length).toBe(1);
  expect((pictureWrites(model)[0].body.portrait_crop as { zoom: number }).zoom).toBe(1);
  await page.getByRole('toolbar', { name: `Actions for ${NAMES[0]}, Father` }).getByRole('button', { name: 'Frame & picture' }).click();
  await frameBar(page).getByRole('button', { name: 'Auto' }).click();
  // The reopened editor may still hold the row version from before the refresh; a 409 is retried with the new one.
  await expect.poll(() => model.pool[0].portrait_crop, { timeout: 10000 }).toBeNull();
  expect(pictureWrites(model).at(-1)!.body).toMatchObject({ portrait_crop: null, row_version: 2 });
});

test('clicking outside the frame saves and closes; nothing changed writes nothing', async ({ page }) => {
  const model = await studio(page, { pictures: true }); await page.goto(cast); await openFraming(page);
  await page.mouse.click(5, 5);
  await expect(frameWindow(page)).toHaveCount(0); expect(pictureWrites(model)).toHaveLength(0);
  await page.getByRole('toolbar', { name: `Actions for ${NAMES[0]}, Father` }).getByRole('button', { name: 'Frame & picture' }).click();
  await drag(page, 30, 20);
  await page.mouse.click(5, 5);
  await expect(frameWindow(page)).toHaveCount(0);
  await expect.poll(() => pictureWrites(model).length).toBe(1);
  expect(model.errors).toEqual([]);
});

test('− and + are real buttons: 5% per press, held to repeat, keyboard too, disabled at the limits', async ({ page }) => {
  const model = await studio(page, { pictures: true }); model.pool[0].portrait_crop = { focal_x: 0.5, focal_y: 0.4, zoom: 2 };
  await page.goto(cast); await openFraming(page);
  const value = () => frameBar(page).getByLabel('Zoom level');
  await expect(value()).toHaveText('2.00×');
  const plus = frameBar(page).getByRole('button', { name: 'Zoom in' }); const minus = frameBar(page).getByRole('button', { name: 'Zoom out' });
  expect((await plus.boundingBox())!.width).toBeGreaterThanOrEqual(32);
  await plus.click(); await expect(value()).toHaveText('2.10×');
  await minus.click(); await expect(value()).toHaveText('2.00×');
  await minus.focus(); await page.keyboard.press('Enter'); await expect(value()).toHaveText('1.90×');
  // Holding + keeps zooming until released.
  const box = (await plus.boundingBox())!; await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down(); await page.waitForTimeout(900); await page.mouse.up();
  const held = Number((await value().textContent())!.replace('×', '')); expect(held).toBeGreaterThan(2.3);
  await page.waitForTimeout(300); await expect(value()).toHaveText(`${held.toFixed(2)}×`);
  // The slider's own keys: End goes to the largest zoom, where + is disabled.
  await frameBar(page).getByRole('slider', { name: 'Zoom' }).press('End');
  await expect(value()).toHaveText('4.00×'); await expect(plus).toBeDisabled();
  await expect.poll(() => pictureWrites(model).length).toBeGreaterThan(0);
});

test('an edit shows on screen within 50 ms (transform only, no layout)', async ({ page }) => {
  await studio(page, { pictures: true }); await page.goto(cast); await openFraming(page);
  await expect(frameWindow(page).locator('img[data-ready]')).toBeVisible();
  const timings = await page.evaluate(async () => {
    const slider = document.querySelector<HTMLInputElement>('.se-frame-zoom')!; const img = document.querySelector<HTMLImageElement>('.se-frame-window img')!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!; const results: number[] = [];
    for (const value of ['1.5', '2', '2.5', '3', '1.2']) {
      const before = img.style.transform; const width = img.style.width; const start = performance.now();
      setter.call(slider, value); slider.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise<void>(done => { const check = () => img.style.transform !== before ? done() : requestAnimationFrame(check); check(); });
      results.push(performance.now() - start); if (img.style.width !== width) results.push(Number.POSITIVE_INFINITY);
    }
    return results;
  });
  expect(Math.max(...timings)).toBeLessThan(50);
});

test('Replace picture from the profile: a bigger grid, click to preview, Enter to use; pins with automatic framing', async ({ page }) => {
  const model = await studio(page, { pictures: true }); await page.goto(cast); await openFraming(page);
  await frameBar(page).getByRole('button', { name: 'Replace' }).click();
  const sheet = page.getByRole('dialog', { name: `Replace picture · ${NAMES[0]}` });
  await expect(sheet.getByRole('button', { name: /^Current picture: frame at Introduction · 00:02\.0/ })).toHaveAttribute('aria-pressed', 'true');
  // Two or more columns in the sheet.
  const tiles = sheet.locator('.se-frames-pick .se-frame'); const [a, b] = [await tiles.nth(0).boundingBox(), await sheet.locator('.se-frames-pick').last().locator('.se-frame').nth(1).boundingBox()];
  expect(a!.width).toBeGreaterThanOrEqual(120); if (b) expect(b.width).toBeGreaterThanOrEqual(120);
  const photo = sheet.getByRole('button', { name: /^archive photo 1 \(cover\)/ });
  await photo.click();
  await expect(sheet.getByRole('img', { name: 'Preview: archive photo 1 (cover)' })).toBeVisible();
  expect(pictureWrites(model)).toHaveLength(0);
  // The bigger view: a dialog with three or more columns.
  await sheet.getByRole('button', { name: 'Bigger view' }).click();
  const big = page.getByRole('dialog', { name: 'Choose a picture' }); await expect(big).toBeVisible();
  const columns = await big.locator('.se-frames-pick').first().evaluate(list => getComputedStyle(list).gridTemplateColumns.split(' ').length);
  expect(columns).toBeGreaterThanOrEqual(3);
  await big.getByRole('button', { name: /^archive photo 1 \(cover\)/ }).press('Enter');
  await expect.poll(() => pictureWrites(model).length).toBe(1);
  expect(pictureWrites(model)[0].body).toMatchObject({ portrait_asset_id: model.PIC.photoAsset, portrait_source: 'photo', media_selection_state: 'pinned', portrait_crop: null });
  await expect(sheet).toHaveCount(0);
  // Back to framing on the slide with the new picture.
  await expect(frameWindow(page)).toBeVisible();
  await expect(frameWindow(page).locator('img')).toHaveAttribute('src', new RegExp(`/api/v1/candidate-photos/${model.PIC.photoAsset}/content`));
});

test('Replace picture from the video takes the frame at the exact second and pins it', async ({ page }) => {
  const model = await studio(page, { pictures: true }); await page.goto(cast); await openFraming(page);
  await frameBar(page).getByRole('button', { name: 'Replace' }).click();
  const sheet = page.getByRole('dialog', { name: `Replace picture · ${NAMES[0]}` });
  await sheet.getByRole('tab', { name: 'From video' }).click();
  await sheet.getByLabel('Go to second').fill('4.2'); await sheet.getByRole('button', { name: 'Go', exact: true }).click();
  await sheet.getByRole('button', { name: 'Forward a tenth of a second' }).click();
  await sheet.getByRole('button', { name: 'Use this frame (00:04.3)' }).click();
  await expect.poll(() => model.writes.find(write => write.path.endsWith('/frames/extract'))?.body, { timeout: 10000 }).toEqual({ source_asset_id: model.PIC.video, timestamps_ms: [4300] });
  await expect.poll(() => pictureWrites(model).length, { timeout: 15000 }).toBe(1);
  const taken = model.frames.find(frame => frame.timestamp_ms === 4300)!;
  expect(pictureWrites(model)[0].body).toMatchObject({ portrait_asset_id: taken.asset_id, portrait_source: 'frame', portrait_crop: null });
  await expect(frameWindow(page)).toBeVisible();
});

// Package C (item 22b): a frame request that stops for input (INPUT_CHANGED, because another frame of the same video
// finished just before) used to be polled for three minutes and then reported as slow. It is asked for once more.
test('a frame request stopped by a newer frame of the same video is asked for again and pinned', async ({ page }) => {
  const model = await studio(page, { pictures: 'stale' }); await page.goto(cast); await openFraming(page);
  await frameBar(page).getByRole('button', { name: 'Replace' }).click();
  const sheet = page.getByRole('dialog', { name: `Replace picture · ${NAMES[0]}` });
  await sheet.getByRole('tab', { name: 'From video' }).click();
  await sheet.getByLabel('Go to second').fill('6'); await sheet.getByRole('button', { name: 'Go', exact: true }).click();
  await sheet.getByRole('button', { name: 'Use this frame (00:06.0)' }).click();
  await expect.poll(() => model.writes.filter(write => write.path.endsWith('/frames/extract')).length, { timeout: 15000 }).toBe(2);
  await expect.poll(() => pictureWrites(model).length, { timeout: 15000 }).toBe(1);
  expect(pictureWrites(model)[0].body).toMatchObject({ portrait_source: 'frame', portrait_crop: null });
});

test('a frame that cannot be taken keeps the current picture and says so', async ({ page }) => {
  const model = await studio(page, { pictures: 'fail' }); await page.goto(cast); await openFraming(page);
  await frameBar(page).getByRole('button', { name: 'Replace' }).click();
  const sheet = page.getByRole('dialog', { name: `Replace picture · ${NAMES[0]}` });
  await sheet.getByRole('tab', { name: 'From video' }).click();
  await sheet.getByLabel('Go to second').fill('7'); await sheet.getByRole('button', { name: 'Go', exact: true }).click();
  await sheet.getByRole('button', { name: 'Use this frame (00:07.0)' }).click();
  await expect(sheet.getByRole('alert').filter({ hasText: 'Synthetic worker failure' })).toBeVisible({ timeout: 15000 });
  await expect(sheet.getByRole('alert')).toContainText('The current picture is kept');
  expect(pictureWrites(model)).toHaveLength(0);
});

// Package J: opening Replace picture asks for auto frames; while the video is searched a status line says so, the new
// frames arrive in the grid marked Auto without a reload, and the bell says what was found. Manual cut stays.
test('auto frames: opening Replace picture finds good frames in the background and they arrive marked Auto', async ({ page }) => {
  const model = await studio(page, { pictures: true, autoFrames: true }); await page.goto(cast); await openFraming(page);
  await frameBar(page).getByRole('button', { name: 'Replace' }).click();
  const sheet = page.getByRole('dialog', { name: `Replace picture · ${NAMES[0]}` });
  await expect(sheet.getByRole('status').filter({ hasText: /Finding good frames in the video · 33%/ })).toBeVisible();
  expect(model.writes.filter(write => write.path.endsWith('/auto-frames'))[0]).toMatchObject({ method: 'POST', path: `/api/v1/candidates/${model.pool[0].candidate_id}/auto-frames` });
  const autoFrames = sheet.getByRole('button', { name: /^automatically found frame at Introduction · 00:0[79]\.0/ });
  await expect(autoFrames).toHaveCount(2, { timeout: 15000 });
  await expect(sheet.locator('.se-frame-label .auto-badge')).toHaveCount(2);
  await expect(sheet.getByRole('status').filter({ hasText: /Finding good frames/ })).toHaveCount(0);
  // The frame grid with its Auto markers has no serious accessibility problems (the sheet's tabs and step buttons are package C's).
  const results = await new AxeBuilder({ page }).include('.se-replace section[aria-label="Video frames"]').analyze();
  expect(results.violations.filter(item => ['serious', 'critical'].includes(item.impact ?? ''))).toEqual([]);
  // Frames found earlier (the tape's own picks) carry no Auto marker.
  await expect(sheet.getByRole('button', { name: /^Current picture: frame at Introduction · 00:02\.0/ })).toBeVisible();
  // Manual cut at an exact moment is still there.
  await sheet.getByRole('tab', { name: 'From video' }).click();
  await expect(sheet.getByRole('button', { name: /^Use this frame/ })).toBeVisible();
  // The person who started it sees the finished line in notifications.
  await sheet.getByRole('button', { name: 'Close' }).click(); await expect(sheet).toHaveCount(0);
  await page.getByRole('button', { name: /Notifications/ }).click();
  await expect(page.getByText('Found 2 good frames, marked Auto in the frame grid')).toBeVisible({ timeout: 15000 });
});
