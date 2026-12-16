import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dHash as domainDHash, hammingDistance, parseCastIntakeListing } from '@eps/domain';
import { ignoredPath as browserIgnoredPath } from '../../apps/web/lib/cast-intake/folder.ts';
// @ts-expect-error plain JavaScript module without types (Claude runs it with node, no build step)
import * as script from '../../claude-skills/everyone-studio-files/scripts/cast-folder.mjs';

// c18 phase 4: the cast-folder script Claude Code runs on a local folder. Synthetic pictures and tapes only (ffmpeg test
// sources); the Studio and storage are fakes in this file.
const TICKET = `cit_${'A'.repeat(43)}`;
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0 && spawnSync('ffprobe', ['-version']).status === 0;
const ffmpeg = (...args: string[]) => { const r = spawnSync('ffmpeg', ['-v', 'error', '-y', ...args]); assert.equal(r.status, 0, String(r.stderr)); };

/** Puts an EXIF APP1 segment with the given orientation right after a JPEG's SOI marker. */
function withOrientation(jpeg: Buffer, orientation: number): Buffer {
  const tiff = Buffer.from([0x4d, 0x4d, 0x00, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0, 0, 0]);
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const header = Buffer.from([0xff, 0xe1, 0, 0]); header.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([jpeg.subarray(0, 2), header, body, jpeg.subarray(2)]);
}

test('cast-folder: same rules and fingerprints as the app', () => {
  for (const p of ['A/.DS_Store', '__MACOSX/A/x.jpg', 'A/Thumbs.db', 'A/desktop.ini', 'A/.git/x', 'A/B/IMG_1.jpg', 'A/B/Name.mp4'])
    assert.equal(script.ignoredPath(p), browserIgnoredPath(p), p);
  let seed = 7; const grey = () => Array.from({ length: 72 }, () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) % 256);
  for (let i = 0; i < 20; i++) { const g = grey(); assert.equal(script.dHash(g), domainDHash(g)); }
  assert.equal(script.fileKind('a/B.MOV'), 'tape'); assert.equal(script.fileKind('a/b.heic'), 'photo'); assert.equal(script.fileKind('a/b.pdf'), 'other');
  const plain = Buffer.from([0xff, 0xd8, 0xff, 0xdb, 0, 4, 0, 0, 0xff, 0xd9]);
  assert.equal(script.exifOrientation(plain), 1);
  for (const o of [1, 3, 6, 8]) assert.equal(script.exifOrientation(withOrientation(plain, o)), o);
  assert.deepEqual(script.orientationFilters(6), ['transpose=1']);
  assert.throws(() => script.parseArgs(['scan', 'x']), /--server is needed/u);
  assert.throws(() => script.parseArgs(['scan', 'x', '--server', 'https://s.example', '--ticket', 'nope']), /cit_/u);
  assert.throws(() => script.parseArgs(['upload', 'x', '--server', 'https://s.example', '--ticket', TICKET, '--shell', 'x']), /Unknown option/u);
  assert.equal(script.parseArgs(['scan', 'x', '--out', 'l.json']).out, 'l.json');
  assert.throws(() => script.serverOrigin('http://studio.example.com'), /https/u);
  assert.equal(script.serverOrigin('http://localhost:3000/x'), 'http://localhost:3000');
});

test('cast-folder: scan hands over a listing the server accepts, upload sends only reserved files and resumes', { skip: !hasFfmpeg && 'ffmpeg/ffprobe not installed' }, async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'eps-c18-script-'));
  try {
    const batch = path.join(root, 'Batch 9'); const cache = path.join(root, 'cache');
    mkdirSync(path.join(batch, 'Female', 'Rana Synthetic'), { recursive: true }); mkdirSync(path.join(batch, 'Male'), { recursive: true }); mkdirSync(path.join(batch, '__MACOSX'));
    ffmpeg('-f', 'lavfi', '-i', 'testsrc=size=1200x800', '-frames:v', '1', path.join(batch, 'Female', 'Rana Synthetic', 'IMG_0001.jpg'));
    ffmpeg('-f', 'lavfi', '-i', 'testsrc2=size=640x480', '-frames:v', '1', path.join(batch, 'Female', 'Rana Synthetic', 'Screenshot 1.png'));
    const upright = path.join(root, 'upright.jpg'); ffmpeg('-f', 'lavfi', '-i', 'testsrc=size=900x600', '-frames:v', '1', upright);
    writeFileSync(path.join(batch, 'Female', 'Rana Synthetic', 'turned.jpg'), withOrientation(readFileSync(upright), 6));
    ffmpeg('-f', 'lavfi', '-i', 'testsrc=size=320x240:duration=2', '-pix_fmt', 'yuv420p', path.join(batch, 'Male', 'Karim Synthetic.mp4'));
    writeFileSync(path.join(batch, 'notes.txt'), 'x'); writeFileSync(path.join(batch, '.DS_Store'), 'x'); writeFileSync(path.join(batch, '__MACOSX', 'x.jpg'), 'x');

    // scan: one PUT with the ticket header, nothing else.
    const calls: { url: string; method: string; headers: Record<string, string>; body?: unknown }[] = [];
    const studio = async (url: string, init: RequestInit) => {
      const headers = Object.fromEntries(Object.entries(init.headers as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
      calls.push({ url, method: init.method!, headers, body: init.body ? JSON.parse(String(init.body)) : undefined });
      return Response.json({ request_id: 'r', data: { ticket_id: 'c18d0000-0000-4000-8000-00000000e001', status: 'listed', files: 5, targets: [] } });
    };
    const logs: string[] = [];
    await script.scan(batch, { server: 'http://localhost:3000', ticket: TICKET, cache, fetch: studio, log: (line: string) => logs.push(line) });
    assert.equal(calls.length, 1);
    assert.equal(calls[0]!.url, 'http://localhost:3000/api/v1/cast-intake-tickets/listing'); assert.equal(calls[0]!.method, 'PUT');
    assert.equal(calls[0]!.headers['x-eps-intake-ticket'], TICKET);
    const listing = parseCastIntakeListing(calls[0]!.body);
    assert.deepEqual(listing.files.map(f => f.path), ['Batch 9/Female/Rana Synthetic/IMG_0001.jpg', 'Batch 9/Female/Rana Synthetic/Screenshot 1.png',
      'Batch 9/Female/Rana Synthetic/turned.jpg', 'Batch 9/Male/Karim Synthetic.mp4', 'Batch 9/notes.txt']);
    const tape = listing.files.find(f => f.path.endsWith('.mp4'))!;
    assert.equal(tape.sha256, sha(readFileSync(path.join(batch, 'Male', 'Karim Synthetic.mp4')))); assert.equal(tape.duration_ms, 2000);
    const kept = listing.photos['Batch 9/Female/Rana Synthetic/IMG_0001.jpg']!;
    assert.equal(kept.sha256, sha(readFileSync(path.join(batch, 'Female', 'Rana Synthetic', 'IMG_0001.jpg'))), 'an upright JPEG within limits keeps its bytes');
    assert.deepEqual([kept.width, kept.height, kept.thumb_width, kept.thumb_height], [1200, 800, 512, 341]);
    const turned = listing.photos['Batch 9/Female/Rana Synthetic/turned.jpg']!;
    assert.deepEqual([turned.width, turned.height, turned.thumb_width, turned.thumb_height], [600, 900, 341, 512], 'a turned JPEG is re-encoded upright');
    const png = listing.photos['Batch 9/Female/Rana Synthetic/Screenshot 1.png']!;
    assert.deepEqual([png.width, png.height], [640, 480]);
    // The turned photo's fingerprint is the upright picture's (as the browser decodes it), within the match distance.
    const turnedHash = listing.files.find(f => f.path.endsWith('turned.jpg'))!.perceptual_hash!;
    const rotatedCopy = path.join(root, 'rotated.jpg'); ffmpeg('-i', upright, '-vf', 'transpose=1', rotatedCopy);
    const reference = await script.photoHash(rotatedCopy, 1);
    assert.ok(hammingDistance(turnedHash, reference) <= 6, 'within the photo match distance');
    assert.match(logs.join('\n'), /Handed over/u);

    // upload: a fake Studio gives targets (one tape, two photos, one already there), a fake storage takes the bytes.
    const storage = new Map<string, Buffer>(); const tus = new Map<string, { length: number; bytes: Buffer }>();
    let failNextPatch = true;
    const targets = [
      { path: tape.path, ref: 'g1', kind: 'tape', candidate_id: 'x', status: 'open', tus: { upload_url: 'http://localhost:54321/storage/v1/upload/resumable/sign',
        upload_headers: { 'x-signature': 'sig', 'x-upsert': 'false' }, upload_metadata: { bucketName: 'eps-candidate-assets', objectName: 'assets/a/original.mp4', contentType: 'video/mp4', cacheControl: '3600' }, chunk_size: 4096 } },
      { path: 'Batch 9/Female/Rana Synthetic/IMG_0001.jpg', ref: 'g2', kind: 'photo', candidate_id: 'y', status: 'open',
        photo: { original_url: 'http://localhost:54321/storage/v1/object/upload/sign/o1', thumb_url: 'http://localhost:54321/storage/v1/object/upload/sign/t1', upload_headers: { 'x-upsert': 'false' } } },
      { path: 'Batch 9/Female/Rana Synthetic/turned.jpg', ref: 'g2', kind: 'photo', candidate_id: 'y', status: 'open',
        photo: { original_url: 'http://localhost:54321/storage/v1/object/upload/sign/o2', thumb_url: 'http://localhost:54321/storage/v1/object/upload/sign/t2', upload_headers: {} } },
      { path: 'Batch 9/Female/Rana Synthetic/Screenshot 1.png', ref: 'g2', kind: 'photo', candidate_id: 'y', status: 'already', message: 'Already on this profile.' },
    ];
    const fake = async (url: string, init: RequestInit) => {
      const h = init.headers as Record<string, string>;
      if (url.includes('/cast-intake-tickets/targets')) {
        assert.equal(h['X-EPS-Intake-Ticket'], TICKET); assert.equal(init.method, 'GET');
        return Response.json({ request_id: 'r', data: { ticket_id: 'c18d0000-0000-4000-8000-00000000e001', status: 'started', files: 5, targets } });
      }
      if (url.endsWith('/resumable/sign') && init.method === 'POST') {
        assert.equal(h['Tus-Resumable'], '1.0.0'); assert.equal(h['x-signature'], 'sig');
        assert.match(h['Upload-Metadata']!, new RegExp(`objectName ${Buffer.from('assets/a/original.mp4').toString('base64')}`, 'u'));
        tus.set('/storage/v1/upload/resumable/sign/abc', { length: Number(h['Upload-Length']), bytes: Buffer.alloc(0) });
        return new Response(null, { status: 201, headers: { Location: '/storage/v1/upload/resumable/sign/abc' } });
      }
      const item = tus.get(new URL(url).pathname);
      if (item && init.method === 'HEAD') return new Response(null, { status: 200, headers: { 'Upload-Offset': String(item.bytes.length), 'Upload-Length': String(item.length) } });
      if (item && init.method === 'PATCH') {
        assert.equal(Number(h['Upload-Offset']), item.bytes.length);
        if (failNextPatch && item.bytes.length > 0) { failNextPatch = false; return new Response(null, { status: 503 }); }
        item.bytes = Buffer.concat([item.bytes, init.body as Buffer]);
        return new Response(null, { status: 204, headers: { 'Upload-Offset': String(item.bytes.length) } });
      }
      if (init.method === 'PUT') { storage.set(new URL(url).pathname, Buffer.from(init.body as Buffer)); return new Response(null, { status: 200 }); }
      throw new Error(`unexpected ${init.method} ${url}`);
    };
    const first = await script.upload(batch, { server: 'http://localhost:3000', ticket: TICKET, cache, fetch: fake, log: () => {} });
    const state = (r: { results: { path: string; state: string }[] }, p: string) => r.results.find(x => x.path === p)?.state;
    assert.equal(state(first, tape.path), 'failed', 'storage stopped the tape midway');
    assert.equal(state(first, 'Batch 9/Female/Rana Synthetic/Screenshot 1.png'), 'already');
    assert.equal(sha(storage.get('/storage/v1/object/upload/sign/o1')!), kept.sha256);
    assert.equal(sha(storage.get('/storage/v1/object/upload/sign/t2')!), turned.thumb_sha256);
    const second = await script.upload(batch, { server: 'http://localhost:3000', ticket: TICKET, cache, fetch: fake, log: () => {} });
    assert.equal(state(second, tape.path), 'sent', 'the rerun resumes from the stored offset');
    assert.deepEqual(tus.get('/storage/v1/upload/resumable/sign/abc')!.bytes, readFileSync(path.join(batch, 'Male', 'Karim Synthetic.mp4')));
    assert.equal(tus.size, 1, 'no second transfer was created');
    // A target outside the chosen folder is refused, never read.
    targets.push({ path: 'Other/../../secret.jpg', ref: 'g3', kind: 'photo', candidate_id: 'z', status: 'open', photo: { original_url: 'http://localhost:54321/a', thumb_url: 'http://localhost:54321/b', upload_headers: {} } });
    const third = await script.upload(batch, { server: 'http://localhost:3000', ticket: TICKET, cache, fetch: fake, log: () => {} });
    assert.equal(state(third, 'Other/../../secret.jpg'), 'failed');
  } finally { rmSync(root, { recursive: true, force: true }); }
});
