'use client';

import { useMemo } from 'react';
import type { WorkspaceReview } from '../../../../packages/domain/src/review-types';
import { deckAssetIds, useEditorialAssets, type AssetFetch, type LoadedAsset } from '../EditorialSlide';
import { stageDeck, type StageDeck } from './stage-pages';
import { renderDeck, type RenderedDeck } from './StageSlide';
import { forgetSigned, signedUrl } from '../SignedImg';

const NO_ASSETS: Record<string, LoadedAsset> = {};
export const fetchWorkspaceMedia: AssetFetch = (id, signal) => fetch(`/api/v1/media/${encodeURIComponent(id)}/content`, { cache: 'no-store', signal, headers: { Accept: 'image/*' } });
/** 1.4.0/1.4.1/1.4.2/1.4.3 portraits may be archive photos, which are served by the candidate-photo route (cast.read), not the media route. */
export function photoPortraitIds(deck: unknown): ReadonlySet<string> {
  const slides = (deck as { review?: { presentation?: { slides?: ({ portrait?: { source?: string; asset_id?: string } | null } | null)[] } } } | null)?.review?.presentation?.slides ?? [];
  return new Set(slides.flatMap(slide => slide?.portrait?.source === 'photo' && slide.portrait.asset_id ? [slide.portrait.asset_id] : []));
}
/** The app route of a picture: archive photos are read by the candidate-photo route (cast.read), frames by the media route. */
const pictureRoute = (photos: ReadonlySet<string>, id: string) => photos.has(id)
  ? `/api/v1/candidate-photos/${encodeURIComponent(id)}/content` : `/api/v1/media/${encodeURIComponent(id)}/content`;
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason); signal.addEventListener('abort', abort, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
}
/** c20: the stage reads each picture from its signed Storage link (POST /api/v1/media/sign, 100 per call, the links
 * SignedImg uses), so the bytes no longer pass one by one through this server. When signing is unavailable, the link is
 * refused or fails to load, the picture is read through its app route as before, which checks the file itself. */
export function workspaceMediaFetch(photos: ReadonlySet<string>, media: AssetFetch = fetchWorkspaceMedia): AssetFetch {
  const direct: AssetFetch = (id, signal) => photos.has(id)
    ? fetch(pictureRoute(photos, id), { cache: 'no-store', signal, headers: { Accept: 'image/*' } })
    : media(id, signal);
  return async (id, signal) => {
    const route = pictureRoute(photos, id);
    const signed = await untilAborted(signedUrl(route), signal);
    if (signed) {
      try {
        const response = await fetch(signed, { signal, headers: { Accept: 'image/*' } });
        // Storage keeps the type the file was uploaded with; anything but an image is read through the app route instead.
        if (response.ok && /^image\//u.test(response.headers.get('content-type') ?? '')) return response;
        void response.body?.cancel().catch(() => undefined);
      }
      catch (reason) { if (signal.aborted) throw reason; }
      forgetSigned(route);
    }
    return direct(id, signal);
  };
}
const EMPTY: RenderedDeck = { css: '', count: 0, page: () => '' };

/** A server review (or a preview of one) on the stage, with the registered template's own markup.
 * 1.2.0 images are read once into object URLs; 1.0/1.1 pages reference the private media route directly. */
export function useStageDeck(review: WorkspaceReview | null) {
  const built = useMemo(() => {
    if (!review) return { deck: null, error: '' };
    try { return { deck: stageDeck(review), error: '' }; }
    catch { return { deck: null, error: 'This template cannot be shown in the Studio. The server review and saved PDFs are unaffected.' }; }
  }, [review]);
  const deck: StageDeck | null = built.deck;
  const ids = useMemo(() => deck && 'deck' in deck ? [...new Set(deckAssetIds(deck.deck))].sort() : [], [deck]);
  const photoKey = useMemo(() => [...photoPortraitIds(deck)].sort().join(','), [deck]);
  const fetcher = useMemo(() => workspaceMediaFetch(new Set(photoKey ? photoKey.split(',') : [])), [photoKey]);
  const { assets, failed } = useEditorialAssets(ids, fetcher);
  const rendered = useMemo(() => {
    if (!deck) return { rendered: EMPTY, error: '' };
    try { return { rendered: renderDeck(deck, 'deck' in deck ? assets : NO_ASSETS), error: '' }; }
    catch { return { rendered: EMPTY, error: 'This template cannot be shown in the Studio. The server review and saved PDFs are unaffected.' }; }
  }, [deck, assets]);
  return { deck: rendered.error ? null : deck, rendered: rendered.rendered, failed, error: built.error || rendered.error };
}
