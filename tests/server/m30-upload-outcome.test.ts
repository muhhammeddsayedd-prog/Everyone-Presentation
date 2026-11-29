import assert from 'node:assert/strict';
import test from 'node:test';
import { isAutoMatched, uploadOutcomeText } from '../../apps/web/components/upload-outcome.ts';

const ready = { state: 'ready' as const, membership_outcome: 'added' as const };

test('an upload for no chosen person that joined an existing person reads as merged', () => {
  const row = { ...ready, candidate_outcome: 'tape_added' as const, target_candidate_id: null };
  assert.equal(isAutoMatched(row), true);
  assert.equal(uploadOutcomeText(row, true, 'Synthetic Atef'), 'Already in Library: merged into Synthetic Atef · Added to this project');
  assert.equal(uploadOutcomeText({ ...row, membership_outcome: 'already_member' }, true, null), 'Already in Library: merged into an existing person · Already in this project');
});

test('a tape added for a chosen person keeps the existing wording', () => {
  const row = { ...ready, candidate_outcome: 'tape_added' as const, target_candidate_id: 'person' };
  assert.equal(isAutoMatched(row), false);
  assert.equal(uploadOutcomeText(row, true, 'Synthetic Atef'), 'New tape ready for Synthetic Atef · Added to this project');
  // Callers without the target field (older rows) never claim a merge.
  assert.equal(uploadOutcomeText({ ...ready, candidate_outcome: 'tape_added' }, true, 'X'), 'New tape ready for X · Added to this project');
});

test('a new person and unknown outcomes are unchanged', () => {
  assert.equal(uploadOutcomeText({ ...ready, candidate_outcome: 'created', target_candidate_id: null }, true, null), 'New person saved in Library · Added to this project');
  assert.equal(uploadOutcomeText({ state: 'ready', candidate_outcome: null, membership_outcome: null, target_candidate_id: null }, null, null), 'Tape ready');
  assert.equal(isAutoMatched({ candidate_outcome: 'created', target_candidate_id: null }), false);
});
