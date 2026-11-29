import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { composeCastingDeck as compose142, deckCounts as counts142 } from '../../packages/templates/versions/1.4.2/compose-casting.ts';
import { composeCastingDeck as compose143, deckCounts as counts143 } from '../../packages/templates/versions/1.4.3/compose-casting.ts';
import { renderPageMarkup as html142, EDITORIAL_CSS as css142 } from '../../packages/templates/versions/1.4.2/html.ts';
import { renderPageMarkup as html143, EDITORIAL_CSS as css143 } from '../../packages/templates/versions/1.4.3/html.ts';
import { TYPE as type142, ANATOMY as anatomy142, COLORS as colors142 } from '../../packages/templates/versions/1.4.2/tokens.ts';
import { TYPE as type143, ANATOMY as anatomy143, COLORS as colors143 } from '../../packages/templates/versions/1.4.3/tokens.ts';
import type { DeckElement } from '../../packages/templates/versions/1.4.3/deck.ts';
import type { WorkspaceReview } from '../../packages/domain/src/review-types.ts';
import { captionedShowcase } from '../fixtures/captioned-review.ts';
import { agencyTemplate, framedTemplate } from '../fixtures/reference-review.ts';

// Owner decision 2026-11-29: 1.4.3 is the only layout, so it must keep every 1.4.2 feature (client and agency logos,
// logo on every slide or the cover only, scenes, notes, Main/Backup and group pages, captions, Pending pages, archive
// photos). 1.4.3 may differ only in how a portrait is cropped. Synthetic data only.
const CLIENT = '70000000-0000-4000-8000-000000000002'; const AGENCY = '70000000-0000-4000-8000-000000000001';
type Variant = { name: string; review: () => WorkspaceReview; options?: Parameters<typeof compose142>[1] };
const showcase = (patch: (review: WorkspaceReview) => void = () => {}) => () => { const review = captionedShowcase({ template: agencyTemplate }); patch(review); return review; };
const variants: Variant[] = [
  { name: 'plain showcase (scenes, notes, Main/Backup, options, captions, Pending)', review: showcase() },
  { name: 'client + agency logos on the cover', review: showcase(review => { review.cover = { ...review.cover, logo_asset_id: CLIENT, agency_logo_asset_id: AGENCY }; }),
    options: { logoNatural: [600, 200], agencyNatural: [300, 300] } },
  { name: 'client logo on every slide + agency logo', review: showcase(review => { review.cover = { ...review.cover, logo_asset_id: CLIENT, logo_placement: 'every_slide', agency_logo_asset_id: AGENCY }; }),
    options: { logoNatural: [600, 200], agencyNatural: [300, 300] } },
  { name: 'cover note and version number', review: showcase(review => { review.presentation = { ...review.presentation!, cover_note: 'Pending Availability.' }; }), options: { versionNumber: 4 } },
];
/** The same review as 1.4.3 sees it: identical data, its own template identity, and each portrait's framing. */
function as143(review: WorkspaceReview, framing: 'pending' | 'auto' = 'pending'): WorkspaceReview {
  const copy = structuredClone(review); copy.template = framedTemplate;
  for (const slide of copy.presentation?.slides ?? []) if (slide.portrait) slide.portrait = { ...slide.portrait,
    ...(framing === 'auto' ? { framing: 'auto' as const, subject: { face: [450, 150, 100, 120], eyes: [[475, 195], [525, 195]] } } : { framing: 'pending' as const }) };
  return copy;
}
const withoutCrop = (element: DeckElement) => element.kind === 'image' && element.role === 'frame' ? { ...element, focal: undefined, zoom: undefined } : element;

test('1.4.3 tokens, anatomy, colours and CSS are exactly 1.4.2\'s', () => {
  assert.deepEqual(type143, type142); assert.deepEqual(anatomy143, anatomy142); assert.deepEqual(colors143, colors142); assert.equal(css143, css142);
});

for (const variant of variants) {
  test(`1.4.3 keeps every 1.4.2 page and element: ${variant.name}`, () => {
    const review = variant.review(); const old = compose142(review, variant.options); const framed = compose143(as143(review), variant.options);
    // Same pages, layouts, text, logos (client and agency), notes, captions, links and draw counts.
    assert.deepEqual(framed.pages.map(page => page.elements), old.pages.map(page => page.elements));
    assert.deepEqual(framed.pages.map(page => [page.layout, page.sources]), old.pages.map(page => [page.layout, page.sources]));
    assert.deepEqual(counts143(framed), counts142(old));
    const assets = { imageSources: Object.fromEntries([CLIENT, AGENCY, ...review.slides.flatMap(slide => slide.frames.map(frame => frame.asset_id)),
      ...(review.presentation?.slides ?? []).flatMap(slide => slide.portrait ? [slide.portrait.asset_id] : [])].map(id => [id, 'data:image/png;base64,AAAA'])) };
    for (let index = 0; index < old.pages.length; index++) assert.equal(html143(framed, index, assets), html142(old, index, assets), `page ${index + 1}`);
    // With detected faces only the portrait crops change; every other element and every page is the same.
    const auto = compose143(as143(review, 'auto'), variant.options);
    assert.deepEqual(auto.pages.map(page => page.elements.map(withoutCrop)), old.pages.map(page => page.elements.map(withoutCrop)));
    assert.deepEqual(counts143(auto), counts142(old));
    assert.ok(auto.pages.some(page => page.elements.some(element => element.kind === 'image' && element.role === 'frame' && element.zoom !== undefined)), 'faces change the crop');
  });
}

test('every app file that handles template 1.4.2 also handles 1.4.3', () => {
  const root = path.resolve(import.meta.dirname, '../..'); const missing: string[] = [];
  const walk = (dir: string) => { for (const name of readdirSync(dir)) {
    const full = path.join(dir, name); if (['node_modules', 'versions', '.next', '.next-e2e'].includes(name)) continue;
    if (statSync(full).isDirectory()) walk(full);
    else if (/\.(?:ts|tsx|mjs)$/u.test(name)) { const text = readFileSync(full, 'utf8'); if (text.includes("'1.4.2'") && !text.includes("'1.4.3'")) missing.push(path.relative(root, full)); }
  } };
  for (const dir of ['apps/web/components', 'apps/web/lib', 'apps/worker/src', 'packages/domain/src', 'packages/central/src', 'packages/templates/src']) walk(path.join(root, dir));
  assert.deepEqual(missing, []);
});
