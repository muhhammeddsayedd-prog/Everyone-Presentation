/** node --import tsx tools/mcp-route-probe-cli.mts [--json]: exits 1 when a listed tool does not reach its service. */
const { probeAllTools } = await import('./mcp-route-probe.ts');
const rows = await probeAllTools();
const unreached = rows.filter(row => row.outcome === 'unreached');
if (process.argv.includes('--json')) console.log(JSON.stringify({ total: rows.length, unreached }, null, 2));
else {
  console.log(`${rows.length} tools: ${rows.filter(row => row.outcome === 'reached').length} reached a service, ${rows.filter(row => row.outcome === 'answered').length} answered by the handler, ${unreached.length} unreached`);
  for (const row of unreached) console.log(`  ${row.tool.padEnd(34)} ${row.code ?? ''} ${row.message ?? ''}`);
}
process.exitCode = unreached.length ? 1 : 0;
