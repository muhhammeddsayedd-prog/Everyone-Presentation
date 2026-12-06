/**
 * Post-deploy check: the live MCP server equals this checkout.
 *
 *   EPS_MCP_TOKEN=<bearer> node --import tsx tools/check_live_mcp.mts [--url=https://everyone-presentation-pilot.vercel.app/mcp] [--sha=<expected build>]
 *
 * The token is a Studio MCP access token for an account you control (never commit or log it).
 * --sha defaults to this checkout's HEAD. Exit 1 when anything differs. It lists the full toolset (X-EPS-Toolset: full):
 * the default list for claude.ai is the journey tools plus find/read/run_operation, without output schemas.
 */
import { execFileSync } from 'node:child_process';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';

const { compareLiveMcp } = await import('./live-mcp-parity.ts');
const arg = (name: string) => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const url = arg('url') ?? 'https://everyone-presentation-pilot.vercel.app/mcp';
const sha = arg('sha') ?? execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const token = process.env.EPS_MCP_TOKEN;
if (!token) { console.error('Set EPS_MCP_TOKEN to a Studio MCP access token.'); process.exit(2); }

const client = new Client({ name: 'eps-live-parity', version: '1.0.0' });
const transport = new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { authorization: `Bearer ${token}`, 'x-eps-toolset': 'full' } } });
try {
  await client.connect(transport);
  const tools = [];
  let cursor: string | undefined;
  do { const page = await client.listTools(cursor ? { cursor } : {}); tools.push(...page.tools); cursor = page.nextCursor; } while (cursor);
  const caps = await client.callTool({ name: 'get_capabilities', arguments: {} });
  const data = (caps.structuredContent as { data?: { capabilities?: string[]; server?: never } } | undefined)?.data;
  const report = compareLiveMcp(tools, data?.capabilities ?? [], data?.server, sha);
  console.log(JSON.stringify({ url, expected_sha: sha, ...report }, null, 2));
  process.exitCode = report.ok ? 0 : 1;
} finally { await client.close().catch(() => {}); }
