import test from 'node:test';
import assert from 'node:assert/strict';
import { Client, InMemoryTransport, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createStudioMcpServer, implementedMcpTools, journeyContent, JOURNEY_TOOLS, type McpServices, type McpToolset } from '../../apps/web/lib/mcp.ts';
import { META_TOOLS } from '../../apps/web/lib/mcp-meta.ts';
import { createMcpHttpHandler } from '../../apps/web/lib/mcp-http.ts';
import { syntheticMcpStudio } from '../fixtures/mcp-capabilities.ts';

const actor = { principal_id: '60000000-0000-4000-8000-000000000001' };
const project = { id: '60000000-0000-4000-8000-000000000002', name: 'Juice ad', client_id: null, client_name: null, client_logo_asset_id: null,
  row_version: 1, client_row_version: null, casting_workspace_id: null, can_edit: true, presentation_type: 'casting' };

function studio(capabilities?: string[]) {
  const base = syntheticMcpStudio(actor.principal_id);
  const keys: (string | undefined)[] = [];
  return { keys, studio: { ...base,
    async getCapabilities(a: { principal_id: string }) { const value = await base.getCapabilities(a); return capabilities ? { ...value, capabilities } : value; },
    async createProject(_a: unknown, _body: unknown, context: { idempotencyKey?: string }) { keys.push(context.idempotencyKey); return project; },
    async getProject() { return project; },
    async listProjects() { return { data: [project], page: { next_cursor: null } }; } } };
}
async function connect(services: McpServices, toolset?: McpToolset) {
  const server = createStudioMcpServer(actor, services, toolset ? { toolset } : {});
  const client = new Client({ name: 'eps-journey-test', version: '1.0.0' });
  const [a, b] = InMemoryTransport.createLinkedPair(); await server.connect(b); await client.connect(a);
  return { client, close: async () => { await client.close(); await server.close(); } };
}

test('the default toolset lists the escape hatch and the journey tools only; full lists every operation', async () => {
  const { studio: s } = studio();
  const small = await connect({ studio: s } as unknown as McpServices, 'default');
  try {
    const names = (await small.client.listTools()).tools.map(tool => tool.name).sort();
    assert.deepEqual(names, [...META_TOOLS.map(tool => tool.name), ...JOURNEY_TOOLS].sort());
  } finally { await small.close(); }
  const full = await connect({ studio: s } as unknown as McpServices, 'full');
  try { assert.equal((await full.client.listTools()).tools.length, implementedMcpTools({ toolset: 'full', enabled: {} }).length); } finally { await full.close(); }
});

test('over HTTP the default is the small toolset; X-EPS-Toolset: full lists everything', async () => {
  const { studio: s } = studio();
  const services = { studio: s } as unknown as McpServices;
  const handle = createMcpHttpHandler({ config: { mode: 'local', baseUrl: 'http://127.0.0.1:3000' }, runtime: { adapterMode: 'supabase', environment: 'test', baseUrl: 'http://127.0.0.1:3000' },
    localContext: async () => ({ actor, services }), oauthContext: async () => services });
  for (const [header, expected] of [[undefined, META_TOOLS.length + JOURNEY_TOOLS.size], ['full', implementedMcpTools({ toolset: 'full', enabled: {} }).length]] as const) {
    const client = new Client({ name: 'eps-toolset-test', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL('http://127.0.0.1:3000/mcp'), { requestInit: { headers: { authorization: 'Bearer synthetic', ...(header ? { 'x-eps-toolset': header } : {}) } },
      fetch: async (url, init) => { const request = new Request(url, init); const headers = new Headers(request.headers); headers.set('host', '127.0.0.1:3000'); return handle(new Request(request, { headers })); } });
    try { await client.connect(transport); assert.equal((await client.listTools()).tools.length, expected); } finally { await client.close(); }
  }
});

test('find_operations searches permitted operations and returns one full schema by name', async () => {
  const { studio: s } = studio();
  const { client, close } = await connect({ studio: s } as unknown as McpServices, 'default');
  try {
    const found = (await client.callTool({ name: 'find_operations', arguments: { query: 'main slot' } })).structuredContent as { operations: { name: string; call_with: string }[] };
    const main = found.operations.find(row => row.name === 'set_slot_main');
    assert.ok(main); assert.equal(main.call_with, 'run_operation');
    const one = (await client.callTool({ name: 'find_operations', arguments: { name: 'update_role' } })).structuredContent as { input_schema: { properties: object } };
    assert.ok('body' in one.input_schema.properties);
    const missing = await client.callTool({ name: 'find_operations', arguments: { name: 'no_such_operation' } });
    assert.equal(missing.isError, true);
  } finally { await close(); }
});

test('read_operation refuses changes; run_operation derives a stable idempotency key and keeps the capability gate', async () => {
  const fixture = studio();
  const { client, close } = await connect({ studio: fixture.studio } as unknown as McpServices, 'default');
  try {
    const read = await client.callTool({ name: 'read_operation', arguments: { name: 'get_project', arguments: { project_id: project.id } } });
    assert.equal(read.isError, undefined, JSON.stringify(read.structuredContent));
    const refused = await client.callTool({ name: 'read_operation', arguments: { name: 'create_project', arguments: { body: { name: 'X', presentation_type: 'casting' } } } });
    assert.equal(refused.isError, true);
    const body = { name: 'Juice ad', presentation_type: 'casting' };
    for (let i = 0; i < 2; i++) await client.callTool({ name: 'run_operation', arguments: { name: 'create_project', arguments: { body } } });
    assert.equal(fixture.keys.length, 2); assert.ok(fixture.keys[0]?.startsWith('auto-')); assert.equal(fixture.keys[0], fixture.keys[1]);
  } finally { await close(); }
  const readOnly = studio(['projects.read']);
  const limited = await connect({ studio: readOnly.studio } as unknown as McpServices, 'default');
  try {
    const denied = await limited.client.callTool({ name: 'run_operation', arguments: { name: 'create_project', arguments: { body: { name: 'X', presentation_type: 'casting' }, idempotency_key: 'k'.repeat(20) } } });
    assert.equal(denied.isError, true); assert.equal((denied.structuredContent as { error: { code: string } }).error.code, 'CAPABILITY_REQUIRED');
    assert.deepEqual(readOnly.keys, []);
  } finally { await limited.close(); }
});

test('a journey write refuses up front when a step needs access the account lacks: nothing is created halfway', async () => {
  // workspaces.write opens start_presentation, but creating the project also needs projects.write.
  const member = studio(['projects.read', 'workspaces.read', 'workspaces.write', 'cast.read']);
  const { client, close } = await connect({ studio: member.studio } as unknown as McpServices, 'default');
  try {
    const result = await client.callTool({ name: 'start_presentation', arguments: { body: { name: 'Juice ad' }, idempotency_key: 'journey-preflight-0001' } });
    assert.equal(result.isError, true);
    const error = (result.structuredContent as { error: { code: string; message: string; details: { capabilities: string[]; operations: string[] } } }).error;
    assert.equal(error.code, 'CAPABILITY_REQUIRED');
    assert.deepEqual(error.details.operations, ['create_project']); assert.deepEqual(error.details.capabilities, ['projects.read AND projects.write']);
    assert.match(error.message, /Nothing was changed/u);
    assert.deepEqual(member.keys, [], 'no project was created');
  } finally { await close(); }
});

// Cycle 15 (B1): a journey tool reuses the capabilities the MCP request already read instead of reading them again.
test('a journey tool reuses the request capabilities: no second capability read per call', async () => {
  const { studio: s } = studio();
  let reads = 0;
  const counted = { ...s, async getCapabilities(a: { principal_id: string }) { reads++; return s.getCapabilities(a); } };
  const current = await s.getCapabilities(actor);
  const server = createStudioMcpServer(actor, { studio: counted } as unknown as McpServices, { toolset: 'default', currentCapabilities: current });
  const client = new Client({ name: 'eps-journey-caps', version: '1.0.0' });
  const [a, b] = InMemoryTransport.createLinkedPair(); await server.connect(b); await client.connect(a);
  try {
    const result = await client.callTool({ name: 'find_project', arguments: { q: 'Juice' } });
    assert.notEqual(result.isError, true);
    assert.equal(reads, 0, 'the journey context used the capabilities the request already had');
  } finally { await client.close(); await server.close(); }
});

test('journey results go out as summary text plus an image block; the JSON keeps image metadata without the bytes', () => {
  const shaped = journeyContent({ request_id: 'r', data: { summary: 'Shortlist: 2 shown.', legend: [], image: { mime_type: 'image/jpeg', base64: 'AAAA', width: 10, height: 10, bytes: 3, caption: 'Shortlist' } } });
  assert.equal(shaped.content[0].type, 'text');
  assert.ok((shaped.content[0] as { text: string }).text.startsWith('Shortlist: 2 shown.'));
  assert.ok(!(shaped.content[0] as { text: string }).text.includes('AAAA'));
  assert.deepEqual(shaped.content[1], { type: 'image', data: 'AAAA', mimeType: 'image/jpeg' });
  assert.equal(((shaped.structuredContent.data as { image: Record<string, unknown> }).image).base64, undefined);
});
