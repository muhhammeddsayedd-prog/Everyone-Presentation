import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import registry from '../../packages/templates/versions/1.4.4/registry.json';
import { parseRenderSnapshot, reviewFromRenderSnapshot } from '../../packages/domain/src/presentation.ts';
import { renderPresentationPdf, validatePresentationPdf } from '../../apps/worker/src/presentation-pdf.ts';
import { loadReviewTemplateAssets, measureReviewFit } from '../../apps/worker/src/review-fit.ts';
import { editorialDeck, editorialExpectations, editorialPdfLinksFollowSlides, editorialPersonSlides, isEditorialTemplate } from '../../apps/worker/src/editorial-template.ts';
import { gridTemplate, referenceReview, refId, type RefPerson } from '../fixtures/reference-review.ts';
import { referenceSnapshot } from '../fixtures/reference-snapshot.ts';

/** Template 1.4.4 (one grid page per slot) through the worker's actual Chromium PDF path, synthetic data only:
 * a slot with eight people (two rows), a slot with fourteen (three rows), an empty slot (Pending) and both logos. */
const person = (position: RefPerson['position'], n: number): RefPerson => ({ position, name: `Person ${n}`, age: String(20 + n), height: `${160 + n} cm`, frame: true });
const gridReview = () => {
  const review = referenceReview([
    { name: 'Mother', slots: [[person('main', 1), ...Array.from({ length: 6 }, (_, n) => person('option', n + 2)), person('backup', 8)]], note: 'Availability pending for 7–9 December' },
    { name: 'Kids', slots: [Array.from({ length: 14 }, (_, n) => person(n === 0 ? 'main' : 'option', n + 20)), []] },
  ], { template: gridTemplate, logo: true, projectName: 'Grid Launch' });
  review.cover = { ...review.cover, logo_asset_id: refId(20900), agency_logo_asset_id: refId(20901) };
  for (const slide of review.presentation?.slides ?? []) if (slide.portrait && !slide.portrait.framing) slide.portrait = { ...slide.portrait, framing: 'manual', zoom: 1000 };
  return review;
};

test('1.4.4 is an editorial template with its own pinned registry (with framing.ts) and the nine fonts; no PDF video links', async () => {
  assert.equal(isEditorialTemplate({ key: 'everyone-casting', version: '1.4.4' }), true);
  assert.equal(editorialPdfLinksFollowSlides({ version: '1.4.4' }), false);
  assert.ok(registry.renderer_files.some(file => file.path === 'packages/templates/versions/1.4.4/framing.ts'));
  const pinned = await loadReviewTemplateAssets({ key: registry.key, version: registry.version, content_sha256: registry.content_sha256, font_key: registry.font_key });
  assert.equal(Object.keys(pinned.font_hashes).length, 9);
});

test('1.4.4 composes one page per slot and counts every person once', () => {
  const deck = editorialDeck(gridReview());
  assert.deepEqual(deck.pages.map(page => page.layout), ['cover_floward', 'cast_slot_grid', 'cast_slot_grid', 'cast_pending', 'closing_thank_you']);
  assert.equal(editorialPersonSlides(deck), 22);
});

test('1.4.4 PDF with two- and three-row slides renders and validates end to end', { timeout: 300000 }, async () => {
  const { snapshot, images } = referenceSnapshot(gridReview(), 1);
  assert.doesNotThrow(() => parseRenderSnapshot(snapshot));
  const review = reviewFromRenderSnapshot(snapshot);
  const expected = editorialExpectations(review);
  const result = await renderPresentationPdf(snapshot, images);
  assert.equal(result.proof.page_count, expected.page_count); assert.equal(result.proof.logo_draw_count, expected.logo_draw_count);
  const proof = await validatePresentationPdf(snapshot, images, result.bytes);
  assert.equal(proof.image_draws_checked, expected.image_draws); assert.equal(proof.text_regions_checked, expected.text_regions);
  if (process.env.EPS_TEMPLATE_EVIDENCE_DIR) { mkdirSync(process.env.EPS_TEMPLATE_EVIDENCE_DIR, { recursive: true }); writeFileSync(`${process.env.EPS_TEMPLATE_EVIDENCE_DIR}/deck-1.4.4-grid.pdf`, result.bytes); }
});

test('1.4.4 fit measures a grid review without overflow', { timeout: 300000 }, async () => {
  const fit = await measureReviewFit(gridReview());
  assert.deepEqual(fit.overflows, []);
});

test('the 1.4.4 snapshot really is 1.4.4 (not a fallback identity)', () => {
  const { snapshot } = referenceSnapshot(gridReview(), 1);
  assert.equal(snapshot.template.version, '1.4.4'); assert.equal(snapshot.template.content_sha256, registry.content_sha256);
});
