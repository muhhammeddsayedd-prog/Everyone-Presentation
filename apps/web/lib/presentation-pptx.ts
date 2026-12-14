import { DomainError, type Actor } from '@eps/domain';
import { downloadFilename } from '../../../packages/domain/src/download-filename';
import type { PresentationOperations } from '../../../packages/domain/src/presentation-types';
import { reviewFromPresentationVersion } from '../../../packages/domain/src/presentation';
import { mapLimit } from './journey/context';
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
export const PPTX_IMAGE_READS = 6;
export const PPTX_MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
/** Editable PowerPoint for a Ready Everyone Film editorial version, composed from the
 * same frozen version data and template as its PDF. Every read goes through the
 * caller's own version and media permissions; nothing is stored or shared. */
/** `keynote` is the same editable deck tuned for Keynote (cycle 12): the writers already name General Sans weights by the
 * legacy family names Keynote resolves (tokens.ts PPTX_FACES) and use no feature Keynote drops; it differs in its name. */
export type PptxVariant = 'pptx' | 'keynote';
/** Cycle 15 (D5): a built deck is kept briefly per instance, so the download that follows Claude's export (and a second
 * click) does not build the same frozen version again. Keyed by the acting user, so nobody else is served from it, and a
 * hit still re-reads the version under that user's access first. A saved version never changes, so the bytes stay right. */
const PPTX_CACHE_TTL_MS = 10 * 60_000; const PPTX_CACHE_ENTRIES = 4; const PPTX_CACHE_BYTES = 256 * 1024 * 1024;
type BuiltPptx = { bytes: Uint8Array; filename: string; project_name: string; slide_count: number; template_version: string };
const pptxCache = new Map<string, { at: number; built: BuiltPptx }>();
function cachedPptx(key: string): BuiltPptx | null {
  const hit = pptxCache.get(key); if (!hit) return null;
  if (Date.now() - hit.at > PPTX_CACHE_TTL_MS) { pptxCache.delete(key); return null; }
  pptxCache.delete(key); pptxCache.set(key, hit); return hit.built;
}
function rememberPptx(key: string, built: BuiltPptx) {
  pptxCache.delete(key); pptxCache.set(key, { at: Date.now(), built });
  let total = [...pptxCache.values()].reduce((sum, entry) => sum + entry.built.bytes.byteLength, 0);
  for (const [oldest, entry] of pptxCache) { if (pptxCache.size <= PPTX_CACHE_ENTRIES && total <= PPTX_CACHE_BYTES) break; pptxCache.delete(oldest); total -= entry.built.bytes.byteLength; }
}
/** Tests only. */
export function clearPptxCache() { pptxCache.clear(); }
export async function versionPptx(actor: Actor, versionId: string, service: PresentationOperations, origin: string, variant: PptxVariant = 'pptx'): Promise<BuiltPptx> {
  const version = await service.getVersion(actor, versionId);
  if (version.status !== 'ready') throw new DomainError('PRESENTATION_NOT_READY', 'The saved version is still processing. Try again when it is Ready.', 409);
  const template = version.render_context.template;
  const editorial = EDITORIAL.find(item => template.key === item.registry.key && template.version === item.registry.version && template.content_sha256 === item.registry.content_sha256);
  if (!editorial) throw new DomainError('PPTX_TEMPLATE_UNSUPPORTED', 'Editable PowerPoint is available for versions saved with an Everyone Film editorial template (1.2.0, 1.3.0, 1.4.0, 1.4.1, 1.4.2, 1.4.3, 1.4.4, 1.4.5, 1.4.6 or 1.4.7).', 409);
  const cacheKey = JSON.stringify([actor.principal_id, versionId, variant, origin, template.key, template.version, template.content_sha256]);
  const cached = cachedPptx(cacheKey); if (cached) return cached;
  const { deck, write } = editorial.build(reviewFromPresentationVersion(version, 'pptx-export'), { versionLabel: `Version ${version.version_no}`, versionNumber: version.version_no, dateLabel: editorialDateLabel(version.created_at) });
  const ids = [...new Set(deck.pages.flatMap(page => page.elements.flatMap(element => element.kind === 'image' && element.source.type === 'asset' ? [element.source.asset_id] : [])))];
  // One version read for the whole deck (the version is passed to every image read), and a few images at a time.
  const images: Record<string, PptxImage> = {}; let total = 0;
  await mapLimit(ids, PPTX_IMAGE_READS, async id => {
    const content = await service.getVersionMediaContent(actor, versionId, id, version);
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(content.mimeType)) throw new DomainError('PPTX_ASSET_UNSUPPORTED', 'A saved image could not be placed in PowerPoint.', 422);
    total += content.bytes.byteLength; if (total > 128 * 1024 * 1024) throw new DomainError('PPTX_TOO_LARGE', 'This version is too large for an on-demand PowerPoint.', 413);
    images[id] = { data: `data:${content.mimeType};base64,${Buffer.from(content.bytes).toString('base64')}`, natural: imageSize(content.bytes) };
  });
  // Links open the retained original in the app, where the viewer's own access applies.
  const videoHrefs = Object.fromEntries(version.slides.flatMap(slide => slide.video_asset_id ? [[slide.video_asset_id, `${origin}/presentations/versions/${version.id}/media/${slide.video_asset_id}`]] : []));
  const bytes = await write({ images, videoHrefs }, { subject: `${version.render_context.cover.project_name} — Version ${version.version_no}${variant === 'keynote' ? ' (Keynote)' : ''}` });
  const filename = downloadFilename(version.render_context.cover.project_name, version.render_context.cover.output_type, version.created_at, variant);
  const built: BuiltPptx = { bytes, filename, project_name: version.render_context.cover.project_name, slide_count: deck.pages.length, template_version: editorial.registry.version };
  rememberPptx(cacheKey, built);
  return built;
}
/** Claude/MCP: the same build under the caller's authority, returned as a verified
 * summary plus the in-app content route. That link needs the same signed-in user;
 * no bearer URL or stored copy is created. */
export async function versionPptxDownload(actor: Actor, versionId: string, service: PresentationOperations, origin: string, variant: PptxVariant = 'pptx') {
  const built = await versionPptx(actor, versionId, service, origin, variant);
  return { version_id: versionId, download_url: `${origin}/api/v1/versions/${encodeURIComponent(versionId)}/pptx/content${variant === 'keynote' ? '?variant=keynote' : ''}`, access: 'signed_in_session' as const,
    filename: built.filename, size_bytes: built.bytes.byteLength, slide_count: built.slide_count, template_version: built.template_version };
}
