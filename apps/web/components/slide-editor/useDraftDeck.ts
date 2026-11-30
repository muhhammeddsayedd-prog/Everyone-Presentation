'use client';

import { useDeferredValue, useMemo, useState } from 'react';
import { deckAssetIds, useEditorialAssets, type AssetFetch, type LoadedAsset } from '../EditorialSlide';
import { buildDraftReview, supportedTemplate, type DraftContext } from '../workspace/draft-review';
import { stageDeck, type StageDeck } from '../workspace/stage-pages';
import { renderDeck, type RenderedDeck } from '../workspace/StageSlide';
import { CURRENT_TEMPLATE, isCurrentTemplate } from '../workspace/template-names';
import { photoPortraitIds, workspaceMediaFetch } from '../workspace/useStageDeck';
import { useWorkspaceDraft } from '../workspace/WorkspaceDraftProvider';

const NO_ASSETS: Record<string, LoadedAsset> = {};
const outputTitle = (output: 'selection' | 'shortlist') => output === 'selection' ? 'Cast Selection' : 'Cast Shortlist';
const fetchMedia: AssetFetch = (id, signal) => fetch(`/api/v1/media/${encodeURIComponent(id)}/content`, { cache: 'no-store', signal, headers: { Accept: 'image/*' } });

export interface DraftDeck {
  deck: StageDeck | null; rendered: RenderedDeck | null;
  /** Why the newest edit cannot be drawn yet; the last consistent deck stays on screen meanwhile. */
  paused: string; notes: string[]; failedImages: number;
  /** The current-template series of the working output, when one exists (its title and cover note print). */
  seriesId: string | null;
}

/** The working draft as the current template draws it (1.4.4): saved records plus unsaved edits from the provider's
 * overlay, recomputed in the browser. The same composition the worker prints; checks and fit stay on the server. */
export function useDraftDeck(): DraftDeck {
  const draft = useWorkspaceDraft();
  const output = draft?.output ?? 'selection';
  // The output's current-template series, else any series of the output: its title and cover note print whatever its
  // template (on the preview, before 1.4.4 is registered, the existing series are 1.4.3).
  const chosen = useMemo(() => { const rows = (draft?.series ?? []).filter(row => row.output_type === output && !row.archived);
    return rows.find(row => isCurrentTemplate(row.template_version) && supportedTemplate(row.template_version)) ?? rows[0] ?? null; }, [draft?.series, output]);
  const title = chosen?.title ?? outputTitle(output); const coverNote = chosen?.cover_note ?? null;
  // Typing never waits for the deck: on very large drafts the slide catches up a frame later.
  const source = draft?.source ?? null; const overlay = useDeferredValue(draft?.overlay); const profilesReadable = draft?.profilesReadable ?? false;
  const built = useMemo(() => {
    if (!source || !overlay) return null;
    const context: DraftContext = { output, title, templateVersion: CURRENT_TEMPLATE, coverNote };
    try { const result = buildDraftReview(source, overlay, context); return { deck: stageDeck(result.review), notes: result.notes, error: '' }; }
    catch (reason) { return { deck: null, notes: [] as string[], error: reason instanceof Error && reason.message === 'DRAFT_PROFILE_UNAVAILABLE' ? (profilesReadable ? 'A profile on this draft could not be read.' : 'Showing people on slides needs Cast Library access.') : 'An edit is not consistent yet (for example, a record changed elsewhere).' }; }
  }, [source, overlay, profilesReadable, output, title, coverNote]);
  // Keep the last consistent deck on screen while an intermediate edit or refresh cannot be projected.
  const [good, setGood] = useState<StageDeck | null>(null);
  if (built?.deck && built.deck !== good) setGood(built.deck);
  const deck = built?.deck ?? good;
  const ids = useMemo(() => deck && 'deck' in deck ? [...new Set(deckAssetIds(deck.deck))].sort() : [], [deck]);
  const photoKey = useMemo(() => deck ? [...photoPortraitIds(deck)].sort().join(',') : '', [deck]);
  const fetcher = useMemo(() => workspaceMediaFetch(new Set(photoKey ? photoKey.split(',') : []), fetchMedia), [photoKey]);
  const { assets, failed } = useEditorialAssets(ids, fetcher);
  const drawn = deck && 'deck' in deck ? assets : NO_ASSETS;
  const rendered = useMemo(() => deck ? renderDeck(deck, drawn) : null, [deck, drawn]);
  return { deck, rendered, paused: built?.error ?? '', notes: built?.notes ?? [], failedImages: failed.length, seriesId: chosen?.id ?? null };
}
