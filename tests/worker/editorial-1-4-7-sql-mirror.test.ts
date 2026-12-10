import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import type { WorkspaceReview } from '../../packages/domain/src/review-types.ts';
import { editorialExpectations } from '../../apps/worker/src/editorial-template.ts';
import { AGES, HEIGHTS, NAMES } from '../fixtures/captioned-generator.ts';
import { finalLabelsTemplate, referenceReview, type RefCopy, type RefPerson, type RefRole, type RefScene } from '../fixtures/reference-review.ts';

/** Opt-in: EPS_EDITORIAL_SQL_CONTAINER names the disposable replica container where m71 is applied
 * (development/access-control/replica-reset.sh applies every migration). Never a shared, staging or cloud database. */
const container = process.env.EPS_EDITORIAL_SQL_CONTAINER;
const MIGRATION = 'supabase/migrations/20261210110000_m71_template_1_4_7.sql';

function random(seed: number) { let state = seed >>> 0; return () => { state = (state * 1664525 + 1013904223) >>> 0; return state / 2 ** 32; }; }
const NOTES = [undefined, null, '', '   ', 'We’ll choose Only One.', ' Missing. ', 'Pending.'];
const TITLES = [undefined, null, 'Leads', '  Family  ', 'عائلة'];
const SUBTITLES = [undefined, null, '', '   ', 'Mother and daughter', 'Second unit | Day 2'];
/** Random 1.4.7 decks (the 1.4.6 generator, every lane): the 1.4.4 generator (roles, slots up to 40 people, positions, pictures, notes, scenes with
 * sequences and auto/repeat/hidden placements, logos) plus 0-4 copies over random slots (each slot in at most one
 * copy; some slots the review does not print), with or without a title and subtitle. */
function generatedCopies(seed: number): WorkspaceReview {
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
  // Every slot of the review (a role without slots has one pending slot 0) plus slots it does not print.
  const slots: [number, number][] = roles.flatMap((role, r) => Array.from({ length: Math.max(1, role.slots.length) }, (_, s): [number, number] => [r, s]));
  slots.push([7, 0], [8, 1]);
  const free = [...slots].sort(() => next() - 0.5);
  const copies: RefCopy[] = Array.from({ length: Math.floor(next() * 5) }, () => ({ slots: free.splice(0, 1 + Math.floor(next() * 3)), title: pick(TITLES) as string | null, subtitle: pick(SUBTITLES) as string | null }))
    .filter(copy => copy.slots.length);
  // The lane drives the labels in 1.4.7: the review and its frozen cover always carry the same lane, as saved versions do.
  const review = referenceReview(roles, { scenes, copies, coverNote: pick(NOTES) as string | null, logo: next() < 0.5, template: finalLabelsTemplate, output: pick(['shortlist', 'selection', 'final'] as const) });
  if (next() < 0.5) review.cover = { ...review.cover, agency_logo_asset_id: '99999999-0000-4000-8000-000000000009' };
  return review;
}
/** The frozen snapshot fields the mirror reads (slides with cover and the caption facts, cover, presentation). */
function snapshotOf(review: WorkspaceReview) {
  return { template: { key: 'everyone-casting', version: '1.4.7' }, cover: review.cover, presentation: review.presentation,
    slides: [{ kind: 'cover' }, ...review.slides.map(item => ({ kind: item.kind, role_id: item.role_id, slot_id: item.slot_id, position: item.position, frames: item.frames, video_asset_id: item.video_asset_id, fields: item.kind === 'candidate' ? item.fields : null }))] };
}
function psql(sql: string) {
  return execFileSync('docker', ['exec', '-i', container!, 'psql', '-U', 'postgres', '-h', 'localhost', '-d', 'postgres', '-At', '-v', 'ON_ERROR_STOP=1', '-f', '-'], { encoding: 'utf8', input: sql, maxBuffer: 1 << 26 });
}
const literal = (value: unknown) => `'${JSON.stringify(value).replaceAll("'", "''")}'::jsonb`;

test('SQL eps.editorial_deck_counts_1_4_7 agrees with the 1.4.7 composer on every proof count, in every lane', { skip: !container && 'EPS_EDITORIAL_SQL_CONTAINER not set' }, () => {
  const reviews: [string, WorkspaceReview][] = [];
  for (let seed = 1; seed <= 500; seed++) reviews.push([`seed ${seed}`, generatedCopies(seed)]);
  // Hand cases: a dropped scene divider, a kept one, a repeated role in a copy, a copy of unprinted slots, continuation pages.
  const one = (name: string, size = 1): RefRole => ({ name, slots: [Array.from({ length: size }, (_, n): RefPerson => ({ position: n ? 'option' : 'main', age: String(20 + n) }))] });
  const four = [one('A'), one('B', 20), one('C'), one('D')];
  const scenes: RefScene[] = [{ title: 'K', occurrences: [{ role: 0 }] }, { title: 'G', occurrences: [{ role: 1 }, { role: 0, placement: 'repeat' }] }, { title: 'S', occurrences: [{ role: 2 }, { role: 3 }] }];
  for (const [name, copies] of [['dropped', [{ slots: [[0, 0], [1, 0]] }]], ['kept', [{ slots: [[0, 0], [2, 0]] }]], ['unprinted', [{ slots: [[9, 0]], subtitle: 'x' }]], ['all', [{ slots: [[3, 0]], subtitle: 'Sub' }, { slots: [[0, 0], [1, 0], [2, 0]] }]]] as [string, RefCopy[]][])
    for (const output of ['shortlist', 'selection', 'final'] as const) reviews.push([`${name} ${output}`, referenceReview(four, { scenes, copies, template: finalLabelsTemplate, output })]);
  // 1.4.6 page split (twelve people a page), in each lane: labels only in Final. Slots of 1-37 people, one per deck.
  for (const size of [1, 4, 5, 8, 9, 12, 13, 18, 19, 24, 25, 36, 37]) for (const output of ['shortlist', 'selection', 'final'] as const)
    reviews.push([`size ${size} ${output}`, referenceReview([one('Split', size)], { template: finalLabelsTemplate, output })]);
  const rows = psql(`select eps.editorial_deck_counts_1_4_7(s) from jsonb_array_elements(${literal(reviews.map(([, review]) => snapshotOf(review)))}) with ordinality x(s,o) order by o;`).trim().split('\n').map(line => JSON.parse(line));
  assert.equal(rows.length, reviews.length);
  let withCopies = 0; let dropped = 0; const lanes = { shortlist: 0, selection: 0, final: 0 }; let fewer = 0;
  reviews.forEach(([name, review], n) => {
    const ts = editorialExpectations({ ...review, template: { version: '1.4.7' } }); const sql = rows[n];
    lanes[review.output_type as keyof typeof lanes] += 1;
    // Outside Final the same deck in 1.4.6 has more text regions (its labels); in Final the counts are the 1.4.6 counts.
    const before = editorialExpectations({ ...review, template: { version: '1.4.6' } });
    if (review.output_type === 'final') assert.equal(ts.text_regions, before.text_regions, `${name}: Final keeps the 1.4.6 regions`);
    else if (ts.text_regions < before.text_regions) fewer++;
    assert.deepEqual({ pages: sql.pages, frames: sql.frame_draws, logos: sql.logo_draws, regions: sql.text_regions, images: sql.frame_draws + sql.logo_draws + sql.placeholder_draws, fields: sql.candidate_fields, links: sql.video_links },
      { pages: ts.page_count, frames: ts.frame_draw_count, logos: ts.logo_draw_count, regions: ts.text_regions, images: ts.image_draws, fields: ts.candidate_field_count, links: ts.video_link_count }, name);
    const pages = ts.deck.pages as { layout: string }[];
    if (pages.some(page => page.layout === 'copy_divider')) withCopies++;
    const grid = editorialExpectations({ ...review, template: { version: '1.4.4' } }).deck.pages as { layout: string }[];
    if (grid.filter(page => page.layout === 'section_divider').length > pages.filter(page => page.layout === 'section_divider').length) dropped++;
  });
  assert.ok(withCopies > 150, `decks with a Copy title page: ${withCopies}`);
  assert.ok(lanes.shortlist > 100 && lanes.selection > 100 && lanes.final > 100, `lanes ${JSON.stringify(lanes)}`);
  assert.ok(fewer > 150, `unlabelled decks with fewer regions than 1.4.6: ${fewer}`);
  assert.ok(dropped > 5, `decks with a dropped scene divider: ${dropped}`);
});

test('m71 registers exactly the pinned 1.4.7 registry identity and the 1.4.6 fonts, and never changes the Settings default', () => {
  const registry = JSON.parse(readFileSync('packages/templates/versions/1.4.7/registry.json', 'utf8')) as { content_sha256: string; font_key: string; fonts: { path: string; sha256: string }[] };
  const copies = JSON.parse(readFileSync('packages/templates/versions/1.4.6/registry.json', 'utf8')) as { content_sha256: string; font_key: string; fonts: { path: string; sha256: string }[] };
  const sql = readFileSync(MIGRATION, 'utf8');
  assert.ok(sql.includes(`select key,'1.4.7','${registry.content_sha256}',font_key,font_hashes,true`));
  assert.ok(sql.includes(`a.content_sha256='${registry.content_sha256}'`));
  assert.ok(sql.split(copies.content_sha256).length - 1 >= 2, 'm71 checks the 1.4.6 identity before and after');
  assert.doesNotMatch(sql, /@@[A-Z_]+@@/u);
  assert.equal(registry.font_key, copies.font_key);
  assert.deepEqual(registry.fonts.map(font => [font.path, font.sha256]), copies.fonts.map(font => [font.path, font.sha256]));
  assert.doesNotMatch(sql, /update eps\.app_settings/u); assert.match(sql, /M71_ALREADY_APPLIED/u); assert.match(sql, /M71_REQUIRES_M69/u);
  // The lane rule reads the frozen cover lane, and the patch step reads live bodies at apply time (m70 included).
  assert.match(sql, /p_snapshot#>>''\{cover,output_type\}''/u); assert.match(sql, /pg_get_functiondef\(oid\)/u);
});
