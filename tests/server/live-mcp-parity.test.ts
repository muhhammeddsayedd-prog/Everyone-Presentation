import test from 'node:test';
import assert from 'node:assert/strict';
import { implementedMcpTools } from '../../apps/web/lib/mcp.ts';
import { compareLiveMcp } from '../../tools/live-mcp-parity.ts';

const all = ['projects.read', 'projects.write', 'workspaces.read', 'workspaces.write', 'cast.read', 'cast.upload', 'cast.write', 'cast.review',
  'presentations.generate', 'review_links.manage', 'settings.manage', 'operations.read', 'operations.retry'];
const server = { build_sha: 'abc1234', schema: { status: 'ok', missing: [] } };

test('a live server serving this checkout passes', () => {
  const live = implementedMcpTools({ allServices: true });
  const report = compareLiveMcp(live, all, server, 'abc1234');
  assert.deepEqual(report.problems, []); assert.equal(report.ok, true);
});

test('missing tools, changed schemas, extra tools, old builds and missing migrations are reported', () => {
  const live = implementedMcpTools({ allServices: true }).filter(tool => tool.name !== 'get_project')
    .map(tool => tool.name === 'list_projects' ? { ...tool, inputSchema: { type: 'object' } } : tool);
  live.push({ name: 'retired_tool', inputSchema: {}, outputSchema: {} } as never);
  const report = compareLiveMcp(live, all, { build_sha: 'old1234', schema: { status: 'missing_migrations', missing: ['20261206160000'] } }, 'abc1234');
  assert.equal(report.ok, false);
  for (const expected of ['missing live: get_project', 'input schema differs: list_projects', 'not in this checkout: retired_tool',
    'build old1234 is not abc1234', 'schema missing_migrations: missing 20261206160000']) assert.ok(report.problems.includes(expected), expected);
  assert.ok(compareLiveMcp(live, all, undefined, null).problems.some(problem => problem.includes('no server block')));
});

test('tools the account may not use are not expected live', () => {
  const withoutSettings = all.filter(capability => capability !== 'settings.manage');
  const live = implementedMcpTools({ allServices: true }).filter(tool => !['get_settings', 'update_settings', 'create_audience_preset', 'update_audience_preset', 'archive_audience_preset'].includes(tool.name));
  const report = compareLiveMcp(live, withoutSettings, server, 'abc1234');
  assert.ok(!report.problems.some(problem => problem.startsWith('missing live: get_settings')), report.problems.join('\n'));
});
