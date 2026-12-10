import test from 'node:test';
import { assertOperationInput } from './journey-contract.ts';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import type { JourneyContext, OperationCall, PackageState } from '../../apps/web/lib/journey/context.ts';
import { checkExport, exportPresentation } from '../../apps/web/lib/journey/export.ts';
import { bringInFile } from '../../apps/web/lib/journey/files.ts';
import { directDownloadUrl, fetchRemoteFile, publicAddress, sniffType } from '../../apps/web/lib/remote-fetch.ts';

const KEY = 'export-key-0123456789'; const W = 'workspace-1';
type Handler = (input: Record<string, unknown>) => unknown;
function fake(handlers: Record<string, Handler>, extra: Partial<JourneyContext> = {}) {
  const calls: { name: string; input: Record<string, unknown> }[] = [];
  const call: OperationCall = async (name, input = {}) => {
    calls.push({ name, input });
    assertOperationInput(name, input); // EPS-02: every internal call must match the schema of the operation it names
    const handler = handlers[name];
    if (!handler) throw new Error(`unexpected ${name}`);
    const value = handler(input) as { data?: unknown };
    return (value && typeof value === 'object' && 'data' in value ? value : { data: value, page: { next_cursor: null } }) as never;
  };
  const ctx: JourneyContext = { call, images: { photo: async () => new Uint8Array(), media: async () => sharp({ create: { width: 80, height: 100, channels: 3, background: '#335577' } }).jpeg().toBuffer() },
    appOrigin: 'https://studio.example', ...extra };
  return { ctx, calls };
}
const series = { id: 's1', workspace_id: W, output_type: 'selection', archived: false, audience_snapshot: { scope: 'external' }, template_version: '1.4.5', latest_ready_version_id: 'v1' };

test('export follows measuring and rendering, then answers a Studio download link; blocked lanes say why', async () => {
  const states: PackageState[] = [
    { state: 'measuring', series_id: 's1', version_id: null, version_no: null, job_id: 'fit', download: null, blocking: [] },
    { state: 'rendering', series_id: 's1', version_id: 'v9', version_no: 3, job_id: 'render', download: null, blocking: [] },
    { state: 'ready', series_id: 's1', version_id: 'v9', version_no: 3, job_id: 'render', download: { filename: 'Juice.pptx' }, blocking: [] }];
  const keys: string[] = []; let clock = 0;
  const { ctx } = fake({ list_presentation_series: () => [series], get_workspace: () => ({ draft_revision: 1 }), get_job: () => ({ status: 'succeeded', error: null }) },
    { packageLane: async (_s, _f, key) => { keys.push(key); return states.shift()!; }, sleep: async ms => { clock += ms; }, now: () => clock });
  const done = await exportPresentation(ctx, W, { lane: 'selection', format: 'pptx' }, KEY);
  assert.equal(done.status, 'ready');
  assert.equal(done.download_url, 'https://studio.example/download/v9?format=pptx');
  assert.equal(new Set(keys).size, 3, 'each packaging round has its own derived key');
  const blocked = fake({ list_presentation_series: () => [series], get_workspace: () => ({ draft_revision: 1 }), get_workspace_summary: () => ({ assignment_count: { shortlist: 4, selection: 2, final: 0 } }), }, { packageLane: async () => ({ state: 'blocked', series_id: 's1', version_id: null, version_no: null, job_id: null, download: null,
    blocking: [{ code: 'LAYOUT_OVERFLOW', message: '2 texts do not fit.', entity_id: null }] }) });
  const refused = await exportPresentation(blocked.ctx, W, { format: 'pdf' }, KEY);
  assert.equal(refused.status, 'blocked'); assert.match(refused.summary, /2 texts do not fit/u);
  let t = 0;
  const slow = fake({ list_presentation_series: () => [series], get_workspace: () => ({ draft_revision: 1 }), get_workspace_summary: () => ({ assignment_count: { shortlist: 4, selection: 2, final: 0 } }), get_job: () => ({ status: 'running', error: null }) },
    { packageLane: async () => ({ state: 'rendering', series_id: 's1', version_id: 'v9', version_no: 3, job_id: 'render', download: null, blocking: [] }), sleep: async ms => { t += ms; }, now: () => t });
  const pending = await exportPresentation(slow.ctx, W, {}, KEY);
  assert.equal(pending.status, 'pending'); assert.equal(pending.next_actions[0].tool, 'wait_for_job');
  await assert.rejects(exportPresentation(slow.ctx, W, { format: 'docx' }, KEY), { code: 'VALIDATION_FAILED' });
});

test('check_export outlines the slides, flags missing pictures and a changed draft, and draws the slide pictures', async () => {
  const slide = (order: number, name: string, frames: string[]) => ({ order, kind: 'candidate', role_label: 'Mother', slot_label: 'Mother 1', position: 'main', candidate_id: `c${order}`,
    fields: { name_or_id: name, age_or_range: '40', city: null }, frame_asset_ids: frames, video_asset_id: null });
  const { ctx } = fake({
    list_presentation_series: () => [series],
    get_version: () => ({ id: 'v1', series_id: 's1', version_no: 2, status: 'ready', input_fingerprint: 'old', template_version: '1.4.5', created_at: '2026-12-06T00:00:00Z',
      slides: [slide(2, 'Omar', []), slide(1, 'Mona', ['f1'])] }),
    get_workspace_review: () => ({ input_fingerprint: 'new', issues: [{ code: 'MISSING_PICTURE', severity: 'blocking', message: 'Omar has no picture.', entity_id: null }], fit: { status: 'measured', overflows: [] } }),
  });
  const check = await checkExport(ctx, { workspace_id: W, lane: 'selection' });
  assert.deepEqual(check.slides.map(row => row.person), ['Mona', 'Omar']);
  assert.deepEqual(check.slides[0].fields, { name_or_id: 'Mona', age_or_range: '40' });
  assert.deepEqual(check.missing_pictures, ['Omar']); assert.equal(check.up_to_date, false);
  assert.ok(check.image); assert.deepEqual(check.legend.map(row => row.number), [1]);
  assert.equal(check.next_actions[0].tool, 'export');
});

test('bring_in_file imports a shared breakdown (PUT) and a tape (TUS), sets a logo, refuses wrong types, and offers the upload page without a link', async () => {
  const transfers: string[] = [];
  const files = (mimeType: string, filename = 'brief.pdf') => ({ fetch: async () => ({ bytes: new Uint8Array([37, 80, 68, 70]), mimeType, filename, sourceHost: 'drive.usercontent.google.com' }),
    put: async () => { transfers.push('put'); }, tus: async () => { transfers.push('tus'); } });
  const handlers = (protocol: string): Record<string, Handler> => ({
    get_workspace: () => ({ id: W, project_id: 'p1', row_version: 4, active_output: 'shortlist' }),
    create_upload_session: () => ({ id: 'u1', asset_id: 'a1', protocol, upload_url: 'https://x.storage.supabase.co/put', upload_headers: {} }),
    complete_upload: input => ({ asset: { id: 'a1' }, processing_job_id: (input.body as { start_processing: boolean }).start_processing ? 'job-1' : null, status: 'ready' }),
    update_workspace: () => ({}),
  });
  const breakdown = fake(handlers('signed_put'), { files: files('application/pdf') });
  const read = await bringInFile(breakdown.ctx, W, { kind: 'breakdown', link: 'https://drive.google.com/file/d/abcdefghijklmnop/view' }, KEY);
  assert.equal(read.job_id, 'job-1'); assert.equal(read.next_actions[0].tool, 'wait_for_job');
  const session = breakdown.calls.find(row => row.name === 'create_upload_session')!.input.body as Record<string, unknown>;
  assert.equal(session.purpose, 'specs'); assert.equal(session.size_bytes, 4); assert.match(String(session.sha256), /^[a-f0-9]{64}$/u);
  const tape = fake(handlers('tus'), { files: files('video/mp4', 'tape.mp4') });
  await bringInFile(tape.ctx, W, { kind: 'video', link: 'https://www.dropbox.com/s/x/tape.mp4?dl=0', candidate_id: 'c1' }, KEY);
  assert.deepEqual(transfers, ['put', 'tus']);
  const logo = fake(handlers('signed_put'), { files: files('image/png', 'logo.png') });
  await bringInFile(logo.ctx, W, { kind: 'agency_logo', link: 'https://example.com/logo.png' }, KEY);
  assert.deepEqual(logo.calls.find(row => row.name === 'update_workspace')!.input.body, { row_version: 4, agency_logo_asset_id: 'a1' });
  await assert.rejects(bringInFile(fake(handlers('signed_put'), { files: files('video/mp4') }).ctx, W, { kind: 'logo', link: 'https://example.com/a' }, KEY), { code: 'VALIDATION_FAILED' });
  await assert.rejects(bringInFile(breakdown.ctx, W, { kind: 'supporting_file', link: 'https://example.com/a' }, KEY), { code: 'VALIDATION_FAILED' });
  const page = await bringInFile(fake(handlers('signed_put')).ctx, W, { kind: 'video' }, KEY);
  assert.equal(page.upload_page, 'https://studio.example/projects/p1/casting/workspace-1/shortlist');
});

test('remote fetch: share links become direct downloads; only public https addresses; types come from the bytes', async () => {
  assert.equal(directDownloadUrl('https://drive.google.com/file/d/1AbCdEfGhIjKlMn/view?usp=sharing').href, 'https://drive.usercontent.google.com/download?id=1AbCdEfGhIjKlMn&export=download&confirm=t');
  assert.equal(directDownloadUrl('https://www.dropbox.com/s/abc/tape.mp4?dl=0').searchParams.get('dl'), '1');
  for (const bad of ['http://example.com/a', 'https://user:pw@example.com/a', 'https://example.com:8443/a', 'file:///etc/passwd', 'not a link']) assert.throws(() => directDownloadUrl(bad), bad);
  for (const address of ['10.0.0.5', '127.0.0.1', '169.254.169.254', '172.20.1.1', '192.168.1.1', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1']) assert.equal(publicAddress(address), false, address);
  for (const address of ['8.8.8.8', '142.250.72.14', '2606:4700::1111']) assert.equal(publicAddress(address), true, address);
  assert.equal(sniffType(new TextEncoder().encode('%PDF-1.7')), 'application/pdf');
  assert.equal(sniffType(new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x71, 0x74, 0, 0])), 'video/quicktime');
  assert.equal(sniffType(new TextEncoder().encode('<html>'), 'text/html'), null);
  await assert.rejects(fetchRemoteFile('https://127.0.0.1/file.pdf', 1024), { code: 'IMPORT_LINK_FAILED' });
  await assert.rejects(fetchRemoteFile('https://localhost/file.pdf', 1024), { code: 'IMPORT_LINK_FAILED' });
});
