import test from 'node:test';
import assert from 'node:assert/strict';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { DomainError, parseProjectFolderQuery, projectFolderItemDto, type Actor } from '@eps/domain';
import { centralRpcError } from '../../packages/central/src/errors.ts';
import { projectDto } from '../../packages/central/src/dto.ts';
import { assertOperationInput } from './journey-contract.ts';
import type { JourneyContext, OperationCall } from '../../apps/web/lib/journey/context.ts';
import { findProject, jobReport, projectStatus, STALL_AFTER_MS } from '../../apps/web/lib/journey/projects.ts';
import { archiveProject, labelProject } from '../../apps/web/lib/journey/lifecycle.ts';
import { bringInFile, fileRefusal, uploadPlace } from '../../apps/web/lib/journey/files.ts';
import { handleJourneyRequest } from '../../apps/web/lib/journey-http.ts';
import { capabilitySentence, contactsFrom, explainRefusal, refusalScope, SAY } from '../../apps/web/lib/mcp-refusals.ts';
import { mcpErrorText } from '../../apps/web/lib/mcp-error-text.ts';
import { createStudioMcpServer, type McpServices } from '../../apps/web/lib/mcp.ts';
import { syntheticMcpStudio } from '../fixtures/mcp-capabilities.ts';

/* Cycle 14 platform (Breadfast test): refusal texts say what to tell the person, project_status reports failed and
 * stalled work, and projects can be archived (Projects page archive) and labelled test. */

type Handler = (input: Record<string, unknown>) => unknown;
function fake(handlers: Record<string, Handler>, extra: Partial<JourneyContext> = {}) {
  const calls: { name: string; input: Record<string, unknown> }[] = [];
  const call: OperationCall = async (name, input = {}) => {
    calls.push({ name, input });
    assertOperationInput(name, input);
    const handler = handlers[name];
    if (!handler) throw new DomainError('CAPABILITY_REQUIRED', `not permitted: ${name}`, 403);
    const value = handler(input) as { data?: unknown; page?: unknown };
    return (value && typeof value === 'object' && 'data' in value ? value : { data: value, page: { next_cursor: null } }) as never;
  };
  const ctx: JourneyContext = { call, images: { photo: async () => new Uint8Array(), media: async () => new Uint8Array() }, ...extra };
  return { ctx, calls };
}
const KEY = 'k'.repeat(24);
const folder = (over: Record<string, unknown> = {}) => ({ id: 'p1', name: 'Breadfast', client_id: null, client_name: null, client_logo_asset_id: null, row_version: 3,
  client_row_version: null, casting_workspace_id: 'w1', can_edit: true, folder: { color_key: null, pinned: false, pinned_at: null, archived: false, archived_at: null,
    group_id: null, sort_key: null, row_version: 2 }, workspace_updated_at: null, presentations: [], presentation_count: 0, matched_presentation_ids: [], labels: [], ...over });

/* ------------------------------------------------------------------ refusal texts */

test('refusal text: a missing capability names the project managers and editors, with a ready sentence', async () => {
  const envelope = { request_id: 'r1', error: { code: 'CAPABILITY_REQUIRED', message: 'Nothing was changed: this needs projects.write, which your account does not have.',
    details: { capability: 'projects.write' }, retryable: false } };
  const seen: unknown[] = [];
  const out = await explainRefusal(envelope, { project_id: 'p1', body: { row_version: 1 } }, async scope => { seen.push(scope); return [{ name: 'Sara', role: 'manager' }, { name: 'Omar', role: 'editor' }]; });
  assert.deepEqual(seen, [{ projectId: 'p1' }]);
  const error = out.error as { message: string; details: Record<string, unknown> };
  assert.equal(error.details.say, "Your account can't change the project (its name, client, archive or labels) here. Ask Sara (project manager) or Omar (editor) to do it, or ask the Studio administrator to give your account that access.");
  assert.deepEqual(error.details.can_do, [{ name: 'Sara', role: 'manager' }, { name: 'Omar', role: 'editor' }]);
  assert.equal(error.message, `Nothing was changed: this needs projects.write, which your account does not have. Tell the person: "${error.details.say}"`);
  // The text an MCP client shows carries the sentence and the names.
  const text = JSON.parse(mcpErrorText(out, true)) as { error: { message: string; details: Record<string, unknown> } };
  assert.equal(text.error.details.say, error.details.say); assert.deepEqual(text.error.details.can_do, error.details.can_do);
});

test('refusal text: without anyone to name (or when the lookup fails) it points at a producer or the Studio administrator', async () => {
  const envelope = { request_id: 'r2', error: { code: 'CAPABILITY_REQUIRED', message: 'Nothing was changed: this needs presentations.generate, review_links.manage, which your account does not have.',
    details: { capability: 'presentations.generate', capabilities: ['presentations.generate', 'review_links.manage'] }, retryable: false } };
  const out = await explainRefusal(envelope, { workspace_id: 'w1' }, async () => { throw new Error('members unavailable'); });
  const details = (out.error as { details: Record<string, unknown> }).details;
  assert.equal(details.say, "Your account can't export or build the presentation and share links with the client here. Ask a producer or the Studio administrator (the workspace owner) to do it, or to give your account that access.");
  assert.deepEqual(details.can_do, []);
  assert.equal(capabilitySentence(['workspaces.write'], []), "Your account can't make this change in the presentation here. Ask a producer or the Studio administrator (the workspace owner) to do it, or to give your account that access.");
});

test('refusal text: client refusals say the real cause and what to tell the person; other errors are left alone', async () => {
  for (const code of ['CLIENT_NOT_LINKED', 'CLIENT_WRITE_NOT_GRANTED', 'CLIENT_LOGO_NOT_READY']) {
    const central = centralRpcError({ code: 'P0001', message: code, details: JSON.stringify({ message: 'x', status: 409 }) });
    assert.equal(central.code, code);
    const out = await explainRefusal({ request_id: 'r', error: { code, message: central.message, details: {}, retryable: false } }, { project_id: 'p1' });
    const error = out.error as { message: string; details: { say: string } };
    assert.equal(error.details.say, SAY[code]);
    assert.ok(error.message.startsWith('Nothing was changed:'), code);
  }
  assert.equal(centralRpcError({ code: 'P0001', message: 'CLIENT_NOT_LINKED' }).status, 409);
  assert.match(centralRpcError({ code: 'P0001', message: 'CLIENT_NOT_LINKED' }).message, /no client record linked.*bring_in_file with kind logo.*ask a producer to link it/su);
  assert.equal(centralRpcError({ code: 'P0001', message: 'CLIENT_WRITE_NOT_GRANTED' }).status, 403);
  const stale = centralRpcError({ code: 'P0001', message: 'STALE_CLIENT_VERSION', details: JSON.stringify({ message: 'x', status: 409, current_row_version: 7 }) });
  assert.deepEqual([stale.code, stale.status, stale.details], ['STALE_CLIENT_VERSION', 409, { current_row_version: 7 }]);
  assert.match(stale.message, /Read the project again \(get_project\) and send its client_row_version as expected_client_row_version/u);
  const untouched = { request_id: 'r', error: { code: 'STALE_RESOURCE_VERSION', message: 'm', details: {}, retryable: false } };
  assert.equal(await explainRefusal(untouched, {}), untouched);
});

test('refusal scope and contacts: ids come from the arguments or the body; managers first, never the caller or hidden names', () => {
  assert.deepEqual(refusalScope({ workspace_id: 'w1', body: { project_id: 'p1' } }), { projectId: 'p1', workspaceId: 'w1' });
  assert.deepEqual(refusalScope({ body: { workspace_id: '../x' } }), {});
  const member = (name: string, role: string, extra: Record<string, unknown> = {}) => ({ name, role, status: 'active', is_self: false, ...extra });
  assert.deepEqual(contactsFrom([member('Viewer', 'viewer'), member('Ed', 'editor'), member('Me', 'manager', { is_self: true }), member('Member', 'manager'),
    member('Old', 'manager', { status: 'expired' }), member('Mona', 'manager')]), [{ name: 'Mona', role: 'manager' }, { name: 'Ed', role: 'editor' }]);
});

test('MCP: a tool refused up front names who can do it (members read with the caller\'s own access)', async () => {
  const actor: Actor = { principal_id: 'synthetic-producer' };
  const lookups: string[] = [];
  const services = { studio: syntheticMcpStudio(actor.principal_id), candidates: {}, specs: {}, jobs: {},
    members: { async listProjectMembers(_who: Actor, projectId: string) { lookups.push(projectId);
      return { project_id: projectId, can_manage: false, invitations: [], members: [{ name: 'Sara', role: 'manager', status: 'active', is_self: false }] }; } } } as unknown as McpServices;
  const server = createStudioMcpServer(actor, services, { allowedCapabilities: ['projects.read', 'workspaces.read'] });
  const client = new Client({ name: 'cycle14-refusal', version: '1.0.0' });
  const [a, b] = InMemoryTransport.createLinkedPair(); await server.connect(a); await client.connect(b);
  try {
    const result = await client.callTool({ name: 'update_project', arguments: { project_id: 'p1', idempotency_key: KEY, body: { row_version: 1, client_name: 'Breadfast' } } });
    assert.equal(result.isError, true);
    const error = (result.structuredContent as { error: { code: string; message: string; details: Record<string, unknown> } }).error;
    assert.equal(error.code, 'CAPABILITY_REQUIRED');
    assert.deepEqual(lookups, ['p1']);
    assert.deepEqual(error.details.can_do, [{ name: 'Sara', role: 'manager' }]);
    assert.match(error.message, /Tell the person: "Your account can't change the project .* Ask Sara \(project manager\) to do it/u);
  } finally { await client.close(); await server.close(); }
});

/* ------------------------------------------------------------------ file refusals */

test('bring_in_file: every file refusal carries the upload page and a sentence for the person', async () => {
  const workspace = { id: 'w1', project_id: 'p1', row_version: 1, active_output: 'selection' };
  const files = { fetch: async () => ({ bytes: new Uint8Array(10), mimeType: 'application/zip', filename: 'logo.zip', sourceHost: 'drive.google.com' }),
    put: async () => undefined, tus: async () => undefined };
  const { ctx } = fake({ get_workspace: () => workspace }, { appOrigin: 'https://studio.example', files });
  const page = 'https://studio.example/projects/p1/casting/w1/selection';
  const wrongType = await bringInFile(ctx, 'w1', { kind: 'logo', link: 'https://drive.google.com/file/d/x' }, KEY).then(() => null, (error: DomainError) => error);
  assert.equal(wrongType?.code, 'VALIDATION_FAILED');
  assert.equal(wrongType?.details?.upload_page, page);
  assert.equal(wrongType?.details?.say, `I couldn't bring the logo in (That is a application/zip file; logo accepts PNG, JPEG or WebP). Please upload it yourself here: ${page} (the logo card in Project settings), or share a Google Drive or Dropbox link that anyone with the link can open.`);
  assert.match(wrongType!.message, /Tell the person: "I couldn't bring the logo in/u);
  const unreachable = fake({ get_workspace: () => workspace }, { appOrigin: 'https://studio.example',
    files: { ...files, fetch: async () => { throw new DomainError('IMPORT_LINK_FAILED', 'The link took too long to download.', 504); } } });
  const failed = await bringInFile(unreachable.ctx, 'w1', { kind: 'breakdown', link: 'https://example.com/brief.pdf' }, KEY).then(() => null, (error: DomainError) => error);
  assert.equal(failed?.code, 'IMPORT_LINK_FAILED'); assert.equal(failed?.status, 504);
  assert.equal(failed?.details?.upload_page, 'https://studio.example/projects/p1/start');
  assert.match(String(failed?.details?.say), /^I couldn't bring the breakdown in \(The link took too long to download\)\. Please upload it yourself here: https:\/\/studio\.example\/projects\/p1\/start \(the breakdown step\)/u);
  const badKind = await bringInFile(ctx, 'w1', { kind: 'photo' }, KEY).then(() => null, (error: DomainError) => error);
  assert.equal(badKind?.details?.upload_page, page);
  // Access refusals keep their own text (the permission enrichment names who can act).
  const denied = new DomainError('CAPABILITY_REQUIRED', 'no', 403);
  assert.equal(fileRefusal(denied, uploadPlace('', workspace, 'video'), 'video'), denied);
  // The projection keeps the page for clients that read only the text.
  const text = JSON.parse(mcpErrorText({ request_id: 'r', error: { code: 'VALIDATION_FAILED', message: wrongType!.message, details: wrongType!.details } })) as { error: { details: Record<string, unknown> } };
  assert.equal(text.error.details.upload_page, page); assert.equal(text.error.details.say, wrongType?.details?.say);
});

/* ------------------------------------------------------------------ project_status jobs */

test('project_status: queued, retrying, running, stalled, waiting and failed (24 h) jobs are reported separately', async () => {
  const now = Date.parse('2026-12-07T12:00:00Z');
  const at = (minutesAgo: number) => new Date(now - minutesAgo * 60_000).toISOString();
  const job = (id: string, kind: string, status: string, extra: Record<string, unknown> = {}) => ({ id, kind, status, stage: 'run', progress_completed: null, progress_total: null,
    created_at: at(120), updated_at: at(1), attempt: 0, error: null, ...extra });
  const report = jobReport({
    queued: [job('q1', 'specs_extract', 'queued'), job('q2', 'portrait_framing', 'queued', { attempt: 1, error: { code: 'PROCESSING_FAILED', details: { reason_code: 'FACE_NOT_FOUND' } } })],
    running: [job('r1', 'review_fit', 'running', { progress_completed: 2, progress_total: 5 }), job('r2', 'presentation_render', 'running', { updated_at: at(12) })],
    waiting: [job('w1', 'candidate_scan', 'waiting_for_input')],
    failed: [...Array.from({ length: 3 }, (_, i) => job(`f${i}`, 'portrait_framing', 'failed', { updated_at: at(30 + i), error: { code: 'PROCESSING_FAILED', message: 'Framing failed.' } })),
      job('f9', 'presentation_render', 'failed', { updated_at: at(90), error: { code: 'RENDER_TIMEOUT' }, can_retry: true }),
      job('old', 'portrait_framing', 'failed', { updated_at: at(25 * 60), error: { code: 'PROCESSING_FAILED' } })],
  }, now);
  assert.deepEqual(report.groups.queued.map(row => row.job_id), ['q1']);
  assert.deepEqual(report.groups.retrying.map(row => [row.job_id, row.note]), [['q2', 'retrying after FACE_NOT_FOUND (attempt 2)']]);
  assert.deepEqual(report.groups.running.map(row => [row.job_id, row.progress]), [['r1', '2/5']]);
  assert.deepEqual(report.groups.stalled.map(row => [row.job_id, row.note]), [['r2', 'stalled: no word from the worker for 12 minutes']]);
  assert.deepEqual(report.groups.waiting_for_input.map(row => row.job_id), ['w1']);
  assert.equal(report.failed_last_24h.total, 4);
  assert.deepEqual(report.failed_last_24h.by_kind, [{ kind: 'portrait_framing', count: 3, reasons: [{ code: 'PROCESSING_FAILED', count: 3 }] },
    { kind: 'presentation_render', count: 1, reasons: [{ code: 'RENDER_TIMEOUT', count: 1 }] }]);
  assert.equal(report.failed_last_24h.latest[0].job_id, 'f0');
  assert.equal(report.line, 'Jobs: 1 job queued; 1 job retrying (FACE_NOT_FOUND); 1 job running; 1 job stalled (presentation render); 1 job waiting for input; '
    + '4 failed in the last 24 h (portrait framing 3: PROCESSING_FAILED; presentation render 1: RENDER_TIMEOUT).');
  assert.ok(STALL_AFTER_MS >= 3 * 90_000, 'longer than a stage lease (90 s) renewed by heartbeats');
  // A lease, when a later Job contract carries it, decides instead of the updated_at heuristic.
  const leased = jobReport({ queued: [], running: [job('r3', 'export', 'running', { updated_at: at(30), lease_expires_at: at(-1) })], waiting: [], failed: [] }, now);
  assert.equal(leased.groups.running.length, 1);
});

test('project_status reads waiting and failed jobs and says what failed in its summary', async () => {
  const now = Date.parse('2026-12-07T12:00:00Z');
  const { ctx, calls } = fake({
    get_project: () => ({ id: 'p1', name: 'Breadfast', client_name: null, casting_workspace_id: 'w1', can_edit: true }),
    get_workspace: () => ({ id: 'w1', title: 'Breadfast', active_output: 'shortlist', row_version: 1, draft_revision: 1, has_unpublished_changes: false }),
    get_workspace_summary: () => ({ roles_needing_clarification: 0, project_candidate_count: 130, unreviewed_candidate_count: 0, open_slot_count: 0, assignment_count: { shortlist: 130, selection: 0, final: 0 } }),
    list_roles: () => [], list_presentation_series: () => [], list_review_links: () => [], list_assignments: () => [],
    list_jobs: input => input.status === 'failed' ? Array.from({ length: 169 }, (_, i) => ({ id: `f${i}`, kind: 'portrait_framing', status: 'failed', stage: 'frame',
      progress_completed: null, progress_total: null, created_at: '2026-12-07T10:00:00Z', updated_at: '2026-12-07T10:30:00Z', error: { code: 'PROCESSING_FAILED' } })) : [],
  }, { now: () => now });
  // c19: 130 people answers counts by default; the failed-jobs report is in view full.
  const status = await projectStatus(ctx, { project_id: 'p1', view: 'full' });
  assert.deepEqual(calls.filter(row => row.name === 'list_jobs').map(row => row.input.status).sort(), ['failed', 'queued', 'running', 'waiting_for_input']);
  assert.equal(status.failed_last_24h?.total, 169);
  assert.match(status.summary, /Jobs: 169 failed in the last 24 h \(portrait framing 169: PROCESSING_FAILED\)\./u);
  assert.ok(status.next_actions.some(action => action.tool === 'read_operation' && (action.arguments as { arguments: { status: string } }).arguments.status === 'failed'));
});

/* ------------------------------------------------------------------ archive and the test label */

test('archive_project archives through the Projects page archive and restores; an archived one is left as is', async () => {
  let state = folder();
  const { ctx, calls } = fake({
    list_project_folders: input => { assert.deepEqual(input, { project_id: 'p1', limit: 1 }); return [state]; },
    update_project_folder: input => { const body = input.body as { row_version: number; archived: boolean };
      assert.equal(body.row_version, state.folder.row_version);
      state = folder({ folder: { ...state.folder, archived: body.archived, archived_at: body.archived ? '2026-12-07T12:00:00Z' : null, row_version: body.row_version + 1 } }); return state; },
  });
  const archived = await archiveProject(ctx, 'p1', {}, KEY);
  assert.equal(archived.status, 'archived'); assert.equal(archived.project.archived, true);
  assert.match(archived.summary, /left Projects and find_project for everyone/u);
  assert.deepEqual(archived.next_actions[0], { tool: 'archive_project', arguments: { project_id: 'p1', body: { restore: true } }, why: 'Bring it back (send a new idempotency_key).' });
  const again = await archiveProject(ctx, 'p1', {}, KEY);
  assert.equal(again.status, 'unchanged');
  const restored = await archiveProject(ctx, 'p1', { restore: true }, 'r'.repeat(24));
  assert.equal(restored.status, 'restored'); assert.equal(restored.project.archived, false);
  assert.equal(calls.filter(row => row.name === 'update_project_folder').length, 2);
  await assert.rejects(archiveProject(ctx, 'p1', { delete: true }, KEY), /takes only restore/u);
});

test('archive_project and label_project refuse clearly when the project cannot be changed or is not visible', async () => {
  const readOnly = fake({ list_project_folders: () => [folder({ can_edit: false })] });
  await assert.rejects(archiveProject(readOnly.ctx, 'p1', {}, KEY), (error: DomainError) => error.code === 'CAPABILITY_REQUIRED' && error.details?.project_id === 'p1'
    && /you can see "Breadfast" but cannot change it, so you cannot archive it/u.test(error.message));
  assert.equal(readOnly.calls.some(row => row.name === 'update_project_folder'), false);
  const missing = fake({ list_project_folders: () => [] });
  await assert.rejects(labelProject(missing.ctx, 'p1', {}, KEY), (error: DomainError) => error.code === 'RESOURCE_NOT_FOUND' && /find_project \(archived: true/u.test(error.message));
});

test('label_project adds and takes off the test label through set_project_label', async () => {
  let state = folder();
  const { ctx, calls } = fake({ list_project_folders: () => [state],
    set_project_label: input => { const body = input.body as { label: string; on: boolean }; state = folder({ labels: body.on ? ['test'] : [] }); return state; } });
  const on = await labelProject(ctx, 'p1', {}, KEY);
  assert.equal(on.status, 'labelled'); assert.deepEqual(on.project.labels, ['test']);
  assert.deepEqual(calls.find(row => row.name === 'set_project_label')?.input.body, { label: 'test', on: true });
  assert.equal(on.next_actions[0].tool, 'archive_project');
  assert.equal((await labelProject(ctx, 'p1', { label: 'test' }, KEY)).status, 'unchanged');
  const off = await labelProject(ctx, 'p1', { on: false }, 'o'.repeat(24));
  assert.equal(off.status, 'unlabelled'); assert.deepEqual(off.project.labels, []);
  await assert.rejects(labelProject(ctx, 'p1', { label: 'demo' }, KEY), /only project label is test/u);
});

test('find_project leaves archived projects out, lists them on request, filters by label, and falls back without folders', async () => {
  const { ctx, calls } = fake({ list_project_folders: input => input.view === 'archived' ? [folder({ folder: { ...folder().folder, archived: true, archived_at: '2026-12-06T11:00:00Z' } })]
    : [folder({ labels: ['test'] })] });
  const active = await findProject(ctx, { q: 'breadfast' });
  assert.deepEqual(calls[0].input, { q: 'breadfast', scope: 'all', view: 'active', limit: 10 });
  assert.deepEqual(active.projects[0], { project_id: 'p1', name: 'Breadfast', client: 'Not provided', workspace_id: 'w1', started: true, can_edit: true, archived: false, labels: ['test'], studio_url: null });
  const archived = await findProject(ctx, { q: 'breadfast', archived: true });
  assert.equal(archived.projects[0].archived, true); assert.equal(archived.next_actions[0].tool, 'archive_project');
  assert.match(archived.summary, /^1 archived project found/u);
  await findProject(ctx, { label: 'test' });
  assert.deepEqual(calls[2].input, { scope: 'all', view: 'active', label: 'test', limit: 10 });
  await assert.rejects(findProject(ctx, { label: 'demo' }), /only project label is test/u);
  const old = fake({ list_project_folders: () => { throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'no folders', 503); },
    list_projects: () => [{ id: 'p2', name: 'Plain', client_name: null, casting_workspace_id: null, can_edit: false }] });
  assert.equal((await findProject(old.ctx, {})).projects[0].project_id, 'p2');
});

test('journey HTTP: archive and label routes, and find_project query parameters', async () => {
  const { ctx } = fake({ list_project_folders: () => [folder()], update_project_folder: () => folder({ folder: { ...folder().folder, archived: true, archived_at: '2026-12-07T12:00:00Z', row_version: 3 } }),
    set_project_label: () => folder({ labels: ['test'] }) });
  const post = (path: string, body: unknown) => new Request(`http://local/api/v1/${path}`, { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } });
  const archived = await (await handleJourneyRequest(post('projects/p1/archive', {}), ['projects', 'p1', 'archive'], ctx, 'r1', KEY)).json() as { data: { status: string } };
  assert.equal(archived.data.status, 'archived');
  const labelled = await (await handleJourneyRequest(post('projects/p1/label-changes', { label: 'test' }), ['projects', 'p1', 'label-changes'], ctx, 'r2', KEY)).json() as { data: { status: string } };
  assert.equal(labelled.data.status, 'labelled');
  const found = await handleJourneyRequest(new Request('http://local/api/v1/journey/projects?archived=true&label=test'), ['journey', 'projects'], ctx, 'r3');
  assert.equal(found.status, 200);
});

/* ------------------------------------------------------------------ domain contract */

test('folder list options and the folder item carry labels (absent before m68 means none)', () => {
  assert.deepEqual(parseProjectFolderQuery(new URLSearchParams('label=test&project_id=p1')), { label: 'test', project_id: 'p1' });
  assert.throws(() => parseProjectFolderQuery(new URLSearchParams('label=demo')), /only project label is test/u);
  const { labels: _labels, ...before } = folder();
  assert.deepEqual(projectFolderItemDto(before, projectDto).labels, []);
  assert.deepEqual(projectFolderItemDto(folder({ labels: ['test'] }), projectDto).labels, ['test']);
  assert.throws(() => projectFolderItemDto(folder({ labels: ['demo'] }), projectDto), /published contract/u);
});

test('project_status on a project with no presentation passes the strict MCP output check (same job shapes, no exports)', async () => {
  const { checkMcpSuccess } = await import('../../apps/web/lib/mcp-output-validation.ts');
  const { ctx } = fake({ get_project: () => ({ id: 'p1', name: 'New', client_name: null, casting_workspace_id: null, can_edit: true }) });
  const status = await projectStatus(ctx, { project_id: 'p1' });
  assert.deepEqual(status.jobs, { queued: [], retrying: [], running: [], stalled: [], waiting_for_input: [] });
  assert.deepEqual(status.failed_last_24h, { total: 0, complete: true, by_kind: [], latest: [] });
  assert.deepEqual(status.recent_exports, []);
  assert.doesNotThrow(() => checkMcpSuccess('project_status', { request_id: 'r1', data: status }, 'strict'));
});
