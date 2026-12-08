import { expect, test, type Page, type Route } from '@playwright/test';
import { deflateSync } from 'node:zlib';

// Template 1.4.3 slide framing in the project picture panel: controlled HTTP/DOM proof with an in-memory fixture and
// a synthetic picture (no real person, identity, SQL, storage, worker or detector). The detector, job kernel and
// snapshot capture are proven by tests/worker/portrait-framing.test.ts and tests/db/cycle7/a6-portrait-framing.sql.
const project = 'f1e00000-0000-4000-8000-000000000001';
const workspace = 'f1e00000-0000-4000-8000-000000000002';
const person = 'f1e00000-0000-4000-8000-0000000000a1';
const frame = 'f1e00000-0000-4000-8000-0000000000f1';
const name = 'Synthetic Framed Person';

/** A flat 800x480 PNG (the size of a real wide introduction frame), so the browser has real pixels to crop. */
function syntheticPng(width: number, height: number) {
  const table = new Uint32Array(256).map((_v, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (bytes: Buffer) => { let c = 0xffffffff; for (const b of bytes) c = table[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type: string, data: Buffer) => { const body = Buffer.concat([Buffer.from(type, 'ascii'), data]); const out = Buffer.alloc(data.length + 12); out.writeUInt32BE(data.length, 0); body.copy(out, 4); out.writeUInt32BE(crc(body), data.length + 8); return out; };
  const header = Buffer.alloc(13); header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, 0x60)]); const raw = Buffer.concat(Array.from({ length: height }, () => row));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const facts = { name, casting_id: null, age_or_range: null, stated_gender: null, height_measurements: null, languages: [], accents: [], skills_experience: null, city: null, previous_projects_roles: null, classification: null };
const profile = { id: person, facts, review_status: 'unreviewed', reviewed_at: null, reviewed_by: null, search_match: null, possible_duplicate: false, merged_into_candidate_id: null, archived: false, row_version: 1,
  created_at: '2026-11-26T09:00:00Z', updated_at: '2026-11-26T09:00:00Z' };
type Framing = { enabled: boolean; status: 'found' | 'none' | 'pending' };
interface State { crop: Record<string, number> | null; patches: Record<string, unknown>[]; framingCalls: number; framing: Framing }

async function fixture(page: Page, setup: Partial<State> = {}) {
  const state: State = { crop: null, patches: [], framingCalls: 0, framing: { enabled: true, status: 'found' }, ...setup };
  const png = syntheticPng(800, 480);
  const row = () => ({ id: 'pool-1', workspace_id: workspace, candidate_id: person, selected_candidate_media_id: null, selected_frame_asset_ids: [], availability: null, fresh_material_required: false,
    media_confirmed: false, internal_notes: null, portrait_asset_id: frame, portrait_source: 'frame', portrait_crop: state.crop, media_selection_state: 'pinned', row_version: 1 + state.patches.length });
  await page.route('**/api/**', async (route: Route) => {
    const request = route.request(); const url = new URL(request.url()); const path = url.pathname; const method = request.method();
    const ok = (data: unknown, status = 200) => route.fulfill({ status, json: { request_id: 'synthetic-framing', data } });
    const list = (data: unknown[]) => route.fulfill({ json: { request_id: 'synthetic-framing', data, page: { next_cursor: null } } });
    if (path === '/api/session') return ok({ mode: 'supabase', storage_origin: 'http://127.0.0.1:54321', actor: { id: 'synthetic-producer', name: 'Synthetic Producer',
      capabilities: ['projects.read', 'workspaces.read', 'workspaces.write', 'cast.read', 'cast.write'], upload_purposes: [], upload_maximum_bytes: 0 }, actors: [] });
    if (path === `/api/v1/projects/${project}`) return ok({ id: project, name: 'Synthetic framing project', client_id: null, client_name: null, client_logo_asset_id: null, row_version: 1, client_row_version: null,
      casting_workspace_id: workspace, can_edit: true });
    if (path === `/api/v1/workspaces/${workspace}`) return ok({ id: workspace, project_id: project, title: 'Synthetic framing project', module: 'casting', active_output: 'selection', logo_asset_id: null,
      logo_placement: 'cover', row_version: 1, draft_revision: 1, has_unpublished_changes: false });
    if (path === `/api/v1/workspaces/${workspace}/candidates` && method === 'GET') return list([row()]);
    if (path === `/api/v1/workspaces/${workspace}/portrait-framing` && method === 'POST') {
      state.framingCalls += 1; const { enabled, status } = state.framing;
      return ok({ enabled, detector_version: enabled ? 'portrait-subject.v1' : null, portraits: 1, framed: status === 'found' ? 1 : 0, no_face: status === 'none' ? 1 : 0, pending: status === 'pending' ? 1 : 0, queued_jobs: 0,
        subjects: [{ asset_id: frame, status, width: 800, height: 480, face: status === 'found' ? [416, 112, 90, 195] : null, eyes: status === 'found' ? [[437, 183], [475, 182]] : null }] });
    }
    if (path === `/api/v1/media/${frame}/content`) return route.fulfill({ status: 200, headers: { 'Content-Type': 'image/png' }, body: png });
    if (path === `/api/v1/candidates/${person}`) return ok(profile);
    if (path.startsWith(`/api/v1/candidates/${person}/`)) return list([]);
    if (path === `/api/v1/workspaces/${workspace}/candidate-uploads` || path === `/api/v1/workspaces/${workspace}/media-repairs`) return route.fulfill({ json: { request_id: 'synthetic-framing', data: [], page: { next_cursor: null }, has_more: false } });
    if (path === '/api/v1/workspace-candidates/pool-1' && method === 'PATCH') {
      const body = request.postDataJSON(); state.patches.push(body); if (Object.hasOwn(body, 'portrait_crop')) state.crop = body.portrait_crop; return ok(row());
    }
    if (method === 'GET' && /\/(roles|assignments|presentation-series|slots|scenes)$/u.test(path)) return list([]);
    return route.fulfill({ status: 404, json: { error: { code: 'CONTROLLED_ROUTE_UNAVAILABLE', message: 'Synthetic route unavailable.' } } });
  });
  return state;
}
// The former Cast step is the People & uploads panel over the slides since 4f0894e1 (?open=people opens it once).
const cast = `/projects/${project}/casting/${workspace}/shortlist?open=people`;
async function openPicture(page: Page) {
  await page.goto(cast);
  await page.getByRole('button', { name: `Edit project material for ${name}` }).click();
  return page.getByRole('dialog', { name });
}
/** The preview image's rendered width as a share of its frame (100% = the plain cover crop's width share). */
const previewScale = (page: Page) => page.locator('.framing-editor .framed-portrait img').evaluate(img => (img as HTMLImageElement).getBoundingClientRect().height / img.parentElement!.getBoundingClientRect().height);

test('a wide introduction frame is framed automatically to the house face size, and the server is asked for faces', async ({ page }) => {
  const state = await fixture(page); const drawer = await openPicture(page);
  await expect(drawer.getByText('Framed automatically: same face size and eye line as everyone else (template 1.4.3).')).toBeVisible();
  // The face is 195/1000 of a 480 px frame: at 0.34 of the slot the crop is ~275 px tall, so the picture is drawn ~1.7x the frame height.
  expect(await previewScale(page)).toBeGreaterThan(1.6); expect(await previewScale(page)).toBeLessThan(1.9);
  expect(state.framingCalls).toBeGreaterThan(0);
  if (process.env.EPS_FRAMING_SCREENSHOT_DIR) await drawer.screenshot({ path: `${process.env.EPS_FRAMING_SCREENSHOT_DIR}/framing-editor-auto.png` });
});

test('Adjust by hand saves a crop with zoom; Use automatic framing clears it', async ({ page }) => {
  const state = await fixture(page); const drawer = await openPicture(page);
  await drawer.getByRole('button', { name: 'Adjust by hand' }).click();
  await expect(drawer.getByText('Framed by hand for this project.')).toBeVisible();
  await drawer.getByRole('slider', { name: 'Zoom' }).fill('2.5');
  await expect(drawer.locator('output')).toHaveText('2.50×');
  if (process.env.EPS_FRAMING_SCREENSHOT_DIR) await drawer.locator('.framing-editor').screenshot({ path: `${process.env.EPS_FRAMING_SCREENSHOT_DIR}/framing-editor-manual.png` });
  await drawer.getByRole('button', { name: 'Save project choices', exact: true }).click();
  await expect.poll(() => state.patches.length).toBe(1);
  const saved = state.patches[0].portrait_crop as Record<string, number>;
  expect(Object.keys(saved).sort()).toEqual(['focal_x', 'focal_y', 'zoom']); expect(saved.zoom).toBe(2.5);
  expect(saved.focal_x).toBeGreaterThanOrEqual(0); expect(saved.focal_x).toBeLessThanOrEqual(1);
  expect(state.patches[0]).not.toHaveProperty('portrait_asset_id');
  await drawer.getByRole('button', { name: 'Use automatic framing' }).click();
  await drawer.getByRole('button', { name: 'Save project choices', exact: true }).click();
  await expect.poll(() => state.patches.length).toBe(2);
  expect(state.patches[1].portrait_crop).toBeNull();
  await expect(drawer.getByText('Framed automatically: same face size and eye line as everyone else (template 1.4.3).')).toBeVisible();
});

test('pending, faceless and unavailable framing say so and keep the default crop', async ({ page }) => {
  for (const [framing, text] of [[{ enabled: true, status: 'pending' }, 'Finding the face… the default crop is used until then.'],
    [{ enabled: true, status: 'none' }, 'No face was found in this picture, so it uses the default crop. Adjust it by hand, or pin a clearer picture.'],
    [{ enabled: false, status: 'pending' }, 'Automatic framing is not available yet; the default crop is used.']] as const) {
    await page.unrouteAll({ behavior: 'ignoreErrors' }); await fixture(page, { framing }); const drawer = await openPicture(page);
    await expect(drawer.getByText(text)).toBeVisible();
    expect(await previewScale(page)).toBeCloseTo(1, 2);
  }
});
