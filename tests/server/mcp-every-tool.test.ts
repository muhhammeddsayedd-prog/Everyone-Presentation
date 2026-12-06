import test from 'node:test';
import assert from 'node:assert/strict';
import { implementedMcpTools } from '../../apps/web/lib/mcp.ts';
import { ANSWERED_WITHOUT_SERVICE, INPUT_OVERRIDES, probeAllTools } from '../../tools/mcp-route-probe.ts';

test('every listed MCP tool, called through the official MCP client, reaches its shared service', async () => {
  const rows = await probeAllTools();
  assert.equal(rows.length, implementedMcpTools({ allServices: true }).length, 'the probe covers every implemented tool');
  const unreached = rows.filter(row => row.outcome === 'unreached');
  assert.deepEqual(unreached, [], `Tools listed but not routed to a service:\n${unreached.map(row => `${row.tool}: ${row.code ?? ''} ${row.message ?? ''}`).join('\n')}`);
});

test('the probe exceptions name only real catalog tools', () => {
  const names = new Set(implementedMcpTools({ allServices: true }).map(tool => tool.name));
  for (const name of [...ANSWERED_WITHOUT_SERVICE, ...Object.keys(INPUT_OVERRIDES)]) assert.ok(names.has(name), `${name} is not an implemented tool`);
});
