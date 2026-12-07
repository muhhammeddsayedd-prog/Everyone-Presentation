import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CASTING_OUTPUTS, inCastingOutput, isCastingOutput, laneOutput, LANE_TO_OUTPUT, OUTPUT_TO_LANE, outputOf, type AssignmentPosition } from '../../packages/domain/src/casting-types.ts';
import { composeCastingDeck } from '../../packages/templates/versions/1.4.4/compose-casting.ts';

// m69d: Final is its own flag (final_included implies picked); a kept Main/Backup outside Final does not count.
const rows: { id: string; position: AssignmentPosition; shortlist_included: boolean; final_included: boolean }[] = [
  { id: 'main-final', position: 'main', shortlist_included: true, final_included: true }, { id: 'backup-final', position: 'backup', shortlist_included: true, final_included: true },
  { id: 'second-main-final', position: 'main', shortlist_included: true, final_included: true },
  { id: 'option-picked', position: 'option', shortlist_included: true, final_included: false }, { id: 'kept-main-picked', position: 'main', shortlist_included: true, final_included: false },
  { id: 'option', position: 'option', shortlist_included: false, final_included: false }, { id: 'kept-backup', position: 'backup', shortlist_included: false, final_included: false },
];
const lane = (output: typeof CASTING_OUTPUTS[number]) => rows.filter(row => inCastingOutput(output, row)).map(row => row.id);

test('lanes nest widest first: Selection (stored shortlist) ⊇ Shortlist (stored selection, picked) ⊇ Final (final_included)', () => {
  assert.deepEqual(CASTING_OUTPUTS, ['shortlist', 'selection', 'final']);
  assert.deepEqual(lane('shortlist'), rows.map(row => row.id));
  assert.deepEqual(lane('selection'), ['main-final', 'backup-final', 'second-main-final', 'option-picked', 'kept-main-picked']);
  assert.deepEqual(lane('final'), ['main-final', 'backup-final', 'second-main-final']);
  for (const [wide, narrow] of [['shortlist', 'selection'], ['selection', 'final']] as const) assert.ok(lane(narrow).every(id => lane(wide).includes(id)));
  assert.deepEqual(rows.map(outputOf), ['final', 'final', 'final', 'selection', 'selection', 'shortlist', 'shortlist']);
  for (const value of ['shortlist', 'selection', 'final']) assert.equal(isCastingOutput(value), true);
  for (const value of ['Final', 'all', 'pool', 'picked', null, undefined, 1]) assert.equal(isCastingOutput(value), false);
});

test('neutral lane ids map to the stored ids, and the stored ids keep their old meaning', () => {
  assert.deepEqual(LANE_TO_OUTPUT, { pool: 'shortlist', picked: 'selection', final: 'final' });
  assert.deepEqual(OUTPUT_TO_LANE, { shortlist: 'pool', selection: 'picked', final: 'final' });
  assert.equal(laneOutput('pool'), 'shortlist'); assert.equal(laneOutput('picked'), 'selection'); assert.equal(laneOutput('final'), 'final');
  // An old link or script that said "shortlist" meant everyone, and still gets everyone.
  assert.equal(laneOutput('shortlist'), 'shortlist'); assert.equal(laneOutput('selection'), 'selection');
  for (const value of ['Shortlist', 'everyone', '', null, 2]) assert.equal(laneOutput(value), null);
});

// The pinned 1.4.4 template still prints the pre-m69d names; the new names reach print in the next template version
// (package E's 1.4.6). Released templates are hash-pinned and never edited.
test('template 1.4.4 names each lane on the cover (pinned: pre-m69d names)', () => {
  const titles = Object.fromEntries((['shortlist', 'selection', 'final'] as const).map(output => {
    const review = { output_type: output, cover: { project_name: 'Synthetic', client_name: null, title: 'x', logo_asset_id: null, agency_logo_asset_id: null, presentation: {} }, slides: [], scenes: [] };
    const deck = composeCastingDeck(review as never);
    return [output, JSON.stringify(deck.pages[0])];
  }));
  assert.match(titles.shortlist, /Cast Shortlist/); assert.match(titles.selection, /Cast Selection/); assert.match(titles.final, /Final Cast/);
});
