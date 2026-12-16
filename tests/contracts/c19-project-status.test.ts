import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import catalog from '../../contracts/mcp-tool-catalog.json' with { type: 'json' };
import { validateMcpSuccess } from '../../apps/web/lib/mcp-output-validation.ts';
import { implementedMcpTools } from '../../apps/web/lib/mcp.ts';

// c19 (S3 light project status, S7.4 studio_url): the published contracts.
type Tool = { name: string; description: string; capability: string; http: { method: string; path: string }; inputSchema: { properties: Record<string, { enum?: string[] }> };
  outputSchema: { $defs: Record<string, { properties: Record<string, unknown>; required?: string[] }> }; annotations: { readOnlyHint: boolean } };
const tool = (name: string) => (catalog.tools as unknown as Tool[]).find(row => row.name === name)!;
const W = '22222222-2222-4222-8222-222222222222';
const U = (n: number) => `55555555-5555-4555-8555-${String(n).padStart(12, '0')}`;

test('get_workspace_role_counts and get_workspace_slide_roster: read-only workspace reads at their own paths, listed and routed', () => {
  for (const [name, path] of [['get_workspace_role_counts', '/workspaces/{workspace_id}/role-counts'], ['get_workspace_slide_roster', '/workspaces/{workspace_id}/slide-roster']]) {
    const entry = tool(name);
    assert.deepEqual(entry.http, { method: 'GET', path });
    assert.equal(entry.capability, 'workspaces.read', 'the same capability as get_workspace_summary');
    assert.equal(entry.annotations.readOnlyHint, true);
    assert.deepEqual(Object.keys(entry.inputSchema.properties), ['workspace_id']);
    assert.ok(implementedMcpTools({ allServices: true, toolset: 'full' }).some(row => row.name === name), `${name} is implemented`);
  }
  const counts = { workspace_id: W, roles: [{ role_id: U(1), name: 'Mother', headcount: null, open_questions: 0, slots: 2, open_slots: 1, hidden_slots: 0, people: { pool: 3, picked: 1, final: 1 }, mains: 1 }] };
  assert.ok(validateMcpSuccess('get_workspace_role_counts', { request_id: 'r', data: counts }));
  assert.throws(() => validateMcpSuccess('get_workspace_role_counts', { request_id: 'r', data: { ...counts, roles: [{ ...counts.roles[0], extra: true }] } }));
  const roster = { workspace_id: W, names_readable: true, slides: [{ role_id: U(1), role: 'Mother', slot_id: U(2), label: 'Option 1', hidden: false, people: [
    { assignment_id: U(3), candidate_id: U(4), workspace_candidate_id: U(5), name: 'Mona', lane: 'final', position: 'main', picture_chosen: true, picture_state: 'pinned', portrait_source: 'frame', framed: true }] }] };
  assert.ok(validateMcpSuccess('get_workspace_slide_roster', { request_id: 'r', data: roster }));
  assert.throws(() => validateMcpSuccess('get_workspace_slide_roster', { request_id: 'r', data: { ...roster, slides: [{ ...roster.slides[0], people: [{ ...roster.slides[0].people[0], lane: 'shortlist' }] }] } }));
});

test('project_status takes view (counts, slides, full) and every journey answer that names a project may carry studio_url', async () => {
  const status = tool('project_status');
  assert.deepEqual(status.inputSchema.properties.view.enum, ['counts', 'slides', 'full']);
  assert.match(status.description, /view: counts \(default above 60 people\)/u);
  assert.match(status.description, /studio_url/u);
  const result = status.outputSchema.$defs.ProjectStatusResult;
  for (const field of ['view', 'studio_url', 'slides']) assert.ok(field in result.properties, field);
  assert.ok(!result.required?.includes('studio_url') && !result.required?.includes('slides'), 'optional: older servers answer without them');
  assert.ok('studio_url' in tool('wait_for_job').outputSchema.$defs.WaitForJobResult.properties);
  for (const name of ['find_project', 'start_presentation', 'wait_for_job']) assert.match(tool(name).description, /studio_url/u, name);
  // A counts answer and a slides answer each pass the published project_status result contract.
  const base = { summary: 'x', next_actions: [], project: {}, workspace: {}, lanes: [], active_jobs: [], studio_url: 'https://studio.example.test/projects/p' };
  assert.ok(validateMcpSuccess('project_status', { request_id: 'r', data: { ...base, view: 'counts', roles: [{ id: 'r1', slots: 2 }] } }));
  assert.ok(validateMcpSuccess('project_status', { request_id: 'r', data: { ...base, view: 'slides', roles: [], slides: [{ slide: 1, people: [] }] } }));
  assert.ok(validateMcpSuccess('project_status', { request_id: 'r', data: { ...base, view: 'full', roles: [], studio_url: null } }));
  assert.throws(() => validateMcpSuccess('project_status', { request_id: 'r', data: { ...base, view: 'names', roles: [] } }));
  assert.throws(() => validateMcpSuccess('project_status', { request_id: 'r', data: { ...base, view: 'full', roles: [], studio_url: 'not a link' } }));
});

test('OpenAPI: the view parameter and the m82 reads match the catalog; m82 is a required migration', async () => {
  // No YAML parser in the toolchain: read each path block as text (tools/check_m07_parity.py compares the parsed documents).
  const api = (await readFile('contracts/openapi.yaml', 'utf8')).replaceAll('\r\n', '\n');
  const block = (path: string) => { const at = api.indexOf(`\n  ${path}:\n`); assert.ok(at > 0, path); return api.slice(at, api.indexOf('\n  /', at + 5)); };
  assert.match(block('/projects/{project_id}/status'), /\n {6}- name: view\n {8}in: query\n {8}required: false\n {8}schema:\n {10}type: string\n {10}enum:\n {10}- counts\n {10}- slides\n {10}- full\n/u);
  assert.match(block('/workspaces/{workspace_id}/role-counts'), /operationId: get_workspace_role_counts\n[\s\S]*x-capability: workspaces\.read\n {6}x-mcp-exposed: true/u);
  assert.match(block('/workspaces/{workspace_id}/slide-roster'), /operationId: get_workspace_slide_roster\n[\s\S]*x-capability: workspaces\.read\n {6}x-mcp-exposed: true/u);
  const info = await readFile('apps/web/lib/server-info.ts', 'utf8');
  assert.match(info, /'20261216200000'/u);
  const migration = await readFile('supabase/migrations/20261216200000_m82_project_status_reads.sql', 'utf8');
  assert.match(migration, /perform eps\.review_require\(p_workspace_id,false\);\n return eps\.status_role_counts/u, 'the summary\'s check before the inner read');
  assert.match(migration, /return eps\.status_slide_roster\(p_workspace_id,eps\.has_capability\('cast\.read'\)\)/u, 'names only with cast.read');
  assert.match(migration, /grant execute on function eps\.status_role_counts\(uuid\),eps\.status_slide_roster\(uuid,boolean\) to eps_review_owner;/u);
  assert.doesNotMatch(migration, /grant execute on function eps\.status_[a-z_]+\([^)]*\)[^;]*to (?:authenticated|anon|service_role|public)/iu);
  assert.match(migration, /create role eps_status_owner nologin noinherit nosuperuser nocreatedb nocreaterole nobypassrls;/u);
});

test('get_workspace_job_counts (m86): a read-only workspace read with list_jobs access, Job examples, listed and routed; m86 is required', async () => {
  const entry = tool('get_workspace_job_counts');
  assert.deepEqual(entry.http, { method: 'GET', path: '/workspaces/{workspace_id}/job-counts' });
  assert.equal(entry.capability, tool('list_jobs').capability, 'the same access as list_jobs');
  assert.equal(entry.annotations.readOnlyHint, true);
  assert.deepEqual(Object.keys(entry.inputSchema.properties), ['workspace_id']);
  assert.ok(implementedMcpTools({ allServices: true, toolset: 'full' }).some(row => row.name === 'get_workspace_job_counts'));
  const job = { id: U(9), workspace_id: W, kind: 'frame_extract', status: 'queued', stage: 'extract_frames', attempt: 0, progress_completed: 0, progress_total: null, batch_id: null,
    input_asset_id: null, resource_id: U(8), error: null, created_at: '2026-12-16T10:00:00Z', updated_at: '2026-12-16T10:00:00Z', row_version: 1 };
  const counts = { workspace_id: W, total: 6000, counts: [{ kind: 'frame_extract', state: 'queued', count: 6000 }], examples: [job] };
  assert.ok(validateMcpSuccess('get_workspace_job_counts', { request_id: 'r', data: counts }));
  assert.throws(() => validateMcpSuccess('get_workspace_job_counts', { request_id: 'r', data: { ...counts, counts: [{ kind: 'frame_extract', state: 'failed', count: 1 }] } }));
  assert.throws(() => validateMcpSuccess('get_workspace_job_counts', { request_id: 'r', data: { ...counts, examples: Array(6).fill(job) } }));
  // project_status views counts and slides: jobs are counts, active_jobs at most 5 examples (the full view keeps its lists).
  const status = tool('project_status');
  assert.match(status.description, /count jobs by kind and state \(jobs\) and show at most 5 in active_jobs/u);
  const base = { summary: 'x', next_actions: [], project: {}, workspace: {}, lanes: [], roles: [], view: 'counts', studio_url: null };
  assert.ok(validateMcpSuccess('project_status', { request_id: 'r', data: { ...base, active_jobs: [{ job_id: U(9) }],
    jobs: { total: 6000, complete: true, by_state: { queued: 6000, retrying: 0, running: 0, stalled: 0, waiting_for_input: 0 }, by_kind: counts.counts } } }));
  const api = (await readFile('contracts/openapi.yaml', 'utf8')).replaceAll('\r\n', '\n');
  const at = api.indexOf('\n  /workspaces/{workspace_id}/job-counts:\n');
  assert.ok(at > 0);
  assert.match(api.slice(at, api.indexOf('\n  /', at + 5)), /operationId: get_workspace_job_counts\n[\s\S]*x-capability: operations\.read OR owning workspace read OR own frame read\n {6}x-mcp-exposed: true/u);
  const info = await readFile('apps/web/lib/server-info.ts', 'utf8');
  assert.match(info, /'20261216230000',\n(?: *\/\/.*\n)+ *'20261217100000',/u, 'm86 after m85, in version order');
  const migration = (await readFile('supabase/migrations/20261217100000_m86_status_speed.sql', 'utf8')).replaceAll('\r\n', '\n');
  assert.match(migration, /md5\(prosrc\)[^\n]*<>'ee67bb53957cd1b261d718c794295c17'/u, 'the summary body it replaces is pinned');
  assert.match(migration, /perform eps\.require_capability\('workspaces\.read'\);\n perform eps\.review_require\(p_workspace_id, false\);[\s\S]*counted := eps\.status_summary_counts\(p_workspace_id, eps\.has_capability\('cast\.read'\)\);/u,
    'the summary checks before the inner read; library rows only with cast.read');
  assert.match(migration, /counted := eps\.status_job_counts\(p_workspace_id, eps\.jobs_can_access\(p_workspace_id,'read'\), case when eps\.has_capability\('cast\.read'\) then auth\.uid\(\) end\);/u,
    "list_jobs' row rule: other kinds with workspace read access, frame jobs only the caller's own with cast.read");
  assert.match(migration, /grant execute on function eps\.status_summary_counts\(uuid,boolean\) to eps_review_owner;\ngrant execute on function eps\.status_job_counts\(uuid,boolean,uuid\) to eps_jobs_owner;/u);
  assert.doesNotMatch(migration, /grant execute on function eps\.status_[a-z_]+\([^)]*\)[^;]*to (?:authenticated|anon|service_role|public)/iu);
  const statements = migration.split('\n').filter(line => !line.trimStart().startsWith('--')).join('\n');
  assert.doesNotMatch(statements, /\b(?:create|alter|drop) role\b|\bdrop (?:table|policy|function)\b|\bdelete from\b|\btruncate\b|\bupdate eps\./iu, 'additive: no role, no drops, no data changes');
});
