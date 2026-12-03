import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { WorkspaceReview } from '../../packages/domain/src/review-types.ts';
import { editorialExpectations } from '../../apps/worker/src/editorial-template.ts';
import { AGES, HEIGHTS, NAMES } from '../fixtures/captioned-generator.ts';
import { gridTemplate, referenceReview, type RefPerson, type RefRole, type RefScene } from '../fixtures/reference-review.ts';

/** Opt-in: EPS_EDITORIAL_SQL_CONTAINER names the disposable replica container where m37 is applied
 * (development/cycle11/replica-reset.sh + m37). Never a shared, staging or cloud database. */
const container = process.env.EPS_EDITORIAL_SQL_CONTAINER;
const MIGRATION = 'supabase/migrations/20261203190000_m37_template_1_4_4.sql';

function random(seed: number) { let state = seed >>> 0; return () => { state = (state * 1664525 + 1013904223) >>> 0; return state / 2 ** 32; }; }
const NOTES = [undefined, null, '', '   ', 'We’ll choose Only One.', ' Missing. ', 'Pending.'];
/** Random 1.4.4 decks: 1-6 roles of 0-3 slots holding 0-40 people (so slots overflow past 18 and 36), any position,
 * pictures (frame, photo, none, deliberately empty), notes, scenes, names and ages, logos and the agency logo. */
function generatedGrid(seed: number): WorkspaceReview {
  const next = random(seed); const pick = <T>(items: readonly T[]) => items[Math.floor(next() * items.length)];
  const size = () => { const roll = next(); return roll < 0.2 ? 0 : roll < 0.7 ? 1 + Math.floor(next() * 6) : roll < 0.9 ? 7 + Math.floor(next() * 12) : 19 + Math.floor(next() * 22); };
  const roles: RefRole[] = Array.from({ length: 1 + Math.floor(next() * 6) }, (_, r) => ({
    name: `Role ${r}`, note: pick(NOTES) as string | null,
    slotNotes: Array.from({ length: 3 }, () => pick(NOTES) as string | null),
    slots: Array.from({ length: Math.floor(next() * 4) }, () => Array.from({ length: size() }, (): RefPerson => {
      const picture = next(); const name = pick(NAMES); const age = pick(AGES); const height = pick(HEIGHTS);
      return { position: pick(['main', 'backup', 'option', 'option'] as const), frame: picture > 0.15, portrait: picture > 0.7 ? 'photo' : picture > 0.55 ? 'frame' : null,
        ...next() < 0.1 ? { state: 'intentionally_empty' as const } : {}, ...name === 'Synthetic Person' ? {} : { name }, ...age === undefined ? {} : { age }, ...height === undefined ? {} : { height } };
    })),
  }));
  const scenes: RefScene[] = next() < 0.25 ? [] : Array.from({ length: 1 + Math.floor(next() * 4) }, (_, s) => ({
    title: `Scene ${s}`, sequence: pick([null, null, 'Birthday', 'Workshop', '  ']), setting: pick([null, 'Kitchen', 'Garden']),
    occurrences: [...new Set(Array.from({ length: Math.floor(next() * 4) }, () => Math.floor(next() * (roles.length + 1))))].map(role => ({
      role, placement: pick(['auto', 'auto', 'repeat', 'hidden'] as const), note: pick(NOTES) as string | null, setting: pick([null, 'Front Door']) })),
  }));
  const review = referenceReview(roles, { scenes, coverNote: pick(NOTES) as string | null, logo: next() < 0.5, template: gridTemplate, output: pick(['shortlist', 'selection'] as const) });
  if (next() < 0.5) review.cover = { ...review.cover, agency_logo_asset_id: '99999999-0000-4000-8000-000000000009' };
  if (next() < 0.3) review.output_type = 'final';
  return review;
}
/** The frozen snapshot fields the mirror reads (slides with cover and the caption facts, cover, presentation). */
function snapshotOf(review: WorkspaceReview) {
  return { template: { key: 'everyone-casting', version: '1.4.4' }, cover: review.cover, presentation: review.presentation,
    slides: [{ kind: 'cover' }, ...review.slides.map(item => ({ kind: item.kind, role_id: item.role_id, slot_id: item.slot_id, position: item.position, frames: item.frames, video_asset_id: item.video_asset_id, fields: item.kind === 'candidate' ? item.fields : null }))] };
}
function psql(sql: string) {
  return execFileSync('docker', ['exec', '-i', container!, 'psql', '-U', 'postgres', '-h', 'localhost', '-d', 'postgres', '-At', '-v', 'ON_ERROR_STOP=1', '-f', '-'], { encoding: 'utf8', input: sql, maxBuffer: 1 << 26 });
}
const literal = (value: unknown) => `'${JSON.stringify(value).replaceAll("'", "''")}'::jsonb`;

test('SQL eps.editorial_deck_counts_1_4_4 agrees with the 1.4.4 composer on every proof count', { skip: !container && 'EPS_EDITORIAL_SQL_CONTAINER not set' }, () => {
  const reviews: [string, WorkspaceReview][] = [];
  for (let seed = 1; seed <= 400; seed++) reviews.push([`seed ${seed}`, generatedGrid(seed)]);
  // Exact grid boundaries on one slot: 1, 6, 7, 12, 13, 18, 19, 36 and 37 people.
  for (const count of [1, 6, 7, 12, 13, 18, 19, 36, 37]) reviews.push([`one slot of ${count}`, referenceReview([{ name: 'Mother', slots: [Array.from({ length: count }, (_, n): RefPerson => ({ position: n === 0 ? 'main' : n % 5 === 0 ? 'backup' : 'option', age: String(20 + n) }))] }], { template: gridTemplate })]);
  const rows = psql(`select eps.editorial_deck_counts_1_4_4(s) from jsonb_array_elements(${literal(reviews.map(([, review]) => snapshotOf(review)))}) with ordinality x(s,o) order by o;`).trim().split('\n').map(line => JSON.parse(line));
  assert.equal(rows.length, reviews.length);
  let overflow = 0;
  reviews.forEach(([name, review], n) => {
    const ts = editorialExpectations({ ...review, template: { version: '1.4.4' } }); const sql = rows[n];
    assert.deepEqual({ pages: sql.pages, frames: sql.frame_draws, logos: sql.logo_draws, regions: sql.text_regions, images: sql.frame_draws + sql.logo_draws + sql.placeholder_draws, fields: sql.candidate_fields, links: sql.video_links },
      { pages: ts.page_count, frames: ts.frame_draw_count, logos: ts.logo_draw_count, regions: ts.text_regions, images: ts.image_draws, fields: ts.candidate_field_count, links: ts.video_link_count }, name);
    if (review.slides.some(slide => review.slides.filter(other => other.slot_id === slide.slot_id && other.kind === 'candidate').length > 18)) overflow++;
  });
  assert.ok(overflow > 20, `decks with a slot past 18 people: ${overflow}`);
});

test('m37 registers exactly the pinned 1.4.4 registry identity and the 1.4.3 fonts, and never changes the Settings default', () => {
  const registry = JSON.parse(readFileSync('packages/templates/versions/1.4.4/registry.json', 'utf8')) as { content_sha256: string; font_key: string; fonts: { path: string; sha256: string }[] };
  const framed = JSON.parse(readFileSync('packages/templates/versions/1.4.3/registry.json', 'utf8')) as { content_sha256: string; font_key: string; fonts: { path: string; sha256: string }[] };
  const sql = readFileSync(MIGRATION, 'utf8');
  assert.match(sql, new RegExp(`select key,'1\\.4\\.4','${registry.content_sha256}',font_key,font_hashes,true`, 'u'));
  assert.match(sql, new RegExp(`version='1\\.4\\.3'and registered\\s+and content_sha256='${framed.content_sha256}'`, 'u'));
  assert.equal(registry.font_key, framed.font_key);
  assert.deepEqual(registry.fonts.map(font => [font.path, font.sha256]), framed.fonts.map(font => [font.path, font.sha256]));
  assert.doesNotMatch(sql, /update eps\.app_settings/u); assert.match(sql, /M37_ALREADY_APPLIED/u); assert.match(sql, /M37_REQUIRES_M39/u);
});
