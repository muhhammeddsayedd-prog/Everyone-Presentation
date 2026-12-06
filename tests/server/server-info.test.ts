import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { invokeMcpTool, type McpServices } from '../../apps/web/lib/mcp.ts';
import { mcpToolCounts, REQUIRED_MIGRATIONS, serverInfo } from '../../apps/web/lib/server-info.ts';
import { syntheticMcpStudio } from '../fixtures/mcp-capabilities.ts';

const actor = { principal_id: '40000000-0000-4000-8000-000000000001' };

test('the required migration list covers every migration file from cycle 11 on, newest last', () => {
  const files = readdirSync(new URL('../../supabase/migrations/', import.meta.url)).map(name => name.slice(0, 14)).filter(version => version >= '20261204000000').sort();
  assert.deepEqual([...REQUIRED_MIGRATIONS], files, 'add each new migration version to REQUIRED_MIGRATIONS in apps/web/lib/server-info.ts');
});

test('server info reports the schema level, missing migrations, a safe build SHA and tool counts', async () => {
  let asked: readonly string[] = [];
  const studio = { async getSchemaLevel(_actor: unknown, required: readonly string[]) { asked = required; return { latest: '20261206180000', total: 98, missing: ['20261206190000'] }; } };
  const info = await serverInfo(studio, actor, { full: 2 }, { EPS_BUILD_SHA: 'abcdef1234' });
  assert.deepEqual(asked, REQUIRED_MIGRATIONS);
  assert.deepEqual(info.schema, { status: 'missing_migrations', latest: '20261206180000', total: 98, missing: ['20261206190000'], required_latest: REQUIRED_MIGRATIONS[REQUIRED_MIGRATIONS.length - 1] });
  assert.equal(info.build_sha, 'abcdef1234');
  assert.equal((await serverInfo(studio, actor, {}, { EPS_BUILD_SHA: 'not a sha; drop table' })).build_sha, null);
  const ok = await serverInfo({ async getSchemaLevel() { return { latest: '20261206190000', total: 99, missing: [] }; } }, actor, {}, {});
  assert.equal(ok.schema.status, 'ok');
});

test('a database without m55 reports the schema as unavailable instead of failing', async () => {
  const failing = { async getSchemaLevel() { throw new Error('function public.eps_schema_level(text[]) does not exist'); } };
  assert.equal((await serverInfo(failing, actor, {}, {})).schema.status, 'unavailable');
  assert.equal((await serverInfo({}, actor, {}, {})).schema.status, 'unavailable');
});

test('get_capabilities over MCP carries the server block and still validates against its published schema', async () => {
  const studio = { ...syntheticMcpStudio(actor.principal_id), async getSchemaLevel() { return { latest: '20261206190000', total: 99, missing: [] }; } };
  const result = await invokeMcpTool('get_capabilities', {}, actor, { studio } as unknown as McpServices);
  assert.equal(result.isError, undefined, JSON.stringify(result.structuredContent));
  const data = (result.structuredContent as { data: { server: Awaited<ReturnType<typeof serverInfo>> } }).data;
  assert.equal(data.server.schema.status, 'ok');
  assert.deepEqual(data.server.tool_counts, mcpToolCounts());
});
