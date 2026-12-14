import assert from 'node:assert/strict';
import test from 'node:test';
import { composeCastingDeck, deckCounts, portraitCaption, shortName } from '../../packages/templates/versions/1.4.7/compose-casting.ts';
import { GRID_CARD_WIDTH, GRID_GAP, GRID_PAGE_CAPACITY, slotGrid } from '../../packages/templates/versions/1.4.7/layouts.ts';
import { TYPE } from '../../packages/templates/versions/1.4.7/tokens.ts';
import { TYPE as TYPE_146 } from '../../packages/templates/versions/1.4.6/tokens.ts';
import { renderPageMarkup } from '../../packages/templates/versions/1.4.7/html.ts';
import type { Box, DeckElement, DeckPage, ImageElement, TextElement } from '../../packages/templates/versions/1.4.7/deck.ts';
import { stageDeck } from '../../apps/web/components/workspace/stage-pages.ts';
import { finalLabelsTemplate, referenceReview, type RefPerson, type RefRole } from '../fixtures/reference-review.ts';

// Template 1.4.7 (owner 2026-12-10): Option / Main / Backup print only in the Final lane, the portrait takes the freed
// label row elsewhere; names print smaller and short (first + last word). Stored lane ids: shortlist = everyone
// ("Selection" in the app), selection = the picked people ("Shortlist" in the app), final. Synthetic data only.
type Lane = 'shortlist' | 'selection' | 'final';
const LANES: Lane[] = ['shortlist', 'selection', 'final'];
const person = (n: number, position: RefPerson['position'] = 'option', name = `Person ${n}`): RefPerson => ({ position, name, age: String(20 + n), frame: true });
const crowd = (count: number, position: (n: number) => RefPerson['position'] = n => (n === 0 ? 'main' : n === count - 1 && count > 2 ? 'backup' : 'option')) => Array.from({ length: count }, (_, n) => person(n + 1, position(n)));
const review = (roles: RefRole[], output: Lane = 'shortlist') => referenceReview(roles, { template: finalLabelsTemplate, output });
const flat = (page: DeckPage) => page.elements.flatMap((element): DeckElement[] => element.kind === 'stack' ? element.items : [element]);
const pictures = (page: DeckPage) => flat(page).filter((element): element is ImageElement => element.kind === 'image' && (element.role === 'frame' || element.role === 'placeholder'));
const portraits = (page: DeckPage) => pictures(page).map(element => element.box);
const textElements = (page: DeckPage) => flat(page).filter((element): element is TextElement => element.kind === 'text');
const texts = (page: DeckPage) => textElements(page).map(element => element.text);
const castPages = (deck: ReturnType<typeof composeCastingDeck>) => deck.pages.filter(page => page.layout === 'cast_slot_grid');
const POSITIONS = ['Main', 'Option', 'Backup'];
function gaps(boxes: Box[]) {
  const rows = [...new Set(boxes.map(box => box[1]))].sort((a, b) => a - b);
  const across = rows.flatMap(y => { const row = boxes.filter(box => box[1] === y).sort((a, b) => a[0] - b[0]); return row.slice(1).map((box, n) => +(box[0] - row[n][0] - row[n][2]).toFixed(1)); });
  return { across, rows: rows.length };
}

test('names are a little smaller in 1.4.7 only: 30 on one row (35), 21 on two rows (24); 1.4.6 is unchanged', () => {
  assert.equal(TYPE.castName.size, 30); assert.equal(TYPE.castNameM.size, 21);
  assert.equal(TYPE_146.castName.size, 35); assert.equal(TYPE_146.castNameM.size, 24);
  assert.equal(TYPE.castStatus.size, TYPE_146.castStatus.size, 'the Final label keeps its size');
});

test('rows and columns are the 1.4.6 lookup with and without labels; twelve a page', () => {
  const expected: Record<number, [number, number]> = { 1: [1, 1], 2: [1, 2], 3: [1, 3], 4: [1, 4], 5: [2, 3], 6: [2, 3], 7: [2, 4], 8: [2, 4], 9: [2, 5], 10: [2, 5], 11: [2, 6], 12: [2, 6] };
  for (let count = 1; count <= 12; count += 1) for (const labels of [true, false]) {
    const grid = slotGrid(count, { labels }); assert.deepEqual([grid.rows, grid.columns], expected[count], `rows, columns for ${count} (labels ${labels})`);
    assert.equal(grid.cells.length, count); assert.equal(grid.labels, labels);
    for (const cell of grid.cells) assert.equal(cell.label === null, !labels, 'a label box only with labels');
  }
  assert.equal(GRID_PAGE_CAPACITY, 12); assert.throws(() => slotGrid(0, { labels: false })); assert.throws(() => slotGrid(13, { labels: false }));
  assert.deepEqual(slotGrid(5), slotGrid(5, { labels: true }), 'labels are the default');
});

test('without labels the portrait takes the freed label row: taller, proportionally wider, same shape, same card height', () => {
  for (let count = 1; count <= 12; count += 1) {
    const labelled = slotGrid(count, { labels: true }); const bare = slotGrid(count, { labels: false });
    labelled.cells.forEach((cell, n) => {
      const other = bare.cells[n]; const [, , w, h] = other.portrait;
      assert.equal(cell.portrait[2], GRID_CARD_WIDTH[labelled.rows], 'labelled cards keep the 1.4.6 width');
      assert.ok(Math.abs(h / w - 499 / 464) < 0.01, `shape kept (${count})`);
      assert.ok(h > cell.portrait[3] && w > cell.portrait[2], `bigger portrait (${count})`);
      // The freed room is exactly the label row and its gap (within rounding), so the card keeps its height.
      const freed = cell.portrait[1] - cell.label![1];
      assert.ok(Math.abs(h - cell.portrait[3] - freed) <= 1, `portrait grows by the label row (${count}): ${h - cell.portrait[3]} vs ${freed}`);
      assert.ok(Math.abs(other.portrait[1] - cell.label![1]) <= 1, `portrait starts where the label started (${count})`);
      assert.ok(Math.abs((other.caption[1] + other.caption[3]) - (cell.caption[1] + cell.caption[3])) <= 1, `caption ends where it ended (${count})`);
      assert.equal(other.caption[2], w, 'caption shares the portrait track');
    });
    for (const gap of gaps(bare.cells.map(cell => cell.portrait)).across) assert.equal(gap, GRID_GAP, `gap across without labels (${count})`);
  }
  // One row: 300 → about 352 wide; two rows: 257 → about 292 wide.
  assert.ok(slotGrid(1, { labels: false }).cells[0].portrait[2] >= 350);
  assert.ok(slotGrid(12, { labels: false }).cells[0].portrait[2] >= 290);
});

test('both blocks stay centred, inside the cast zone, clear of the header and the note row', () => {
  for (let count = 1; count <= 12; count += 1) for (const labels of [true, false]) {
    const grid = slotGrid(count, { labels }); const cells = grid.cells;
    for (const y of new Set(cells.map(cell => cell.portrait[1]))) {
      const row = cells.filter(cell => cell.portrait[1] === y).map(cell => cell.portrait);
      const left = row[0][0]; const right = 1920 - (row.at(-1)![0] + row.at(-1)![2]); assert.ok(Math.abs(left - right) <= 0.5, `row centred (${count}, ${labels})`);
      assert.ok(left >= 46, `inside the zone width (${count}, ${labels})`);
    }
    const top = labels ? cells[0].label![1] : cells[0].portrait[1]; const bottom = Math.max(...cells.map(cell => cell.caption[1] + cell.caption[3]));
    assert.ok(top >= 247 && bottom <= 1022, `inside the zone (${count}, ${labels}): ${top}–${bottom}`);
    const zoneTop = grid.rows === 1 ? 290 : 247; assert.ok(Math.abs((top - zoneTop) - (1022 - bottom)) <= 1, `centred down (${count}, ${labels})`);
  }
});

test('Selection and Shortlist print no Option / Main / Backup; Final prints every position; portraits follow the lane grid', () => {
  for (const count of [1, 3, 4, 5, 9, 12]) for (const lane of LANES) {
    const deck = composeCastingDeck(review([{ name: 'Mother', slots: [crowd(count)] }], lane)); const page = castPages(deck)[0];
    const labels = texts(page).filter(value => POSITIONS.includes(value));
    const styles = textElements(page).filter(element => element.style.startsWith('castStatus'));
    if (lane === 'final') {
      assert.equal(labels.length, count, `every person labelled in Final (${count})`); assert.equal(styles.length, count);
      assert.equal(labels[0], 'Main');
    } else { assert.deepEqual(labels, [], `no labels in ${lane} (${count})`); assert.deepEqual(styles, []); }
    assert.deepEqual(portraits(page), slotGrid(count, { labels: lane === 'final' }).cells.map(cell => cell.portrait), `${lane} grid (${count})`);
  }
  // Final keeps the 1.4.6 order and several Mains.
  const final = castPages(composeCastingDeck(review([{ name: 'Mother', slots: [crowd(7, n => (n < 3 ? 'main' : n < 5 ? 'option' : 'backup'))] }], 'final')))[0];
  assert.deepEqual(texts(final).filter(value => POSITIONS.includes(value)), ['Main', 'Main', 'Main', 'Option', 'Option', 'Backup', 'Backup']);
});

test('the lane picks the heading and the label rule together; text-region counts drop by exactly the labels', () => {
  const roles: RefRole[] = [{ name: 'Mother', slots: [crowd(3), crowd(8)] }, { name: 'Kid', slots: [[]] }];
  const counts = Object.fromEntries(LANES.map(lane => [lane, deckCounts(composeCastingDeck(review(roles, lane)))]));
  assert.equal(counts.final.text_regions - counts.shortlist.text_regions, 11);
  assert.equal(counts.final.text_regions - counts.selection.text_regions, 11);
  assert.equal(counts.final.pages, counts.shortlist.pages); assert.equal(counts.final.frame_draws, counts.shortlist.frame_draws);
  assert.ok(texts(composeCastingDeck(review(roles, 'shortlist')).pages[1]).includes('Cast Selection.'));
  assert.ok(texts(composeCastingDeck(review(roles, 'selection')).pages[1]).includes('Cast Shortlist.'));
  assert.ok(texts(composeCastingDeck(review(roles, 'final')).pages[1]).includes('Final Cast.'));
});

test('short names: first + last word; one or two words, casting IDs and Not provided stay as they are', () => {
  assert.equal(shortName('Talia Essam Mohamed'), 'Talia Mohamed');
  assert.equal(shortName('Farida Mohamed Fouad'), 'Farida Fouad');
  assert.equal(shortName('Youssef Ahmed Mahmoud Hassan'), 'Youssef Hassan');
  assert.equal(shortName('Talia Mohamed'), 'Talia Mohamed');
  assert.equal(shortName('Cher'), 'Cher');
  assert.equal(shortName('  Talia   Essam\tMohamed  '), 'Talia Mohamed', 'extra whitespace');
  assert.equal(shortName('  Talia  Mohamed '), 'Talia  Mohamed', 'two words print exactly as provided (trimmed)');
  assert.equal(shortName('تاليا عصام محمد'), 'تاليا محمد', 'Arabic script');
  assert.equal(shortName('فريدة محمد فؤاد علي'), 'فريدة علي');
  assert.equal(shortName('سارة أحمد'), 'سارة أحمد');
  assert.equal(shortName('EF-2041 Talia Essam'), 'EF-2041 Talia Essam', 'a casting ID prints as provided');
  assert.equal(shortName('ID 1043 B'), 'ID 1043 B');
  assert.equal(shortName('٣٤٥ تاليا عصام'), '٣٤٥ تاليا عصام', 'Arabic-Indic digits are an ID too');
  // Compound first names and family-name particles stay whole.
  assert.equal(shortName('Abdel Rahman Ahmed Ali'), 'Abdel Rahman Ali');
  assert.equal(shortName('Omar Khaled El Sayed'), 'Omar El Sayed');
  assert.equal(shortName('Mohamed El Sayed'), 'Mohamed El Sayed');
  assert.equal(shortName('عبد الرحمن محمد علي'), 'عبد الرحمن علي');
  assert.equal(shortName('Ahmed Mohamed Abu Bakr'), 'Ahmed Abu Bakr');
  // Captions: the short name; Not provided / blank print no name line.
  assert.deepEqual(portraitCaption({ name_or_id: 'Talia Essam Mohamed', age_or_range: '25' }), { name: 'Talia Mohamed', details: '25 years old' });
  assert.deepEqual(portraitCaption({ name_or_id: 'Not provided', age_or_range: '25' }), { name: null, details: '25 years old' });
  assert.equal(portraitCaption({ name_or_id: 'Not provided', age_or_range: 'Not provided' }), null);
});

test('the slide prints the short name; the alt text keeps the full name', () => {
  const people: RefPerson[] = [person(1, 'main', 'Talia Essam Mohamed'), person(2, 'option', 'Farida Mohamed Fouad'), person(3, 'backup', 'Nour Ali')];
  for (const lane of LANES) {
    const page = castPages(composeCastingDeck(review([{ name: 'Lead', slots: [people] }], lane)))[0];
    const names = textElements(page).filter(element => element.fit === 'presentation.caption_name').map(element => element.text);
    assert.deepEqual(names, ['Talia Mohamed', 'Farida Fouad', 'Nour Ali'], lane);
    assert.deepEqual(pictures(page).map(element => element.alt.split(',')[0]), ['Talia Essam Mohamed', 'Farida Mohamed Fouad', 'Nour Ali']);
  }
});

test('the editor stage draws exactly the boxes the PDF and PowerPoint print, in every lane', () => {
  for (const lane of LANES) {
    const draft = review([{ name: 'Mother', slots: [crowd(3), crowd(9)] }, { name: 'Kid', slots: [crowd(5)] }], lane);
    const stage = stageDeck(draft as never); assert.equal(stage.template, '1.4.7');
    const printed = composeCastingDeck(draft);
    const boxes = (pages: readonly DeckPage[]) => pages.filter(page => page.layout === 'cast_slot_grid').map(portraits);
    assert.deepEqual(boxes((stage.deck as unknown as { pages: DeckPage[] }).pages), boxes(printed.pages), lane);
    const index = printed.pages.findIndex(page => page.layout === 'cast_slot_grid');
    const markup = renderPageMarkup(printed, index, {}); const [x, y, w, h] = portraits(printed.pages[index])[0];
    assert.ok(markup.includes(`left:${x}px;top:${y}px;width:${w}px;height:${h}px`), 'portrait placed at its box');
    assert.equal(markup.includes('ef-s-castStatus'), lane === 'final', `label markup only in Final (${lane})`);
  }
});

test('1.4.7 is the editor template and a generation template', async () => {
  const { supportedTemplate } = await import('../../apps/web/components/workspace/draft-review.ts');
  const { CURRENT_TEMPLATE, EDITOR_TEMPLATE, GENERATION_TEMPLATES } = await import('../../apps/web/components/workspace/template-names.ts');
  assert.equal(CURRENT_TEMPLATE, '1.4.7'); assert.ok(GENERATION_TEMPLATES.includes('1.4.6') && GENERATION_TEMPLATES.includes('1.4.7'));
  for (const version of [EDITOR_TEMPLATE, ...GENERATION_TEMPLATES]) assert.ok(supportedTemplate(version), version);
});
