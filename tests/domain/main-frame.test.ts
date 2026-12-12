import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { mainFrameOf } from '../../packages/domain/src/main-frame.ts';
import { hintSource } from '../../apps/web/components/CandidatePortrait.tsx';

const tape = (...frames: [string, number][]) => ({ available_frames: frames.map(([asset_id, timestamp_ms]) => ({ asset_id, timestamp_ms })) });

test('main frame is the 0:00 frame of the newest (last) tape only', () => {
  assert.equal(mainFrameOf([tape(['old-zero', 0]), tape(['three', 3000], ['zero', 0])]), 'zero');
  assert.equal(mainFrameOf([tape(['old-zero', 0]), tape(['three', 3000])]), null, 'an older tape 0:00 frame never counts');
  assert.equal(mainFrameOf([tape(['late', 101])]), null, 'only 0-100 ms counts as 0:00');
  assert.equal(mainFrameOf([tape(['b', 40], ['a', 40], ['c', 0])]), 'c', 'earliest wins');
  assert.equal(mainFrameOf([tape(['b', 0], ['a', 0])]), 'a', 'ties are stable');
  assert.equal(mainFrameOf([]), null);
  assert.equal(mainFrameOf(null), null);
});

test('library hint shows the frame before the archive photo', () => {
  const photo = { asset_id: 'p', thumb_asset_id: 'pt' };
  assert.equal(hintSource({ photo, frameAssetId: 'f' }, 'thumb'), '/api/v1/media/f/content');
  assert.equal(hintSource({ photo, frameAssetId: null }, 'thumb'), '/api/v1/candidate-photos/pt/content');
  assert.equal(hintSource({ photo, frameAssetId: null }, 'large'), '/api/v1/candidate-photos/p/content');
  assert.equal(hintSource({ photo: null, frameAssetId: null }, 'thumb'), null);
});

test('m73 is a required migration and its database test exists', () => {
  assert.match(readFileSync('apps/web/lib/server-info.ts', 'utf8'), /'20261212100000'/);
  assert.match(readFileSync('tests/db/m73-frame-zero.sql', 'utf8'), /M73_FRAME_ZERO_TESTS_PASSED/);
});
