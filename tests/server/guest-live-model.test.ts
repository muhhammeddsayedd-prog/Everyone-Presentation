import test from 'node:test';
import assert from 'node:assert/strict';
import { assetPersonMap, guestDeckReview, hotspotStyle, mergeComments, pageForPerson, personHotspots, personThread, readDraft, reviewerSecret, swipeDirection, writeDraft, draftKey } from '../../apps/web/components/guest/live-model.ts';
import { editorialTemplateOf } from '../../apps/web/components/presentation/editorial.ts';
import type { PersonComment } from '../../packages/domain/src/person-feedback.ts';
import { live145, personKey } from '../fixtures/guest-live.ts';

function deck145() {
  const live = live145(); const template = editorialTemplateOf({ key: 'everyone-casting', version: live.template_version, content_sha256: live.template_content_hash });
  assert.ok(template, '1.4.5 registry identity resolves');
  return { live, deck: template.compose(guestDeckReview(live, {}), { versionLabel: 'Live' }) };
}

test('1.4.5: the slot grid page maps each portrait to its person; cover, wordmark and logos get no actions', () => {
  const { live, deck } = deck145();
  assert.deepEqual(personHotspots(deck, 0, live), [], 'cover');
  const grid = deck.pages.findIndex(page => personHotspots(deck, page.index, live).length === 3);
  assert.ok(grid > 0, 'one page shows the three Mother options');
  const spots = personHotspots(deck, grid, live);
  assert.deepEqual(spots.map(spot => spot.key).sort(), [personKey(1), personKey(2), personKey(3)].sort());
  const page = deck.pages[grid] as unknown as { elements: { kind: string; role?: string; box: number[]; source?: { asset_id?: string } }[] };
  for (const spot of spots) {
    // The hotspot is exactly the portrait's box, and that portrait shows this person's pinned picture.
    const image = page.elements.find(element => element.kind === 'image' && element.box.join() === spot.box.join());
    assert.equal(image?.source?.asset_id, live.presentation!.slides[spot.slide - 1].portrait!.asset_id);
  }
  assert.equal(spots.find(spot => spot.key === personKey(3))?.name, 'سلمى الاصطناعية');
  const last = deck.pages.length - 1; assert.deepEqual(personHotspots(deck, last, live), [], 'closing page');
});

test('1.4.5: a person without a pinned portrait is matched through their drawn frame; pageForPerson finds them', () => {
  const { live, deck } = deck145();
  const page = pageForPerson(deck, live, personKey(4)); assert.notEqual(page, null);
  const spots = personHotspots(deck, page!, live); assert.deepEqual(spots.map(spot => spot.key), [personKey(4)]);
  assert.equal(spots[0].video_asset_id, live.slides[4].video_asset_id);
  assert.equal(pageForPerson(deck, live, 'missing-person-key-xxxxxxxxxxxxx'), null);
});

test('asset map: frames and portraits map to their person; an image shared by two people maps to neither', () => {
  const live = live145(); live.slides[2].frame_asset_ids = [live.slides[1].frame_asset_ids[0]];
  const map = assetPersonMap(live);
  assert.equal(map.get(live.presentation!.slides[0].portrait!.asset_id), 1);
  assert.equal(map.has(live.slides[1].frame_asset_ids[0]), false);
  assert.equal(map.get(live.slides[4].frame_asset_ids[0]), 4);
});

test('owner-less pages (1.2.0 style): asset match first, single-source fallback only for person images', () => {
  const live = live145();
  const deck = { canvas: { width: 1920, height: 1080 }, pages: [{ index: 0, layout: 'cast_detail', source_index: 1, elements: [
    { kind: 'image', role: 'brand', box: [0, 0, 10, 10] as const, source: { type: 'static' } },
    { kind: 'image', role: 'frame', box: [100, 100, 300, 400] as const, source: { type: 'asset', asset_id: 'unknown' } },
    { kind: 'image', role: 'media', box: [500, 100, 600, 400] as const, source: { type: 'asset', asset_id: 'scene-reference' } }] }] };
  assert.deepEqual(personHotspots(deck, 0, live).map(spot => [spot.key, spot.box.join()]), [[personKey(1), '100,100,300,400']]);
  assert.deepEqual(hotspotStyle([960, 540, 480, 270], deck.canvas), { left: '50%', top: '50%', width: '25%', height: '25%' });
});

test('swipe: long horizontal moves and quick flicks turn the page; vertical scrolls and short drags do not', () => {
  assert.equal(swipeDirection({ dx: -120, dy: 10, ms: 400 }), 'next');
  assert.equal(swipeDirection({ dx: 90, dy: -20, ms: 600 }), 'previous');
  assert.equal(swipeDirection({ dx: -30, dy: 2, ms: 40 }), 'next', 'flick');
  assert.equal(swipeDirection({ dx: -30, dy: 2, ms: 400 }), null, 'slow short drag');
  assert.equal(swipeDirection({ dx: -100, dy: 90, ms: 200 }), null, 'diagonal scroll');
  assert.equal(swipeDirection({ dx: 0, dy: 0, ms: 10 }), null, 'tap');
});

test('drafts are kept per lane and person, cleared when empty, and survive storage failures', () => {
  const values = new Map<string, string>();
  const store = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value), removeItem: (key: string) => void values.delete(key) };
  writeDraft(store, 'series-a', personKey(1), 'Unsent thought');
  assert.equal(readDraft(store, 'series-a', personKey(1)), 'Unsent thought');
  assert.equal(readDraft(store, 'series-a', personKey(2)), '');
  assert.equal(readDraft(store, 'series-b', personKey(1)), '');
  assert.ok(values.has(draftKey('series-a', personKey(1))));
  writeDraft(store, 'series-a', personKey(1), '   '); assert.equal(values.size, 0);
  const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); }, removeItem: () => { throw new Error('denied'); } };
  assert.doesNotThrow(() => writeDraft(broken, 's', 'p', 'x')); assert.equal(readDraft(broken, 's', 'p'), ''); assert.equal(readDraft(null, 's', 'p'), '');
});

test('threads: replies nest under any comment, other people are excluded, merging never duplicates', () => {
  const comment = (id: string, key: string, parent: string | null, at: string): PersonComment => ({ id, person_key: key, snapshot_id: 's', parent_comment_id: parent, author_display_name: id,
    company: null, from_team: false, own: false, body: id, row_version: 1, created_at: at, updated_at: at });
  const all = [comment('c3', 'p', 'c2', '2026-12-05T10:03:00Z'), comment('c1', 'p', null, '2026-12-05T10:01:00Z'), comment('c2', 'p', 'c1', '2026-12-05T10:02:00Z'),
    comment('x', 'q', null, '2026-12-05T10:00:00Z'), comment('orphan', 'p', 'gone', '2026-12-05T10:04:00Z')];
  const thread = personThread(all, 'p');
  assert.deepEqual(thread.map(node => node.comment.id), ['c1', 'orphan']);
  assert.equal(thread[0].replies[0].comment.id, 'c2'); assert.equal(thread[0].replies[0].replies[0].comment.id, 'c3');
  const merged = mergeComments(all, [{ ...all[1], body: 'edited' }]); assert.equal(merged.length, all.length); assert.equal(merged.find(item => item.id === 'c1')?.body, 'edited');
});

test('reviewer key: 43 base64url characters, kept per lane, regenerated only when missing or malformed', () => {
  const values = new Map<string, string>(); let calls = 0;
  const store = { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value), removeItem: (key: string) => void values.delete(key) };
  const random = (bytes: Uint8Array) => { calls++; return bytes.fill(251); };
  const first = reviewerSecret(store, 'lane-1', random);
  assert.match(first, /^[A-Za-z0-9_-]{43}$/u); assert.equal(reviewerSecret(store, 'lane-1', random), first); assert.equal(calls, 1);
  values.set('eps-reviewer:lane-2', 'short'); reviewerSecret(store, 'lane-2', random); assert.equal(calls, 2);
  assert.match(reviewerSecret(null, 'lane-3', random), /^[A-Za-z0-9_-]{43}$/u);
});
