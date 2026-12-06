import { expect, test, type Page } from '@playwright/test';

// Project team on the folder flap (owner 2026-12-06, m53): a column of at most two circles on the right edge of the
// flap. Two people or fewer: each face. More: the creator's face and "+N" for the others. Hover shows the name; a click
// opens that person's profile, view only (contacts included). Synthetic HTTP/DOM fixture; no central records.
const stamp = '2026-12-06T09:00:00Z';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const ids = { solo: 'f5300000-0000-4000-8000-000000000001', duo: 'f5300000-0000-4000-8000-000000000002', crowd: 'f5300000-0000-4000-8000-000000000003', none: 'f5300000-0000-4000-8000-000000000004' };
const pid = (n: number) => `f5300000-0000-4000-8000-0000000000a${n}`;
const people = [
  { principal_id: pid(1), name: 'Synthetic Creator', has_photo: true, photo_version: '20261206090000000000' },
  { principal_id: pid(2), name: 'Synthetic Stylist', has_photo: false, photo_version: null },
  { principal_id: pid(3), name: 'Synthetic Editor', has_photo: false, photo_version: null },
  { principal_id: pid(4), name: 'Synthetic Guest', has_photo: false, photo_version: null },
  { principal_id: pid(5), name: 'Synthetic Producer', has_photo: false, photo_version: null },
];
const teams: Record<string, typeof people> = { [ids.solo]: people.slice(0, 1), [ids.duo]: people.slice(0, 2), [ids.crowd]: people, [ids.none]: [] };
const names: Record<string, string> = { [ids.solo]: 'Synthetic Solo Shoot', [ids.duo]: 'Synthetic Duo Campaign', [ids.crowd]: 'Synthetic Crowd Film', [ids.none]: 'Synthetic Quiet Promo' };

async function fixture(page: Page, options: { teamsUnavailable?: boolean } = {}) {
  const errors: string[] = []; const teamReads: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/**', async route => {
    const request = route.request(); const url = new URL(request.url()); const path = url.pathname;
    const ok = (data: unknown, status = 200) => route.fulfill({ status, json: { request_id: 'synthetic-team', data } });
    if (path === '/api/session') return ok({ mode: 'supabase', actor: { id: pid(1), name: 'Synthetic Creator',
      capabilities: ['projects.read', 'projects.write', 'workspaces.read', 'workspaces.write'], upload_purposes: [] }, actors: [] });
    if (path === '/api/v1/presentation-types') return ok([{ key: 'casting', label: 'Casting', status: 'available' }]);
    if (path === '/api/v1/project-folders') return route.fulfill({ json: { request_id: 'synthetic-team', page: { next_cursor: null }, data: Object.keys(names).map((id, index) => ({
      id, name: names[id], presentation_type: 'casting', client_id: null, client_name: null, client_logo_asset_id: null, row_version: 1, client_row_version: null,
      casting_workspace_id: null, can_edit: true, workspace_updated_at: null, presentations: [], presentation_count: 0, matched_presentation_ids: [],
      folder: { color_key: index === 1 ? 'sky' : null, pinned: false, pinned_at: null, archived: false, archived_at: null, group_id: null, sort_key: null, row_version: 0 } })) } });
    if (path === '/api/v1/project-groups') return route.fulfill({ json: { request_id: 'synthetic-team', data: [], page: { next_cursor: null } } });
    if (path === '/api/v1/project-teams') {
      teamReads.push(url.searchParams.get('project_ids') ?? '');
      if (options.teamsUnavailable) return route.fulfill({ status: 503, json: { request_id: 'x', error: { code: 'FEATURE_NOT_IMPLEMENTED', message: 'Project teams are not available yet.' } } });
      const asked = (url.searchParams.get('project_ids') ?? '').split(',');
      return ok(asked.filter(id => id in teams).map(id => ({ project_id: id, creator: teams[id][0] ?? null, members: teams[id], total: teams[id].length })));
    }
    const photo = /^\/api\/v1\/people\/([^/]+)\/profile\/photo$/u.exec(path);
    if (photo) return photo[1] === pid(1) ? route.fulfill({ status: 200, contentType: 'image/png', body: PNG })
      : route.fulfill({ status: 404, json: { error: { code: 'RESOURCE_NOT_FOUND', message: 'No profile photo is set.' } } });
    const profile = /^\/api\/v1\/people\/([^/]+)\/profile$/u.exec(path);
    if (profile) {
      const who = people.find(item => item.principal_id === profile[1]);
      if (!who) return route.fulfill({ status: 404, json: { request_id: 'x', error: { code: 'PERSON_NOT_FOUND', message: 'This profile is not available.' } } });
      return ok({ principal_id: who.principal_id, is_self: who.principal_id === pid(1), display_name: who.name, full_name: `${who.name} Fullname`, job_title: 'Stylist', department: 'Wardrobe',
        phone: '+20 100 000 0000', location: 'Cairo', bio: 'Synthetic bio line.', email: 'stylist@example.test', has_photo: who.has_photo, photo_version: who.photo_version, google_picture_url: null });
    }
    return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Synthetic route unavailable.' } } });
  });
  return { errors, teamReads };
}

const folder = (page: Page, name: string) => page.locator('.folder-grid .fc').filter({ has: page.getByRole('heading', { name, exact: true }) });
const faces = (page: Page, name: string) => folder(page, name).locator('.pf-team .pf-team-face');

test('the flap shows up to two circles: each face, or the creator and +N; hover names them; one read for every folder', async ({ page }) => {
  const state = await fixture(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/projects');
  await expect(folder(page, names[ids.crowd])).toBeVisible();
  await expect(faces(page, names[ids.solo])).toHaveCount(1);
  await expect(faces(page, names[ids.duo])).toHaveCount(2);
  await expect(faces(page, names[ids.crowd])).toHaveCount(2);
  await expect(folder(page, names[ids.crowd]).locator('.pf-face-count')).toHaveText('+4');
  await expect(folder(page, names[ids.none]).locator('.pf-team')).toHaveCount(0);
  // Every folder's team came from one request.
  expect(state.teamReads).toHaveLength(1);
  expect(state.teamReads[0].split(',').sort()).toEqual(Object.keys(names).sort());
  // The creator's own photo; initials for someone without one. The status, name and count stay on the flap.
  await expect(folder(page, names[ids.duo]).locator('.pf-face-img img')).toHaveAttribute('src', `/api/v1/people/${pid(1)}/profile/photo?v=20261206090000000000`);
  await expect(folder(page, names[ids.duo]).locator('.pf-face-initials')).toHaveText('SS');
  await expect(folder(page, names[ids.duo]).locator('.pf-status')).toHaveText('Casting not started');
  await expect(folder(page, names[ids.duo]).locator('.pf-name')).toHaveText(`${names[ids.duo]}.`);
  // The column sits on the right edge of the flap, stacked vertically, inside the flap.
  await page.mouse.move(5, 5); await page.waitForTimeout(500);
  const flap = (await folder(page, names[ids.duo]).locator('.pf-front').boundingBox())!;
  const [first, second] = [(await faces(page, names[ids.duo]).nth(0).boundingBox())!, (await faces(page, names[ids.duo]).nth(1).boundingBox())!];
  expect(second.y).toBeGreaterThan(first.y + first.height * 0.9);
  expect(Math.abs(first.x - second.x)).toBeLessThan(2);
  for (const box of [first, second]) {
    expect(box.x + box.width).toBeLessThanOrEqual(flap.x + flap.width);
    expect(box.x).toBeGreaterThan(flap.x + flap.width * 0.7);
    expect(box.y).toBeGreaterThanOrEqual(flap.y); expect(box.y + box.height).toBeLessThanOrEqual(flap.y + flap.height);
  }
  // The name does not run under the circles.
  const name = (await folder(page, names[ids.duo]).locator('.pf-name').boundingBox())!;
  expect(name.x + name.width).toBeLessThanOrEqual(first.x + 1);
  // Hover names the person.
  await faces(page, names[ids.duo]).nth(1).hover();
  await expect(faces(page, names[ids.duo]).nth(1).locator('.pf-team-tip')).toHaveCSS('opacity', '1');
  await expect(faces(page, names[ids.duo]).nth(1).locator('.pf-team-tip')).toHaveText('Synthetic Stylist');
  await faces(page, names[ids.duo]).nth(0).hover();
  await expect(faces(page, names[ids.duo]).nth(0).locator('.pf-team-tip')).toContainText('Created this project');
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'test-results/project-folder-team-hover.png' });
  await folder(page, names[ids.crowd]).locator('.pf-team-more').hover();
  await expect(folder(page, names[ids.crowd]).locator('.pf-team-more .pf-team-tip')).toContainText('4 more');
  expect(state.errors).toEqual([]);
});

test('a face opens the person\'s profile, view only, without choosing the folder; +N lists the others', async ({ page }) => {
  const state = await fixture(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/projects');
  // +N opens a list of the other four, each a link to their profile; the folder is not chosen.
  await folder(page, names[ids.crowd]).getByRole('button', { name: `4 more people on ${names[ids.crowd]}` }).click();
  const list = page.getByRole('dialog', { name: `Team of ${names[ids.crowd]}` });
  await expect(list.getByRole('link')).toHaveCount(4);
  await expect(list.locator('a > span[dir="auto"]')).toHaveText(['Synthetic Stylist', 'Synthetic Editor', 'Synthetic Guest', 'Synthetic Producer']);
  await expect(list.getByRole('link', { name: 'Synthetic Editor' })).toHaveAttribute('href', `/people/${pid(3)}`);
  await expect(folder(page, names[ids.crowd])).not.toHaveAttribute('data-chosen', 'true');
  await page.screenshot({ path: 'test-results/project-folder-team-more.png' });
  await page.keyboard.press('Escape');
  await expect(list).toHaveCount(0);
  await expect(folder(page, names[ids.crowd]).getByRole('button', { name: /4 more people/u })).toBeFocused();
  // A face goes to the profile.
  await folder(page, names[ids.duo]).getByRole('link', { name: 'Synthetic Stylist: view profile' }).click();
  await expect(page).toHaveURL(new RegExp(`/people/${pid(2)}$`, 'u'));
  await expect(page.getByRole('heading', { name: 'Synthetic Stylist', level: 2 })).toBeVisible();
  await expect(page.getByText('Synthetic Stylist’s details, view only.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'stylist@example.test' })).toHaveAttribute('href', 'mailto:stylist@example.test');
  await expect(page.getByRole('link', { name: '+20 100 000 0000' })).toHaveAttribute('href', 'tel:+201000000000');
  await expect(page.getByText('Synthetic bio line.')).toBeVisible();
  await expect(page.locator('.person-page input, .person-page textarea, .person-page button[type="submit"]')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Edit your profile' })).toHaveCount(0);
  await page.screenshot({ path: 'test-results/person-profile.png', fullPage: true });
  // Your own face links to your Profile page for editing.
  await page.goto(`/people/${pid(1)}`);
  await expect(page.getByRole('link', { name: 'Edit your profile' })).toHaveAttribute('href', '/profile');
  // Someone you share nothing with.
  await page.goto('/people/f5300000-0000-4000-8000-0000000000ff');
  await expect(page.getByRole('heading', { name: 'This profile isn’t available' })).toBeVisible();
  expect(state.errors).toEqual([]);
});

test('before m53 the folders simply show no faces', async ({ page }) => {
  const state = await fixture(page, { teamsUnavailable: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto('/projects');
  await expect(folder(page, names[ids.crowd])).toBeVisible();
  await page.waitForTimeout(500);
  await expect(page.locator('.pf-team')).toHaveCount(0);
  expect(state.errors).toEqual([]);
});

test('big and small folders keep the circles inside the flap at every card size', async ({ page }) => {
  await fixture(page);
  await page.setViewportSize({ width: 2560, height: 1300 });
  await page.goto('/projects');
  await expect(faces(page, names[ids.crowd])).toHaveCount(2);
  for (const across of [2, 3, 4, 6]) {
    await page.getByRole('button', { name: 'Card size' }).click();
    await page.getByRole('dialog', { name: 'Card size' }).getByRole('radio', { name: `${across} across` }).click();
    await page.keyboard.press('Escape');
    await page.mouse.move(5, 5); await page.waitForTimeout(500);
    const flap = (await folder(page, names[ids.crowd]).locator('.pf-front').boundingBox())!;
    for (const index of [0, 1]) {
      const box = (await faces(page, names[ids.crowd]).nth(index).boundingBox())!;
      expect(box.x + box.width, `${across} across: circle ${index} right`).toBeLessThanOrEqual(flap.x + flap.width);
      expect(box.y, `${across} across: circle ${index} top`).toBeGreaterThanOrEqual(flap.y);
      expect(box.y + box.height, `${across} across: circle ${index} bottom`).toBeLessThanOrEqual(flap.y + flap.height);
    }
    if (across === 2) await page.screenshot({ path: 'test-results/project-folder-team-big.png' });
  }
});
