import test from 'node:test';
import assert from 'node:assert/strict';
import { livePresentationDto } from '../../packages/domain/src/guest.ts';
import { DomainError } from '../../packages/domain/src/types.ts';
import { guestDeckReview } from '../../apps/web/components/guest/live-model.ts';
import { composeCastingDeck as compose146 } from '../../packages/templates/versions/1.4.6/compose-casting.ts';
import { live145 } from '../fixtures/guest-live.ts';

/** Live review presentations exactly as the guest service sends them for templates 1.4.5 and 1.4.6 (cycle 15, m70):
 * the presentation context carries `copies` with masked ids, and a response that misses it is a logged 503. */
const withLog = <T>(action: () => T) => {
  const lines: string[] = []; const original = console.warn;
  console.warn = (...args: unknown[]) => { lines.push(args.map(String).join(' ')); };
  try { return { result: (() => { try { return action(); } catch (error) { return error; } })(), lines }; } finally { console.warn = original; }
};

for (const template of ['1.4.5', '1.4.6'] as const) {
  test(`a ${template} live presentation with masked copies parses`, () => {
    const live = live145({ template, copies: [{ copy_id: 'c1', title: 'Synthetic look', subtitle: null, slot_ids: ['slot-4'] }, { copy_id: 'c2', title: null, subtitle: 'Second', slot_ids: ['slot-1'] }] });
    const parsed = livePresentationDto(live);
    assert.equal(parsed.template_version, template);
    assert.deepEqual(parsed.presentation?.copies?.map(copy => copy.slot_ids), [['slot-4'], ['slot-1']]);
    assert.deepEqual(parsed.presentation_role_keys, ['r1', 'r1', 'r1', 'r4']);
    // Without copies (none in the workspace) the key is still present and empty.
    assert.deepEqual(livePresentationDto(live145({ template })).presentation?.copies, []);
  });
}

test('a 1.4.5+ response without copies is a generic 503, logged by shape only', () => {
  const live = live145({ template: '1.4.6' }) as unknown as Record<string, unknown>;
  const { copies: _, ...presentation } = live.presentation as Record<string, unknown>; void _;
  const { result, lines } = withLog(() => livePresentationDto({ ...live, presentation }));
  assert.ok(result instanceof DomainError); assert.equal(result.code, 'DEPENDENCY_UNAVAILABLE'); assert.equal(result.status, 503);
  assert.equal(result.message, 'The review service returned an invalid response.');
  assert.equal(lines.length, 1, 'nested projections log once');
  const logged = JSON.parse(lines[0].slice(lines[0].indexOf('{'))) as { response: string; reason: string; at: string[] };
  assert.equal(logged.response, 'externalVersionDto');
  assert.match(logged.reason, /^presentation: expected \[cover_note,scenes,slides,copies\] for template 1\.4\.6, got \[cover_note,scenes,slides\]$/u);
  assert.ok(logged.at.some(frame => frame.includes('presentation-context.ts')));
  // Never a payload value: names, titles, ids.
  for (const value of ['Synthetic Mona', 'Synthetic Live Project', 'Synthetic Shortlist', String(live.id)]) assert.ok(!lines[0].includes(value), value);
  // The reason stays off the error's enumerable fields (it never reaches a response body).
  assert.deepEqual(Object.keys(result).sort(), ['code', 'details', 'name', 'retryable', 'status'].sort());
});

test('guest copies never carry internal ids', () => {
  const internal = '60000000-0000-4000-8000-000000000999';
  const bad = (copies: { copy_id: string; title: null; subtitle: null; slot_ids: string[] }[]) => withLog(() => livePresentationDto(live145({ template: '1.4.6', copies }))).result;
  assert.ok(bad([{ copy_id: internal, title: null, subtitle: null, slot_ids: ['slot-1'] }]) instanceof DomainError);
  assert.ok(bad([{ copy_id: 'c1', title: null, subtitle: null, slot_ids: [internal] }]) instanceof DomainError);
  assert.ok(bad([{ copy_id: 'c1', title: null, subtitle: null, slot_ids: ['slot-5'] }]) instanceof DomainError, 'a slot key past the last slide');
  assert.ok(bad([{ copy_id: 'c1', title: null, subtitle: null, slot_ids: ['slot-1'] }, { copy_id: 'c2', title: null, subtitle: null, slot_ids: ['slot-1'] }]) instanceof DomainError, 'a slot in two copies');
  // 1.4.4 and earlier never carry copies.
  const { result } = withLog(() => livePresentationDto({ ...live145({ template: '1.4.6' }), template_version: '1.4.4' }));
  assert.ok(result instanceof DomainError);
});

test('the guest deck prints copies as the PDF does: masked slot keys resolve to the slide slots', () => {
  const live = livePresentationDto(live145({ template: '1.4.6', copies: [{ copy_id: 'c1', title: 'Synthetic look', subtitle: null, slot_ids: ['slot-4'] }] }));
  const review = guestDeckReview(live, {});
  assert.deepEqual(review.presentation?.copies, [{ copy_id: 'c1', title: 'Synthetic look', subtitle: null, slot_ids: [review.slides[3].slot_id] }]);
  const deck = compose146(review as never, {} as never) as unknown as { pages: { layout: string; source_index: number; sources?: number[]; copy?: string }[] };
  const layouts = deck.pages.map(page => page.layout);
  const divider = layouts.indexOf('copy_divider');
  assert.ok(divider > 0, 'a Copy title page');
  assert.equal(deck.pages[divider].copy, 'c1'); assert.equal(deck.pages[divider + 1].copy, 'c1');
  assert.ok((deck.pages[divider + 1].sources ?? [deck.pages[divider + 1].source_index]).includes(4), 'the copy page shows slide 4');
  // The same deck as composing with the real slot id.
  const real = { ...review, presentation: { ...review.presentation!, copies: [{ copy_id: 'c1', title: 'Synthetic look', subtitle: null, slot_ids: [review.slides[3].slot_id!] }] } };
  const shape = (value: typeof deck) => value.pages.map(page => `${page.layout}:${(page.sources ?? [page.source_index]).join('.')}`);
  assert.deepEqual(shape(deck), shape(compose146(real as never, {} as never) as unknown as typeof deck));
  // A key naming no slot (a role-level Pending slide has none) is dropped, and the copy with it.
  const none = guestDeckReview({ ...live, presentation: { ...live.presentation!, copies: [{ copy_id: 'c1', title: null, subtitle: null, slot_ids: ['slot-9'] }] } }, {});
  assert.deepEqual(none.presentation?.copies, []);
});
