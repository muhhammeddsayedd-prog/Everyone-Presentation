/**
 * Compares a live MCP server with this checkout: tool names and schema hashes (after the same
 * capability filtering the server applies), build SHA and required migrations.
 * Pure logic; tools/check_live_mcp.mts runs it against a live server.
 */
import { createHash } from 'node:crypto';
import { implementedMcpTools } from '../apps/web/lib/mcp.ts';
import { mcpCapabilityAllowed } from '../apps/web/lib/mcp-capabilities.ts';
import catalog from '../contracts/mcp-tool-catalog.json';

export interface LiveTool { name: string; inputSchema?: unknown; outputSchema?: unknown }
export interface LiveServerBlock { build_sha: string | null; schema: { status: string; missing: string[] } }
export interface LiveParityReport { ok: boolean; problems: string[]; live_tools: number; expected_tools: number }

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value ?? null)).digest('hex');

export function compareLiveMcp(live: LiveTool[], capabilities: readonly string[], server: LiveServerBlock | undefined, expectedSha: string | null): LiveParityReport {
  const permitted = new Set(capabilities);
  const capabilityOf = new Map(catalog.tools.map(tool => [tool.name, tool.capability]));
  const expected = implementedMcpTools({ allServices: true }).filter(tool => mcpCapabilityAllowed(capabilityOf.get(tool.name) ?? '', permitted));
  const problems: string[] = [];
  const liveByName = new Map(live.map(tool => [tool.name, tool]));
  for (const tool of expected) {
    const found = liveByName.get(tool.name);
    if (!found) { problems.push(`missing live: ${tool.name}`); continue; }
    if (hash(found.inputSchema) !== hash(tool.inputSchema)) problems.push(`input schema differs: ${tool.name}`);
    if (hash(found.outputSchema) !== hash(tool.outputSchema)) problems.push(`output schema differs: ${tool.name}`);
  }
  const expectedNames = new Set(expected.map(tool => tool.name));
  for (const tool of live) if (!expectedNames.has(tool.name)) problems.push(`not in this checkout: ${tool.name}`);
  if (!server) problems.push('get_capabilities has no server block (deployment older than phase 1)');
  else {
    if (expectedSha && server.build_sha !== expectedSha) problems.push(`build ${server.build_sha ?? 'unknown'} is not ${expectedSha}`);
    if (server.schema.status !== 'ok') problems.push(`schema ${server.schema.status}${server.schema.missing.length ? `: missing ${server.schema.missing.join(', ')}` : ''}`);
  }
  return { ok: problems.length === 0, problems, live_tools: live.length, expected_tools: expected.length };
}
