import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { createProfileFixture } from '../../packages/domain/src/profile-fixture.ts';

// Synthetic checks for the cast profile (owner 2026-12-06): the introduction is shown large above the frames, stopped
// until Play is pressed (the playback link is asked for only then), with Mute/Unmute; descriptions are small ? tips.
// All data, frames and the video are synthetic. EPS_PROFILE_SHOTS=<dir> also saves screenshots for a spacing review.
const VIDEO = readFileSync(join(__dirname, 'fixtures', 'synthetic-card.webm'));
const SHOTS = process.env.EPS_PROFILE_SHOTS;
const ID = 'a4f00000-0000-4000-8000-000000000001';
const frames = Array.from({ length: 8 }, (_, n) => ({ asset_id: `frame-${n + 1}`, timestamp_ms: 2120 * (n + 1), quality_flags: [] }));
const candidate = { id: ID, review_status: 'reviewed', reviewed_at: '2026-11-30T10:00:00Z' as string | null, reviewed_by: null, archived: false, possible_duplicate: false, merged_into_candidate_id: null, row_version: 1,
  source_kind: 'archive', created_at: '2026-11-01T00:00:00Z', updated_at: '2026-11-01T00:00:00Z', search_match: null, name_ar: null, talent_type: null, tape_count: 1, portrait_photo: null,
  portrait_frame_asset_id: null, processing: false,
  facts: { name: 'Synthetic Person' as string | null, casting_id: 'SYN-0001', age_or_range: '34', stated_gender: null, height_measurements: null, languages: [], accents: [], skills_experience: null,
    city: null, previous_projects_roles: null, classification: null } };
const media = [{ id: 'media-1', candidate_id: ID, source_asset_id: 'asset-1', preview_asset_id: null, transcript_asset_id: null, original_transcript: null, languages: ['ar'],
  available_frames: frames, selected_frame_asset_ids: ['frame-1', 'frame-2'], processing_issues: [], row_version: 1 }];
const frameSvg = (n: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360"><rect width="640" height="360" fill="#1d4ed8"/>`
  + `<circle cx="${280 + n * 10}" cy="140" r="56" fill="#c9a27e"/><rect x="${200 + n * 10}" y="200" width="160" height="160" rx="40" fill="#5b4636"/></svg>`;

async function mock(page: Page, person: typeof candidate = candidate) {
  const playback: string[] = []; const store = createProfileFixture();
  await page.route('**/synthetic/profile.webm', route => route.fulfill({ body: VIDEO, contentType: 'video/webm' }));
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url()); const method = route.request().method();
    const ok = (data: unknown, extra: Record<string, unknown> = {}) => route.fulfill({ json: { request_id: 'synthetic-profile', data, ...extra } });
    const list = (data: unknown[]) => ok(data, { page: { next_cursor: null } });
    if (url.pathname === '/api/session') return ok({ mode: 'supabase', actor: { id: 'synthetic-producer', name: 'Synthetic Producer', capabilities: ['cast.read', 'cast.write', 'cast.review'], upload_purposes: [] }, actors: [] });
    if (url.pathname === '/api/v1/candidates' && method === 'GET') return list([person]);
    if (url.pathname === `/api/v1/candidates/${ID}`) return ok(person);
    if (url.pathname === `/api/v1/candidates/${ID}/media`) return list(media);
    if (url.pathname === `/api/v1/candidates/${ID}/profile`) return ok(await store.getCandidateProfile({ principal_id: 'c10e0000-0000-4000-8000-0000000000aa' }, ID));
    if (url.pathname === `/api/v1/candidates/${ID}/observations`) return ok({ candidate_id: ID, supplied: { archive: null, facts: null }, media: [] });
    if (/\/(duplicates|supporting-files|photos)$/u.test(url.pathname)) return list([]);
    const frame = url.pathname.match(/^\/api\/v1\/media\/frame-(\d+)\/content$/u);
    if (frame) return route.fulfill({ body: frameSvg(Number(frame[1])), contentType: 'image/svg+xml' });
    if (url.pathname === '/api/v1/media/asset-1/playback' && method === 'POST') { playback.push(url.pathname);
      return ok({ asset_id: 'asset-1', url: '/synthetic/profile.webm', expires_at: new Date(Date.now() + 90_000).toISOString(), mime_type: 'video/webm', source_version_id: null }); }
    return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Synthetic route unavailable' } } });
  });
  return playback;
}

test('the introduction is shown large and stopped; Play asks for the link once, plays, and Mute toggles sound', async ({ page }) => {
  const playback = await mock(page); await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`/library/cast/${ID}`);
  const player = page.locator('.profile-video');
  await expect(player).toBeVisible();
  await expect(page.getByRole('button', { name: 'Play original video' })).toHaveCount(0);
  // Large: wider than the frame grid's cells and placed above the frames.
  const stage = (await player.boundingBox())!; const frameBox = (await page.locator('.candidate-frame').first().boundingBox())!;
  expect(stage.width).toBeGreaterThan(frameBox.width * 3); expect(stage.y + stage.height).toBeLessThan(frameBox.y);
  // Stopped: a real frame as the picture, no link asked for yet.
  await expect(player.locator('img.profile-video-poster')).toHaveAttribute('src', '/api/v1/media/frame-1/content');
  await expect(player.locator('video')).toHaveCount(0); expect(playback).toHaveLength(0);
  if (SHOTS) await page.screenshot({ path: join(SHOTS, 'profile-page-top.png'), fullPage: true });

  await page.getByRole('button', { name: 'Play introduction video' }).click();
  await expect(player.locator('video')).toHaveCount(1);
  await expect.poll(() => player.locator('video').evaluate((v: HTMLVideoElement) => !v.paused && !v.muted)).toBe(true);
  expect(playback).toHaveLength(1);
  if (SHOTS) { await player.hover(); await page.waitForTimeout(300); await player.screenshot({ path: join(SHOTS, 'player-playing.png') }); }
  await player.getByRole('button', { name: 'Mute', exact: true }).click();
  await expect.poll(() => player.locator('video').evaluate((v: HTMLVideoElement) => v.muted)).toBe(true);
  await expect(player.getByRole('button', { name: 'Unmute', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await player.getByRole('button', { name: 'Unmute', exact: true }).click();
  await expect.poll(() => player.locator('video').evaluate((v: HTMLVideoElement) => v.muted)).toBe(false);
  await page.getByRole('button', { name: 'Pause introduction video' }).click();
  await expect.poll(() => player.locator('video').evaluate((v: HTMLVideoElement) => v.paused)).toBe(true);
  expect(playback).toHaveLength(1);
});

test('descriptions are small ? tips that show on hover and hide when the pointer leaves', async ({ page }) => {
  await mock(page); await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`/library/cast/${ID}`);
  await expect(page.getByRole('heading', { name: 'Introduction', exact: true })).toBeVisible();
  await expect(page.getByText('Original video, English transcript and actual video frames.', { exact: false })).toHaveCount(0);
  await expect(page.getByText('Reviewed confirms the supplied facts.', { exact: false })).toHaveCount(0);
  const tip = page.getByRole('button', { name: 'About introductions and frames' });
  await tip.hover();
  const bubble = page.getByRole('tooltip').filter({ hasText: 'Each project keeps its own selected material.' });
  await expect(bubble).toBeVisible();
  expect(await bubble.evaluate(node => parseFloat(getComputedStyle(node).fontSize))).toBeLessThanOrEqual(12);
  await page.mouse.move(5, 5);
  await expect(bubble).toBeHidden();
});

test('the Cast Library profile panel shows the player and keeps its description in a ? beside the title', async ({ page }) => {
  await mock(page); await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/library/cast');
  await page.getByRole('list', { name: 'Cast Library results' }).getByRole('listitem').first().getByText('1 tape').click();
  const sheet = page.getByRole('dialog', { name: 'Profile · Synthetic Person' }); await expect(sheet).toBeVisible();
  await expect(sheet.getByText('Facts here are Cast Library facts, shared with every project.')).toBeHidden();
  await expect(sheet.getByRole('button', { name: 'About Profile' })).toBeVisible();
  await expect(sheet.locator('.profile-video')).toBeVisible();
  await expect(sheet.locator('img.profile-video-poster')).toBeVisible();
  if (SHOTS) {
    await page.waitForTimeout(600);
    await page.screenshot({ path: join(SHOTS, 'profile-sheet-top.png') });
    const body = sheet.locator('.se-sheet-body');
    for (const [n, y] of [[2, 900], [3, 1800], [4, 2700]] as const) { await body.evaluate((el, top) => { el.scrollTop = top; }, y); await page.waitForTimeout(250);
      await page.screenshot({ path: join(SHOTS, `profile-sheet-${n}.png`) }); }
    await page.setViewportSize({ width: 390, height: 844 }); await body.evaluate(el => { el.scrollTop = 0; }); await page.waitForTimeout(400);
    await page.screenshot({ path: join(SHOTS, 'profile-sheet-phone.png') });
  }
});

test('the full profile leads with a compact hero, then the video; a missing name and a long casting ID stay tidy', async ({ page }) => {
  // Mirrors a real archive row: no name, a generated 40-character casting ID, age only, not reviewed (all synthetic).
  const unnamed = { ...candidate, review_status: 'unreviewed', reviewed_at: null,
    facts: { ...candidate.facts, name: null, casting_id: 'EPS-3D667854E9AA4DF58C243D9CD403964F', age_or_range: '14 years old' } };
  await mock(page, unnamed); await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`/library/cast/${ID}`);
  const hero = page.locator('.cp-hero');
  await expect(hero.getByRole('heading', { level: 1, name: 'Name not provided' })).toHaveAttribute('data-missing', '');
  await expect(hero.getByText('Not reviewed', { exact: true })).toBeVisible();
  await expect(hero.locator('.cp-facts li')).toHaveText(['14 years old']);
  // Nothing sits between the hero and the introduction: the video is the next thing on the page.
  await expect(page.locator('.cp-hero + .profile-media .profile-video')).toBeVisible();
  const heroBox = (await hero.boundingBox())!; const video = (await page.locator('.profile-video').boundingBox())!;
  expect(heroBox.height).toBeLessThan(420); expect(video.y).toBeLessThan(1000);
  // The long ID wraps inside the hero instead of widening it.
  const tag = (await hero.locator('.cp-tag').first().boundingBox())!; expect(tag.x + tag.width).toBeLessThanOrEqual(heroBox.x + heroBox.width);
  if (SHOTS) { await page.screenshot({ path: join(SHOTS, 'profile-unnamed.png') });
    await page.setViewportSize({ width: 390, height: 844 }); await page.waitForTimeout(300); await page.screenshot({ path: join(SHOTS, 'profile-unnamed-phone.png'), fullPage: false }); }
});
