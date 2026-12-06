import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { Client, InMemoryTransport, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createStudioMcpServer, invokeMcpTool, type McpServices, type McpToolFailed } from '../../apps/web/lib/mcp.ts';
import { checkMcpSuccess, outputCheckMode, validateMcpSuccess } from '../../apps/web/lib/mcp-output-validation.ts';
import { createMcpHttpHandler, MCP_MAX_REQUEST_BYTES } from '../../apps/web/lib/mcp-http.ts';
import { syntheticMcpStudio } from '../fixtures/mcp-capabilities.ts';

const actor = { principal_id: 'synthetic-platform' };
const timestamp = '2026-12-06T00:00:00Z';
const project = { id: 'synthetic', name: 'Synthetic project', client_id: null, client_name: null, client_logo_asset_id: null,
  row_version: 2, client_row_version: null, casting_workspace_id: null, can_edit: true };

function counted(principalId = actor.principal_id) {
  const studio = syntheticMcpStudio(principalId);
  let capabilityReads = 0;
  return { get capabilityReads() { return capabilityReads; },
    studio: { ...studio, async getCapabilities(a: { principal_id: string }) { capabilityReads++; return studio.getCapabilities(a); },
      async getProject() { return project; } } };
}

test('output checking is strict by default and lenient only for production or an explicit setting', () => {
  assert.equal(outputCheckMode({}), 'strict');
  assert.equal(outputCheckMode({ NODE_ENV: 'test' }), 'strict');
  assert.equal(outputCheckMode({ NODE_ENV: 'production' }), 'lenient');
  assert.equal(outputCheckMode({ NODE_ENV: 'production', MCP_OUTPUT_CHECK: 'strict' }), 'strict');
  assert.equal(outputCheckMode({ MCP_OUTPUT_CHECK: 'lenient' }), 'lenient');
});

test('lenient mode returns drifted data with a logged warning, but never an identity or version mismatch', () => {
  const good = { request_id: '00000000-0000-4000-8000-000000000001', data: project };
  assert.deepEqual(validateMcpSuccess('get_project', good), good);
  const drifted = { ...good, data: { ...project, name: 42 } };
  assert.throws(() => checkMcpSuccess('get_project', drifted, 'strict'), /published contract/u);
  const logged: Record<string, unknown>[] = [];
  const result = checkMcpSuccess('get_project', drifted, 'lenient', event => logged.push(event));
  assert.equal(result.value, drifted);
  assert.deepEqual(result.warning, { code: 'OUTPUT_CONTRACT_MISMATCH', paths: ['/data/name'] });
  assert.equal(logged.length, 1); assert.equal(logged[0].tool, 'get_project');
  assert.equal(JSON.stringify(logged).includes('Synthetic'), false, 'the log never carries values');
  for (const broken of [{ ...good, data: { ...project, id: 7 } }, { ...good, data: { ...project, row_version: 'x' } },
    { request_id: good.request_id, data: Object.fromEntries(Object.entries(project).filter(([key]) => key !== 'id')) }]) {
    assert.throws(() => checkMcpSuccess('get_project', broken, 'lenient', () => {}), /published contract/u);
  }
  assert.throws(() => checkMcpSuccess('no_such_tool', good, 'lenient', () => {}), /published contract/u);
});

test('a successful result also carries its data as JSON text for clients that read only content', async () => {
  const { studio } = counted();
  const result = await invokeMcpTool('get_project', { project_id: 'synthetic' }, actor, { studio } as unknown as McpServices);
  assert.equal(result.isError, undefined);
  const content = result.content as { type: string; text: string }[];
  assert.deepEqual(JSON.parse(content[0].text), result.structuredContent);
});

test('the server reuses the transport capability snapshot and reports failed tools with public fields only', async () => {
  const fixture = counted();
  const snapshot = await fixture.studio.getCapabilities(actor);
  const before = fixture.capabilityReads;
  const failed: McpToolFailed[] = [];
  const server = createStudioMcpServer(actor, { studio: fixture.studio } as unknown as McpServices,
    { currentCapabilities: snapshot, onToolFailed: event => { failed.push(event); } });
  const client = new Client({ name: 'eps-platform-test', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport); await client.connect(clientTransport);
  try {
    await client.listTools();
    const ok = await client.callTool({ name: 'get_project', arguments: { project_id: 'synthetic' } });
    assert.equal(ok.isError, undefined);
    assert.equal(fixture.capabilityReads, before, 'no further capability reads inside the exchange');
    const missing = await client.callTool({ name: 'get_my_profile', arguments: {} });
    assert.equal(missing.isError, true);
    assert.equal(failed.length, 1);
    assert.equal(failed[0].operation, 'get_my_profile');
    assert.equal(failed[0].code, 'FEATURE_NOT_IMPLEMENTED');
    assert.deepEqual(Object.keys(failed[0]).sort(), ['code', 'operation', 'request_id', 'retryable', 'status']);
  } finally { await client.close(); await server.close(); }
});

test('a profile photo of about 1.5 MB passes the real Streamable HTTP transport', async () => {
  // Random pixels compress badly, so this PNG stays well above the old 96 KB transport cap.
  const raw = Buffer.alloc(700 * 700 * 3); for (let index = 0; index < raw.length; index++) raw[index] = (index * 2654435761) >>> 24;
  const png = await sharp(raw, { raw: { width: 700, height: 700, channels: 3 } }).png({ compressionLevel: 0 }).toBuffer();
  assert.ok(png.length > 1_000_000 && png.length < 2 * 1024 * 1024, `fixture is ${png.length} bytes`);
  let received = 0;
  const profile = { display_name: null, full_name: null, job_title: null, department: null, phone: null, location: null, bio: null, email: null,
    provider: 'google', last_sign_in_at: null, google_picture_url: null, has_photo: true, photo_updated_at: timestamp, is_prefilled: false, row_version: 2, updated_at: timestamp };
  const services = { studio: syntheticMcpStudio(actor.principal_id), userProfile: {
    async setUserProfilePhoto(_actor: unknown, input: { image: Uint8Array }) { received = input.image.byteLength; return profile; },
    async getUserProfile() { return profile; }, async updateUserProfile() { return profile; }, async getUserProfilePhoto() { return null; } } } as unknown as McpServices;
  const handle = createMcpHttpHandler({ config: { mode: 'local', baseUrl: 'http://127.0.0.1:3000' },
    runtime: { adapterMode: 'supabase', environment: 'test', baseUrl: 'http://127.0.0.1:3000' },
    localContext: async () => ({ actor, services }), oauthContext: async () => services });
  const client = new Client({ name: 'eps-photo-test', version: '1.0.0' });
  const transport = new StreamableHTTPClientTransport(new URL('http://127.0.0.1:3000/mcp'), {
    requestInit: { headers: { authorization: 'Bearer synthetic-user-token' } },
    fetch: async (url, init) => { const request = new Request(url, init); const headers = new Headers(request.headers); headers.set('host', '127.0.0.1:3000');
      return handle(new Request(request, { headers })); } });
  try {
    await client.connect(transport);
    const body = { row_version: 1, image_base64: png.toString('base64') };
    assert.ok(JSON.stringify(body).length < MCP_MAX_REQUEST_BYTES);
    const result = await client.callTool({ name: 'set_my_profile_photo', arguments: { body, idempotency_key: 'k'.repeat(20) } });
    assert.equal(result.isError, undefined, JSON.stringify(result.structuredContent));
    assert.ok(received > 0, 'the photo reached the shared operation after re-encoding');
  } finally { await client.close(); }
});
