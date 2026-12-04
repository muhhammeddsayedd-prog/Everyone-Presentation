import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { NAMES, P, POOL, studio, W } from './slide-editor-model';

// Frame & picture on the slide (owner 2026-12-03): the picture is framed inside its own frame from the card's action bar,
// and replaced from the profile or from an exact second of the video. Synthetic data and an in-memory server only.
test.use({ actionTimeout: 10000 });
const cast = `/projects/${P}/casting/${W}/shortlist`;
const card = (page: Page, name: string) => page.getByRole('button', { name: new RegExp(`^${name}, (Main|Option|Backup)\\. Open actions$`) });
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

test('Frame & picture frames the picture in place: drag by hand, save, undo', async ({ page }) => {
  const model = await studio(page, { pictures: true }); await page.goto(cast); await openFraming(page);
  await expect(frameBar(page).getByRole('button', { name: 'Auto' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('status').filter({ hasText: 'Automatic framing' })).toBeVisible();
  const axe = await new AxeBuilder({ page }).include('.se-frame-mode').analyze();
  expect(axe.violations.filter(item => ['serious', 'critical'].includes(item.impact ?? ''))).toEqual([]);
  await drag(page, -40, -30);
  await expect(frameBar(page).getByRole('button', { name: 'By hand' })).toHaveAttribute('aria-pressed', 'true');
  await frameBar(page).getByRole('button', { name: 'Save' }).click();
  await expect(frameWindow(page)).toHaveCount(0);
  await expect.poll(() => pictureWrites(model).length).toBe(1);
  const crop = pictureWrites(model)[0].body.portrait_crop as { focal_x: number; focal_y: number; zoom: number };
  expect(Object.keys(crop).sort()).toEqual(['focal_x', 'focal_y', 'zoom']); expect(crop.zoom).toBeGreaterThanOrEqual(1);
  expect(pictureWrites(model)[0].body).not.toHaveProperty('portrait_asset_id');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => pictureWrites(model).length).toBe(2);
  expect(pictureWrites(model)[1].body.portrait_crop).toBeNull();
  expect(model.errors).toEqual([]);
});

// Owner 2026-12-04: a person added later shows their first chosen video frame without a pinned picture. Frame & picture
// still frames it in place (Replace stays in the frame bar); Save pins that frame with the crop in one write.
test('a person without a pinned picture is framed in place on the frame the slide shows', async ({ page }) => {
  const model = await studio(page, { pictures: true });
  Object.assign(model.pool[0], { portrait_asset_id: null, portrait_source: null, media_selection_state: 'unset', selected_candidate_media_id: model.PIC.media, selected_frame_asset_ids: [model.PIC.frame] });
  await page.goto(cast); await openFraming(page);
  await expect(page.getByRole('dialog', { name: `Replace picture · ${NAMES[0]}` })).toHaveCount(0);
  await expect(frameWindow(page).locator('img')).toHaveAttribute('src', new RegExp(`/api/v1/media/${model.PIC.frame}/content`));
  await expect(frameBar(page).getByRole('button', { name: 'Replace' })).toBeEnabled();
  await drag(page, -40, -30);
  await frameBar(page).getByRole('button', { name: 'Save' }).click();
  await expect(frameWindow(page)).toHaveCount(0);
  await expect.poll(() => pictureWrites(model).length).toBe(1);
  expect(pictureWrites(model)[0].body).toMatchObject({ portrait_asset_id: model.PIC.frame, portrait_source: 'frame', media_selection_state: 'pinned' });
  expect(Object.keys(pictureWrites(model)[0].body.portrait_crop as object).sort()).toEqual(['focal_x', 'focal_y', 'zoom']);
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => pictureWrites(model).length).toBe(2);
  expect(pictureWrites(model)[1].body).toMatchObject({ portrait_asset_id: null, portrait_source: null, portrait_crop: null });
  expect(model.errors).toEqual([]);
});

test('Auto clears a crop by hand; zoom out stops at the whole picture; Escape leaves without saving', async ({ page }) => {
  const model = await studio(page, { pictures: true }); model.pool[0].portrait_crop = { focal_x: 0.2, focal_y: 0.3, zoom: 2 };
  await page.goto(cast); await openFraming(page);
  await expect(frameBar(page).getByRole('button', { name: 'By hand' })).toHaveAttribute('aria-pressed', 'true');
  await frameBar(page).getByRole('slider', { name: 'Zoom' }).fill('1');
  await expect(frameBar(page).getByRole('button', { name: 'Zoom out: this is the whole picture' })).toBeDisabled();
  await frameWindow(page).press('Escape');
  await expect(frameWindow(page)).toHaveCount(0);
  expect(pictureWrites(model)).toHaveLength(0);
  await page.getByRole('toolbar', { name: `Actions for ${NAMES[0]}, Father` }).getByRole('button', { name: 'Frame & picture' }).click();
  await frameBar(page).getByRole('button', { name: 'Auto' }).click();
  await frameBar(page).getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => pictureWrites(model).length).toBe(1);
  expect(pictureWrites(model)[0].body).toMatchObject({ portrait_crop: null, row_version: 1 });
});

test('Replace picture from the profile pins an archive photo with automatic framing', async ({ page }) => {
  const model = await studio(page, { pictures: true }); await page.goto(cast); await openFraming(page);
  await frameBar(page).getByRole('button', { name: 'Replace' }).click();
  const sheet = page.getByRole('dialog', { name: `Replace picture · ${NAMES[0]}` });
  await expect(sheet.getByRole('button', { name: /^Current picture: frame at 00:02\.0/ })).toHaveAttribute('aria-pressed', 'true');
  await sheet.getByRole('button', { name: 'Use archive photo 1 (cover)' }).click();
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
