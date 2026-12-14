/** Pure helpers of the guest presentation view (cycle 12, Phase 5): which page shows whom, where each person's image
 * sits on the 1920×1080 page, swipe decisions, unsent-comment drafts, comment threads and the reviewer key.
 * No React and no network here, so every rule is unit tested. */
import type { ExternalPresentationVersion, GuestVersionSlide } from '../../../../packages/domain/src/guest-types';
import type { PersonComment } from '../../../../packages/domain/src/person-feedback';
import type { ReviewSlide } from '../../../../packages/domain/src/review-types';

type Box = readonly [number, number, number, number];
interface ImageLike { kind: string; box?: Box; role?: string; owner?: number; source?: { type: string; asset_id?: string } }
export interface PageLike { index: number; layout: string; source_index: number; sources?: readonly number[]; elements: readonly ImageLike[] }
export interface DeckLike { canvas: { width: number; height: number }; pages: readonly PageLike[] }
export interface AssetSize { width: number; height: number }

/** One person a guest can act on: their opaque key on this link, the captured slide that shows them and what the
 * page needs to name them. */
export interface PersonRef { key: string; slide: number; name: string; video_asset_id: string | null }
/** A person's image on a page, in canvas pixels (left, top, width, height). */
export interface Hotspot extends PersonRef { box: Box }

export const laneTitle = (output: ExternalPresentationVersion['output_type']) => output === 'selection' ? 'Cast Shortlist' : output === 'final' ? 'Final Cast' : 'Cast Selection';

const provided = (value: string | null | undefined) => value && value.trim() && value.trim() !== 'Not provided' ? value.trim() : null;
/** The person shown by captured slide `n` (0 is the cover), when that slide is a candidate with a key. */
export function personAt(version: Pick<ExternalPresentationVersion, 'slides'>, n: number): PersonRef | null {
  const slide = version.slides[n];
  if (!slide || slide.kind !== 'candidate' || !slide.person_key) return null;
  return { key: slide.person_key, slide: n, name: provided(slide.fields?.name_or_id) ?? `Person ${n}`, video_asset_id: slide.video_asset_id ?? null };
}

/** Every retained image that shows a person, mapped to that person's slide: each candidate slide's frames and its
 * pinned presentation portrait (template 1.4.0 and later). An image shown for two people maps to neither. */
export function assetPersonMap(version: Pick<ExternalPresentationVersion, 'slides' | 'presentation'>): Map<string, number> {
  const found = new Map<string, number>(); const shared = new Set<string>();
  const add = (asset: string | null | undefined, n: number) => {
    if (!asset) return;
    if (found.has(asset) && found.get(asset) !== n) shared.add(asset); else found.set(asset, n);
  };
  version.slides.forEach((slide, n) => {
    if (n === 0 || slide.kind !== 'candidate' || !slide.person_key) return;
    for (const id of slide.frame_asset_ids) add(id, n);
    add(version.presentation?.slides[n - 1]?.portrait?.asset_id, n);
  });
  for (const asset of shared) found.delete(asset);
  return found;
}

const PERSON_ROLES = new Set(['frame', 'placeholder', 'media']);
/** The people on one composed page, one hotspot per person (their largest image). Covers, logos, the Everyone
 * wordmark and scene reference images get none. Templates 1.3.0 and later name each portrait's captured slide
 * (`owner`, drawn as `data-fit-source`); older pages are matched by asset, and a picture-less single-person page by
 * its source. */
export function personHotspots(deck: DeckLike, pageIndex: number, version: Pick<ExternalPresentationVersion, 'slides' | 'presentation'>, assets = assetPersonMap(version)): Hotspot[] {
  const page = deck.pages[pageIndex]; if (!page || page.layout.startsWith('cover')) return [];
  const sources = (page.sources ?? [page.source_index]).filter(n => personAt(version, n));
  // Pages that name owners never guess: an owner-less picture there is an empty-slot silhouette.
  const owned = page.elements.some(element => element.kind === 'image' && element.owner !== undefined);
  const best = new Map<string, Hotspot>();
  for (const element of page.elements) {
    if (element.kind !== 'image' || !element.box || !PERSON_ROLES.has(element.role ?? '')) continue;
    let n: number | undefined = element.owner;
    if (n === undefined && element.source?.type === 'asset' && element.source.asset_id) n = assets.get(element.source.asset_id);
    if (n === undefined && !owned && element.role !== 'media' && sources.length === 1) n = sources[0];
    const person = n === undefined ? null : personAt(version, n); if (!person) continue;
    const previous = best.get(person.key);
    if (!previous || element.box[2] * element.box[3] > previous.box[2] * previous.box[3]) best.set(person.key, { ...person, box: element.box });
  }
  return [...best.values()];
}

/** The page to show a person on after the presentation changed: the first page that shows them, else null. */
export function pageForPerson(deck: DeckLike, version: Pick<ExternalPresentationVersion, 'slides' | 'presentation'>, key: string): number | null {
  const assets = assetPersonMap(version);
  for (const page of deck.pages) if (personHotspots(deck, page.index, version, assets).some(spot => spot.key === key)) return page.index;
  return null;
}

/** A hotspot as percentages of the page, so the overlay scales with the slide exactly like the transformed canvas. */
export function hotspotStyle(box: Box, canvas: { width: number; height: number }) {
  const pct = (value: number, of: number) => `${Math.round(value / of * 100000) / 1000}%`;
  return { left: pct(box[0], canvas.width), top: pct(box[1], canvas.height), width: pct(box[2], canvas.width), height: pct(box[3], canvas.height) };
}

/** The template's review input for a guest version (guests carry no internal role/slot ids: grouping uses the
 * saved labels or the per-version role keys; frame sizes come from the opened images). */
export function guestDeckReview(version: ExternalPresentationVersion, assets: Record<string, AssetSize>) {
  const empty = { name_or_id: 'Not provided', age_or_range: 'Not provided', height_measurements: 'Not provided', languages_accents: 'Not provided', skills_experience: 'Not provided', city: 'Not provided', previous_projects_roles: 'Not provided', classification: 'Not provided', availability: 'Not provided', presentation_notes: 'Not provided' };
  const keys = version.presentation_role_keys;
  const slides = version.slides.slice(1).map((item: GuestVersionSlide, n) => {
    const roleLevel = item.kind === 'pending' && (item.slot_label ?? 'Pending') === 'Pending';
    // 1.4.0+ guests receive per-version role keys, so two roles with the same name stay apart and scenes resolve.
    const role = keys?.[n] ?? item.role_label ?? `role-${item.order}`;
    return { kind: item.kind, role_id: role, role_name: item.role_label ?? 'Requirements pending', role_category: item.role_category, slot_id: roleLevel ? null : `${keys ? role : item.role_label} ${item.slot_label}`, slot_label: item.slot_label ?? 'Pending',
      position: item.position, fields: item.fields ?? empty, requirements: item.requirements, video_asset_id: item.video_asset_id,
      frames: item.frame_asset_ids.map(id => ({ asset_id: id, source_asset_id: item.video_asset_id ?? '', timestamp_ms: 0, width: assets[id]?.width ?? 1920, height: assets[id]?.height ?? 1080, sha256: '' })) } as unknown as ReviewSlide;
  });
  return { cover: version.cover, output_type: version.output_type, slides, ...(version.presentation ? { presentation: guestCopies(version.presentation, slides) } : {}) };
}
/** 1.4.5+ copies reach guests with masked slot ids (m70): 'slot-N' is the slot of captured slide N (the cover is 0).
 * Each becomes that slide's slot here, so the composer prints the Copy title pages and pulls the slots together
 * exactly as the PDF does. A key that names no slot is dropped, then a copy left empty (it would print nothing). */
function guestCopies(presentation: NonNullable<ExternalPresentationVersion['presentation']>, slides: readonly { slot_id: string | null }[]) {
  if (!presentation.copies) return presentation;
  const slotOf = (key: string) => { const match = /^slot-([1-9][0-9]{0,4})$/u.exec(key); return match ? slides[Number(match[1]) - 1]?.slot_id ?? null : null; };
  const copies = presentation.copies.map(copy => ({ ...copy, slot_ids: [...new Set(copy.slot_ids.map(slotOf).filter((slot): slot is string => slot !== null))] })).filter(copy => copy.slot_ids.length);
  return { ...presentation, copies };
}

/** Swipe: a mostly horizontal move far enough, or a short quick flick. Left = next, right = previous. */
export const SWIPE = { distance: 60, flickDistance: 24, flickVelocity: 0.45, maxAngle: 0.6 } as const;
export function swipeDirection(move: { dx: number; dy: number; ms: number }): 'next' | 'previous' | null {
  const ax = Math.abs(move.dx), ay = Math.abs(move.dy);
  if (!ax || ay > ax * SWIPE.maxAngle) return null;
  const velocity = ax / Math.max(move.ms, 1);
  if (ax < SWIPE.distance && !(ax >= SWIPE.flickDistance && velocity >= SWIPE.flickVelocity)) return null;
  return move.dx < 0 ? 'next' : 'previous';
}

/** Unsent comments per lane and person, kept for the tab (sessionStorage): a live update, a reload or moving to
 * another slide never loses them. Storage failures only lose the convenience. */
type StoreLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export const draftKey = (series: string, person: string) => `eps-guest-draft:${series}:${person}`;
export function readDraft(store: StoreLike | null, series: string, person: string) {
  try { return store?.getItem(draftKey(series, person))?.slice(0, 2000) ?? ''; } catch { return ''; }
}
export function writeDraft(store: StoreLike | null, series: string, person: string, value: string) {
  try { if (value.trim()) store?.setItem(draftKey(series, person), value.slice(0, 2000)); else store?.removeItem(draftKey(series, person)); } catch { /* convenience only */ }
}

/** One person's comments as a thread: oldest first, replies under the comment they answer (any depth); a reply
 * whose parent is not visible here starts its own branch. */
export interface ThreadNode { comment: PersonComment; replies: ThreadNode[] }
export function personThread(comments: readonly PersonComment[], key: string): ThreadNode[] {
  const mine = comments.filter(item => item.person_key === key).sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
  const nodes = new Map(mine.map(comment => [comment.id, { comment, replies: [] as ThreadNode[] }]));
  const roots: ThreadNode[] = [];
  for (const node of nodes.values()) {
    const parent = node.comment.parent_comment_id ? nodes.get(node.comment.parent_comment_id) : undefined;
    if (parent && parent !== node) parent.replies.push(node); else roots.push(node);
  }
  return roots;
}
/** Comments merged by id (a later read wins), so paging and re-reads never duplicate a comment. */
export function mergeComments(current: readonly PersonComment[], incoming: readonly PersonComment[]) {
  const byId = new Map(current.map(item => [item.id, item])); for (const item of incoming) byId.set(item.id, item); return [...byId.values()];
}

/** The browser's reviewer key for a lane: 32 random bytes, base64url, kept in localStorage so reactions, comments
 * and the name carry across reopened sessions. Without storage the key lasts for this page only. */
export const reviewerStorageKey = (series: string) => `eps-reviewer:${series}`;
export function base64url(bytes: Uint8Array) {
  let text = ''; for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
}
export function reviewerSecret(store: StoreLike | null, series: string, random: (bytes: Uint8Array) => Uint8Array) {
  try { const saved = store?.getItem(reviewerStorageKey(series)); if (saved && /^[A-Za-z0-9_-]{43}$/u.test(saved)) return saved; } catch { /* no storage */ }
  const fresh = base64url(random(new Uint8Array(32)));
  try { store?.setItem(reviewerStorageKey(series), fresh); } catch { /* the key lasts for this page */ }
  return fresh;
}

export const AVAILABILITY_LABELS = { requested: 'Availability requested', available: 'Available', not_available: 'Not available', checking: 'The team is checking' } as const;
