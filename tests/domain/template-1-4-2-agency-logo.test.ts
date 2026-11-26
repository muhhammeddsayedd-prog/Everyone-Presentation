import assert from 'node:assert/strict';
import test from 'node:test';
import { composeCastingDeck, deckCounts } from '../../packages/templates/versions/1.4.2/compose-casting.ts';
import { composeCastingDeck as composeCaptioned, deckCounts as countsCaptioned } from '../../packages/templates/versions/1.4.1/compose-casting.ts';
import { ANATOMY } from '../../packages/templates/versions/1.4.2/tokens.ts';
import { renderPageMarkup } from '../../packages/templates/versions/1.4.2/html.ts';
import type { ImageElement } from '../../packages/templates/versions/1.4.2/deck.ts';
import { manifestFromSnapshot, parsePresentationManifest, parseRenderSnapshot } from '../../packages/domain/src/presentation.ts';
import { captionedShowcase } from '../fixtures/captioned-review.ts';
import { presentationFixture, presentationId } from '../fixtures/presentation.ts';

// Template 1.4.2 = 1.4.1 plus an optional agency logo, lower left on the cover (owner request 2026-11-26). Synthetic data only.
const AGENCY = '70000000-0000-4000-8000-000000000001';
const CLIENT = '70000000-0000-4000-8000-000000000002';
const logos = (deck: ReturnType<typeof composeCastingDeck>) => deck.pages[0].elements.filter((element): element is ImageElement => element.kind === 'image' && element.role === 'logo');

test('1.4.2 without an agency logo composes exactly the 1.4.1 deck', () => {
  const review = captionedShowcase();
  assert.deepEqual(composeCastingDeck(review), composeCaptioned(review));
  assert.deepEqual(deckCounts(composeCastingDeck(review)), countsCaptioned(composeCaptioned(review)));
});

test('the agency logo sits lower left on the cover, mirroring the client logo, and adds one logo draw', () => {
  const review = captionedShowcase(); review.cover = { ...review.cover, logo_asset_id: CLIENT, agency_logo_asset_id: AGENCY };
  const deck = composeCastingDeck(review, { logoNatural: [600, 200], agencyNatural: [300, 300] });
  const [agency, client] = logos(deck);
  assert.equal(agency.alt, 'Agency logo'); assert.equal(agency.align, 'left'); assert.deepEqual(agency.source, { type: 'asset', asset_id: AGENCY });
  assert.equal(client.alt, 'Client logo'); assert.equal(client.align, 'right');
  assert.deepEqual(agency.box, [...ANATOMY.coverFloward.agency]);
  // Same bottom band and size as the client logo; left edge aligned with the cover title.
  assert.equal(agency.box[1], client.box[1]); assert.equal(agency.box[3], client.box[3]); assert.equal(agency.box[2], client.box[2]);
  assert.equal(agency.box[0], ANATOMY.coverFloward.title.x);
  assert.deepEqual(agency.natural, [300, 300]); assert.deepEqual(client.natural, [600, 200]);
  const plain = { ...review, cover: { ...review.cover, agency_logo_asset_id: undefined } };
  assert.equal(deckCounts(deck).logo_draws, deckCounts(composeCastingDeck(plain)).logo_draws + 1);
  assert.equal(deckCounts(deck).pages, deckCounts(composeCastingDeck(plain)).pages);
  // Only the cover changes.
  assert.deepEqual(deck.pages.slice(1), composeCastingDeck(plain).pages.slice(1));
  const html = renderPageMarkup(deck, 0, { imageSources: { [AGENCY]: 'data:image/png;base64,AAAA', [CLIENT]: 'data:image/png;base64,AAAA' } });
  assert.match(html, /alt="Agency logo"/u); assert.match(html, /alt="Client logo"/u);
});

test('an agency logo works without a client logo (the client name stays lower right)', () => {
  const review = captionedShowcase(); review.cover = { ...review.cover, logo_asset_id: null, client_name: 'Synthetic Client', agency_logo_asset_id: AGENCY };
  const deck = composeCastingDeck(review);
  assert.deepEqual(logos(deck).map(item => item.alt), ['Agency logo']);
  assert.ok(deck.pages[0].elements.some(element => element.kind === 'text' && element.text === 'Synthetic Client'));
});

test('frozen snapshot and manifest carry the agency logo only when one was captured, pinned as a brand logo', () => {
  const plain = presentationFixture({ logo: true });
  assert.ok(!Object.hasOwn(manifestFromSnapshot(parseRenderSnapshot(plain)), 'agency_logo_asset_id'));
  const agency = presentationId(31);
  const snapshot = structuredClone(plain);
  snapshot.cover = { ...snapshot.cover, agency_logo_asset_id: agency };
  snapshot.asset_inventory = [...snapshot.asset_inventory, { asset_id: agency, sha256: 'd'.repeat(64), asset_kind: 'client_logo' as const, mime_type: 'image/png', byte_size: 100,
    bucket: 'eps-source', object_key: `assets/${agency}/original.png`, width: 300, height: 300, duration_ms: null, source_asset_id: null, timestamp_ms: null }]
    .sort((a, b) => a.asset_id.localeCompare(b.asset_id));
  const parsed = parseRenderSnapshot(snapshot);
  const manifest = manifestFromSnapshot(parsed);
  assert.equal(manifest.agency_logo_asset_id, agency);
  assert.equal(parsePresentationManifest(structuredClone(manifest)).agency_logo_asset_id, agency);
  // Pinned but unreferenced, or referenced but not pinned as a brand logo: refused.
  assert.throws(() => parseRenderSnapshot({ ...structuredClone(snapshot), cover: plain.cover }));
  const wrongKind = structuredClone(snapshot); wrongKind.asset_inventory = wrongKind.asset_inventory.map(asset => asset.asset_id === agency ? { ...asset, asset_kind: 'candidate_frame' as const } : asset);
  assert.throws(() => parseRenderSnapshot(wrongKind));
  assert.throws(() => parseRenderSnapshot({ ...structuredClone(snapshot), cover: { ...snapshot.cover, agency_logo_asset_id: null } }));
  assert.throws(() => parsePresentationManifest({ ...structuredClone(manifest), agency_logo_asset_id: undefined }));
});
