import type { WorkspaceReview } from '../../../domain/src/review-types.ts';
import { composeCastingDeck, type CastingDeckOptions } from './compose-casting.ts';
import { renderDeckDocument, type DeckAssets } from './html.ts';

export type TemplateAssets = DeckAssets & CastingDeckOptions;
/** Registered 1.4.7 entry point (1.4.6 with position labels only in the Final lane, the freed room going to the portrait, and short, smaller names; see layouts.ts slotGrid and compose-casting.ts shortName) with the same contract as earlier versions:
 * captured review data in, one complete print document out. */
export function renderReviewDocument(review: WorkspaceReview, assets: TemplateAssets = {}) {
  return renderDeckDocument(composeCastingDeck(review, assets), assets);
}
