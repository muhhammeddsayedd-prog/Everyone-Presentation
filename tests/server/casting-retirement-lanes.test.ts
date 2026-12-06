import test from 'node:test';
import assert from 'node:assert/strict';
import { readCastingRetirementPreview, type CastingReadPort } from '../../apps/web/components/casting-retirement.ts';

// A fake server that applies the real m39 lane rule to GET /workspaces/{id}/assignments:
// shortlist (default) = every active assignment; selection = picked; final = picked Main/Backup.
const W = '30000000-0000-4000-8000-000000000001';
const P = '30000000-0000-4000-8000-000000000002';
const role = { id: 'role-1', workspace_id: W, name: 'Father', headcount: 2, sort_order: 0, row_version: 3, archived: false };
const slots = [0, 1].map(index => ({ id: `slot-${index}`, role_id: role.id, label: `Father ${index + 1}`, sort_order: index, row_version: 1, archived: false }));
const pool = [0, 1].map(index => ({ id: `pool-${index}`, workspace_id: W, candidate_id: `person-${index}`, row_version: 1 }));
const assignments = [
  { id: 'picked-main', workspace_id: W, slot_id: 'slot-0', workspace_candidate_id: 'pool-0', position: 'main', shortlist_included: true },
  { id: 'unpicked-option', workspace_id: W, slot_id: 'slot-1', workspace_candidate_id: 'pool-1', position: 'option', shortlist_included: false },
].map(row => ({ ...row, presentation_notes: null, internal_notes: null, sort_order: 0, row_version: 1, archived: false }));

const read: CastingReadPort = async path => {
  const url = new URL(path, 'http://studio.invalid');
  const page = (data: unknown[]) => ({ request_id: 'r', data, page: { next_cursor: null } });
  if (url.pathname === `/api/v1/workspaces/${W}`) return { request_id: 'r', data: { id: W, project_id: P, row_version: 7, draft_revision: 4 } } as never;
  if (url.pathname.endsWith('/roles')) return page([role]) as never;
  if (url.pathname.endsWith('/candidates')) return page(pool) as never;
  if (url.pathname.endsWith('/slots')) return page(slots) as never;
  if (url.pathname.endsWith('/assignments')) {
    const lane = url.searchParams.get('output_type') ?? 'shortlist';
    return page(assignments.filter(row => lane === 'shortlist' || row.shortlist_included && (lane === 'selection' || ['main', 'backup'].includes(row.position)))) as never;
  }
  throw new Error(`Unexpected read ${url.pathname}`);
};

test('the removal preview lists every active assignment, including people not picked for the Selection', async () => {
  const preview = await readCastingRetirementPreview(W, { kind: 'role', id: role.id, row_version: role.row_version }, new AbortController().signal, read);
  assert.deepEqual(preview.choices.map(choice => choice.assignment_id), ['picked-main', 'unpicked-option']);
  assert.deepEqual(preview.choices.map(choice => choice.shortlisted), [true, false]);
});
