import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { frameSeekArgs, inputArgs } from '../../apps/worker/src/video-native.ts';

// Cycle 15: a requested frame is cut after seeking 2 s early (-ss before -i, -copyts -start_at_zero) instead of decoding
// the tape from the start. It must pick the same frame with the same timestamp, also when the file does not start at 0.
// Needs ffmpeg on PATH (the native image has it); skipped otherwise. Full matrix: tools/c15-frame-seek-check.sh.
const ffmpeg = spawnSync('ffmpeg', ['-version'], { encoding: 'utf8' }).status === 0;

test('seeking first picks the same frame and timestamp as decoding from the start', { skip: !ffmpeg && 'ffmpeg not on PATH' }, () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'c15-seek-'));
  try {
    const clip = path.join(dir, 'clip.mp4');
    // 25 fps, long keyframe gap, timestamps starting at 0.7 s.
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25', '-t', '12', '-c:v', 'libx264', '-g', '200',
      '-pix_fmt', 'yuv420p', '-output_ts_offset', '0.7', clip]);
    const cut = (extra: string[], requested: number) => {
      const out = path.join(dir, `f-${extra.length}-${requested}.jpg`);
      const run = spawnSync('ffmpeg', [...inputArgs, ...extra, '-i', clip, '-an', '-vf', `select=gte(t\\,${requested / 1000}),showinfo,scale=160:90,setsar=1`,
        '-fps_mode', 'vfr', '-frames:v', '1', '-q:v', '3', '-y', out], { encoding: 'utf8' });
      const stamp = /\bn:\s*\d+\s+pts:\s*[-\d]+\s+pts_time:([\d.e+-]+)/u.exec(run.stderr)?.[1] ?? null;
      return { stamp, sha: existsSync(out) ? createHash('sha256').update(readFileSync(out)).digest('hex') : null };
    };
    for (const requested of [0, 40, 1234, 3999, 8000, 8340, 11500, 15000]) {
      assert.deepEqual(cut(frameSeekArgs(requested), requested), cut([], requested), `requested ${requested} ms`);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('the seek starts 2 s early, never before 0', () => {
  assert.deepEqual(frameSeekArgs(500), ['-ss', '0.000', '-copyts', '-start_at_zero']);
  assert.deepEqual(frameSeekArgs(12_345), ['-ss', '10.345', '-copyts', '-start_at_zero']);
});
