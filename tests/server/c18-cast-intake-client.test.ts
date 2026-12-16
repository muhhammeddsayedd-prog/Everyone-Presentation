// c18 Bring in cast, browser side: folder listing, fingerprints, sorting-screen decisions, batch ids and file names.
// Synthetic names and bytes only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { commonFolder, filesFromList, ignoredPath } from '../../apps/web/lib/cast-intake/folder.ts';
import { greyPixels, quickFingerprint, rotated, sha256Hex } from '../../apps/web/lib/cast-intake/fingerprint.ts';
import { batchIdFor, buildPlan, defaultDecisions, defaultLabels, fileKey, labelKey, stableUuid } from '../../apps/web/lib/cast-intake/plan.ts';
import { storedName, tapeMime } from '../../apps/web/lib/cast-intake/runner.ts';
import type { CastIntakeCheckResult, CastIntakePeopleRow } from '../../packages/domain/src/cast-intake.ts';

const file = (path: string, bytes = 'x') => Object.assign(new File([bytes], path.split('/').at(-1)!), { webkitRelativePath: path });

test('folder listing keeps relative paths and drops system files', () => {
  const picked = filesFromList([file('Batch/Female/Synthetic Rana/IMG_0001.jpg'), file('Batch/.DS_Store'), file('Batch/__MACOSX/Female/x.jpg'), file('Batch/Thumbs.db'), file('Batch/Male/سامر تجريبي.mp4')]);
  assert.deepEqual(picked.map(p => p.path), ['Batch/Female/Synthetic Rana/IMG_0001.jpg', 'Batch/Male/سامر تجريبي.mp4']);
  assert.equal(commonFolder(picked), 'Batch');
  assert.equal(commonFolder([...picked, { path: 'loose.jpg', file: file('loose.jpg') }]), null);
  assert.ok(ignoredPath('a/desktop.ini') && !ignoredPath('a/b.jpg'));
});

test('quick fingerprint = sha256(size BE || first MiB || last MiB), same as the server definition', async () => {
  const MIB = 1024 * 1024; const bytes = new Uint8Array(3 * MIB + 17); for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 31) & 255;
  const size = Buffer.alloc(8); size.writeBigUInt64BE(BigInt(bytes.length));
  const expected = createHash('sha256').update(size).update(bytes.subarray(0, MIB)).update(bytes.subarray(bytes.length - MIB)).digest('hex');
  assert.equal(await quickFingerprint(new Blob([bytes])), expected);
  const small = new Uint8Array([1, 2, 3]); const smallSize = Buffer.alloc(8); smallSize.writeBigUInt64BE(3n);
  assert.equal(await quickFingerprint(new Blob([small])), createHash('sha256').update(smallSize).update(small).update(small).digest('hex'));
  assert.equal(await sha256Hex(new Blob([small])), createHash('sha256').update(small).digest('hex'));
});

test('grey pixels use Rec. 601 luma on RGBA', () => {
  const rgba = new Array(72 * 4).fill(0); rgba[0] = 255; rgba[5] = 255; rgba[10] = 255;
  assert.deepEqual(greyPixels(rgba).slice(0, 3), [76, 150, 29]);
});

test('EXIF orientation: only a turned or flipped JPEG counts as rotated', async () => {
  const exif = (orientation: number) => {
    const tiff = [0x49, 0x49, 0x2a, 0x00, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, orientation, 0, 0, 0, 0, 0, 0, 0];
    const body = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
    return new Blob([Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 255, ...body, 0xff, 0xda, 0, 2])]);
  };
  assert.equal(await rotated(exif(6)), true);
  assert.equal(await rotated(exif(1)), false);
  assert.equal(await rotated(new Blob([Uint8Array.from([0xff, 0xd8, 0xff, 0xda, 0, 2])])), false);
});

const row = (ref: string, verdict: CastIntakePeopleRow['verdict'], extra: Partial<CastIntakePeopleRow> = {}): CastIntakePeopleRow => ({
  ref, verdict, candidate_id: null, matched_by: [], maybe_same: [], reasons: [], files: [], layout: 'person_folder', name: null, name_ar: null, name_latin: null,
  sources: [], labels: [], flags: [], merged_refs: [], similar_refs: [], ...extra });
const K = 'c18c0000-0000-4000-8000-000000000101';
const female = { kind: 'gender' as const, value: 'female' as const, from: 'Female', on: true };
const kuwait = { kind: 'country' as const, value: 'Kuwait', from: 'الكويت', on: false };
const result: CastIntakeCheckResult = {
  people: [
    row('B/Known', 'known', { candidate_id: K, files: [{ path: 'B/Known/t.mp4', kind: 'tape', verdict: 'already_there' }, { path: 'B/Known/p.jpg', kind: 'photo', verdict: 'new_photo' }] }),
    row('B/Female/Synthetic Rana', 'new', { name: 'Synthetic Rana', name_latin: 'Synthetic Rana', name_ar: 'رنا تجريبية', labels: [female, kuwait],
      files: [{ path: 'B/Female/Synthetic Rana/r.mp4', kind: 'tape', verdict: 'new_tape' }, { path: 'B/Female/Synthetic Rana/1.jpg', kind: 'photo', verdict: 'new_photo' },
        { path: 'B/Female/Synthetic Rana/1 copy.jpg', kind: 'photo', verdict: 'repeat_in_batch' }] }),
    row('B/Mariam', 'new', { name: 'Mariam', name_latin: 'Mariam', reasons: ['one_word_name'], maybe_same: [K], files: [{ path: 'B/Mariam/m.jpg', kind: 'photo', verdict: 'new_photo' }] }),
    row('B/Male/#unnamed', 'skip', { layout: 'loose_photos', reasons: ['no_name'], files: [{ path: 'B/Male/x.jpg', kind: 'photo', verdict: 'new_photo' }] }),
    row('B/Male/WhatsApp Video 2022.mp4', 'new', { layout: 'loose_tape', reasons: ['no_name'], files: [{ path: 'B/Male/WhatsApp Video 2022.mp4', kind: 'tape', verdict: 'new_tape' }] }),
  ],
  library: {}, skipped: [], categories: [{ path: 'B/Female', labels: [female] }, { path: 'B/الكويت', labels: [kuwait] }],
  counts: { files: 8, people: 5, known: 1, new: 3, skipped_people: 1, maybe_same: 1, new_tapes: 2, new_photos: 4, already_there: 1, repeats: 1, skipped: 0 },
};

test('automatic decisions: known to their profile, new created (linked when unsure, named when no name), skip stays out; gender on, country off', () => {
  const decisions = defaultDecisions(result);
  assert.deepEqual(decisions['B/Known'], { action: 'existing', candidate_id: K });
  assert.deepEqual(decisions['B/Female/Synthetic Rana'], { action: 'new', name: 'Synthetic Rana', name_ar: 'رنا تجريبية', maybe_same: [] });
  assert.deepEqual(decisions['B/Mariam'], { action: 'new', name: 'Mariam', name_ar: null, maybe_same: [K] });
  assert.deepEqual(decisions['B/Male/#unnamed'], { action: 'skip' });
  assert.deepEqual(decisions['B/Male/WhatsApp Video 2022.mp4'], { action: 'new', name: 'Name not provided (Male/WhatsApp Video 2022)', name_ar: null, maybe_same: [] });
  const labels = defaultLabels(result);
  assert.equal(labels[labelKey(female)], true); assert.equal(labels[labelKey(kuwait)], false);
  const plan = buildPlan(result, decisions, labels);
  assert.deepEqual(plan.counts, { people: 4, created: 3, existing: 1, tapes: 2, photos: 3, skipped_people: 1, maybe_same: 1 });
  assert.deepEqual(plan.people.slice(0, 3), [
    { ref: 'B/Known', action: 'existing', candidate_id: K, has_tapes: false },
    { ref: 'B/Female/Synthetic Rana', action: 'new', name: 'Synthetic Rana', name_ar: 'رنا تجريبية', has_tapes: true, gender: 'female' },
    { ref: 'B/Mariam', action: 'new', name: 'Mariam', has_tapes: false, maybe_same: [K] }]);
  assert.deepEqual(plan.uploads.map(u => u.path), ['B/Known/p.jpg', 'B/Female/Synthetic Rana/r.mp4', 'B/Female/Synthetic Rana/1.jpg', 'B/Mariam/m.jpg', 'B/Male/WhatsApp Video 2022.mp4']);
});

test('the plan follows labels and leaves out too-long tapes', () => {
  const labels = { ...defaultLabels(result), [labelKey(kuwait)]: true };
  const plan = buildPlan(result, defaultDecisions(result), labels, { tooLong: new Set(['B/Female/Synthetic Rana/r.mp4']) });
  assert.deepEqual(plan.people.find(p => p.ref === 'B/Female/Synthetic Rana'), { ref: 'B/Female/Synthetic Rana', action: 'new', name: 'Synthetic Rana', name_ar: 'رنا تجريبية', has_tapes: false, gender: 'female', country: 'Kuwait' });
  assert.ok(!plan.uploads.some(u => u.path === 'B/Female/Synthetic Rana/r.mp4'));
});

test('batch ids are stable for the same folder and differ by person, project or files; keys are bounded', async () => {
  const A = 'c18c0000-0000-4000-8000-0000000000aa'; const W = 'c18c0000-0000-4000-8000-00000000d001';
  const files = [{ path: 'B/a.jpg', size: 10 }, { path: 'B/b.mp4', size: 20 }];
  const id = await batchIdFor(A, W, files);
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u);
  assert.equal(id, await batchIdFor(A, W, [...files].reverse()));
  assert.notEqual(id, await batchIdFor(A, null, files));
  assert.notEqual(id, await batchIdFor('c18c0000-0000-4000-8000-0000000000bb', W, files));
  assert.notEqual(id, await batchIdFor(A, W, [{ path: 'B/a.jpg', size: 11 }, files[1]!]));
  assert.equal(await stableUuid('x'), await stableUuid('x'));
  const key = await fileKey(id, 'B/a.jpg', 'photo-reserve'); assert.ok(key.length >= 16 && key.length <= 200);
  assert.notEqual(key, await fileKey(id, 'B/a.jpg', 'photo-complete'));
});

test('stored file names and video types', () => {
  assert.equal(storedName('Batch/Male/سامر تجريبي.mp4'), 'سامر تجريبي.mp4');
  assert.equal(storedName('a/b\u0007c.mov'), 'bc.mov');
  const long = storedName(`a/${'x'.repeat(300)}.mp4`); assert.equal(long.length, 255); assert.ok(long.endsWith('.mp4'));
  assert.equal(tapeMime('x/IMG.MOV'), 'video/quicktime'); assert.equal(tapeMime('x/a.m4v'), 'video/mp4'); assert.equal(tapeMime('x/a.avi'), null);
});
