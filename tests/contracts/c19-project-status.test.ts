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
