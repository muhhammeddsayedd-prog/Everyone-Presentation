/** Portrait subject detection: where the face is in a still image, so every portrait in a deck can be cropped to the
 * same head-and-shoulders standard. Technical geometry only. Nothing here identifies a person, compares faces,
 * or infers age, gender, ethnicity, emotion or any other attribute: the output is a box, two eye points and a score.
 *
 * Detector: OpenCV Zoo YuNet 2023mar (MIT), a fixed 640x640 ONNX graph with score/box/landmark heads at strides
 * 8, 16 and 32. The image is letterboxed top-left into 640x640 (scale = 640 / long side, zero padding right/bottom),
 * fed as BGR float32 NCHW in 0..255, and the heads are decoded exactly as OpenCV's FaceDetectorYN does. */

export const SUBJECT_DETECTOR = Object.freeze({
  version: 'portrait-subject.v1',
  model: 'face_detection_yunet_2023mar.onnx',
  model_sha256: '8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4',
  model_bytes: 232589,
  input: 640,
  strides: [8, 16, 32] as const,
  scoreThreshold: 0.6,
  nmsThreshold: 0.3,
  topK: 50,
});

/** A detected face in source-image pixels. `eyes` is [first, second] as the model emits them (image left first). */
export interface DetectedFace { x: number; y: number; w: number; h: number; score: number; eyes: [[number, number], [number, number]] }
/** Stored subject geometry: integers in thousandths of the image width (x) and height (y), so canonical hashing is exact. */
export interface PortraitSubject {
  status: 'found' | 'none';
  /** [x, y, w, h] of the chosen face, thousandths of image width/height. */
  face: [number, number, number, number] | null;
  /** [[x, y], [x, y]] eye centres, thousandths. */
  eyes: [[number, number], [number, number]] | null;
  /** Detector confidence of the chosen face, thousandths. */
  score: number | null;
  /** Faces at least a quarter the size of the chosen one (2+ means another person is clearly in shot). */
  faces: number;
}

export type HeadOutputs = Record<string, { data: Float32Array | number[]; dims: readonly number[] }>;

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/** Decode the twelve YuNet heads into faces in letterboxed 640x640 pixel space (before NMS). */
export function decodeYuNet(outputs: HeadOutputs, threshold: number = SUBJECT_DETECTOR.scoreThreshold): DetectedFace[] {
  const size = SUBJECT_DETECTOR.input; const faces: DetectedFace[] = [];
  for (const stride of SUBJECT_DETECTOR.strides) {
    const cls = outputs[`cls_${stride}`]; const obj = outputs[`obj_${stride}`]; const bbox = outputs[`bbox_${stride}`]; const kps = outputs[`kps_${stride}`];
    const cols = size / stride; const rows = size / stride; const cells = rows * cols;
    if (!cls || !obj || !bbox || !kps || cls.data.length !== cells || obj.data.length !== cells || bbox.data.length !== cells * 4 || kps.data.length !== cells * 10) throw new Error('SUBJECT_MODEL_OUTPUT_INVALID');
    for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) {
      const index = row * cols + col;
      const score = Math.sqrt(clamp01(Number(cls.data[index])) * clamp01(Number(obj.data[index])));
      if (!(score >= threshold)) continue;
      const cx = (col + Number(bbox.data[index * 4])) * stride; const cy = (row + Number(bbox.data[index * 4 + 1])) * stride;
      const w = Math.exp(Number(bbox.data[index * 4 + 2])) * stride; const h = Math.exp(Number(bbox.data[index * 4 + 3])) * stride;
      const point = (n: number): [number, number] => [(Number(kps.data[index * 10 + n * 2]) + col) * stride, (Number(kps.data[index * 10 + n * 2 + 1]) + row) * stride];
      if (![cx, cy, w, h].every(Number.isFinite) || w <= 0 || h <= 0) continue;
      faces.push({ x: cx - w / 2, y: cy - h / 2, w, h, score, eyes: [point(0), point(1)] });
    }
  }
  return faces;
}

function overlap(a: DetectedFace, b: DetectedFace) {
  const x = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)); const y = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const inter = x * y; return inter / (a.w * a.h + b.w * b.h - inter);
}
/** Greedy non-maximum suppression by score, as FaceDetectorYN (NMSBoxes, top-k). */
export function suppress(faces: DetectedFace[], threshold: number = SUBJECT_DETECTOR.nmsThreshold, topK: number = SUBJECT_DETECTOR.topK): DetectedFace[] {
  const kept: DetectedFace[] = [];
  for (const face of [...faces].sort((a, b) => b.score - a.score || a.y - b.y || a.x - b.x)) {
    if (kept.every(other => overlap(face, other) <= threshold)) kept.push(face);
    if (kept.length === topK) break;
  }
  return kept;
}

const thousandths = (value: number, total: number) => Math.max(0, Math.min(1000, Math.round(value / total * 1000)));
/** Undo the top-left letterbox, choose the largest confident face, and express it in thousandths of the source image.
 * The largest face is the person filmed closest to the camera; a clearly visible second face is counted, not resolved. */
export function chooseSubject(faces: DetectedFace[], width: number, height: number): PortraitSubject {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) throw new Error('SUBJECT_IMAGE_SIZE_INVALID');
  const scale = SUBJECT_DETECTOR.input / Math.max(width, height);
  const inside = suppress(faces).map(face => ({ ...face, x: face.x / scale, y: face.y / scale, w: face.w / scale, h: face.h / scale,
    eyes: face.eyes.map(([x, y]) => [x / scale, y / scale]) as DetectedFace['eyes'] }))
    // A box whose centre falls in the zero padding is not part of the picture.
    .filter(face => face.x + face.w / 2 < width && face.y + face.h / 2 < height);
  if (!inside.length) return { status: 'none', face: null, eyes: null, score: null, faces: 0 };
  const chosen = inside.reduce((best, face) => face.w * face.h > best.w * best.h || face.w * face.h === best.w * best.h && face.score > best.score ? face : best);
  const clipX = Math.max(0, chosen.x); const clipY = Math.max(0, chosen.y);
  const box: [number, number, number, number] = [thousandths(clipX, width), thousandths(clipY, height),
    thousandths(Math.min(width, chosen.x + chosen.w) - clipX, width), thousandths(Math.min(height, chosen.y + chosen.h) - clipY, height)];
  return { status: 'found', face: box, eyes: chosen.eyes.map(([x, y]) => [thousandths(x, width), thousandths(y, height)]) as PortraitSubject['eyes'],
    score: Math.round(chosen.score * 1000), faces: inside.filter(face => face.w * face.h >= chosen.w * chosen.h / 4).length };
}

/** Raw BGR24 letterbox (640x640x3, as ffmpeg writes it) to the model's planar float32 tensor. */
export function bgrToTensor(raw: Uint8Array): Float32Array {
  const size = SUBJECT_DETECTOR.input; const plane = size * size;
  if (raw.length !== plane * 3) throw new Error('SUBJECT_RASTER_INVALID');
  const tensor = new Float32Array(plane * 3);
  for (let i = 0; i < plane; i++) { tensor[i] = raw[i * 3]; tensor[plane + i] = raw[i * 3 + 1]; tensor[plane * 2 + i] = raw[i * 3 + 2]; }
  return tensor;
}

/** The ffmpeg filter that produces that letterbox: fit inside 640x640 keeping aspect, pad right/bottom with black. */
export const LETTERBOX_FILTER = `scale=w=${SUBJECT_DETECTOR.input}:h=${SUBJECT_DETECTOR.input}:force_original_aspect_ratio=decrease:flags=bilinear,pad=${SUBJECT_DETECTOR.input}:${SUBJECT_DETECTOR.input}:0:0:black,format=bgr24`;

/** EXIF orientation (1-8) of a JPEG, 1 when absent or unreadable. Browsers draw photos upright from this tag, so the
 * detector must look at the same upright picture or its coordinates would not match what the slide shows. */
export function jpegOrientation(bytes: Uint8Array): number {
  const data = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8) return 1;
  let at = 2;
  while (at + 4 <= data.length && data[at] === 0xff) {
    const marker = data[at + 1]; const length = data.readUInt16BE(at + 2);
    if (marker === 0xda || marker === 0xd9 || length < 2) return 1;
    if (marker === 0xe1 && length >= 16 && data.toString('ascii', at + 4, at + 10) === 'Exif\0\0') {
      const tiff = at + 10; const end = Math.min(data.length, at + 2 + length);
      const little = data.toString('ascii', tiff, tiff + 2) === 'II'; if (!little && data.toString('ascii', tiff, tiff + 2) !== 'MM') return 1;
      const u16 = (offset: number) => offset + 2 <= end ? (little ? data.readUInt16LE(offset) : data.readUInt16BE(offset)) : -1;
      const u32 = (offset: number) => offset + 4 <= end ? (little ? data.readUInt32LE(offset) : data.readUInt32BE(offset)) : -1;
      const ifd = u32(tiff + 4); if (ifd < 8) return 1; const entries = u16(tiff + ifd); if (entries < 0 || entries > 500) return 1;
      for (let n = 0; n < entries; n++) {
        const entry = tiff + ifd + 2 + n * 12; if (entry + 12 > end) return 1;
        if (u16(entry) === 0x0112) { const value = u16(entry + 8); return value >= 1 && value <= 8 ? value : 1; }
      }
      return 1;
    }
    at += 2 + length;
  }
  return 1;
}
/** ffmpeg filters that draw an EXIF-oriented JPEG upright (empty for orientation 1), and whether width/height swap. */
export function orientationFilter(orientation: number): { filter: string; swaps: boolean } {
  switch (orientation) {
    case 2: return { filter: 'hflip,', swaps: false };
    case 3: return { filter: 'hflip,vflip,', swaps: false };
    case 4: return { filter: 'vflip,', swaps: false };
    case 5: return { filter: 'transpose=0,', swaps: true };
    case 6: return { filter: 'transpose=1,', swaps: true };
    case 7: return { filter: 'transpose=3,', swaps: true };
    case 8: return { filter: 'transpose=2,', swaps: true };
    default: return { filter: '', swaps: false };
  }
}

/** One frozen image of a framing job, as the native task receives it. */
export interface SubjectImage { media_ref: string; asset_id: string; sha256: string; width: number; height: number; bytes: Uint8Array }
export interface SubjectMediaResult { media_ref: string; asset_id: string; status: 'found' | 'none'; face: number[] | null; eyes: number[][] | null; score: number | null; faces: number }
/** Native seams: decoded size of the stored JPEG, the upright 640x640 BGR letterbox, and one model run. */
export interface SubjectRuntime {
  probe(file: Uint8Array): Promise<{ width: number; height: number }>;
  raster(file: Uint8Array, filter: string): Promise<Uint8Array>;
  run(tensor: Float32Array): Promise<HeadOutputs>;
}
/** Detect the subject of every image, in order. An image whose upright size differs from its frozen size (so the slide
 * would not show these pixels) is reported as no face rather than guessed. */
export async function detectSubjects(images: SubjectImage[], runtime: SubjectRuntime): Promise<SubjectMediaResult[]> {
  const results: SubjectMediaResult[] = [];
  for (const image of images) {
    const decoded = await runtime.probe(image.bytes); const orientation = orientationFilter(jpegOrientation(image.bytes));
    const width = orientation.swaps ? decoded.height : decoded.width; const height = orientation.swaps ? decoded.width : decoded.height;
    const none: SubjectMediaResult = { media_ref: image.media_ref, asset_id: image.asset_id, status: 'none', face: null, eyes: null, score: null, faces: 0 };
    if (width !== image.width || height !== image.height) { results.push(none); continue; }
    const subject = chooseSubject(decodeYuNet(await runtime.run(bgrToTensor(await runtime.raster(image.bytes, orientation.filter + LETTERBOX_FILTER)))), width, height);
    if (subject.status === 'none' || !subject.face) { results.push(none); continue; }
    results.push({ media_ref: image.media_ref, asset_id: image.asset_id, status: 'found', face: [...subject.face],
      eyes: subject.eyes ? subject.eyes.map(point => [...point]) : null, score: subject.score, faces: subject.faces });
  }
  return results;
}
