// Regression tests for the 2026-12-06 MCP bug report (EPS-02, EPS-07, EPS-10).
import test from 'node:test';
import { slotsBulkFrom } from './slots-bulk-fake.ts';
import assert from 'node:assert/strict';
import type { JourneyContext, OperationCall } from '../../apps/web/lib/journey/context.ts';
import { adjustRoles } from '../../apps/web/lib/journey/writes-setup.ts';
import { setPicture } from '../../apps/web/lib/journey/writes-casting.ts';
import { findPeople, hasCastFilters, viewPerson } from '../../apps/web/lib/journey/people.ts';
import { validateOperationInput } from '../../apps/web/lib/mcp.ts';
import { assertOperationInput } from './journey-contract.ts';

const KEY = 'journey-key-0123456789'; const W = 'workspace-1';
type Handler = (input: Record<string, unknown>) => unknown;
function fake(handlers: Record<string, Handler>) {
  const calls: { name: string; input: Record<string, unknown> }[] = [];
  const call: OperationCall = async (name, input = {}) => {
    calls.push({ name, input });
    assertOperationInput(name, input);
    const handler = handlers[name] ?? (name === 'cast_slots_bulk' && handlers.cast_slot_bulk ? slotsBulkFrom(handlers.cast_slot_bulk as never, single => calls.push({ name: 'cast_slot_bulk', input: single })) : undefined);
    if (!handler) throw new Error(`unexpected operation ${name}`);
    const value = handler(input) as { data?: unknown };
    return (value && typeof value === 'object' && 'data' in value ? value : { data: value, page: { next_cursor: null } }) as never;
  };
  const ctx: JourneyContext = { call, images: { photo: async () => new Uint8Array(), media: async () => new Uint8Array() } };
  return { ctx, calls };
}

test('EPS-02: the contract guard rejects paging arguments on list_candidate_photos', () => {
  const sent = validateOperationInput('list_candidate_photos', { candidate_id: 'c1', limit: 100 });
  assert.equal(sent.ok, false);
  assert.ok(sent.fields.some(field => field.keyword === 'additionalProperties'));
  assert.throws(() => assertOperationInput('list_candidate_photos', { candidate_id: 'c1', limit: 100 }));
  assert.doesNotThrow(() => assertOperationInput('list_candidate_photos', { candidate_id: 'c1' }));
});

test('EPS-02: set_picture with photo_id and view_person read photos without paging arguments', async () => {
  const photos = [{ id: 'ph1', position: 1, cover: true, asset_id: 'a1', thumb_asset_id: 't1' }];
  const { ctx, calls } = fake({
    list_workspace_candidates: () => [{ id: 'wc1', candidate_id: 'c1', row_version: 2, portrait_asset_id: null, portrait_source: null, media_selection_state: 'unset' }],
    list_candidate_photos: () => photos,
    update_workspace_candidate: () => ({ id: 'wc1' }),
  });
  const result = await setPicture(ctx, W, { candidate_id: 'c1', photo_id: 'ph1' }, KEY);
  assert.equal(result.status, 'pinned');
  assert.deepEqual(calls.find(row => row.name === 'list_candidate_photos')!.input, { candidate_id: 'c1' });
  const view = fake({
    get_candidate: () => ({ id: 'c1', facts: { name: 'Sara', age_or_range: null, stated_gender: null, city: null, languages: [] }, review_status: 'unreviewed', possible_duplicate: false, row_version: 1 }),
    list_candidate_photos: () => photos, get_candidate_media: () => [], get_candidate_profile: () => ({ values: [] }),
  });
  await viewPerson(view.ctx, { candidate_id: 'c1' }).catch(() => undefined);
  for (const row of view.calls.filter(row => row.name === 'list_candidate_photos')) assert.deepEqual(row.input, { candidate_id: 'c1' });
});

test('EPS-07: adjust_roles fills missing requirement keys, merges partial updates and names bad keys', async () => {
  const current = { age_range: '35-50', gender_requirement: 'Male', appearance_performance: null, languages: ['Arabic'], accents: [], skills: [],
    scene_references: [], shoot_dates: [], location: 'Cairo', availability_requirements: null, other_instructions: null };
  const handlers: Record<string, Handler> = {
    list_roles: () => [{ id: 'r1', name: 'Father', headcount: 1, row_version: 4, archived: false, clarifications: [], requirements: current }],
    create_role: input => ({ id: 'r2', name: (input.body as { name: string }).name }),
    update_role: () => ({ id: 'r1' }),
  };
  const { ctx, calls } = fake(handlers);
  await adjustRoles(ctx, W, { changes: [
    { action: 'add', name: 'Mother', requirements: { age_range: '35-45', languages: 'Arabic' } },
    { action: 'update', role_id: 'r1', requirements: { skills: ['Driving'] } }] }, KEY);
  const created = calls.find(row => row.name === 'create_role')!.input.body as { requirements: Record<string, unknown> };
  assert.equal(Object.keys(created.requirements).length, 11);
  assert.equal(created.requirements.age_range, '35-45'); assert.deepEqual(created.requirements.languages, ['Arabic']); assert.deepEqual(created.requirements.skills, []);
  const patched = calls.find(row => row.name === 'update_role')!.input.body as { requirements: Record<string, unknown> };
  assert.deepEqual(patched.requirements, { ...current, skills: ['Driving'] }, 'other requirement values are kept');

  await assert.rejects(adjustRoles(fake(handlers).ctx, W, { changes: [{ action: 'add', name: 'Son', requirements: { age: '10' } }] }, KEY),
    (error: Error & { code?: string }) => error.code === 'VALIDATION_FAILED' && /changes\[0\]\.requirements has unknown key\(s\) "age"/u.test(error.message));
  await assert.rejects(adjustRoles(fake(handlers).ctx, W, { changes: [{ action: 'add', name: 'Son', headcount: 0 }] }, KEY), { code: 'VALIDATION_FAILED' });
  await assert.rejects(adjustRoles(fake(handlers).ctx, W, { changes: [{ action: 'add', name: 'Son', requirements: { languages: [3] } }] }, KEY), { code: 'VALIDATION_FAILED' });
});

test('EPS-10: a role without cast filters does not mark everyone as fitting', async () => {
  const row = { id: 'c1', facts: { name: 'Omar', age_or_range: '14', stated_gender: 'male', city: null, languages: [] }, review_status: 'unreviewed', role_fit: { fits: true, failed: [], unknown: [] } };
  const unfiltered = fake({ search_candidates: () => [row], list_roles: () => [{ id: 'r1', name: 'Father', archived: false, cast_filters: {} }] });
  const result = await findPeople(unfiltered.ctx, { workspace_id: W, role_id: 'r1' });
  assert.equal((result.people[0] as { role_fit?: unknown }).role_fit, 'no filters set');
  assert.match(result.summary, /no cast filters/u);
  assert.ok(result.next_actions.some(action => JSON.stringify(action).includes('suggest_candidate_filters')));
  const filtered = fake({ search_candidates: () => [row], list_roles: () => [{ id: 'r1', name: 'Father', archived: false, cast_filters: { age: { min: 35, max: 50 } } }] });
  const fit = await findPeople(filtered.ctx, { workspace_id: W, role_id: 'r1' });
  assert.deepEqual((fit.people[0] as { role_fit?: unknown }).role_fit, { fits: true, missing: [], unknown: [] });
  assert.equal(hasCastFilters({ gender: [], age: { min: null, max: null } }), false);
  assert.equal(hasCastFilters({ playing_age: ['age_35_44'] }), true);
});
