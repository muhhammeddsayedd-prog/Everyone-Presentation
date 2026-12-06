import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { contactSheet, fitImage, IMAGE_MAX_BYTES } from '../../apps/web/lib/journey/images.ts';

async function photo(width: number, height: number, seed: number) {
  const raw = Buffer.alloc(width * height * 3); for (let i = 0; i < raw.length; i++) raw[i] = ((i + seed) * 2654435761) >>> 24;
  return sharp(raw, { raw: { width, height, channels: 3 } }).jpeg({ quality: 95 }).toBuffer();
}

test('a large photo is downscaled and re-encoded under the byte budget', async () => {
  const image = await fitImage(await photo(2400, 3000, 1));
  assert.equal(image.mime_type, 'image/jpeg');
  assert.ok(image.bytes <= IMAGE_MAX_BYTES, `${image.bytes} bytes`);
  assert.ok(Math.max(image.width, image.height) <= 768);
  const decoded = await sharp(Buffer.from(image.base64, 'base64')).metadata();
  assert.equal(decoded.format, 'jpeg'); assert.equal(decoded.exif, undefined);
});

test('a 16-tile contact sheet of noisy photos stays under budget; missing or broken pictures become grey tiles', async () => {
  const tiles = await Promise.all(Array.from({ length: 16 }, async (_v, index) => ({ label: index + 1,
    bytes: index === 3 ? null : index === 5 ? new Uint8Array([1, 2, 3]) : await photo(900, 1200, index) })));
  const sheet = await contactSheet(tiles);
  assert.ok(sheet.bytes <= IMAGE_MAX_BYTES, `${sheet.bytes} bytes`);
  assert.ok(sheet.base64.length < 125_000, 'base64 stays well under a 150k-character tool result');
  assert.ok(sheet.width <= 1200);
  await assert.rejects(contactSheet([]));
  await assert.rejects(contactSheet(Array.from({ length: 17 }, (_v, i) => ({ label: i + 1, bytes: null }))));
});

test('contact sheet tiles keep a centred person in a landscape archive photo in frame (EPS-06)', async () => {
  const { coverCrop } = await import('../../apps/web/lib/journey/images.ts');
  // An 856x480 archive card: grey backdrop, a bright white patch at the left edge (what 'attention' chased), the person (red) in the middle.
  const photo = await sharp({ create: { width: 856, height: 480, channels: 3, background: '#777777' } }).composite([
    { input: await sharp({ create: { width: 120, height: 480, channels: 3, background: '#ffffff' } }).png().toBuffer(), left: 0, top: 0 },
    { input: await sharp({ create: { width: 120, height: 300, channels: 3, background: '#ff0000' } }).png().toBuffer(), left: 368, top: 120 }]).jpeg().toBuffer();
  const tile = await coverCrop(photo, 200, 250);
  const { data, info } = await sharp(tile).raw().toBuffer({ resolveWithObject: true });
  const at = (x: number, y: number) => { const i = (y * info.width + x) * info.channels; return [data[i], data[i + 1], data[i + 2]]; };
  const [r, g] = at(100, 150);
  assert.ok(r > 200 && g < 80, 'the centre of the tile shows the person');
  const [er, eg, eb] = at(2, 150);
  assert.ok(!(er > 230 && eg > 230 && eb > 230), 'the bright backdrop at the edge is not chosen');
  // A stored focus point moves the crop.
  const left = await coverCrop(photo, 200, 250, { x: 0, y: 0.5 });
  const raw = await sharp(left).raw().toBuffer({ resolveWithObject: true });
  const i = (150 * raw.info.width + 5) * raw.info.channels;
  assert.ok(raw.data[i] > 230 && raw.data[i + 1] > 230, 'focal x 0 shows the left edge');
});
