import { DomainError, type Actor } from '@eps/domain';
import { downloadFilename } from '../../../packages/domain/src/download-filename';
import type { PresentationOperations } from '../../../packages/domain/src/presentation-types';
import { reviewFromPresentationVersion } from '../../../packages/domain/src/presentation';
import { mapLimit } from './journey/context';
import { exportCacheKey, exportCacheName } from './export-cache';
import editorialRegistry from '../../../packages/templates/versions/1.2.0/registry.json';
import { composeCastingDeck, editorialDateLabel } from '../../../packages/templates/versions/1.2.0/compose-casting';
import { imageSize, renderDeckPptx, type PptxImage } from '../../../packages/templates/versions/1.2.0/pptx';
import { PPTX_STATIC_IMAGES } from '../../../packages/templates/versions/1.2.0/static-images';
import slotRegistry from '../../../packages/templates/versions/1.3.0/registry.json';
import { composeCastingDeck as composeSlotDeck } from '../../../packages/templates/versions/1.3.0/compose-casting';
import { renderDeckPptx as renderSlotPptx } from '../../../packages/templates/versions/1.3.0/pptx';
import { PPTX_STATIC_IMAGES as SLOT_STATIC_IMAGES } from '../../../packages/templates/versions/1.3.0/static-images';
import referenceRegistry from '../../../packages/templates/versions/1.4.0/registry.json';
import { composeCastingDeck as composeReferenceDeck } from '../../../packages/templates/versions/1.4.0/compose-casting';
import type { Deck as ReferenceDeck } from '../../../packages/templates/versions/1.4.0/deck';
import { renderDeckPptx as renderReferencePptx } from '../../../packages/templates/versions/1.4.0/pptx';
import { PPTX_STATIC_IMAGES as REFERENCE_STATIC_IMAGES } from '../../../packages/templates/versions/1.4.0/static-images';
import captionedRegistry from '../../../packages/templates/versions/1.4.1/registry.json';
import { composeCastingDeck as composeCaptionedDeck } from '../../../packages/templates/versions/1.4.1/compose-casting';
import type { Deck as CaptionedDeck } from '../../../packages/templates/versions/1.4.1/deck';
import { renderDeckPptx as renderCaptionedPptx } from '../../../packages/templates/versions/1.4.1/pptx';
import { PPTX_STATIC_IMAGES as CAPTIONED_STATIC_IMAGES } from '../../../packages/templates/versions/1.4.1/static-images';
import agencyRegistry from '../../../packages/templates/versions/1.4.2/registry.json';
import { composeCastingDeck as composeAgencyDeck } from '../../../packages/templates/versions/1.4.2/compose-casting';
import type { Deck as AgencyDeck } from '../../../packages/templates/versions/1.4.2/deck';
import { renderDeckPptx as renderAgencyPptx } from '../../../packages/templates/versions/1.4.2/pptx';
import { PPTX_STATIC_IMAGES as AGENCY_STATIC_IMAGES } from '../../../packages/templates/versions/1.4.2/static-images';
import framedRegistry from '../../../packages/templates/versions/1.4.3/registry.json';
import { composeCastingDeck as composeFramedDeck } from '../../../packages/templates/versions/1.4.3/compose-casting';
import type { Deck as FramedDeck } from '../../../packages/templates/versions/1.4.3/deck';
import { renderDeckPptx as renderFramedPptx } from '../../../packages/templates/versions/1.4.3/pptx';
import { PPTX_STATIC_IMAGES as FRAMED_STATIC_IMAGES } from '../../../packages/templates/versions/1.4.3/static-images';
import gridRegistry from '../../../packages/templates/versions/1.4.4/registry.json';
import { composeCastingDeck as composeGridDeck } from '../../../packages/templates/versions/1.4.4/compose-casting';
import type { Deck as GridDeck } from '../../../packages/templates/versions/1.4.4/deck';
import { renderDeckPptx as renderGridPptx } from '../../../packages/templates/versions/1.4.4/pptx';
import { PPTX_STATIC_IMAGES as GRID_STATIC_IMAGES } from '../../../packages/templates/versions/1.4.4/static-images';
import copiesRegistry from '../../../packages/templates/versions/1.4.5/registry.json';
import { composeCastingDeck as composeCopiesDeck } from '../../../packages/templates/versions/1.4.5/compose-casting';
import type { Deck as CopiesDeck } from '../../../packages/templates/versions/1.4.5/deck';
import { renderDeckPptx as renderCopiesPptx } from '../../../packages/templates/versions/1.4.5/pptx';
import { PPTX_STATIC_IMAGES as COPIES_STATIC_IMAGES } from '../../../packages/templates/versions/1.4.5/static-images';
import fixedGridRegistry from '../../../packages/templates/versions/1.4.6/registry.json';
import { composeCastingDeck as composeFixedGridDeck } from '../../../packages/templates/versions/1.4.6/compose-casting';
import type { Deck as FixedGridDeck } from '../../../packages/templates/versions/1.4.6/deck';
import { renderDeckPptx as renderFixedGridPptx } from '../../../packages/templates/versions/1.4.6/pptx';
import { PPTX_STATIC_IMAGES as FIXED_GRID_STATIC_IMAGES } from '../../../packages/templates/versions/1.4.6/static-images';
import finalLabelsRegistry from '../../../packages/templates/versions/1.4.7/registry.json';
import { composeCastingDeck as composeFinalLabelsDeck } from '../../../packages/templates/versions/1.4.7/compose-casting';
import type { Deck as FinalLabelsDeck } from '../../../packages/templates/versions/1.4.7/deck';
import { renderDeckPptx as renderFinalLabelsPptx } from '../../../packages/templates/versions/1.4.7/pptx';
import { PPTX_STATIC_IMAGES as FINAL_LABELS_STATIC_IMAGES } from '../../../packages/templates/versions/1.4.7/static-images';

type Review = ReturnType<typeof reviewFromPresentationVersion>; type Options = Parameters<typeof composeCastingDeck>[1] & { versionNumber?: number };
/** Each editorial version builds with its own composer and PowerPoint writer, exactly as its PDF was printed. */
const EDITORIAL = [
  { registry: editorialRegistry, build: (review: Review, options: Options) => { const deck = composeCastingDeck(review, options); return { deck, write: (assets: { images: Record<string, PptxImage>; videoHrefs: Record<string, string> }, meta: { subject: string }) => renderDeckPptx(deck, { ...assets, staticImages: PPTX_STATIC_IMAGES }, meta) }; } },
  { registry: slotRegistry, build: (review: Review, options: Options) => { const deck = composeSlotDeck(review, options); return { deck, write: (assets: { images: Record<string, PptxImage>; videoHrefs: Record<string, string> }, meta: { subject: string }) => renderSlotPptx(deck, { ...assets, staticImages: SLOT_STATIC_IMAGES }, meta) }; } },
  { registry: referenceRegistry, build: (review: Review, options: Options) => { const deck = composeReferenceDeck(review, options) as unknown as ReturnType<typeof composeSlotDeck>; return { deck, write: (assets: { images: Record<string, PptxImage>; videoHrefs: Record<string, string> }, meta: { subject: string }) => renderReferencePptx(deck as unknown as ReferenceDeck, { ...assets, staticImages: REFERENCE_STATIC_IMAGES }, meta) }; } },
  { registry: captionedRegistry, build: (review: Review, options: Options) => { const deck = composeCaptionedDeck(review, options) as unknown as ReturnType<typeof composeSlotDeck>; return { deck, write: (assets: { images: Record<string, PptxImage>; videoHrefs: Record<string, string> }, meta: { subject: string }) => renderCaptionedPptx(deck as unknown as CaptionedDeck, { ...assets, staticImages: CAPTIONED_STATIC_IMAGES }, meta) }; } },
  { registry: agencyRegistry, build: (review: Review, options: Options) => { const deck = composeAgencyDeck(review, options) as unknown as ReturnType<typeof composeSlotDeck>; return { deck, write: (assets: { images: Record<string, PptxImage>; videoHrefs: Record<string, string> }, meta: { subject: string }) => renderAgencyPptx(deck as unknown as AgencyDeck, { ...assets, staticImages: AGENCY_STATIC_IMAGES }, meta) }; } },
  { registry: framedRegistry, build: (review: Review, options: Options) => { const deck = composeFramedDeck(review, options) as unknown as ReturnType<typeof composeSlotDeck>; return { deck, write: (assets: { images: Record<string, PptxImage>; videoHrefs: Record<string, string> }, meta: { subject: string }) => renderFramedPptx(deck as unknown as FramedDeck, { ...assets, staticImages: FRAMED_STATIC_IMAGES }, meta) }; } },
  { registry: gridRegistry, build: (review: Review, options: Options) => { const deck = composeGridDeck(review, options) as unknown as ReturnType<typeof composeSlotDeck>; return { deck, write: (assets: { images: Record<string, PptxImage>; videoHrefs: Record<string, string> }, meta: { subject: string }) => renderGridPptx(deck as unknown as GridDeck, { ...assets, staticImages: GRID_STATIC_IMAGES }, meta) }; } },
  { registry: copiesRegistry, build: (review: Review, options: Options) => { const deck = composeCopiesDeck(review, options) as unknown as ReturnType<typeof composeSlotDeck>; return { deck, write: (assets: { images: Record<string, PptxImage>; videoHrefs: Record<string, string> }, meta: { subject: string }) => renderCopiesPptx(deck as unknown as CopiesDeck, { ...assets, staticImages: COPIES_STATIC_IMAGES }, meta) }; } },
  { registry: fixedGridRegistry, build: (review: Review, options: Options) => { const deck = composeFixedGridDeck(review, options) as unknown as ReturnType<typeof composeSlotDeck>; return { deck, write: (assets: { images: Record<string, PptxImage>; videoHrefs: Record<string, string> }, meta: { subject: string }) => renderFixedGridPptx(deck as unknown as FixedGridDeck, { ...assets, staticImages: FIXED_GRID_STATIC_IMAGES }, meta) }; } },
  { registry: finalLabelsRegistry, build: (review: Review, options: Options) => { const deck = composeFinalLabelsDeck(review, options) as unknown as ReturnType<typeof composeSlotDeck>; return { deck, write: (assets: { images: Record<string, PptxImage>; videoHrefs: Record<string, string> }, meta: { subject: string }) => renderFinalLabelsPptx(deck as unknown as FinalLabelsDeck, { ...assets, staticImages: FINAL_LABELS_STATIC_IMAGES }, meta) }; } },
] as const;

/** Image reads in flight at once while building one deck. */
export const PPTX_IMAGE_READS = 8;
export const PPTX_MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
/** Embedded pictures keep at most this many pixels per slide unit they are drawn at (the slide is 1920 units wide, so 2 is
 * native on a 4K screen). The PDF keeps the full-resolution originals. */
export const PPTX_IMAGE_SCALE = 2;
type Box = readonly [number, number, number, number];
interface PlacedImage { box: Box; fit?: string; zoom?: number }
/** The widest the whole picture is drawn on any page, in slide units. Cover crops are drawn larger than their box (only a
 * part shows), contain fits inside it; zoom enlarges a cover crop. Aspect ratio never changes, so width is enough. */
export function drawnWidth(natural: readonly [number, number], placed: readonly PlacedImage[]): number {
  const [nw, nh] = natural; let widest = 0;
  for (const { box, fit, zoom } of placed) {
    const [, , w, h] = box; if (!(w > 0) || !(h > 0)) continue;
    const drawn = fit === 'contain' ? nw * Math.min(w / nw, h / nh) : w * Math.max(1, Number.isFinite(zoom) ? zoom! : 1) * nw / Math.min(nw, nh * (w / h));
    widest = Math.max(widest, drawn);
  }
  return widest;
}
/** A smaller copy of one picture for the deck, or the original when it is already small enough, when it carries an EXIF
 * rotation (the original keeps exactly how it was shown before), or when it cannot be read. The layout still uses the
 * original's pixel size: only the stored pixels shrink, never the crop or the box. */
export async function deckImage(bytes: Uint8Array, mimeType: string, natural: readonly [number, number], drawn: number): Promise<{ bytes: Uint8Array; mimeType: string }> {
  const target = Math.ceil(drawn * PPTX_IMAGE_SCALE);
  if (!(target > 0) || target >= natural[0] * 0.85) return { bytes, mimeType };
  try {
    const { default: sharp } = await import('sharp');
    const image = sharp(bytes, { failOn: 'error' }); const meta = await image.metadata();
    if ((meta.orientation ?? 1) !== 1) return { bytes, mimeType };
    const resized = image.resize({ width: target, withoutEnlargement: true });
    const out = mimeType === 'image/png' ? await resized.png({ compressionLevel: 6 }).toBuffer() : mimeType === 'image/webp' ? await resized.webp({ quality: 86 }).toBuffer()
      : await resized.jpeg({ quality: 86, chromaSubsampling: '4:4:4' }).toBuffer();
    return out.byteLength < bytes.byteLength ? { bytes: new Uint8Array(out), mimeType } : { bytes, mimeType };
  } catch { return { bytes, mimeType }; }
}
export interface PptxBuildOptions {
  /** Server key for the private deck cache (export-cache.ts); null turns the cache off. Defaults to the deployment's key. */
  cacheKey?: Buffer | null;
  /** How the background cache write is run (the content route hands it to Next `after`); default: not awaited. */
  defer?: (task: () => Promise<unknown>) => void;
}
/** Editable PowerPoint for an Everyone Film editorial version, composed from the same frozen version data and template as
 * its PDF. Every read goes through the caller's own version and media permissions.
 *
 * c15: the deck needs only what the version froze when it was generated (slides, render context and the pinned pictures),
 * never the PDF render, so it is available as soon as the version exists (`queued` or `rendering`), not only when `ready`.
 * A failed version is refused. A built deck is kept in the private export cache (m72) under a server-keyed name and reused
 * by later downloads of the same version, PowerPoint and Keynote alike. */
/** `keynote` is the same editable deck tuned for Keynote (cycle 12): the writers already name General Sans weights by the
 * legacy family names Keynote resolves (tokens.ts PPTX_FACES) and use no feature Keynote drops; it differs in its name. */
export type PptxVariant = 'pptx' | 'keynote';
/** Cycle 15 (D5): a built deck is also kept briefly per instance, so the download that follows Claude's export (and a second
 * click) does not even read the Storage cache. Keyed by the acting user, so nobody else is served from it, and a hit still
 * re-reads the version under that user's access first. A saved version never changes, so the bytes stay right. c22: the
 * entry holds the bytes PowerPoint and Keynote share; the file name is made per request. */
const PPTX_CACHE_TTL_MS = 10 * 60_000; const PPTX_CACHE_ENTRIES = 4; const PPTX_CACHE_BYTES = 256 * 1024 * 1024;
const pptxCache = new Map<string, { at: number; bytes: Uint8Array }>();
function cachedPptx(key: string): Uint8Array | null {
  const hit = pptxCache.get(key); if (!hit) return null;
  if (Date.now() - hit.at > PPTX_CACHE_TTL_MS) { pptxCache.delete(key); return null; }
  pptxCache.delete(key); pptxCache.set(key, hit); return hit.bytes;
}
function rememberPptx(key: string, bytes: Uint8Array) {
  pptxCache.delete(key); pptxCache.set(key, { at: Date.now(), bytes });
  let total = [...pptxCache.values()].reduce((sum, entry) => sum + entry.bytes.byteLength, 0);
  for (const [oldest, entry] of pptxCache) { if (pptxCache.size <= PPTX_CACHE_ENTRIES && total <= PPTX_CACHE_BYTES) break; pptxCache.delete(oldest); total -= entry.bytes.byteLength; }
}
/** Tests only. */
export function clearPptxCache() { pptxCache.clear(); }
export async function versionPptx(actor: Actor, versionId: string, service: PresentationOperations, origin: string, variant: PptxVariant = 'pptx', options: PptxBuildOptions = {}) {
  const version = await service.getVersion(actor, versionId);
  if (version.status === 'failed') throw new DomainError('PRESENTATION_NOT_READY', 'This version could not be rendered. Download the presentation again to make a new one.', 409);
  if (!['queued', 'rendering', 'ready'].includes(version.status)) throw new DomainError('PRESENTATION_NOT_READY', 'The saved version is still processing. Try again when it is Ready.', 409);
  const template = version.render_context.template;
  const editorial = EDITORIAL.find(item => template.key === item.registry.key && template.version === item.registry.version && template.content_sha256 === item.registry.content_sha256);
  if (!editorial) throw new DomainError('PPTX_TEMPLATE_UNSUPPORTED', 'Editable PowerPoint is available for versions saved with an Everyone Film editorial template (1.2.0, 1.3.0, 1.4.0, 1.4.1, 1.4.2, 1.4.3, 1.4.4, 1.4.5, 1.4.6 or 1.4.7).', 409);
  const { deck, write } = editorial.build(reviewFromPresentationVersion(version, 'pptx-export'), { versionLabel: `Version ${version.version_no}`, versionNumber: version.version_no, dateLabel: editorialDateLabel(version.created_at) });
  const filename = downloadFilename(version.render_context.cover.project_name, version.render_context.cover.output_type, version.created_at, variant);
  const result = (bytes: Uint8Array, cached: boolean) => ({ bytes, filename, cached, project_name: version.render_context.cover.project_name, slide_count: deck.pages.length, template_version: editorial.registry.version });
  // Instance memory first (no request at all), then the private Storage cache shared by every instance of this site.
  const memoryKey = JSON.stringify([actor.principal_id, versionId, origin, template.key, template.version, template.content_sha256]);
  const remembered = cachedPptx(memoryKey); if (remembered) return { ...result(remembered, true), persist: null };
  const key = options.cacheKey === undefined ? exportCacheKey() : options.cacheKey;
  const cacheName = key && service.readExportCache && service.writeExportCache ? exportCacheName(key, version.id, template, origin) : null;
  if (cacheName) { const hit = await service.readExportCache!(actor, version.id, cacheName).catch(() => null); if (hit) { rememberPptx(memoryKey, hit); return { ...result(hit, true), persist: null }; } }
  // Where each picture is drawn (largest use wins), so it is stored no larger than it is shown.
  const placed = new Map<string, PlacedImage[]>();
  for (const page of deck.pages) for (const element of page.elements) {
    if (element.kind !== 'image' || element.source.type !== 'asset') continue;
    const item = element as unknown as PlacedImage; const list = placed.get(element.source.asset_id) ?? [];
    list.push({ box: item.box, fit: item.fit, zoom: item.zoom }); placed.set(element.source.asset_id, list);
  }
  // One version read for the whole deck (the version is passed to every image read), and a few images at a time.
  const images: Record<string, PptxImage> = {}; let total = 0;
  await mapLimit([...placed.keys()], PPTX_IMAGE_READS, async id => {
    const content = await service.getVersionMediaContent(actor, versionId, id, version);
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(content.mimeType)) throw new DomainError('PPTX_ASSET_UNSUPPORTED', 'A saved image could not be placed in PowerPoint.', 422);
    const natural = imageSize(content.bytes); const small = await deckImage(content.bytes, content.mimeType, natural, drawnWidth(natural, placed.get(id)!));
    total += small.bytes.byteLength; if (total > 128 * 1024 * 1024) throw new DomainError('PPTX_TOO_LARGE', 'This version is too large for an on-demand PowerPoint.', 413);
    images[id] = { data: `data:${small.mimeType};base64,${Buffer.from(small.bytes).toString('base64')}`, natural };
  });
  // Links open the retained original in the app, where the viewer's own access applies.
  const videoHrefs = Object.fromEntries(version.slides.flatMap(slide => slide.video_asset_id ? [[slide.video_asset_id, `${origin}/presentations/versions/${version.id}/media/${slide.video_asset_id}`]] : []));
  // PowerPoint and Keynote share these bytes (the Keynote file differs only in its file name).
  const bytes = await write({ images, videoHrefs }, { subject: `${version.render_context.cover.project_name} — Version ${version.version_no}` });
  rememberPptx(memoryKey, bytes);
  const persist = cacheName ? () => service.writeExportCache!(actor, version.id, cacheName, bytes).catch(() => false) : null;
  if (persist) (options.defer ?? (task => { void task(); }))(persist);
  return { ...result(bytes, false), persist };
}
/** Claude/MCP: the same build under the caller's authority, returned as a verified
 * summary plus the in-app content route. That link needs the same signed-in user;
 * no bearer URL is created. The built deck is cached before answering, so the link the person opens is quick. */
export async function versionPptxDownload(actor: Actor, versionId: string, service: PresentationOperations, origin: string, variant: PptxVariant = 'pptx', options: PptxBuildOptions = {}) {
  const pending: Promise<unknown>[] = [];
  const built = await versionPptx(actor, versionId, service, origin, variant, { ...options, defer: task => { pending.push(task()); } });
  await Promise.all(pending);
  return { version_id: versionId, download_url: `${origin}/api/v1/versions/${encodeURIComponent(versionId)}/pptx/content${variant === 'keynote' ? '?variant=keynote' : ''}`, access: 'signed_in_session' as const,
    filename: built.filename, size_bytes: built.bytes.byteLength, slide_count: built.slide_count, template_version: built.template_version };
}
