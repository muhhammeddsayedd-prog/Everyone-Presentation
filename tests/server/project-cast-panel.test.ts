import test from 'node:test';
import assert from 'node:assert/strict';
import { NO_FILTER, arrangeCast, projectCast, slideCountLabel, slideUses } from '../../apps/web/components/project-cast/cast-usage.ts';
import type { StagePage } from '../../apps/web/components/workspace/stage-pages.ts';
import type { ReviewSlide } from '../../packages/domain/src/review-types.ts';

// Package N (project cast panel): counts and slide numbers come from the pages the strip draws. Synthetic ids only.
const person = (poolId: string, slotId: string, roleId = 'r1'): ReviewSlide => ({ kind: 'candidate', workspace_candidate_id: poolId, slot_id: slotId, role_id: roleId } as unknown as ReviewSlide);
const pending = (slotId: string): ReviewSlide => ({ kind: 'pending', workspace_candidate_id: null, slot_id: slotId, role_id: 'r1' } as unknown as ReviewSlide);
const page = (index: number, kind: StagePage['kind'], slides: ReviewSlide[], extra: Partial<StagePage> = {}): StagePage =>
  ({ index, key: `k${index}`, label: `Page ${index + 1}`, kind, slide: slides[0] ?? null, slides, ...extra });
const assignment = (poolId: string, slotId: string, lane: 'shortlist' | 'selection' | 'final', archived = false) =>
  ({ workspace_candidate_id: poolId, slot_id: slotId, archived, shortlist_included: lane !== 'shortlist', final_included: lane === 'final' });

const pages: StagePage[] = [
  page(0, 'cover', []),
  page(1, 'divider', [person('a', 's1')]), // dividers show nobody, even when they reference a slot's record
  page(2, 'detail', [person('a', 's1'), person('b', 's1')]),
  page(3, 'detail', [person('a', 's2'), person('a', 's2')]), // the same person twice on one page counts once
  page(4, 'copy', [person('b', 's3')], { copyId: 'c1' }),
  page(5, 'detail', [person('b', 's3')], { copyId: 'c1' }),
  page(6, 'pending', [pending('s4')]),
  page(7, 'detail', [person('a', 's5')]),
  page(8, 'closing', []),
];

test('slide numbers are the strip numbers, one per page the person is drawn on', () => {
  const uses = slideUses(pages, new Set(['s5']));
  assert.deepEqual(uses.get('a')?.map(use => use.number), [3, 4, 8]);
  assert.deepEqual(uses.get('b')?.map(use => use.number), [3, 6], 'copy title pages draw nobody');
  assert.deepEqual(uses.get('a')?.map(use => use.hidden), [false, false, true], 'a page whose slots are all hidden is hidden');
  assert.equal(uses.get('a')?.[0].key, 'k2');
});

test('the panel lists the project pool and nobody else, with lanes, roles and counts that match the pages', () => {
  const pool = [{ id: 'a', candidate_id: 'ca' }, { id: 'b', candidate_id: 'cb' }, { id: 'z', candidate_id: 'cz' }, { id: 'a', candidate_id: 'ca' }];
  const slots = [{ id: 's1', role_id: 'r1' }, { id: 's2', role_id: 'r2' }, { id: 's3', role_id: 'r1' }, { id: 's5', role_id: 'r3', hidden: true }, { id: 'old', role_id: 'r9', archived: true }];
  const assignments = [assignment('a', 's1', 'final'), assignment('a', 's2', 'shortlist'), assignment('b', 's1', 'selection'), assignment('b', 's3', 'shortlist', true), assignment('ghost', 's1', 'final'), assignment('z', 'old', 'shortlist')];
  const rows = projectCast({ pool, assignments, slots, pages });
  assert.deepEqual(rows.map(row => row.poolId), ['a', 'b', 'z'], 'once each, and only people in the pool');
  const [a, b, z] = rows;
  assert.equal(a.slides.length, 3); assert.equal(b.slides.length, 2); assert.equal(z.slides.length, 0);
  assert.deepEqual(a.lanes, ['shortlist', 'selection', 'final'], 'Final implies the wider lanes');
  assert.deepEqual(b.lanes, ['shortlist', 'selection'], 'archived choices do not count');
  assert.deepEqual(a.roleIds.sort(), ['r1', 'r2']);
  assert.deepEqual(z.lanes, ['shortlist']); assert.deepEqual(z.roleIds, [], 'archived slots give no role');
  // The counts equal the people drawn on the detail pages, page by page.
  const drawn = pages.filter(item => item.kind === 'detail').reduce((sum, item) => sum + new Set((item.slides ?? []).filter(slide => slide.kind === 'candidate').map(slide => slide.workspace_candidate_id)).size, 0);
  assert.equal(rows.reduce((sum, row) => sum + row.slides.length, 0), drawn);
});

test('sorting: by name or by count, people on no slide always last; filters by lane, role and name', () => {
  const row = (poolId: string, count: number, lanes: ('shortlist' | 'selection' | 'final')[] = ['shortlist'], roleIds: string[] = ['r1']) =>
    ({ poolId, candidateId: `c${poolId}`, lanes, roleIds, slides: Array.from({ length: count }, (_, n) => ({ key: `${poolId}${n}`, number: n + 1, label: '', hidden: false })) });
  const items = [
    { row: row('1', 1), name: 'Zeina' }, { row: row('2', 0), name: 'Adam' }, { row: row('3', 4, ['shortlist', 'selection'], ['r2']), name: 'Mona' },
    { row: row('4', 2, ['shortlist', 'selection', 'final']), name: 'bassem' }, { row: row('5', 0), name: null }, { row: row('6', 2), name: null },
  ];
  assert.deepEqual(arrangeCast(items, NO_FILTER, 'name').map(item => item.name), ['bassem', 'Mona', 'Zeina', null, 'Adam', null]);
  assert.deepEqual(arrangeCast(items, NO_FILTER, 'count').map(item => item.row.poolId), ['3', '4', '6', '1', '2', '5']);
  assert.deepEqual(arrangeCast(items, { lane: 'selection', roleId: 'all' }, 'name').map(item => item.name), ['bassem', 'Mona']);
  assert.deepEqual(arrangeCast(items, { lane: 'all', roleId: 'r2' }, 'name').map(item => item.name), ['Mona']);
  assert.deepEqual(arrangeCast(items, NO_FILTER, 'name', item => item.name?.startsWith('M') ?? false).map(item => item.name), ['Mona']);
  assert.equal(items[0].name, 'Zeina', 'the input is not reordered');
});

test('count label', () => {
  assert.equal(slideCountLabel(0), 'No slides'); assert.equal(slideCountLabel(1), '1 slide'); assert.equal(slideCountLabel(3), '3 slides');
});
