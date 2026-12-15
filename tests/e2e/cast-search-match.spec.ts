import { expect, test, type Page } from '@playwright/test';

// c17 (A5): with a search term, each Cast Library row says why the database matched it (similar spelling, Arabic
// name, sounds like) and a person with more than one profile shows "2 profiles", which opens that profile's
// "Same person?" section. Synthetic HTTP/DOM fixture only (made-up names); the ranking itself is tested in SQL.
const stamp = '2026-12-15T09:00:00Z';
const id = (n: number) => `c1730000-0000-4000-8000-00000000000${n}`;
const row = (n: number, name: string, extra: Record<string, unknown> = {}) => ({ id: id(n), review_status: 'unreviewed', archived: false, possible_duplicate: false,
  merged_into_candidate_id: null, row_version: 1, search_match: null, created_at: stamp, updated_at: stamp, name_ar: null, talent_type: null, tape_count: 0,
  portrait_photo: null, portrait_frame_asset_id: null, processing: false, membership: null,
  facts: { name, casting_id: null, age_or_range: null, city: null, languages: [] }, ...extra });
const match = (reason: string, confidence = 'check') => ({ tier: 4, score: 0.8, reason, duplicate_group: null, confidence });

async function fixture(page: Page) {
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url()); const path = url.pathname;
    const ok = (data: unknown) => route.fulfill({ json: { request_id: 'synthetic-c17-match', data } });
    if (path === '/api/session') return ok({ mode: 'supabase', actor: { id: 'synthetic-c17', name: 'Synthetic Producer',
      capabilities: ['projects.read', 'workspaces.read', 'cast.read'], upload_purposes: [] }, actors: [] });
    if (path === '/api/v1/candidates' && route.request().method() === 'GET') {
      const q = url.searchParams.get('q');
      const data = q ? [
        row(1, 'Zorvan Kelthis', { match: { ...match('spelling'), duplicate_group: id(1) }, other_profiles: [{ id: id(2), name: 'Zorvan Kelthes' }] }),
        row(3, 'Quillon Ardemis', { name_ar: 'كيلون ارديمس', match: match('arabic') }),
        row(4, 'Taveno Prusk', { match: match('sounds_like', 'not_found') }),
      ] : [row(1, 'Zorvan Kelthis'), row(3, 'Quillon Ardemis'), row(4, 'Taveno Prusk')];
      return route.fulfill({ json: { request_id: 'synthetic-c17-match', data, page: { next_cursor: null } } });
    }
    return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Synthetic route unavailable.' } } });
  });
  return errors;
}

test('Cast Library rows say why they matched and link a person with two profiles to Same person?', async ({ page }) => {
  const errors = await fixture(page);
  await page.goto('/library/cast');
  const list = page.getByRole('list', { name: 'Cast Library results' });
  await expect(list.getByRole('heading', { level: 3 })).toHaveCount(3);
  // Without a term there is no note.
  await expect(list.locator('.cast-search-reason')).toHaveCount(0);
  await page.getByRole('searchbox', { name: 'Search cast' }).fill('zorvan kelthes');
  const first = list.getByRole('listitem').filter({ hasText: 'Zorvan Kelthis' });
  await expect(first.locator('.cast-search-reason')).toContainText('Similar spelling');
  const profiles = first.getByRole('link', { name: '2 profiles' });
  await expect(profiles).toHaveAttribute('href', `/library/cast/${id(1)}#same-person`);
  await expect(list.getByRole('listitem').filter({ hasText: 'Quillon Ardemis' }).locator('.cast-search-reason')).toContainText('Arabic name');
  await expect(list.getByRole('listitem').filter({ hasText: 'Taveno Prusk' }).locator('.cast-search-reason')).toContainText('Sounds like');
  expect(errors).toEqual([]);
});
