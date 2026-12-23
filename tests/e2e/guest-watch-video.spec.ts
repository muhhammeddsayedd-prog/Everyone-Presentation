import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { live145, personKey } from '../fixtures/guest-live';
import { guestMock, routeGuest } from './guest-live-mock';

const VIDEO = readFileSync(join(__dirname, 'fixtures', 'synthetic-card.webm'));
const entry = `/r/${'L'.repeat(43)}`;
const peopleList = (page: Page) => page.getByRole('list', { name: 'People on this slide', exact: true });

/** A shortlist where Synthetic Lina has no introduction video; playback grants and video bytes are counted. */
async function open(page: Page) {
  const live = live145();
  // No video means no video frames either (the guest contract refuses frames without their video); her pinned portrait still shows.
  live.slides = live.slides.map(slide => slide.person_key === personKey(2) ? { ...slide, video_asset_id: null, frame_asset_ids: [] } : slide);
  const state = guestMock(live), grants: string[] = [], plays: string[] = [];
  state.before = async (route, path) => {
    const grant = /^\/api\/v1\/review\/versions\/([^/]+)\/media\/([^/]+)$/u.exec(path);
    if (grant && route.request().method() === 'POST') {
      grants.push(grant[2]);
      await route.fulfill({ json: { data: { asset_id: grant[2], source_version_id: grant[1], url: `${path}/content?review_context=${state.session}`, expires_at: new Date(Date.now() + 90_000).toISOString(), mime_type: 'video/webm' }, request_id: 'synthetic-guest-video' } });
      return true;
    }
    const bytes = /^\/api\/v1\/review\/versions\/[^/]+\/media\/([^/]+)\/content$/u.exec(path);
    if (bytes && grants.includes(bytes[1])) { plays.push(bytes[1]); await route.fulfill({ body: VIDEO, contentType: 'video/webm' }); return true; }
    return false;
  };
  await routeGuest(page, state);
  await page.goto(entry);
  await expect(page.getByText(/^Slide 1 of \d+$/u)).toBeVisible();
  await expect(async () => { if (await page.getByText(/^Slide 1 of /u).count()) await page.keyboard.press('ArrowRight');
    await expect(peopleList(page).getByRole('listitem')).toHaveCount(3, { timeout: 1000 }); }).toPass();
  return { state, grants, plays };
}

test('Watch video: the action opens a modal with only the playing video, Mute/Unmute and Close; no button without a video', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { grants, plays } = await open(page);
  const mona = peopleList(page).locator(`li[data-person-key="${personKey(1)}"]`).first();
  await mona.hover();
  const watch = page.getByRole('button', { name: 'Watch the video of Synthetic Mona', exact: true });
  await expect(watch).toBeVisible();
  // Lina has no introduction video: no Watch button on her.
  await peopleList(page).locator(`li[data-person-key="${personKey(2)}"]`).first().hover();
  await expect(page.getByRole('button', { name: 'Watch the video of Synthetic Lina', exact: true })).toHaveCount(0);

  await mona.hover(); await watch.click();
  const modal = page.getByRole('dialog', { name: 'Video of Synthetic Mona' });
  await expect(modal).toBeVisible();
  const video = modal.locator('video');
  await expect(video).toBeVisible();
  // Dev StrictMode runs the opening effect twice (the first request is aborted): only Mona's video is asked for.
  expect(grants.length).toBeGreaterThan(0); expect(new Set(grants)).toEqual(new Set([live145().slides[1].video_asset_id]));
  // Plays by default, with no native controls: only Mute/Unmute and Close.
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => !element.paused && element.currentTime > 0)).toBe(true);
  expect(plays.length).toBeGreaterThan(0);
  expect(await video.evaluate((element: HTMLVideoElement) => element.controls)).toBe(false);
  await expect(modal.getByRole('button')).toHaveCount(2);
  const sound = modal.getByRole('button', { name: /^(Mute|Unmute)$/u });
  const startedMuted = await video.evaluate((element: HTMLVideoElement) => element.muted);
  await expect(sound).toHaveAttribute('aria-pressed', String(startedMuted));
  await sound.click();
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.muted)).toBe(!startedMuted);
  await expect(sound).toHaveAccessibleName(startedMuted ? 'Mute' : 'Unmute');
  await sound.click();
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.muted)).toBe(startedMuted);

  // The slide stays put under the modal; Escape closes it and returns focus to the Watch button.
  await page.keyboard.press('ArrowRight');
  await expect(page.getByText(/^Slide 2 of \d+$/u)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(modal).toHaveCount(0);
  await expect(watch).toBeFocused();

  // Close button and the scrim also close it.
  await watch.click(); await expect(modal).toBeVisible();
  await modal.getByRole('button', { name: 'Close video', exact: true }).click();
  await expect(modal).toHaveCount(0);
  await mona.hover(); await watch.click(); await expect(modal).toBeVisible();
  await page.mouse.click(10, 450);
  await expect(modal).toHaveCount(0);
});

test('Watch video on a phone: the person bar carries the action and the modal fits the screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await page.getByRole('button', { name: 'Synthetic Mona: show feedback actions', exact: true }).click();
  await page.getByRole('button', { name: 'Watch the video of Synthetic Mona', exact: true }).click();
  const modal = page.getByRole('dialog', { name: 'Video of Synthetic Mona' });
  await expect(modal.locator('video')).toBeVisible();
  const box = await modal.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0); expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  // Measured once the scale-in has finished.
  const sound = modal.getByRole('button', { name: /^(Mute|Unmute)$/u });
  await expect.poll(async () => { const b = await sound.boundingBox(); return Math.min(b!.width, b!.height); }).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('Comments panel: it widens while the original introduction plays, and the video stays inside it (c23)', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  const mona = peopleList(page).locator(`li[data-person-key="${personKey(1)}"]`).first();
  await mona.hover(); await page.getByRole('button', { name: 'Comments on Synthetic Mona', exact: true }).click();
  const thread = page.getByRole('dialog', { name: 'Synthetic Mona' });
  await expect(thread).toBeVisible();
  const before = (await thread.boundingBox())!.width;
  await thread.getByRole('button', { name: 'Watch original introduction' }).click();
  const video = thread.locator('video');
  await expect(video).toBeVisible();
  await expect.poll(async () => (await thread.boundingBox())!.width).toBeGreaterThan(before + 100);
  const [panel, clip] = [(await thread.boundingBox())!, (await video.boundingBox())!];
  expect(clip.x).toBeGreaterThanOrEqual(panel.x); expect(clip.x + clip.width).toBeLessThanOrEqual(panel.x + panel.width + 0.5);
  if (process.env.EPS_VIDEO_SHOTS) await page.screenshot({ path: `${process.env.EPS_VIDEO_SHOTS}/guest-comments-video-1440.png` });
});
