// c18: the stored-photo check reads JPEG dimensions from the first SOF marker; intake step keys are stable per batch/row/step.
import test from 'node:test';
import assert from 'node:assert/strict';
import { castIntakeKey, jpegSize } from '../../packages/central/src/cast-intake.ts';

const segment = (marker: number, body: number[]) => [0xff, marker, ((body.length + 2) >> 8) & 255, (body.length + 2) & 255, ...body];
const jpeg = (sof: number, width: number, height: number) => Uint8Array.from([0xff, 0xd8,
  ...segment(0xe0, [0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]), ...segment(0xdb, new Array(65).fill(1)),
  ...segment(sof, [8, height >> 8, height & 255, width >> 8, width & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]), 0xff, 0xda, 0, 2, 0xff, 0xd9]);

test('jpegSize reads baseline and progressive frames, refuses other bytes', () => {
  assert.deepEqual(jpegSize(jpeg(0xc0, 1200, 1600)), { width: 1200, height: 1600 });
  assert.deepEqual(jpegSize(jpeg(0xc2, 4096, 300)), { width: 4096, height: 300 });
  assert.equal(jpegSize(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0])), null, 'PNG');
  assert.equal(jpegSize(jpeg(0xc0, 0, 10)), null, 'zero width');
  assert.equal(jpegSize(Uint8Array.from([0xff, 0xd8, 0xff, 0xda, 0, 2, 0xff, 0xd9, 0, 0, 0, 0])), null, 'no frame header');
  // A DHT (0xc4) segment before the frame is skipped, not read as a frame.
  const withHuffman = Uint8Array.from([0xff, 0xd8, ...segment(0xc4, new Array(20).fill(0)), ...jpeg(0xc0, 640, 480).slice(2)]);
  assert.deepEqual(jpegSize(withHuffman), { width: 640, height: 480 });
});

test('castIntakeKey is stable, bounded and differs by batch, row and step', () => {
  const b = 'c18a0000-0000-4000-8000-00000000ba01';
  const k = castIntakeKey(b, 'Batch/Female/سارة تجريبية', 'create');
  assert.equal(k, castIntakeKey(b, 'Batch/Female/سارة تجريبية', 'create'));
  assert.ok(k.length >= 16 && k.length <= 200);
  assert.notEqual(k, castIntakeKey(b, 'Batch/Female/سارة تجريبية', 'add'));
  assert.notEqual(k, castIntakeKey(b, 'Batch/Male/سارة تجريبية', 'create'));
  assert.notEqual(k, castIntakeKey('c18a0000-0000-4000-8000-00000000ba02', 'Batch/Female/سارة تجريبية', 'create'));
});
