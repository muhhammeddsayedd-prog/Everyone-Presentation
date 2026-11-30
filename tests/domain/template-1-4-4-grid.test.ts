import assert from 'node:assert/strict';
import test from 'node:test';
import { composeCastingDeck, slotSubtitle } from '../../packages/templates/versions/1.4.4/compose-casting.ts';
import { CAST_SLOTS, GRID_PAGE_CAPACITY, slotGrid } from '../../packages/templates/versions/1.4.4/layouts.ts';
import { renderPageMarkup } from '../../packages/templates/versions/1.4.4/html.ts';
import type { DeckElement, DeckPage } from '../../packages/templates/versions/1.4.4/deck.ts';
import { referenceReview, type RefPerson } from '../fixtures/reference-review.ts';

// Owner decision 2026-11-30 (C11-001): one slide per slot holds everyone on it, in rows of up to six; more than
// eighteen continue on the next page. Synthetic data only.
const person = (position: RefPerson['position'], n: number): RefPerson => ({ position, name: `Person ${n}`, age: String(20 + n), height: `${160 + n} cm`, frame: true });
const people = (count: number, position: RefPerson['position'] = 'option') => Array.from({ length: count }, (_, n) => person(position, n + 1));
const flat = (page: DeckPage) => page.elements.flatMap((element): DeckElement[] => element.kind === 'stack' ? element.items : [element]);
const portraits = (page: DeckPage) => flat(page).filter(element => element.kind === 'image' && (element.role === 'frame' || element.role === 'placeholder'));
const texts = (page: DeckPage) => flat(page).filter(element => element.kind === 'text').map(element => element.kind === 'text' ? element.text : '');
const castPages = (review: ReturnType<typeof referenceReview>) => composeCastingDeck(review).pages.filter(page => page.layout === 'cast_slot_grid' || page.layout === 'cast_pending');

test('grid rows: one row up to six, two up to twelve, three up to eighteen; balanced and centred', () => {
  for (let count = 1; count <= GRID_PAGE_CAPACITY; count += 1) {
    const grid = slotGrid(count);
    assert.equal(grid.cells.length, count, `cells for ${count}`);
    assert.equal(grid.rows, count <= 6 ? 1 : count <= 12 ? 2 : 3, `rows for ${count}`);
    assert.ok(grid.columns <= 6, `columns for ${count}`);
    for (const cell of grid.cells) {
      const [x, y, width, height] = cell.portrait;
      assert.ok(x >= 0 && x + width <= 1920, `cell inside the canvas (${count})`);
      assert.ok(y >= 290 && cell.caption[1] + cell.caption[3] <= 1022, `cell clear of header and note row (${count})`);
      assert.ok(Math.abs(height / width - 499 / 464) < 0.02, `portrait ratio kept (${count})`);
    }
    const widths = new Set(grid.cells.map(cell => cell.portrait[2])); assert.equal(widths.size, 1, `one card size per page (${count})`);
    const byRow = new Map<number, typeof grid.cells>(); for (const cell of grid.cells) byRow.set(cell.portrait[1], [...(byRow.get(cell.portrait[1]) ?? []), cell]);
    for (const row of byRow.values()) { const left = row[0].portrait[0]; const right = 1920 - (row.at(-1)!.portrait[0] + row.at(-1)!.portrait[2]); assert.ok(Math.abs(left - right) <= 1, `row centred (${count})`); }
  }
  assert.throws(() => slotGrid(0)); assert.throws(() => slotGrid(19));
});

test('one to three people keep the 1.4.3 portrait boxes exactly', () => {
  for (const count of [1, 2, 3] as const) assert.deepEqual(slotGrid(count).cells.map(cell => cell.portrait), CAST_SLOTS[count]);
});

test('one page per slot with Main first, then Options, then Backups, each labelled', () => {
  const review = referenceReview([{ name: 'Mother', slots: [[person('backup', 1), person('option', 2), person('main', 3), person('option', 4)]] }]);
  const pages = castPages(review); assert.equal(pages.length, 1);
  const labels = flat(pages[0]).filter(element => element.kind === 'text' && ['Main', 'Option', 'Backup'].includes(element.text)).map(element => element.kind === 'text' ? element.text : '');
  assert.deepEqual(labels, ['Main', 'Option', 'Option', 'Backup']);
  const names = texts(pages[0]).filter(value => value.startsWith('Person'));
  assert.deepEqual(names, ['Person 3', 'Person 2', 'Person 4', 'Person 1']);
});

test('more than eighteen people continue as "Role (2)." with the same card style', () => {
  const review = referenceReview([{ name: 'Mother', slots: [people(20)] }]);
  const pages = castPages(review); assert.equal(pages.length, 2);
  assert.equal(portraits(pages[0]).length, 18); assert.equal(portraits(pages[1]).length, 2);
  assert.ok(texts(pages[0]).includes('Mother (1).')); assert.ok(texts(pages[1]).includes('Mother (2).'));
});

test('a role with several slots names each slot; an empty slot is a Pending page', () => {
  const review = referenceReview([{ name: 'Kids', slots: [[person('main', 1)], []] }]);
  const pages = castPages(review); assert.equal(pages.length, 2);
  assert.equal(pages[0].layout, 'cast_slot_grid'); assert.equal(pages[1].layout, 'cast_pending');
  assert.equal(slotSubtitle('Kids.', 'Kid 1', null), 'Kids | Kid 1.'); assert.equal(slotSubtitle('Mother.', null, 2), 'Mother (2).');
  const pendingNote = pages[1].elements.some(element => element.kind === 'runs' && element.runs.some(run => run.text.includes('Pending.')));
  assert.ok(pendingNote, 'empty slot prints Pending.');
});

test('every card maps back to its person: images and captions carry data-fit-source', () => {
  const review = referenceReview([{ name: 'Mother', slots: [people(8)] }]);
  const deck = composeCastingDeck(review); const index = deck.pages.findIndex(page => page.layout === 'cast_slot_grid');
  const markup = renderPageMarkup(deck, index, {});
  const sources = [...markup.matchAll(/class="ef-media[^"]*"[^>]*data-fit-source="(\d+)"/g)].map(match => Number(match[1]));
  assert.equal(sources.length, 8); assert.equal(new Set(sources).size, 8);
  assert.equal([...markup.matchAll(/data-fit-field="presentation\.caption_name" data-fit-source="\d+"/g)].length, 8);
});
