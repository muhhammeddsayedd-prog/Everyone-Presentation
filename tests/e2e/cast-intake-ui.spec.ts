import { expect, test, type Page, type Route } from '@playwright/test';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { checkCastFiles, parseCastIntakeCheck, type CastIntakePerson } from '../../packages/domain/src/cast-intake.ts';
import { openPeople } from './workspace-sheets';

// c18 Bring in cast: controlled HTTP/DOM proof with synthetic people only. The check endpoint runs the real domain check
// (packages/domain/src/cast-intake.ts) over fake library ports, so grouping and verdicts are the shipped rules; storage,
// identity and SQL are fakes (the replica SQL tests in tests/db/c18 cover those).
const project = 'c18e0000-0000-4000-8000-000000000001';
const workspace = 'c18e0000-0000-4000-8000-000000000002';
const storage = 'http://127.0.0.1:54321';
const K = 'c18e0000-0000-4000-8000-0000000000a1'; // Karim: known by name, his tape is new
const S = 'c18e0000-0000-4000-8000-0000000000a2'; // Samir: known by his tape's sha256, nothing new
const O1 = 'c18e0000-0000-4000-8000-0000000000b1'; const O2 = 'c18e0000-0000-4000-8000-0000000000b2'; // two namesakes
const NEW = 'c18e0000-0000-4000-8000-0000000000c1';
const person = (id: string, name: string, tapes = 1): CastIntakePerson => ({ candidate_id: id, name, name_ar: null, thumbnail_asset_id: null, tape_count: tapes });
const SAMIR_TAPE = Buffer.from('synthetic tape bytes: samir');
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

interface State { checks: number; started: { ref: string; action: string; candidate_id?: string; name?: string; gender?: string; has_tapes: boolean; maybe_same?: string[] }[];
  tapeSessions: { candidate_id: string; filename: string; batch_id: string }[]; photoSessions: { candidate_id: string; filename: string }[]; puts: string[]; photoCompletes: number; tapeCompletes: number;
  /** workspace_id sent with each start, tape and photo call (undefined = library only). */ workspaces: (string | undefined)[] }

async function fixture(page: Page): Promise<State> {
  const state: State = { checks: 0, started: [], tapeSessions: [], photoSessions: [], puts: [], photoCompletes: 0, tapeCompletes: 0, workspaces: [] };
  await page.route(`${storage}/**`, async (route: Route) => { state.puts.push(new URL(route.request().url()).pathname); await route.fulfill({ status: 200, json: { Key: 'ok' } }); });
  await page.route('**/api/**', async (route: Route) => {
    const request = route.request(); const url = new URL(request.url()); const path = url.pathname; const method = request.method();
    const ok = (data: unknown, status = 200) => route.fulfill({ status, json: { request_id: 'synthetic-c18', data } });
    const list = (data: unknown[]) => route.fulfill({ json: { request_id: 'synthetic-c18', data, page: { next_cursor: null } } });
    if (path === '/api/session') return ok({ mode: 'supabase', storage_origin: storage, actor: { id: 'synthetic-producer', name: 'Synthetic Producer', kind: 'internal',
      capabilities: ['projects.read', 'workspaces.read', 'workspaces.write', 'cast.read', 'cast.write', 'cast.upload'], upload_purposes: ['candidate_video'], upload_maximum_bytes: 268435456 }, actors: [] });
    if (path === `/api/v1/projects/${project}`) return ok({ id: project, name: 'Synthetic intake project', client_id: null, client_name: null, client_logo_asset_id: null,
      row_version: 1, client_row_version: null, casting_workspace_id: workspace, can_edit: true });
    if (path === `/api/v1/workspaces/${workspace}`) return ok({ id: workspace, project_id: project, title: 'Synthetic intake project', module: 'casting', active_output: 'selection',
      logo_asset_id: null, logo_placement: 'cover', row_version: 1, draft_revision: 1, has_unpublished_changes: false });
    if (path === '/api/v1/cast-intake/check' && method === 'POST') {
      state.checks++;
      const input = parseCastIntakeCheck(request.postDataJSON());
      const result = await checkCastFiles(input, {
        async searchNames(names) {
          return names.map(n => n.name === 'Karim Synthetic' ? { ref: n.ref, confidence: 'matched' as const, options: [person(K, 'Karim Synthetic')] }
            : n.name === 'Omar Ashraf Synthetic' ? { ref: n.ref, confidence: 'check' as const, options: [person(O1, 'Omar Ashraf Synthetic Attia'), person(O2, 'Omar Ashraf Synthetic Nour', 0)] }
            : { ref: n.ref, confidence: 'not_found' as const, options: [] });
        },
        async lookup(files) { return { hits: files.filter(f => f.sha256 === sha(SAMIR_TAPE)).map(f => ({ ref: f.ref, how: 'sha256' as const, candidate_ids: [S] })), tapes: [] }; },
        async people(ids) { return ids.map(id => person(id, 'Samir Synthetic')); },
      });
      return ok(result);
    }
    if (path === '/api/v1/cast-intake/start' && method === 'POST') {
      const body = request.postDataJSON() as { people: State['started']; workspace_id?: string }; state.started = body.people; state.workspaces.push(body.workspace_id);
      return ok({ batch_id: 'batch', people: body.people.map(p => ({ ref: p.ref, candidate_id: p.action === 'existing' ? p.candidate_id : NEW, created: p.action === 'new',
        project: p.has_tapes ? 'with_tape' : 'added', error: null })) });
    }
    if (path === '/api/v1/uploads' && method === 'POST') {
      const body = request.postDataJSON(); state.workspaces.push(body.workspace_id); state.tapeSessions.push({ candidate_id: body.candidate_id, filename: body.filename, batch_id: body.batch_id });
      // A session the server already holds as complete (a resumed batch), so no resumable transfer is needed here.
      return ok({ id: `upload-${state.tapeSessions.length}`, status: 'completed' }, 201);
    }
    const tapeDone = path.match(/^\/api\/v1\/uploads\/([^/]+)\/complete$/u);
    if (tapeDone && method === 'POST') { state.tapeCompletes++; return ok({ processing_job_id: `job-${tapeDone[1]}` }); }
    if (path === '/api/v1/candidate-photo-uploads' && method === 'POST') {
      const body = request.postDataJSON(); state.workspaces.push(body.workspace_id); state.photoSessions.push({ candidate_id: body.candidate_id, filename: body.filename }); const id = `photo-${state.photoSessions.length}`;
      return ok({ upload_id: id, status: 'open', original: { upload_url: `${storage}/storage/v1/object/upload/sign/candidate-photos/intake/${id}.jpg` },
        thumb: { upload_url: `${storage}/storage/v1/object/upload/sign/candidate-photos/intake/${id}-thumb.jpg` }, upload_headers: { 'x-upsert': 'false' } }, 201);
    }
    if (/^\/api\/v1\/candidate-photo-uploads\/[^/]+\/complete$/u.test(path) && method === 'POST') { state.photoCompletes++; return ok({ status: 'completed' }); }
    const job = path.match(/^\/api\/v1\/jobs\/([^/]+)$/u);
    if (job && method === 'GET') return ok({ id: job[1], workspace_id: workspace, kind: 'candidate_scan', status: 'running', stage: 'transcribe_candidate', attempt: 1, progress_completed: 0,
      progress_total: null, batch_id: null, input_asset_id: 'asset', resource_id: 'upload', error: null, created_at: '2026-12-16T09:00:00Z', updated_at: '2026-12-16T09:00:00Z', row_version: 1 });
    if (path === `/api/v1/workspaces/${workspace}/candidates` && method === 'GET') return list([]);
    if (path === `/api/v1/workspaces/${workspace}/candidate-uploads`) return list([]);
    if (path === '/api/v1/candidates' && method === 'GET') return list([]);
    if (method === 'GET' && /\/(roles|assignments|presentation-series|slots|scenes|media-repairs)$/u.test(path)) return list([]);
    return route.fulfill({ status: 404, json: { error: { code: 'CONTROLLED_ROUTE_UNAVAILABLE', message: 'Synthetic route unavailable.' } } });
  });
  return state;
}

/** A small real JPEG made by the browser (the sheet decodes photos to fingerprint and resize them). */
async function jpeg(page: Page, hue: number): Promise<Buffer> {
  const bytes = await page.evaluate(async h => {
    const canvas = new OffscreenCanvas(64, 80); const g = canvas.getContext('2d')!;
    const grad = g.createLinearGradient(0, 0, 64, 80); grad.addColorStop(0, `hsl(${h} 70% 30%)`); grad.addColorStop(1, `hsl(${(h + 120) % 360} 70% 70%)`);
    g.fillStyle = grad; g.fillRect(0, 0, 64, 80);
    return [...new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 })).arrayBuffer())];
  }, hue);
  return Buffer.from(bytes);
}

/** A synthetic folder on disk (a folder input needs a real directory); removed after each test. */
const made: string[] = [];
async function tree(files: Record<string, Buffer>): Promise<string> {
  const root = join(await mkdtemp(join(tmpdir(), 'eps-c18-')), 'Synthetic Batch'); made.push(dirname(root));
  for (const [path, bytes] of Object.entries(files)) { await mkdir(dirname(join(root, path)), { recursive: true }); await writeFile(join(root, path), bytes); }
  return root;
}
test.afterEach(async () => { for (const dir of made.splice(0)) await rm(dir, { recursive: true, force: true }); });

const lane = `/projects/${project}/casting/${workspace}/shortlist`;

test('a dropped folder uploads by itself: only new tapes and photos, an unsure person made new and linked', async ({ page }) => {
  const state = await fixture(page);
  await page.goto(lane);
  const people = await openPeople(page);
  await people.getByRole('button', { name: 'Bring in a folder' }).click();
  const sheet = page.getByRole('dialog', { name: 'Bring in cast' });
  await expect(sheet).toBeVisible();

  const tape = (text: string) => Buffer.from(`synthetic tape bytes: ${text}`);
  const folder = await tree({
    'Female/Rana Synthetic/IMG_0001.jpg': await jpeg(page, 10),
    'Female/Rana Synthetic/IMG_0002.jpg': await jpeg(page, 200),
    'Male/Karim Synthetic.mp4': tape('karim'),
    'Male/Samir Synthetic.mp4': SAMIR_TAPE,
    'Male/Omar Ashraf Synthetic.mp4': tape('omar'),
    'notes.txt': Buffer.from('not cast material'),
  });
  await sheet.getByLabel('Cast folder').setInputFiles(folder);

  // No sorting step and no upload button: after the check it goes straight to sending.
  await expect(sheet.getByRole('button', { name: 'Done' })).toBeVisible({ timeout: 30_000 });
  const summary = sheet.getByLabel('Summary');
  await expect(summary).toContainText('4 people');
  await expect(summary).toContainText('2 in the library');
  await expect(summary).toContainText('2 new');
  await expect(summary).toContainText('1 file already there');
  await expect(summary).not.toContainText('to check');
  await expect(sheet.getByRole('radiogroup')).toHaveCount(0);
  await expect(sheet.getByRole('button', { name: /^Upload /u })).toHaveCount(0);
  expect(state.checks).toBe(1);
  await expect(sheet.getByText('Everything new is uploading into the library.', { exact: false })).toBeVisible();
  await expect(sheet.getByText('4 of 4 files sent')).toBeVisible();

  // The namesake is reported as a probable duplicate, not asked about.
  const report = sheet.getByLabel('Probable duplicates');
  await expect(report).toContainText('1 new person may already be in the library.');
  await expect(report.getByRole('listitem')).toHaveText(/^Omar Ashraf Synthetic\s*may be\s*Omar Ashraf Synthetic Attia\s*Omar Ashraf Synthetic Nour$/u);

  // Samir's tape was already in the library: he joins the project, with no upload. Karim's tape goes to his profile;
  // Omar becomes a new person linked to both namesakes; the gender folders are applied to new people.
  expect(state.started.map(p => [p.action, p.candidate_id ?? p.name, p.has_tapes]).sort()).toEqual([
    ['existing', K, true], ['existing', S, false], ['new', 'Omar Ashraf Synthetic', true], ['new', 'Rana Synthetic', false]].sort());
  expect(state.started.find(p => p.name === 'Omar Ashraf Synthetic')?.maybe_same).toEqual([O1, O2]);
  expect(state.started.find(p => p.name === 'Omar Ashraf Synthetic')?.gender).toBe('male');
  expect(state.started.find(p => p.name === 'Rana Synthetic')?.gender).toBe('female');
  expect(state.started.find(p => p.name === 'Rana Synthetic')?.maybe_same).toBeUndefined();
  expect(state.tapeSessions.map(s => [s.candidate_id, s.filename]).sort()).toEqual([[K, 'Karim Synthetic.mp4'], [NEW, 'Omar Ashraf Synthetic.mp4']].sort());
  expect(new Set(state.tapeSessions.map(s => s.batch_id)).size).toBe(1);
  expect(state.tapeCompletes).toBe(2);
  expect(state.photoSessions.map(s => s.candidate_id)).toEqual([NEW, NEW]);
  expect(state.puts).toHaveLength(4); // original and thumbnail per photo
  expect(state.photoCompletes).toBe(2);
  // Every call names the project.
  expect(state.workspaces.length).toBe(5);
  expect(state.workspaces.every(id => id === workspace)).toBe(true);
});

test('in the Library one button adds what is new, with no project', async ({ page }) => {
  const state = await fixture(page);
  await page.goto('/library/cast');
  await page.getByRole('button', { name: 'Bring in cast' }).click();
  const sheet = page.getByRole('dialog', { name: 'Bring in cast' });
  await sheet.getByLabel('Cast folder').setInputFiles(await tree({
    'Female/Rana Synthetic/IMG_0001.jpg': await jpeg(page, 10),
    'Male/Karim Synthetic.mp4': Buffer.from('synthetic tape bytes: karim'),
    'Male/Samir Synthetic.mp4': SAMIR_TAPE,
  }));
  await expect(sheet.getByLabel('Summary')).toContainText('2 in the library', { timeout: 30_000 });
  // Nothing is sent until the person presses Add.
  const add = sheet.getByRole('button', { name: 'Add 1 new person to the library' });
  await expect(add).toBeVisible();
  await expect(sheet.getByLabel('Ready to add')).toContainText('1 new profile · new files for 1 person already here · 1 tape · 1 photo');
  await expect(sheet.getByText('Open a project to bring these people in', { exact: false })).toHaveCount(0);
  expect(state.started).toHaveLength(0);
  expect(state.tapeSessions).toHaveLength(0);

  await add.click();
  await expect(sheet.getByRole('button', { name: 'Done' })).toBeVisible({ timeout: 30_000 });
  await expect(sheet.getByText('2 of 2 files sent')).toBeVisible();
  await expect(sheet.getByLabel('Upload')).not.toContainText('project');
  // Samir (already there, nothing new) is not sent; Rana is created, Karim's new tape goes to his profile.
  expect(state.started.map(p => [p.action, p.candidate_id ?? p.name]).sort()).toEqual([['existing', K], ['new', 'Rana Synthetic']].sort());
  expect(state.tapeSessions.map(s => s.candidate_id)).toEqual([K]);
  expect(state.photoSessions.map(s => s.candidate_id)).toEqual([NEW]);
  // No call names a project.
  expect(state.workspaces).toEqual([undefined, undefined, undefined]);
});

test('in the Library, when nothing is new, there is no add path: only Done', async ({ page }) => {
  const state = await fixture(page);
  await page.goto('/library/cast');
  await page.getByRole('button', { name: 'Bring in cast' }).click();
  const sheet = page.getByRole('dialog', { name: 'Bring in cast' });
  await sheet.getByLabel('Cast folder').setInputFiles(await tree({ 'Male/Samir Synthetic.mp4': SAMIR_TAPE }));
  await expect(sheet.getByLabel('Summary')).toContainText('1 in the library', { timeout: 30_000 });
  await expect(sheet.getByText('Nothing new to bring in', { exact: false })).toBeVisible();
  await expect(sheet.getByRole('button', { name: /^Add /u })).toHaveCount(0);
  await expect(sheet.getByLabel('Ready to add')).toHaveCount(0);
  await expect(sheet.getByText('files sent', { exact: false })).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Done' }).click();
  await expect(sheet).toHaveCount(0);
  expect(state.started).toHaveLength(0);
});
