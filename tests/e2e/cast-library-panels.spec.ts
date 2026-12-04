import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';

// Synthetic checks for the Cast Library page (owner 2026-12-05): a one-line toolbar, cards whose videos are stopped
// until the picture is clicked (a click plays or stops it, one card heard at a time), the card text opening the profile panel, and the
// corner "+ / −" collecting profile panels in the minimized dock. All data and the video are synthetic.
const VIDEO = readFileSync(join(__dirname, 'fixtures', 'synthetic-card.webm'));
const NAMES = ['Synthetic person 1', 'Synthetic person 2', 'Synthetic person 3', 'Synthetic person 4'];
const candidates = NAMES.map((name, n) => ({ id: `cast-${n + 1}`, review_status: 'unreviewed', archived: false, possible_duplicate: false, merged_into_candidate_id: null, row_version: 1,
  search_match: null, name_ar: null, talent_type: null, tape_count: n === 2 ? 0 : 1, portrait_photo: null, portrait_frame_asset_id: null, processing: false,
  facts: { name, casting_id: null, age_or_range: '14', city: null, languages: [] } }));
const media = (id: string) => [{ id: `media-${id}`, candidate_id: id, source_asset_id: `asset-${id}`, preview_asset_id: null, transcript_asset_id: null, original_transcript: null,
  languages: [], available_frames: [], selected_frame_asset_ids: [], processing_issues: [], row_version: 1 }];

async function mock(page: Page) {
  await page.route('**/synthetic/card.webm', route => route.fulfill({ body: VIDEO, contentType: 'video/webm' }));
  await page.route('**/api/**', route => {
    const url = new URL(route.request().url()); const method = route.request().method();
    const ok = (data: unknown, extra: Record<string, unknown> = {}) => route.fulfill({ json: { request_id: 'synthetic-library', data, ...extra } });
    if (url.pathname === '/api/session') return ok({ mode: 'supabase', actor: { id: 'synthetic-producer', name: 'Synthetic Producer', capabilities: ['cast.read', 'cast.write'], upload_purposes: [] }, actors: [] });
    if (url.pathname === '/api/v1/candidates' && method === 'GET') return ok(candidates, { page: { next_cursor: null } });
    const media_ = url.pathname.match(/^\/api\/v1\/candidates\/(cast-\d)\/media$/u); if (media_) return ok(media(media_[1]), { page: { next_cursor: null } });
    if (/^\/api\/v1\/candidates\/cast-\d\/duplicates$/u.test(url.pathname)) return ok([], { page: { next_cursor: null } });
    const one = url.pathname.match(/^\/api\/v1\/candidates\/(cast-\d)$/u); if (one) return ok(candidates.find(row => row.id === one[1]));
    const play = url.pathname.match(/^\/api\/v1\/media\/asset-(cast-\d)\/playback$/u);
    if (play && method === 'POST') return play[1] === 'cast-2' ? route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN', message: 'Synthetic: no access' } } })
      : ok({ asset_id: `asset-${play[1]}`, url: '/synthetic/card.webm', expires_at: new Date(Date.now() + 90_000).toISOString(), mime_type: 'video/webm', source_version_id: null });
    return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Synthetic route unavailable' } } });
  });
}
const dock = (page: Page) => page.getByRole('button', { name: /^Minimized panels, \d+$/u });
const card = (page: Page, n: number) => page.getByRole('list', { name: 'Cast Library results' }).getByRole('listitem').nth(n - 1);
const video = (page: Page, n: number) => card(page, n).locator('video');

test('the toolbar is one row: a wide search, then filters, Add manually and Grid/List', async ({ page }) => {
  await mock(page); await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/library/cast');
  const search = page.getByRole('searchbox', { name: 'Search cast' }).locator('xpath=ancestor::*[contains(@class,"search-field")][1]');
  const controls = [page.getByRole('button', { name: 'Filters', exact: true }), page.getByRole('button', { name: 'Add manually', exact: true }), page.getByRole('group', { name: 'Cast layout' })];
  const box = (await search.boundingBox())!;
  for (const control of controls) { const other = (await control.boundingBox())!;
    expect(other.x).toBeGreaterThan(box.x + box.width - 1); expect(Math.abs(other.y + other.height / 2 - (box.y + box.height / 2))).toBeLessThan(6);
    expect(box.width).toBeGreaterThan(other.width * 4); }
  // Only the icon: the heading no longer has an "Add manually" text button.
  await expect(page.getByRole('button', { name: 'Add manually', exact: true })).toHaveText('');
  await page.getByRole('button', { name: 'Add manually', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Manual candidate' })).toBeVisible();
  await page.getByRole('button', { name: 'Close manual entry', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Manual candidate' })).toHaveCount(0);
});

test('card text opens the profile panel; + collects panels in the dock, − closes them, and the dock survives a reload', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await mock(page); await page.goto('/library/cast');
  await expect(card(page, 1)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open profile' })).toHaveCount(0);

  await card(page, 1).getByText('1 tape').click();
  const profile = page.getByRole('dialog', { name: `Profile · ${NAMES[0]}` }); await expect(profile).toBeVisible();
  await profile.getByRole('button', { name: 'Close', exact: true }).click(); await expect(profile).toHaveCount(0);

  await card(page, 1).getByRole('button', { name: `Add ${NAMES[0]}’s profile to the panels` }).click();
  await expect(dock(page)).toHaveAccessibleName('Minimized panels, 1');
  await expect(page.getByRole('dialog', { name: `Profile · ${NAMES[0]}` })).toHaveCount(0);
  await expect(card(page, 1).getByRole('button', { name: `Close ${NAMES[0]}’s profile panel` })).toHaveAttribute('aria-pressed', 'true');
  await card(page, 3).getByRole('button', { name: `Add ${NAMES[2]}’s profile to the panels` }).click();
  await expect(dock(page)).toHaveAccessibleName('Minimized panels, 2');

  await dock(page).click();
  const list = page.getByRole('dialog', { name: /^Minimized/u }); await expect(list).toBeVisible();
  await expect(list.getByRole('listbox', { name: 'Minimized panels' }).getByRole('option')).toHaveCount(2);
  await page.keyboard.press('Escape'); await expect(list).toHaveCount(0);

  await card(page, 1).getByRole('button', { name: `Close ${NAMES[0]}’s profile panel` }).click();
  await expect(dock(page)).toHaveAccessibleName('Minimized panels, 1');
  await expect(card(page, 1).getByRole('button', { name: `Add ${NAMES[0]}’s profile to the panels` })).toBeVisible();

  await page.waitForTimeout(400); await page.reload();
  await expect(dock(page)).toHaveAccessibleName('Minimized panels, 1');
  await expect(card(page, 3).getByRole('button', { name: `Close ${NAMES[2]}’s profile panel` })).toHaveAttribute('aria-pressed', 'true');
  expect(errors).toEqual([]);
});

test('videos are stopped by default; a picture click plays and stops it; one card is heard at a time; no video leaves the portrait', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  const playbacks: string[] = []; page.on('request', request => { if (request.url().includes('/playback')) playbacks.push(request.url()); });
  await mock(page); await page.setViewportSize({ width: 1440, height: 1000 }); await page.goto('/library/cast');
  await expect(card(page, 4)).toBeVisible(); await page.waitForTimeout(800);
  // Nothing plays and no link is asked for until a click.
  await expect(page.locator('video')).toHaveCount(0); expect(playbacks).toEqual([]);
  // No tapes (card 3): the portrait only, without a play button.
  await expect(card(page, 3).getByRole('button', { name: /video/u })).toHaveCount(0);

  await card(page, 1).getByRole('button', { name: `Play ${NAMES[0]}’s video` }).click();
  await expect.poll(() => video(page, 1).evaluate((element: HTMLVideoElement) => !element.paused && element.muted)).toBe(true);
  await expect(video(page, 4)).toHaveCount(0);
  await card(page, 1).getByRole('button', { name: `Stop ${NAMES[0]}’s video` }).click();
  await expect.poll(() => video(page, 1).evaluate((element: HTMLVideoElement) => element.paused)).toBe(true);
  await card(page, 1).getByRole('button', { name: `Play ${NAMES[0]}’s video` }).click();
  await expect.poll(() => video(page, 1).evaluate((element: HTMLVideoElement) => element.paused)).toBe(false);

  // Playback refused (card 2): the play button goes away and the portrait stays.
  await card(page, 2).getByRole('button', { name: `Play ${NAMES[1]}’s video` }).click();
  await expect(card(page, 2).getByRole('button', { name: /video/u })).toHaveCount(0); await expect(video(page, 2)).toHaveCount(0);

  await card(page, 4).getByRole('button', { name: `Play ${NAMES[3]}’s video` }).click();
  await card(page, 1).getByRole('button', { name: `Unmute ${NAMES[0]}’s video` }).click();
  await expect.poll(() => video(page, 1).evaluate((element: HTMLVideoElement) => element.muted)).toBe(false);
  await card(page, 4).getByRole('button', { name: `Unmute ${NAMES[3]}’s video` }).click();
  await expect.poll(() => video(page, 4).evaluate((element: HTMLVideoElement) => element.muted)).toBe(false);
  await expect.poll(() => video(page, 1).evaluate((element: HTMLVideoElement) => element.muted)).toBe(true);
  // A picture click does not open the profile.
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(errors).toEqual([]);
});

// Card size and row height (owner 2026-12-05).
const settled = async (read: () => Promise<number>) => { let last = NaN; for (let n = 0; n < 40; n++) { const now = await read(); if (Math.abs(now - last) < 0.5) return now; last = now; await new Promise(resolve => setTimeout(resolve, 120)); } return last; };
const portraitWidth = (page: Page, n: number) => settled(async () => (await card(page, n).locator('.cast-card-portrait').boundingBox())!.width);
const nameSize = (page: Page, n: number) => card(page, n).locator('h3').evaluate(element => parseFloat(getComputedStyle(element).fontSize));

test('card size: columns are a choice; the picture grows more than the text; the choice is kept; phones never overflow', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await mock(page); await page.setViewportSize({ width: 1440, height: 900 }); await page.goto('/library/cast');
  const size = page.getByRole('button', { name: 'Card size', exact: true });
  const add = (await page.getByRole('button', { name: 'Add manually', exact: true }).boundingBox())!; const toggle = (await page.getByRole('group', { name: 'Cast layout' }).boundingBox())!;
  const own = (await size.boundingBox())!; expect(own.x).toBeGreaterThan(add.x); expect(own.x).toBeLessThan(toggle.x);

  await size.click();
  const popup = page.getByRole('dialog', { name: 'Card size' }); await expect(popup).toBeVisible();
  await expect(popup.getByRole('radio', { name: 'Auto: fits the screen' })).toHaveAttribute('aria-checked', 'true');
  await popup.getByRole('radio', { name: '3 across' }).click();
  await expect(popup.getByRole('radio', { name: '3 across' })).toHaveAttribute('aria-checked', 'true');
  const wide = await portraitWidth(page, 1); const wideName = await nameSize(page, 1);
  const tops = await Promise.all([1, 2, 3, 4].map(async n => (await card(page, n).boundingBox())!.y));
  expect(Math.abs(tops[0] - tops[2])).toBeLessThan(2); expect(tops[3]).toBeGreaterThan(tops[0] + 50);

  // Keyboard: arrows move the choice.
  await popup.getByRole('radio', { name: '3 across' }).focus(); for (let n = 0; n < 3; n++) await page.keyboard.press('ArrowRight');
  await expect(popup.getByRole('radio', { name: '6 across' })).toHaveAttribute('aria-checked', 'true');
  const narrow = await portraitWidth(page, 1); const narrowName = await nameSize(page, 1);
  expect(wide / narrow).toBeGreaterThan(1.6);
  expect(wide / narrow).toBeGreaterThan((wideName / narrowName) * 1.3);

  await page.keyboard.press('Escape'); await expect(popup).toHaveCount(0); await expect(size).toBeFocused();
  await page.reload();
  await expect(page.getByRole('list', { name: 'Cast Library results' })).toHaveAttribute('data-cols', '6');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await settled(async () => (await card(page, 3).boundingBox())!.y);
  const phone = await Promise.all([1, 2, 3].map(async n => (await card(page, n).boundingBox())!.y));
  expect(Math.abs(phone[0] - phone[1])).toBeLessThan(2); expect(phone[2]).toBeGreaterThan(phone[0] + 50);
  expect(errors).toEqual([]);
});

test('row height: five templates grow and show more; Large and Showcase take the full width; the choice is kept', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await mock(page); await page.setViewportSize({ width: 1440, height: 900 }); await page.goto('/library/cast');
  await page.getByRole('button', { name: 'List', exact: true }).click();
  const size = page.getByRole('button', { name: 'Row height', exact: true }); await expect(size).toBeVisible();
  await size.click();
  const popup = page.getByRole('dialog', { name: 'Row height' });
  await expect(popup.getByRole('radio', { name: /^Cozy/u })).toHaveAttribute('aria-checked', 'true');
  const detail = page.getByRole('region', { name: `${NAMES[0]} details` });
  let previous = 0;
  for (const [n, name] of (['Compact', 'Cozy', 'Detailed', 'Large', 'Showcase'] as const).entries()) {
    await popup.getByRole('radio', { name: new RegExp(`^${name}`, 'u') }).click();
    const height = await settled(async () => (await card(page, 1).boundingBox())!.height);
    expect(height).toBeGreaterThan(previous + 10); previous = height;
    await expect(card(page, 1).getByText('Accents', { exact: true })).toHaveCount(n >= 3 ? 1 : 0);
    await expect(card(page, 1).getByText('Skills / experience', { exact: true })).toHaveCount(n === 4 ? 1 : 0);
    await expect(detail).toHaveCount(n >= 3 ? 0 : 1);
  }
  await page.keyboard.press('Escape');
  await page.reload(); await page.getByRole('button', { name: 'List', exact: true }).click();
  await expect(page.getByRole('list', { name: 'Cast Library results' })).toHaveAttribute('data-density', '5');
  // The row text still opens the profile.
  await card(page, 2).getByRole('button', { name: `Open profile: ${NAMES[1]}` }).click();
  await expect(page.getByRole('dialog', { name: `Profile · ${NAMES[1]}` })).toBeVisible();
  expect(errors).toEqual([]);
});
