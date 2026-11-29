import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import registry from '../../packages/templates/versions/1.4.3/registry.json';
import { parseRenderSnapshot, reviewFromRenderSnapshot } from '../../packages/domain/src/presentation.ts';
import { renderPresentationPdf, validatePresentationPdf } from '../../apps/worker/src/presentation-pdf.ts';
import { loadReviewTemplateAssets, measureReviewFit } from '../../apps/worker/src/review-fit.ts';
import { editorialDeck, editorialExpectations, editorialPdfLinksFollowSlides, isEditorialTemplate } from '../../apps/worker/src/editorial-template.ts';
import { framedTemplate, refId } from '../fixtures/reference-review.ts';
import { referenceSnapshot } from '../fixtures/reference-snapshot.ts';
import { captionedShowcase } from '../fixtures/captioned-review.ts';

/** Template 1.4.3 (1.4.2 + every portrait framed to the same face size and eye line) through the worker's actual Chromium PDF path, synthetic data only. */
const framedReview = () => {
  const review = captionedShowcase({ template: framedTemplate });
  review.cover = { ...review.cover, logo_asset_id: refId(20900), agency_logo_asset_id: refId(20901) };
  const slides = review.presentation!.slides;
  // Person 1 (frame portrait, house framing from the detected face); the archive photo keeps a person-specific crop.
  const first = review.slides[0].frames[0];
  slides[0] = { ...slides[0], picture_state: 'pinned', portrait: { asset_id: first.asset_id, source: 'frame', width: first.width, height: first.height, sha256: first.sha256, focal: [500, 400],
    framing: 'auto', subject: { face: [380, 250, 240, 140], eyes: [[440, 320], [560, 320]] } } };
  for (const slide of slides) if (slide.portrait && !slide.portrait.framing) slide.portrait = { ...slide.portrait, framing: 'manual', zoom: 1500 };
  return review;
};

test('1.4.3 is an editorial template with its own pinned registry, renderer files (with framing.ts) and the nine fonts; no PDF video links', async () => {
  assert.equal(isEditorialTemplate({ key: 'everyone-casting', version: '1.4.3' }), true);
  assert.equal(editorialPdfLinksFollowSlides({ version: '1.4.3' }), false);
  assert.ok(registry.renderer_files.some(file => file.path === 'packages/templates/versions/1.4.3/framing.ts'));
  const pinned = await loadReviewTemplateAssets({ key: registry.key, version: registry.version, content_sha256: registry.content_sha256, font_key: registry.font_key });
  assert.equal(Object.keys(pinned.font_hashes).length, 9);
});

test('1.4.3 PDF with framed portraits and both logos renders and validates end to end', { timeout: 300000 }, async () => {
  const { snapshot, images } = referenceSnapshot(framedReview(), 3);
  assert.doesNotThrow(() => parseRenderSnapshot(snapshot));
  const review = reviewFromRenderSnapshot(snapshot);
  const zoomed = editorialDeck(review).pages.flatMap(page => page.elements).filter(element => element.kind === 'image' && (element as { zoom?: number }).zoom !== undefined);
  assert.equal(zoomed.length, 2);
  const expected = editorialExpectations(review);
  const result = await renderPresentationPdf(snapshot, images);
  assert.equal(result.proof.page_count, expected.page_count); assert.equal(result.proof.logo_draw_count, expected.logo_draw_count);
  const proof = await validatePresentationPdf(snapshot, images, result.bytes);
  assert.equal(proof.image_draws_checked, expected.image_draws); assert.equal(proof.text_regions_checked, expected.text_regions);
  if (process.env.EPS_TEMPLATE_EVIDENCE_DIR) { mkdirSync(process.env.EPS_TEMPLATE_EVIDENCE_DIR, { recursive: true }); writeFileSync(`${process.env.EPS_TEMPLATE_EVIDENCE_DIR}/deck-1.4.3-framed.pdf`, result.bytes); }
});

test('1.4.3 fit measures a framed review without overflow', { timeout: 300000 }, async () => {
  const fit = await measureReviewFit(framedReview());
  assert.deepEqual(fit.overflows, []);
});
