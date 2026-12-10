import type { WorkspaceReview } from '../../domain/src/review-types.ts';
import { renderReviewDocument as legacyRender, type TemplateAssets } from './render.ts';
import { renderReviewDocument as completeRender } from '../versions/1.1.0/render.ts';
import { renderReviewDocument as editorialRender, type TemplateAssets as EditorialAssets } from '../versions/1.2.0/render.ts';
import { renderReviewDocument as slotRender } from '../versions/1.3.0/render.ts';
import { renderReviewDocument as referenceRender } from '../versions/1.4.0/render.ts';
import { renderReviewDocument as captionedRender } from '../versions/1.4.1/render.ts';
import { renderReviewDocument as agencyRender } from '../versions/1.4.2/render.ts';
import { renderReviewDocument as framedRender } from '../versions/1.4.3/render.ts';
import { renderReviewDocument as gridRender } from '../versions/1.4.4/render.ts';
import { renderReviewDocument as copiesRender } from '../versions/1.4.5/render.ts';
import { renderReviewDocument as fixedGridRender } from '../versions/1.4.6/render.ts';
import { renderReviewDocument as finalLabelsRender } from '../versions/1.4.7/render.ts';
import legacyRegistry from '../registry.json';
import completeRegistry from '../versions/1.1.0/registry.json';
import editorialRegistry from '../versions/1.2.0/registry.json';
import slotRegistry from '../versions/1.3.0/registry.json';
import referenceRegistry from '../versions/1.4.0/registry.json';
import captionedRegistry from '../versions/1.4.1/registry.json';
import agencyRegistry from '../versions/1.4.2/registry.json';
import framedRegistry from '../versions/1.4.3/registry.json';
import gridRegistry from '../versions/1.4.4/registry.json';
import copiesRegistry from '../versions/1.4.5/registry.json';
import fixedGridRegistry from '../versions/1.4.6/registry.json';
import finalLabelsRegistry from '../versions/1.4.7/registry.json';

export type RegisteredTemplateAssets = TemplateAssets | EditorialAssets;
/** Retain historical implementations. New registrations never rewrite an old
 * version's CSS, brand color, page fields or saved content. */
export function renderRegisteredReviewDocument(review: WorkspaceReview, assets: RegisteredTemplateAssets = {}) {
  const registry = review.template.version === '1.0.0' ? legacyRegistry : review.template.version === '1.1.0' ? completeRegistry : review.template.version === '1.2.0' ? editorialRegistry : review.template.version === '1.3.0' ? slotRegistry : review.template.version === '1.4.0' ? referenceRegistry : review.template.version === '1.4.1' ? captionedRegistry : review.template.version === '1.4.2' ? agencyRegistry : review.template.version === '1.4.3' ? framedRegistry : review.template.version === '1.4.4' ? gridRegistry : review.template.version === '1.4.5' ? copiesRegistry : review.template.version === '1.4.6' ? fixedGridRegistry : review.template.version === '1.4.7' ? finalLabelsRegistry : null;
  if (!registry || review.template.key !== registry.key || review.template.content_sha256 !== registry.content_sha256 || review.template.font_key !== registry.font_key) throw new Error('TEMPLATE_VERSION_UNAVAILABLE');
  if (registry.version === '1.2.0') return editorialRender(review, assets as EditorialAssets);
  if (registry.version === '1.3.0') return slotRender(review, assets as EditorialAssets);
  if (registry.version === '1.4.0') return referenceRender(review, assets as EditorialAssets);
  if (registry.version === '1.4.1') return captionedRender(review, assets as EditorialAssets);
  if (registry.version === '1.4.2') return agencyRender(review, assets as EditorialAssets);
  if (registry.version === '1.4.3') return framedRender(review, assets as EditorialAssets);
  if (registry.version === '1.4.4') return gridRender(review, assets as EditorialAssets);
  if (registry.version === '1.4.5') return copiesRender(review, assets as EditorialAssets);
  if (registry.version === '1.4.6') return fixedGridRender(review, assets as EditorialAssets);
  if (registry.version === '1.4.7') return finalLabelsRender(review, assets as EditorialAssets);
  return (registry.version === '1.0.0' ? legacyRender : completeRender)(review, assets as TemplateAssets);
}
