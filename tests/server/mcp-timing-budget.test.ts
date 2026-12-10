// Cycle 15 (WP0/WP2): the scripted 6-role x 5-person flow stays within Claude's call budget (target: 15 or fewer).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

test('the fast path builds a 6-role x 5-person presentation in 15 Claude calls or fewer', () => {
  const out = execFileSync(process.execPath, ['--import', 'tsx', 'tools/mcp-timing-harness.mts', '--json', '--budget=15'], { encoding: 'utf8', timeout: 120_000 });
  const report = JSON.parse(out) as { total_claude_calls: number; unknown_operations: string[]; path: string };
  assert.equal(report.path, 'fast');
  assert.ok(report.total_claude_calls <= 15, `${report.total_claude_calls} calls`);
  assert.deepEqual(report.unknown_operations, [], 'every internal step is answered by the harness');
});
