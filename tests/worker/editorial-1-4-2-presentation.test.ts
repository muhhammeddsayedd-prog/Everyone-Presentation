import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import registry from '../../packages/templates/versions/1.4.2/registry.json';
import { manifestFromSnapshot, parsePresentationManifest, parseRenderSnapshot, reviewFromRenderSnapshot } from '../../packages/domain/src/presentation.ts';
import { renderPresentationPdf, validatePresentationPdf } from '../../apps/worker/src/presentation-pdf.ts';
import { loadReviewTemplateAssets, measureReviewFit } from '../../apps/worker/src/review-fit.ts';
import { editorialExpectations, editorialPdfLinksFollowSlides, isEditorialTemplate } from '../../apps/worker/src/editorial-template.ts';
import { agencyTemplate, refId } from '../fixtures/reference-review.ts';
import { referenceSnapshot } from '../fixtures/reference-snapshot.ts';
import { captionedShowcase } from '../fixtures/captioned-review.ts';

/** Template 1.4.2 (1.4.1 + agency logo lower left on the cover) through the worker's actual Chromium PDF path, synthetic data only. */
const agencyReview = (agency: boolean) => {
  const review = captionedShowcase(); review.template = agencyTemplate;
  review.cover = { ...review.cover, logo_asset_id: refId(20900), ...(agency ? { agency_logo_asset_id: refId(20901) } : {}) };
  return review;
};

test('1.4.2 is an editorial template with its own pinned registry, renderer files and the nine fonts; no PDF video links', async () => {
  assert.equal(isEditorialTemplate({ key: 'everyone-casting', version: '1.4.2' }), true);
  assert.equal(editorialPdfLinksFollowSlides({ version: '1.4.2' }), false);
  const pinned = await loadReviewTemplateAssets({ key: registry.key, version: registry.version, content_sha256: registry.content_sha256, font_key: registry.font_key });
  assert.equal(Object.keys(pinned.font_hashes).length, 9);
});

test('1.4.2 snapshot and manifest carry the pinned agency logo', () => {
  const { snapshot } = referenceSnapshot(agencyReview(true), 2);
  assert.doesNotThrow(() => parseRenderSnapshot(snapshot));
  const manifest = manifestFromSnapshot(snapshot); assert.equal(manifest.agency_logo_asset_id, refId(20901));
  assert.doesNotThrow(() => parsePresentationManifest(manifest));
  assert.equal(snapshot.asset_inventory.filter(asset => asset.asset_kind === 'client_logo').length, 2);
});

test('1.4.2 PDF with client and agency logos renders and validates end to end (one more logo draw on the cover)', { timeout: 300000 }, async () => {
  const { snapshot, images } = referenceSnapshot(agencyReview(true), 3);
  const without = referenceSnapshot(agencyReview(false), 3).snapshot;
  const expected = editorialExpectations(reviewFromRenderSnapshot(snapshot));
  const plain = editorialExpectations(reviewFromRenderSnapshot(without));
  assert.equal(expected.page_count, plain.page_count); assert.equal(expected.logo_draw_count, plain.logo_draw_count + 1);
  const result = await renderPresentationPdf(snapshot, images);
  assert.equal(result.proof.logo_draw_count, expected.logo_draw_count); assert.equal(result.proof.page_count, expected.page_count);
  const proof = await validatePresentationPdf(snapshot, images, result.bytes);
  assert.equal(proof.image_draws_checked, expected.image_draws); assert.equal(proof.text_regions_checked, expected.text_regions);
  if (process.env.EPS_TEMPLATE_EVIDENCE_DIR) { mkdirSync(process.env.EPS_TEMPLATE_EVIDENCE_DIR, { recursive: true }); writeFileSync(`${process.env.EPS_TEMPLATE_EVIDENCE_DIR}/deck-1.4.2-agency.pdf`, result.bytes); }
});

test('1.4.2 fit measures a review with an agency logo without overflow', { timeout: 300000 }, async () => {
  const fit = await measureReviewFit(agencyReview(true));
  assert.deepEqual(fit.overflows, []);
});
