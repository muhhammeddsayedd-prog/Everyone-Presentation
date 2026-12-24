import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { applyProjectFolderPatch, compareFolders, DomainError, EMPTY_FOLDER, folderSearchState, groupSearchState, parseProjectFolderPatch,
  parseProjectFolderQuery, parseProjectGroupCreate, parseProjectGroupPatch, projectFolderItemDto, projectGroupDto, reorderedKeys,
  type Project } from '../../packages/domain/src/index.ts';
import { createFixtureProjectFolders } from '../../apps/web/lib/project-folders-fixture.ts';

const code = (fn: () => unknown) => { try { fn(); return 'none'; } catch (error) { return error instanceof DomainError ? error.code : String(error); } };
const project = (id: string, name: string, client: string | null = null): Project => ({ id, name, client_id: client ? `${id}-c` : null, client_name: client,
  client_logo_asset_id: null, row_version: 1, client_row_version: client ? 1 : null, casting_workspace_id: null, can_edit: true });
const paper = (id: string, title: string) => ({ id, title, output_type: 'selection' as const, latest_ready_version_id: null, latest_ready_version_no: null, updated_at: '2026-12-05T09:00:00Z' });

test('folder patch: row_version first (0 before the first save), one change at least, palette colours, booleans, one place', () => {
  assert.deepEqual(parseProjectFolderPatch({ row_version: 0, color_key: 'violet', pinned: true }), { row_version: 0, color_key: 'violet', pinned: true });
  assert.deepEqual(parseProjectFolderPatch({ row_version: 3, color_key: null }), { row_version: 3, color_key: null });
  assert.deepEqual(parseProjectFolderPatch({ row_version: 1, group_id: null }), { row_version: 1, group_id: null });
  assert.deepEqual(parseProjectFolderPatch({ row_version: 1, after_id: 'b' }, 'a'), { row_version: 1, after_id: 'b' });
  for (const bad of [null, [], { row_version: 1 }, { row_version: -1, pinned: true }, { row_version: 1.5, pinned: true }, { row_version: 1, color_key: 'purple' },
    { row_version: 1, pinned: 'yes' }, { row_version: 1, sort_key: 4 }, { row_version: 1, before_id: 'a', after_id: 'b' }, { row_version: 1, group_id: '' }])
    assert.equal(code(() => parseProjectFolderPatch(bad)), 'INVALID_REQUEST', JSON.stringify(bad));
  assert.equal(code(() => parseProjectFolderPatch({ row_version: 1, before_id: 'a' }, 'a')), 'INVALID_REQUEST');
});

test('group create/patch and list query validation', () => {
  assert.deepEqual(parseProjectGroupCreate({ name: '  Q1 shoots ' }), { name: 'Q1 shoots' });
  assert.equal(code(() => parseProjectGroupCreate({ name: ' ' })), 'INVALID_REQUEST');
  assert.equal(code(() => parseProjectGroupCreate({ name: 'x'.repeat(121) })), 'INVALID_REQUEST');
  assert.equal(code(() => parseProjectGroupCreate({ name: 'a\u0007b' })), 'INVALID_REQUEST');
  assert.deepEqual(parseProjectGroupPatch({ row_version: 2, archived: true }), { row_version: 2, archived: true });
  assert.equal(code(() => parseProjectGroupPatch({ row_version: 0, name: 'x' })), 'INVALID_REQUEST');
  assert.deepEqual(parseProjectFolderQuery(new URLSearchParams('q=kit&view=archived&scope=all&cursor=25&limit=50')), { q: 'kit', view: 'archived', scope: 'all', cursor: '25', limit: 50 });
  for (const bad of ['view=trash', 'scope=x', 'cursor=0', 'limit=101', 'sort=size', 'filter=everyone', 'q=a&q=b']) assert.equal(code(() => parseProjectFolderQuery(new URLSearchParams(bad))), 'INVALID_REQUEST', bad);
});

test('central responses are projected strictly', () => {
  const folder = { color_key: 'mint', pinned: true, pinned_at: '2026-12-05T09:00:00Z', archived: false, archived_at: null, group_id: null, sort_key: 1024, row_version: 2 };
  const item = { ...project('p1', 'Alpha'), folder, workspace_updated_at: null, presentations: [paper('s1', 'Kitchen hero cut')], presentation_count: 1, matched_presentation_ids: [] };
  const parsed = projectFolderItemDto(item, value => value as Project);
  assert.equal(parsed.folder.color_key, 'mint'); assert.equal(parsed.presentations[0].title, 'Kitchen hero cut');
  assert.equal(code(() => projectFolderItemDto({ ...item, folder: { ...folder, pinned: false } }, value => value as Project)), 'CENTRAL_RESPONSE_INVALID');
  assert.equal(code(() => projectFolderItemDto({ ...item, presentation_count: 0 }, value => value as Project)), 'CENTRAL_RESPONSE_INVALID');
  assert.equal(code(() => projectFolderItemDto({ ...item, folder: { ...folder, color_key: 'purple' } }, value => value as Project)), 'CENTRAL_RESPONSE_INVALID');
  const group = { id: 'g1', name: 'Q1', color_key: 'green', sort_key: 1024, archived: false, archived_at: null, row_version: 1, updated_at: '2026-12-05T09:00:00Z', project_count: 1, projects: [{ id: 'p1', name: 'Alpha' }] };
  assert.equal(projectGroupDto(group).project_count, 1);
  assert.equal(code(() => projectGroupDto({ ...group, extra: 1 })), 'CENTRAL_RESPONSE_INVALID');
});

test('search state: matches come forward with their matching papers; others dim; no search shows everything normally', () => {
  const alpha = { id: 'p1', name: 'Alpha Launch', client_name: 'Northwind', presentations: [paper('s1', 'Kitchen hero cut'), paper('s2', 'Selection')] };
  const beta = { id: 'p2', name: 'Beta Spot', client_name: null, presentations: [] };
  assert.equal(folderSearchState(alpha, '', null).state, 'none');
  const matches = new Map([['p1', ['s1']]]);
  const hit = folderSearchState(alpha, 'Kitchen', matches);
  assert.equal(hit.state, 'match'); assert.deepEqual([...hit.papers], ['s1']); assert.equal(hit.byName, false);
  assert.equal(folderSearchState(beta, 'Kitchen', matches).state, 'dim');
  const byClient = folderSearchState(alpha, 'north', new Map([['p1', []]]));
  assert.equal(byClient.state, 'match'); assert.equal(byClient.papers.size, 0); assert.equal(byClient.byName, true);
  assert.equal(groupSearchState({ id: 'g1', name: 'Q1 shoots', projects: [] }, 'q1', new Set()), 'match');
  assert.equal(groupSearchState({ id: 'g2', name: 'Other', projects: [] }, 'q1', new Set(['g2'])), 'match');
  assert.equal(groupSearchState({ id: 'g3', name: 'Other', projects: [] }, 'q1', new Set()), 'dim');
});

test('order and reorder: pinned first, saved order, then id; moving renumbers the place in steps of 1024', () => {
  const rows = [{ id: 'c', folder: { pinned: false, sort_key: null } }, { id: 'a', folder: { pinned: false, sort_key: 2048 } }, { id: 'b', folder: { pinned: true, sort_key: null } }, { id: 'd', folder: { pinned: false, sort_key: 1024 } }];
  assert.deepEqual([...rows].sort(compareFolders).map(row => row.id), ['b', 'd', 'a', 'c']);
  assert.deepEqual([...reorderedKeys(['a', 'b', 'c'], 'x', 'b', false)], [['a', 1024], ['x', 2048], ['b', 3072], ['c', 4096]]);
  assert.deepEqual([...reorderedKeys(['a', 'b', 'c'], 'x', 'c', true)].map(([id]) => id), ['a', 'b', 'c', 'x']);
  assert.equal(code(() => reorderedKeys(['a'], 'x', 'z', false)), 'INVALID_REQUEST');
  const next = applyProjectFolderPatch(EMPTY_FOLDER, { row_version: 0, pinned: true, archived: true }, '2026-12-05T09:00:00Z');
  assert.equal(next.row_version, 1); assert.equal(next.pinned_at, '2026-12-05T09:00:00Z'); assert.equal(next.archived, true);
  assert.equal(code(() => applyProjectFolderPatch(next, { row_version: 0, pinned: false }, 'x')), 'STALE_RESOURCE_VERSION');
});

test('development fixture: colour, pin, groups, archive, reorder, idempotent replay and write permission', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'eps-folders-'));
  try {
    const projects = [project('p1', 'Alpha', 'Northwind'), project('p2', 'Beta'), project('p3', 'Gamma')];
    let writer = true;
    const folders = createFixtureProjectFolders(dir, { projects: async () => projects, canWrite: async () => writer }, () => new Date('2026-12-05T09:00:00Z'));
    const actor = { principal_id: 'u1' };
    const names = async (options = {}) => (await folders.listProjectFolders(actor, options)).data.map(row => row.name);
    assert.deepEqual(await names(), ['Alpha', 'Beta', 'Gamma']);
    const pinned = await folders.updateProjectFolder(actor, 'p3', { row_version: 0, pinned: true, color_key: 'rose' }, { idempotencyKey: 'fixture-key-0000001' });
    assert.equal(pinned.folder.row_version, 1);
    const replay = await folders.updateProjectFolder(actor, 'p3', { row_version: 0, pinned: true, color_key: 'rose' }, { idempotencyKey: 'fixture-key-0000001' });
    assert.deepEqual(replay, pinned);
    await assert.rejects(folders.updateProjectFolder(actor, 'p3', { row_version: 0, pinned: false }, { idempotencyKey: 'fixture-key-0000001' }), /different input/u);
    assert.deepEqual(await names(), ['Gamma', 'Alpha', 'Beta']);
    await folders.updateProjectFolder(actor, 'p2', { row_version: 0, before_id: 'p1' }, { idempotencyKey: 'fixture-key-0000002' });
    assert.deepEqual(await names(), ['Gamma', 'Beta', 'Alpha']);
    const group = await folders.createProjectGroup(actor, { name: 'Q1' }, { idempotencyKey: 'fixture-key-0000003' });
    await folders.updateProjectFolder(actor, 'p1', { row_version: 1, group_id: group.id }, { idempotencyKey: 'fixture-key-0000004' });
    assert.deepEqual(await names(), ['Gamma', 'Beta']);
    assert.deepEqual(await names({ group_id: group.id }), ['Alpha']);
    assert.equal((await folders.listProjectGroups(actor)).data[0].project_count, 1);
    await folders.updateProjectGroup(actor, group.id, { row_version: 1, archived: true }, { idempotencyKey: 'fixture-key-0000005' });
    assert.deepEqual(await names(), ['Gamma', 'Beta', 'Alpha']);
    await folders.updateProjectFolder(actor, 'p2', { row_version: 1, archived: true }, { idempotencyKey: 'fixture-key-0000006' });
    assert.deepEqual(await names(), ['Gamma', 'Alpha']);
    assert.deepEqual(await names({ view: 'archived' }), ['Beta']);
    assert.deepEqual(await names({ q: 'north' }), ['Alpha']);
    writer = false;
    await assert.rejects(folders.updateProjectFolder(actor, 'p2', { row_version: 2, archived: false }, { idempotencyKey: 'fixture-key-0000007' }), /not permitted/u);
    writer = true;
    await assert.rejects(folders.updateProjectFolder(actor, 'p2', { row_version: 2, archived: false }, {}), /Idempotency-Key/u);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
