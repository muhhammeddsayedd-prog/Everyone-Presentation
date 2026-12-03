import assert from 'node:assert/strict';
import test from 'node:test';
import { formatAge, portraitCaption } from '../../packages/templates/versions/1.4.4/compose-casting.ts';
import { castGrid } from '../../packages/templates/versions/1.4.4/layouts.ts';
import { renderPageMarkup } from '../../packages/templates/versions/1.4.4/html.ts';

// Owner decision 2026-12-03: 1.4.4 cards print only the name and "N years old"; height is no longer printed.
test('ages read "N years old"; ranges keep both ends; other wording prints as given', () => {
  const cases: [string | null, string | null][] = [
    ['13', '13 years old'], ['34 years', '34 years old'], ['19 years old', '19 years old'], [' 19 Years Old ', '19 years old'], ['7 yrs', '7 years old'], ['5y', '5 years old'],
    ['25-30', '25–30 years old'], ['25 – 30 years', '25–30 years old'], ['40 to 50', '40–50 years old'],
    ['Early thirties', 'Early thirties'], ['Not provided', null], ['Pending', null], ['', null], [null, null],
  ];
  for (const [input, expected] of cases) assert.equal(formatAge(input), expected, String(input));
});
test('the caption is the name and the age only', () => {
  assert.deepEqual(portraitCaption({ name_or_id: 'Layla Hassan', age_or_range: '34' }), { name: 'Layla Hassan', details: '34 years old' });
  assert.deepEqual(portraitCaption({ name_or_id: 'Layla Hassan', age_or_range: 'Not provided' }), { name: 'Layla Hassan', details: null });
  assert.deepEqual(portraitCaption({ name_or_id: 'Not provided', age_or_range: '31' }), { name: null, details: '31 years old' });
  assert.equal(portraitCaption({ name_or_id: 'Not provided', age_or_range: 'Pending' }), null);
});
test('a long name is clamped to its lines and never paints over the age', () => {
  const caption = { name: 'EPS-2B2E281E36884CE2A7BF4108969F6E24', details: '14 years old' };
  for (const count of [1, 3, 9]) {
    const elements = castGrid(Array.from({ length: count }, (_, n) => ({ source: null, alt: `P${n}`, label: 'Option', owner: n + 1, caption })));
    const markup = renderPageMarkup({ pages: [{ index: 0, source_index: 1, layout: 'cast_slot_grid', sources: [], elements }] } as never, 0);
    const name = /<div class="ef-t ef-s-castName\w*[^"]*"[^>]*>EPS-/u.exec(markup)?.[0] ?? '';
    assert.match(name, count <= 6 ? /ef-clamp/u : /ef-clip/u, `clamped at ${count}`);
    if (count <= 6) assert.match(name, /-webkit-line-clamp:2/u);
  }
});
