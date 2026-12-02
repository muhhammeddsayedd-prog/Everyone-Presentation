import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CASTING_OUTPUTS, inCastingOutput, isCastingOutput, type AssignmentPosition } from '../../packages/domain/src/casting-types.ts';
import { composeCastingDeck } from '../../packages/templates/versions/1.4.4/compose-casting.ts';

const rows: { id: string; position: AssignmentPosition; shortlist_included: boolean }[] = [
  { id: 'main-picked', position: 'main', shortlist_included: true }, { id: 'backup-picked', position: 'backup', shortlist_included: true },
  { id: 'option-picked', position: 'option', shortlist_included: true }, { id: 'option', position: 'option', shortlist_included: false },
  { id: 'backup', position: 'backup', shortlist_included: false }, { id: 'main', position: 'main', shortlist_included: false },
];
const lane = (output: typeof CASTING_OUTPUTS[number]) => rows.filter(row => inCastingOutput(output, row)).map(row => row.id);

test('lanes nest widest first: Shortlist ⊇ Selection (picked) ⊇ Final (picked Main and Backup)', () => {
  assert.deepEqual(CASTING_OUTPUTS, ['shortlist', 'selection', 'final']);
  assert.deepEqual(lane('shortlist'), rows.map(row => row.id));
  assert.deepEqual(lane('selection'), ['main-picked', 'backup-picked', 'option-picked']);
  assert.deepEqual(lane('final'), ['main-picked', 'backup-picked']);
  for (const [wide, narrow] of [['shortlist', 'selection'], ['selection', 'final']] as const) assert.ok(lane(narrow).every(id => lane(wide).includes(id)));
  for (const value of ['shortlist', 'selection', 'final']) assert.equal(isCastingOutput(value), true);
  for (const value of ['Final', 'all', null, undefined, 1]) assert.equal(isCastingOutput(value), false);
});

test('template 1.4.4 names each lane on the cover', () => {
  const titles = Object.fromEntries((['shortlist', 'selection', 'final'] as const).map(output => {
    const review = { output_type: output, cover: { project_name: 'Synthetic', client_name: null, title: 'x', logo_asset_id: null, agency_logo_asset_id: null, presentation: {} }, slides: [], scenes: [] };
    const deck = composeCastingDeck(review as never);
    return [output, JSON.stringify(deck.pages[0])];
  }));
  assert.match(titles.shortlist, /Cast Shortlist/); assert.match(titles.selection, /Cast Selection/); assert.match(titles.final, /Final Cast/);
});
