import assert from 'node:assert/strict';
import { test } from 'node:test';
import { facetValueLabel, profileFacetValueLabel } from '../../apps/web/components/library/LibraryFacetFilters.tsx';

test('Library filter labels for profile facets read as people expect', () => {
  assert.equal(profileFacetValueLabel('height_band', '170_179'), '170–179 cm');
  assert.equal(profileFacetValueLabel('weight_band', '60_69'), '60–69 kg');
  assert.equal(profileFacetValueLabel('age_band', '20_29'), '20–29 years');
  assert.equal(profileFacetValueLabel('shoe_size', 'eu_42.5'), 'EU 42.5');
  assert.equal(profileFacetValueLabel('top_size', 'letter_XL'), 'XL');
  assert.equal(profileFacetValueLabel('trousers_size', 'waist_length_W32/L34'), 'W32/L34');
  assert.equal(profileFacetValueLabel('kids_size', 'kids_height_128'), '128 cm (kids)');
  assert.equal(profileFacetValueLabel('dialects', 'southern_saudi'), 'Southern (Saudi)');
  assert.equal(profileFacetValueLabel('will_travel', 'yes'), 'Yes');
  assert.equal(profileFacetValueLabel('skills', 'water'), 'Swimming / water');
  assert.equal(profileFacetValueLabel('eye_colour', 'hazel'), 'Hazel');
  assert.equal(facetValueLabel('hair_style', 'unknown'), 'Unknown');
});
