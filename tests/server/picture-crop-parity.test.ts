// Cycle 14 (picture): one crop looks the same in the slide editor, the HTML/PDF page and the PowerPoint file.
// Synthetic pictures and geometry only.
import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import { unzipSync, strFromU8 } from 'fflate';
import { imageStyle, resolveFrame } from '../../apps/web/components/slide-editor/frame-geometry.ts';
import { castGrid, slotGrid, type Portrait } from '../../packages/templates/versions/1.4.5/layouts.ts';
import { renderPageMarkup } from '../../packages/templates/versions/1.4.5/html.ts';
import { renderDeckPptx } from '../../packages/templates/versions/1.4.5/pptx.ts';
import { cropRect } from '../../packages/templates/versions/1.4.5/framing.ts';
import type { Deck, ImageElement, LayoutId } from '../../packages/templates/versions/1.4.5/deck.ts';
import { cropFromSubject, cropRectOf, FRAMING_PRESETS, PORTRAIT_SLOT_ASPECT } from '../../packages/domain/src/framing-presets.ts';
import { coverCrop } from '../../apps/web/lib/journey/images.ts';

interface Rect { x: number; y: number; w: number; h: number }
const within = (actual: Rect, expected: Rect, tolerance: number, label: string) => {
  for (const key of ['x', 'y', 'w', 'h'] as const) assert.ok(Math.abs(actual[key] - expected[key]) <= tolerance, `${label} ${key}: ${actual[key]} vs ${expected[key]}`);
};
/** Source-pixel rectangle from the CSS box of an <img> drawn inside its frame (percentages of the frame). */
function fromPercentages(style: { left: string; top: string; width: string; height: string }, natural: readonly [number, number]): Rect {
  const pct = (value: string) => Number(value.replace('%', '')) / 100;
  const width = pct(style.width); const height = pct(style.height);
  return { x: -pct(style.left) / width * natural[0], y: -pct(style.top) / height * natural[1], w: natural[0] / width, h: natural[1] / height };
}
const ASSET = '11111111-1111-4111-8111-111111111111';
const NATURAL = [1280, 720] as const;
const CROPS = [
  { focal_x: 0.5, focal_y: 0.4, zoom: 1.5 },
  { focal_x: 0.12, focal_y: 0.85, zoom: 2.75 },
  { focal_x: 1, focal_y: 0, zoom: 4 },
  cropFromSubject(FRAMING_PRESETS.head_to_chest, [430, 180, 140, 300], [[470, 290], [530, 290]], NATURAL[0], NATURAL[1]),
  cropFromSubject(FRAMING_PRESETS.head_to_chest, [470, 200, 60, 80], [[485, 230], [515, 230]], NATURAL[0], NATURAL[1]),
];
assert.ok(CROPS[4].zoom > 2, 'a small face is framed head to chest by zooming in');

function deckWith(crop: { focal_x: number; focal_y: number; zoom: number }, count = 1): { deck: Deck; image: ImageElement } {
  const portrait: Portrait = { source: { type: 'asset', asset_id: ASSET }, natural: NATURAL, focal: [crop.focal_x, crop.focal_y], zoom: crop.zoom, alt: 'Synthetic person, presentation picture', owner: 1 };
  const elements = castGrid(Array.from({ length: count }, () => portrait));
  const image = elements.find((element): element is ImageElement => element.kind === 'image' && element.source.type === 'asset')!;
  return { deck: { canvas: { width: 1920, height: 1080 }, title: 'Parity', pages: [{ index: 0, layout: 'cast_grid' as LayoutId, number: 1, source_index: 1, elements: [image] }] }, image };
}

test('editor frame, HTML/PDF img box and PowerPoint source rectangle agree within 1 px for one crop', async () => {
  const png = await sharp({ create: { width: NATURAL[0], height: NATURAL[1], channels: 3, background: '#808080' } }).png().toBuffer();
  const data = `data:image/png;base64,${png.toString('base64')}`;
  for (const count of [1, 4, 9]) for (const crop of CROPS) {
    const { deck, image } = deckWith(crop, count); const aspect = image.box[2] / image.box[3];
    assert.equal(image.zoom, crop.zoom === 1 ? undefined : crop.zoom); assert.deepEqual(image.focal, [crop.focal_x, crop.focal_y]);
    const template = cropRect(NATURAL, aspect, [crop.focal_x, crop.focal_y], crop.zoom);
    // Slide editor: the stored crop resolves to itself, and the drawn picture box is the template rectangle.
    const cell = slotGrid(count).cells[0].portrait;
    const resolved = resolveFrame(NATURAL, crop, null, { width: cell[2], height: cell[3] });
    assert.equal(resolved.mode, 'manual'); assert.equal(resolved.zoom, crop.zoom);
    within(fromPercentages(imageStyle(NATURAL, aspect, resolved.focal, resolved.zoom), NATURAL), template, 1, `editor ${count}`);
    // HTML (what the PDF prints).
    const html = renderPageMarkup(deck, 0, { imageSources: { [ASSET]: data } });
    const style = /<img [^>]*style="position:absolute;left:([-\d.]+%);top:([-\d.]+%);width:([-\d.]+%);height:([-\d.]+%)"/u.exec(html);
    if (crop.zoom !== 1) {
      assert.ok(style, `HTML draws the zoomed crop as an exact rectangle (${count})`);
      within(fromPercentages({ left: style[1], top: style[2], width: style[3], height: style[4] }, NATURAL), template, 1, `html ${count}`);
    } else {
      // Zoom 1 is plain CSS cover: the browser shows the cover crop placed by object-position.
      const position = /object-fit:cover;object-position:([\d.]+)% ([\d.]+)%/u.exec(html);
      assert.ok(position, `HTML draws the cover crop (${count})`);
      const scale = Math.max(image.box[2] / NATURAL[0], image.box[3] / NATURAL[1]); const w = image.box[2] / scale; const h = image.box[3] / scale;
      within({ x: (NATURAL[0] - w) * Number(position[1]) / 100, y: (NATURAL[1] - h) * Number(position[2]) / 100, w, h }, template, 1, `html ${count}`);
    }
    // PowerPoint: the picture's source rectangle (srcRect, 1/100000 of the picture).
    const bytes = await renderDeckPptx(deck, { images: { [ASSET]: { data, natural: NATURAL } }, staticImages: { everyone_wordmark: { data, natural: NATURAL }, casting_placeholder: { data, natural: NATURAL } } });
    const xml = strFromU8(unzipSync(bytes)['ppt/slides/slide1.xml']);
    const rect = /<a:srcRect l="(-?\d+)" r="(-?\d+)" t="(-?\d+)" b="(-?\d+)"\/>/u.exec(xml);
    assert.ok(rect, `PowerPoint crops the picture (${count})`);
    const [l, r, t, b] = rect.slice(1).map(Number);
    const pptx = { x: l / 1e5 * NATURAL[0], y: t / 1e5 * NATURAL[1], w: (1e5 - l - r) / 1e5 * NATURAL[0], h: (1e5 - t - b) / 1e5 * NATURAL[1] };
    within(pptx, template, 1, `pptx ${count}`);
    // Contact sheets measure the same rectangle (the slot shape is the same on every grid size).
    within(cropRectOf(NATURAL, PORTRAIT_SLOT_ASPECT, crop), cropRect(NATURAL, PORTRAIT_SLOT_ASPECT, [crop.focal_x, crop.focal_y], crop.zoom), 1e-9, 'sheet');
  }
});

test('contact sheet tiles show the zoomed slide crop, not just the focus point', async () => {
  // Four coloured quarters; zoom 2 at the bottom-right corner shows only the bottom-right quarter.
  const quarter = (background: string) => sharp({ create: { width: 400, height: 400, channels: 3, background } }).png().toBuffer();
  const picture = await sharp({ create: { width: 800, height: 800, channels: 3, background: '#000000' } }).composite([
    { input: await quarter('#ff0000'), left: 0, top: 0 }, { input: await quarter('#00ff00'), left: 400, top: 0 },
    { input: await quarter('#0000ff'), left: 0, top: 400 }, { input: await quarter('#ffff00'), left: 400, top: 400 }]).png().toBuffer();
  const tile = await coverCrop(picture, 93, 100, { focal_x: 1, focal_y: 1, zoom: 2 });
  const { data, info } = await sharp(tile).raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([info.width, info.height], [93, 100]);
  for (const [x, y] of [[2, 2], [90, 2], [2, 97], [90, 97], [46, 50]]) {
    const i = (y * info.width + x) * info.channels; assert.ok(data[i] > 200 && data[i + 1] > 200 && data[i + 2] < 60, `yellow at ${x},${y}`);
  }
  // Zoom 1 at the same focus shows the whole picture's width (all four colours).
  const whole = await sharp(await coverCrop(picture, 100, 100, { focal_x: 1, focal_y: 1, zoom: 1 })).raw().toBuffer({ resolveWithObject: true });
  const at = (x: number, y: number) => { const i = (y * whole.info.width + x) * whole.info.channels; return [whole.data[i], whole.data[i + 1], whole.data[i + 2]]; };
  assert.ok(at(5, 5)[0] > 200 && at(5, 5)[1] < 60, 'red top-left'); assert.ok(at(95, 95)[0] > 200 && at(95, 95)[1] > 200, 'yellow bottom-right');
});
