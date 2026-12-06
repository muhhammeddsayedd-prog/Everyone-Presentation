import sharp, { type OverlayOptions, type Sharp } from 'sharp';

/** Image results stay well inside a connector's ~150k-character tool result budget once base64-encoded. */
export const IMAGE_MAX_BYTES = 90 * 1024;
export interface EncodedImage { mime_type: 'image/jpeg'; base64: string; width: number; height: number; bytes: number }

async function encodeUnder(input: Sharp, maxBytes: number): Promise<{ buffer: Buffer; width: number; height: number }> {
  let image = input; let scale = 1;
  const meta = await image.clone().metadata();
  for (let round = 0; round < 6; round++) {
    for (const quality of [74, 64, 54, 44]) {
      const { data, info } = await image.clone().jpeg({ quality, mozjpeg: true }).toBuffer({ resolveWithObject: true });
      if (data.length <= maxBytes) return { buffer: data, width: info.width, height: info.height };
    }
    scale *= 0.8;
    const width = Math.max(64, Math.round((meta.width ?? 800) * scale));
    image = sharp(await input.clone().resize({ width }).toBuffer());
  }
  throw new Error('Image could not be reduced to its byte budget.');
}

function encoded(result: { buffer: Buffer; width: number; height: number }): EncodedImage {
  return { mime_type: 'image/jpeg', base64: result.buffer.toString('base64'), width: result.width, height: result.height, bytes: result.buffer.length };
}

/** One picture, oriented, downscaled to `longEdge` and re-encoded as JPEG under the byte budget (no metadata kept). */
export async function fitImage(bytes: Uint8Array, longEdge = 768, maxBytes = IMAGE_MAX_BYTES): Promise<EncodedImage> {
  const image = sharp(bytes, { failOn: 'error' }).rotate().resize({ width: longEdge, height: longEdge, fit: 'inside', withoutEnlargement: true });
  return encoded(await encodeUnder(image, maxBytes));
}

// Seven-segment digits drawn as rectangles: no fonts are needed on the server.
const SEGMENTS: Record<string, string> = { 0: 'abcdef', 1: 'bc', 2: 'abdeg', 3: 'abcdg', 4: 'bcfg', 5: 'acdfg', 6: 'acdefg', 7: 'abc', 8: 'abcdefg', 9: 'abcdfg' };
function digitRects(digit: string, x: number, y: number, w: number, h: number, t: number): string {
  const half = h / 2;
  const rects: Record<string, [number, number, number, number]> = {
    a: [x + t, y, w - 2 * t, t], b: [x + w - t, y + t, t, half - t], c: [x + w - t, y + half, t, half - t],
    d: [x + t, y + h - t, w - 2 * t, t], e: [x, y + half, t, half - t], f: [x, y + t, t, half - t], g: [x + t, y + half - t / 2, w - 2 * t, t],
  };
  return [...(SEGMENTS[digit] ?? '')].map(segment => { const [rx, ry, rw, rh] = rects[segment]; return `<rect x="${rx}" y="${ry}" width="${rw}" height="${rh}" fill="#fff"/>`; }).join('');
}
function badge(label: number, size: number): Buffer {
  const text = String(label); const digitW = Math.round(size * 0.34); const digitH = Math.round(size * 0.56); const gap = Math.round(size * 0.1);
  const t = Math.max(2, Math.round(size * 0.08)); const width = text.length * digitW + (text.length - 1) * gap + Math.round(size * 0.5);
  const x0 = Math.round(size * 0.25); const y0 = Math.round((size - digitH) / 2);
  const digits = [...text].map((digit, index) => digitRects(digit, x0 + index * (digitW + gap), y0, digitW, digitH, t)).join('');
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${size}"><rect width="${width}" height="${size}" rx="${Math.round(size / 4)}" fill="#000" fill-opacity="0.78"/>${digits}</svg>`);
}

/** focal: the person's chosen focus point (0..1), when one is stored; otherwise the tile is cropped around the centre, like the slide default. */
export interface SheetTile { label: number; bytes: Uint8Array | null; focal?: { x: number; y: number } }

/** Cover-crops a picture to w×h around a focus point (0..1 of width/height). Archive photos are landscape with the person in
 * the middle; sharp's 'attention' strategy chased bright backdrop instead and left people off-frame (EPS-06). */
export async function coverCrop(bytes: Uint8Array, w: number, h: number, focal: { x: number; y: number } = { x: 0.5, y: 0.4 }): Promise<Buffer> {
  const source = sharp(bytes, { failOn: 'error' }).rotate();
  const { width = 0, height = 0, orientation } = await source.metadata();
  const [iw, ih] = orientation && orientation >= 5 ? [height, width] : [width, height];
  if (!iw || !ih) throw new Error('Unreadable picture.');
  const scale = Math.max(w / iw, h / ih); const sw = Math.max(w, Math.round(iw * scale)); const sh = Math.max(h, Math.round(ih * scale));
  const clamp = (value: number) => Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0.5));
  const left = Math.round(Math.min(sw - w, Math.max(0, clamp(focal.x) * sw - w / 2)));
  const top = Math.round(Math.min(sh - h, Math.max(0, clamp(focal.y) * sh - h / 2)));
  return source.resize(sw, sh, { fit: 'fill' }).extract({ left, top, width: w, height: h }).toBuffer();
}
/** A labelled grid of portraits (4:5 tiles, numbered top-left). Missing pictures are grey tiles with their number. */
export async function contactSheet(tiles: SheetTile[], width = 1200, maxBytes = IMAGE_MAX_BYTES): Promise<EncodedImage> {
  if (!tiles.length || tiles.length > 16) throw new Error('A contact sheet holds 1 to 16 pictures.');
  const columns = tiles.length <= 2 ? tiles.length : tiles.length <= 6 ? 3 : 4;
  const rows = Math.ceil(tiles.length / columns);
  const gap = 8; const tileW = Math.floor((width - gap * (columns + 1)) / columns); const tileH = Math.round(tileW * 1.25);
  const height = rows * tileH + gap * (rows + 1);
  const badgeSize = Math.max(36, Math.round(tileW * 0.22));
  const layers: OverlayOptions[] = [];
  await Promise.all(tiles.map(async (tile, index) => {
    const left = gap + (index % columns) * (tileW + gap); const top = gap + Math.floor(index / columns) * (tileH + gap);
    let picture: Buffer;
    try {
      picture = tile.bytes ? await coverCrop(tile.bytes, tileW, tileH, tile.focal)
        : await sharp({ create: { width: tileW, height: tileH, channels: 3, background: '#3a3a3a' } }).png().toBuffer();
    } catch { picture = await sharp({ create: { width: tileW, height: tileH, channels: 3, background: '#3a3a3a' } }).png().toBuffer(); }
    layers[index * 2] = { input: picture, left, top };
    layers[index * 2 + 1] = { input: badge(tile.label, badgeSize), left: left + 6, top: top + 6 };
  }));
  const canvas = sharp({ create: { width, height, channels: 3, background: '#151515' } }).composite(layers.filter(Boolean));
  return encoded(await encodeUnder(sharp(await canvas.png().toBuffer()), maxBytes));
}
