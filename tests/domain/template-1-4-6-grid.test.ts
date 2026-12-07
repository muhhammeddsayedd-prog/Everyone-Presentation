import assert from 'node:assert/strict';
import test from 'node:test';
import { composeCastingDeck, deckCounts } from '../../packages/templates/versions/1.4.6/compose-casting.ts';
import { composeCastingDeck as composeCopies } from '../../packages/templates/versions/1.4.5/compose-casting.ts';
import { GRID_CARD_WIDTH, GRID_GAP, GRID_PAGE_CAPACITY, slotGrid } from '../../packages/templates/versions/1.4.6/layouts.ts';
import { renderPageMarkup } from '../../packages/templates/versions/1.4.6/html.ts';
import type { Box, DeckElement, DeckPage } from '../../packages/templates/versions/1.4.6/deck.ts';
import { stageDeck } from '../../apps/web/components/workspace/stage-pages.ts';
import { copiesTemplate, fixedGridTemplate, referenceReview, type RefPerson, type RefRole } from '../fixtures/reference-review.ts';

// Work package E, item 25 (owner decision 2026-12-07): the slot grid keeps one gap between portraits at every count and
// changes portrait size only slightly. One row up to four people, two balanced rows up to twelve. Synthetic data only.
const person = (n: number, position: RefPerson['position'] = 'option'): RefPerson => ({ position, name: `Person ${n}`, age: String(20 + n), frame: true });
const crowd = (count: number, position: (n: number) => RefPerson['position'] = n => (n === 0 ? 'main' : 'option')) => Array.from({ length: count }, (_, n) => person(n + 1, position(n)));
const review = (roles: RefRole[]) => referenceReview(roles, { template: fixedGridTemplate });
const flat = (page: DeckPage) => page.elements.flatMap((element): DeckElement[] => element.kind === 'stack' ? element.items : [element]);
const portraits = (page: DeckPage) => flat(page).filter(element => element.kind === 'image' && (element.role === 'frame' || element.role === 'placeholder')).map(element => element.box);
const texts = (page: DeckPage) => flat(page).flatMap(element => element.kind === 'text' ? [element.text] : []);
const castPages = (deck: ReturnType<typeof composeCastingDeck>) => deck.pages.filter(page => page.layout === 'cast_slot_grid');
/** Horizontal gaps between neighbours on one row, and the vertical gap from a portrait to the one below it. */
function gaps(boxes: Box[]) {
  const rows = [...new Set(boxes.map(box => box[1]))].sort((a, b) => a - b);
  const across = rows.flatMap(y => { const row = boxes.filter(box => box[1] === y).sort((a, b) => a[0] - b[0]); return row.slice(1).map((box, n) => +(box[0] - row[n][0] - row[n][2]).toFixed(1)); });
  const down = rows.slice(1).map((y, n) => +(y - rows[n] - boxes.find(box => box[1] === rows[n])![3]).toFixed(1));
  return { across, down, rows: rows.length };
}

test('rows and columns follow the lookup: 1–4 one row, 5–8 two rows of up to four, 9–12 two rows of up to six', () => {
  const expected: Record<number, [number, number]> = { 1: [1, 1], 2: [1, 2], 3: [1, 3], 4: [1, 4], 5: [2, 3], 6: [2, 3], 7: [2, 4], 8: [2, 4], 9: [2, 5], 10: [2, 5], 11: [2, 6], 12: [2, 6] };
  for (let count = 1; count <= 12; count += 1) {
    const grid = slotGrid(count); assert.deepEqual([grid.rows, grid.columns], expected[count], `rows, columns for ${count}`);
    assert.equal(grid.cells.length, count);
  }
  assert.equal(GRID_PAGE_CAPACITY, 12); assert.throws(() => slotGrid(0)); assert.throws(() => slotGrid(13));
});

test('the gap is identical from 1 to 12 people, across and down', () => {
  let down: number | null = null;
  for (let count = 2; count <= 12; count += 1) {
    const result = gaps(slotGrid(count).cells.map(cell => cell.portrait));
    for (const gap of result.across) assert.equal(gap, GRID_GAP, `gap across for ${count}`);
    for (const gap of result.down) { down ??= gap; assert.equal(gap, down, `gap down for ${count}`); }
  }
  assert.ok(down !== null && down > 0);
});

test('portrait size changes by 15% or less from 1 to 12 people, with the portrait shape kept', () => {
  const widths = Array.from({ length: 12 }, (_, n) => slotGrid(n + 1).cells[0].portrait[2]);
  assert.ok(Math.min(...widths) / Math.max(...widths) >= 0.85, `widths ${[...new Set(widths)].join(', ')}`);
  assert.deepEqual([...new Set(widths)], [GRID_CARD_WIDTH[1], GRID_CARD_WIDTH[2]]);
  for (let count = 1; count <= 12; count += 1) for (const cell of slotGrid(count).cells) {
    const [, , width, height] = cell.portrait; assert.ok(Math.abs(height / width - 499 / 464) < 0.01, `shape (${count})`);
    assert.equal(cell.label[2], width); assert.equal(cell.caption[2], width, 'label and caption share the fixed track');
  }
});

test('the block is centred: rows centred across, the block centred down in its zone, clear of header and note row', () => {
  for (let count = 1; count <= 12; count += 1) {
    const grid = slotGrid(count); const cells = grid.cells;
    for (const y of new Set(cells.map(cell => cell.portrait[1]))) {
      const row = cells.filter(cell => cell.portrait[1] === y).map(cell => cell.portrait);
      const left = row[0][0]; const right = 1920 - (row.at(-1)![0] + row.at(-1)![2]); assert.ok(Math.abs(left - right) <= 0.5, `row centred (${count})`);
    }
    const top = cells[0].label[1]; const bottom = Math.max(...cells.map(cell => cell.caption[1] + cell.caption[3]));
    assert.ok(top >= 247 && bottom <= 1022, `inside the zone (${count}): ${top}–${bottom}`);
    const zoneTop = grid.rows === 1 ? 290 : 247; assert.ok(Math.abs((top - zoneTop) - (1022 - bottom)) <= 1, `centred down (${count})`);
  }
});

test('several Mains on one slide: each is labelled and laid out like everyone else', () => {
  const deck = composeCastingDeck(review([{ name: 'Mother', slots: [crowd(7, n => (n < 3 ? 'main' : n < 5 ? 'option' : 'backup'))] }]));
  const page = castPages(deck)[0]; const boxes = portraits(page);
  assert.equal(boxes.length, 7); assert.deepEqual(boxes, slotGrid(7).cells.map(cell => cell.portrait));
  assert.deepEqual(texts(page).filter(value => ['Main', 'Option', 'Backup'].includes(value)), ['Main', 'Main', 'Main', 'Option', 'Option', 'Backup', 'Backup']);
});

test('more than twelve people continue as "Role (2)." with the same card size; the counts agree', () => {
  const deck = composeCastingDeck(review([{ name: 'Mother', slots: [crowd(14)] }]));
  const pages = castPages(deck); assert.equal(pages.length, 2);
  assert.equal(portraits(pages[0]).length, 12); assert.equal(portraits(pages[1]).length, 2);
  assert.ok(texts(pages[0]).includes('Mother (1).')); assert.ok(texts(pages[1]).includes('Mother (2).'));
  assert.equal(deckCounts(deck).pages, deck.pages.length);
  // 1.4.5 kept eighteen a page: the same people are one page there.
  assert.equal(composeCopies(referenceReview([{ name: 'Mother', slots: [crowd(14)] }], { template: copiesTemplate })).pages.filter(page => page.layout === 'cast_slot_grid').length, 1);
});

test('the editor stage draws exactly the boxes the PDF and PowerPoint print (one composer, one geometry)', () => {
  const draft = review([{ name: 'Mother', slots: [crowd(3), crowd(9)] }, { name: 'Kid', slots: [crowd(5)] }]);
  const stage = stageDeck(draft as never); assert.equal(stage.template, '1.4.6');
  const printed = composeCastingDeck(draft);
  const boxes = (pages: readonly DeckPage[]) => pages.filter(page => page.layout === 'cast_slot_grid').map(portraits);
  assert.deepEqual(boxes((stage.deck as unknown as { pages: DeckPage[] }).pages), boxes(printed.pages));
  // The printed markup places each portrait at its box (the PDF worker prints this markup; PowerPoint reads the same boxes).
  const index = printed.pages.findIndex(page => page.layout === 'cast_slot_grid');
  const markup = renderPageMarkup(printed, index, {}); const [x, y, w, h] = portraits(printed.pages[index])[0];
  assert.ok(markup.includes(`left:${x}px;top:${y}px;width:${w}px;height:${h}px`), 'portrait placed at its box');
});

test('the editor can draw its own template: every generation template is in the draft registry', async () => {
  const { supportedTemplate } = await import('../../apps/web/components/workspace/draft-review.ts');
  const { EDITOR_TEMPLATE, GENERATION_TEMPLATES } = await import('../../apps/web/components/workspace/template-names.ts');
  for (const version of [EDITOR_TEMPLATE, ...GENERATION_TEMPLATES]) assert.ok(supportedTemplate(version), version);
});
