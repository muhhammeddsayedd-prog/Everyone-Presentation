import { expect, test } from '@playwright/test';
import { presentationFixture, presentationId, presentationVersionFixture } from '../fixtures/presentation';

test('saved viewer has mobile frame controls, complete Pending fields and fixed-version media access', async ({ page }, testInfo) => {
  const snapshot = presentationFixture({ frames: 2, logo: true });
  snapshot.slides[1].fields!.name_or_id = 'اسم اصطناعي / Synthetic name';
  const version = presentationVersionFixture(snapshot); version.status = 'ready'; version.ready_at = '2026-10-29T21:02:00Z';
  version.pdf_asset_id = presentationId(70); version.manifest_asset_id = presentationId(74);
  const requests: string[] = []; let denyPlayback = true;
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNoaGgAAAMEAYFL09IQAAAAAElFTkSuQmCC', 'base64');
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname; requests.push(path);
    const ok = (data: unknown) => route.fulfill({ json: { request_id: 'synthetic-retained', data } });
    if (path === '/api/session') return ok({ mode: 'supabase', actor: { id: presentationId(80), name: 'Synthetic Reader', capabilities: ['workspaces.read'], upload_purposes: [] }, actors: [] });
    if (path === `/api/v1/versions/${version.id}`) return ok(version);
    if (path === `/api/v1/versions/${version.id}/media/${presentationId(10)}/playback`) {
      if (denyPlayback) return route.fulfill({ status: 403, json: { error: { code: 'FORBIDDEN', message: 'Synthetic fixed-version denial' } } });
      return ok({ source_version_id: version.id, asset_id: presentationId(10), url: 'https://synthetic.invalid/retained-original.mp4' });
    }
    if (/\/media\/[^/]+\/content$/u.test(path)) {
      return route.fulfill({ contentType: 'image/png', body: png });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/presentations/versions/${version.id}`);
  await expect(page.getByRole('heading', { name: 'Saved version 1', exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Download PDF', exact: true })).toHaveAttribute('href', `/api/v1/versions/${version.id}/pdf/content`);
  await page.getByRole('button', { name: 'Slide 2: Synthetic Role / Synthetic Slot1', exact: true }).click();
  await expect(page.getByRole('img', { name: 'Saved frame 1 of 2', exact: true })).toBeVisible();
  const carousel = page.getByRole('region', { name: 'Saved candidate frames' });
  await carousel.focus(); await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('img', { name: 'Saved frame 2 of 2', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Next frame', exact: true })).toBeDisabled();
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('saved-candidate-mobile-controlled.png'), fullPage: true });
  await page.getByRole('button', { name: 'Slide 3: Synthetic Role / Synthetic Slot2', exact: true }).click();
  await expect(page.locator('.saved-requirement-fields dt')).toHaveCount(12);
  await expect(page.locator('.saved-requirement-fields dd').filter({ hasText: /^Not provided$/ })).toHaveCount(11);
  await expect(page.locator('.saved-requirement-fields')).toContainText('Synthetic category');
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('saved-pending-mobile-controlled.png'), fullPage: true });
  await page.goto(`/presentations/versions/${version.id}/media/${presentationId(10)}`);
  await page.getByRole('button', { name: 'Open saved video', exact: true }).click();
  await expect(page.getByText('Synthetic fixed-version denial', { exact: true })).toBeVisible();
  await expect(page.locator('video')).toHaveCount(0);
  denyPlayback = false;
  await page.getByRole('button', { name: 'Open saved video', exact: true }).click();
  await expect(page.locator('video')).toHaveAttribute('src', 'https://synthetic.invalid/retained-original.mp4');
  expect(requests.filter(path => /\/candidates\/|^\/api\/v1\/media\//u.test(path))).toEqual([]);
});

// The Presentation step (its series picker and Generate) and the Share step were removed with the step bar on
// 2026-12-02 (4f0894e1): the workspace is the three lanes, and every former step address opens the user's last lane.
test('old Review, Presentation and Share links open the last presentation lane', async ({ page }) => {
  const selection = presentationFixture({ frames: 0 }), shortlist = structuredClone(selection);
  const reviewReads: (string | null)[] = [];
  shortlist.series_id = presentationId(90); shortlist.cover.output_type = 'shortlist'; shortlist.cover.title = 'Synthetic Shortlist';
  const seriesDto = (snapshot: typeof selection) => ({ id: snapshot.series_id, workspace_id: snapshot.workspace_id, output_type: snapshot.cover.output_type,
    audience_preset_id: snapshot.audience_snapshot.id, audience_snapshot: snapshot.audience_snapshot, title: snapshot.cover.title,
    latest_ready_version_id: null, latest_ready_version_no: null, row_version: 1, archived: false,
    template_key: snapshot.template.key, template_version: '1.4.3', template_content_sha256: snapshot.template.content_sha256, font_key: snapshot.template.font_key });
  await page.route('**/api/**', async route => {
    const url = new URL(route.request().url()), path = url.pathname;
    const ok = (data: unknown) => route.fulfill({ json: { request_id: 'synthetic-context', data } });
    const list = (data: unknown[]) => route.fulfill({ json: { request_id: 'synthetic-context', data, page: { next_cursor: null } } });
    if (path === '/api/session') return ok({ mode: 'supabase', actor: { id: presentationId(80), name: 'Synthetic Producer', capabilities: ['projects.read', 'workspaces.read', 'workspaces.write', 'cast.read', 'presentations.generate'], upload_purposes: [] }, actors: [] });
    if (path === `/api/v1/projects/${selection.project_id}`) return ok({ id: selection.project_id, name: selection.cover.project_name, client_id: null, client_name: null, row_version: 1, can_edit: true });
    // The user's last lane is the stored 'selection' (printed Cast Shortlist since m69d, 27231051).
    if (path === `/api/v1/workspaces/${selection.workspace_id}`) return ok({ id: selection.workspace_id, project_id: selection.project_id, title: selection.cover.project_name, module: 'casting', active_output: 'selection', row_version: selection.input_workspace_row_version, draft_revision: selection.input_draft_revision, has_unpublished_changes: true });
    if (path === `/api/v1/workspaces/${selection.workspace_id}/review`) reviewReads.push(url.searchParams.get('series_id'));
    if (['/roles', '/candidates', '/assignments'].some(end => path === `/api/v1/workspaces/${selection.workspace_id}${end}`)) return list([]);
    if (path === '/api/v1/presentation-series') return list([seriesDto(selection), seriesDto(shortlist)]);
    return route.fulfill({ status: 404, json: {} });
  });
  const base = `/projects/${selection.project_id}/casting/${selection.workspace_id}`;
  for (const step of ['review', 'presentations', 'share']) {
    await page.goto(`${base}/${step}?series_id=${shortlist.series_id}`);
    await expect(page).toHaveURL(`${base}/selection`);
    await expect(page.getByRole('navigation', { name: 'Presentations' }).getByRole('link', { name: /^Shortlist/ })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('navigation', { name: 'Casting workspace steps' })).toHaveCount(0);
    await expect(page.getByRole('combobox', { name: 'Presentation series', exact: true })).toHaveCount(0);
  }
  // A linked series id is not used to read another series' review on the way.
  expect(reviewReads).not.toContain(shortlist.series_id);
});
