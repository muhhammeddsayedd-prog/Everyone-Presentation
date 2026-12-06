/**
 * Measures what an MCP client loads from tools/list for each toolset.
 * Size = UTF-8 bytes of the JSON tools array a client receives; tokens are a
 * rough estimate (JSON averages about 3.6 bytes per token).
 *
 *   node --import tsx tools/measure_mcp_toolsets.mts [--json] [--budget-kb=<n>]
 *
 * --budget-kb fails (exit 1) when the default toolset is larger than the budget.
 */
import { advertisedTool, implementedMcpTools, mcpToolsets } from '../apps/web/lib/mcp.ts';
import { META_TOOLS } from '../apps/web/lib/mcp-meta.ts';

const args = process.argv.slice(2);
const asJson = args.includes('--json');
const budgetArg = args.find(arg => arg.startsWith('--budget-kb='));
const budgetKb = budgetArg ? Number(budgetArg.slice('--budget-kb='.length)) : undefined;

const BYTES_PER_TOKEN = 3.6;
function measure(tools: ReturnType<typeof implementedMcpTools>) {
  const bytes = Buffer.byteLength(JSON.stringify(tools), 'utf8');
  const largest = tools.map(tool => ({ name: tool.name, bytes: Buffer.byteLength(JSON.stringify(tool), 'utf8') }))
    .sort((a, b) => b.bytes - a.bytes).slice(0, 10);
  return { tools: tools.length, bytes, kb: Math.round(bytes / 102.4) / 10, estimated_tokens: Math.round(bytes / BYTES_PER_TOKEN), largest };
}

// The default toolset is what tools/list sends: the escape-hatch tools plus the journey tools.
const report = Object.fromEntries(mcpToolsets().map(name => [name, measure([...(name === 'default' ? META_TOOLS : []), ...implementedMcpTools({ toolset: name, allServices: true }).map(advertisedTool)])]));
if (asJson) console.log(JSON.stringify(report, null, 2));
else {
  for (const [name, value] of Object.entries(report)) {
    console.log(`${name.padEnd(8)} ${String(value.tools).padStart(4)} tools  ${String(value.kb).padStart(7)} KB  ~${value.estimated_tokens} tokens`);
    for (const tool of value.largest.slice(0, 5)) console.log(`           ${tool.name.padEnd(34)} ${(tool.bytes / 1024).toFixed(1)} KB`);
  }
}
if (budgetKb !== undefined) {
  const current = report.default;
  if (!current || current.bytes > budgetKb * 1024) {
    console.error(`Default toolset is ${current?.kb ?? '?'} KB, over the ${budgetKb} KB budget.`);
    process.exitCode = 1;
  }
}
