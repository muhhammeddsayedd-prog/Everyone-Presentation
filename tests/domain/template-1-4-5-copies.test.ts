import assert from 'node:assert/strict';
import test from 'node:test';
import { composeCastingDeck as composeGrid } from '../../packages/templates/versions/1.4.4/compose-casting.ts';
import { composeCastingDeck, deckCounts } from '../../packages/templates/versions/1.4.5/compose-casting.ts';
import { renderPageMarkup } from '../../packages/templates/versions/1.4.5/html.ts';
import type { DeckElement, DeckPage } from '../../packages/templates/versions/1.4.5/deck.ts';
import { stageDeck } from '../../apps/web/components/workspace/stage-pages.ts';
import { parsePresentationContext } from '../../packages/domain/src/presentation-context.ts';
import { copiesTemplate, floward, gridTemplate, refId, referenceReview, type RefCopy, type RefPerson, type RefRole, type RefScene } from '../fixtures/reference-review.ts';

// Cycle 11 Copies (m41): template 1.4.5 = 1.4.4 plus Copy title pages that pull a copy's slot pages together.
// Synthetic data only.
const person = (n: number, position: RefPerson['position'] = 'option'): RefPerson => ({ position, name: `Person ${n}`, age: String(20 + n), frame: true });
const role = (name: string, ...sizes: number[]): RefRole => ({ name, slots: sizes.map((size, s) => Array.from({ length: size }, (_, n) => person(s * 100 + n + 1, n === 0 ? 'main' : 'option'))) });
const ABC = [role('Alpha', 1), role('Bravo', 2), role('Charlie', 1)];
const review = (roles: RefRole[], copies?: RefCopy[], scenes?: RefScene[]) => referenceReview(roles, { template: copiesTemplate, copies, scenes });
const flat = (page: DeckPage) => page.elements.flatMap((element): DeckElement[] => element.kind === 'stack' ? element.items : [element]);
const texts = (page: DeckPage) => flat(page).flatMap(element => element.kind === 'text' ? [element.text] : []);
/** One word per page: cover, closing, "copy:<title>", "scene:<title>", or the page's subtitle ("Alpha.", "Kids | Slot 2."). */
const outline = (deck: ReturnType<typeof composeCastingDeck>) => deck.pages.map(page => page.layout === 'cover_floward' ? 'cover' : page.layout === 'closing_thank_you' ? 'closing'
  : page.layout === 'copy_divider' ? `copy:${texts(page)[0]}` : page.layout === 'section_divider' ? `scene:${texts(page)[0]}` : texts(page)[1]);
const numbered = (deck: ReturnType<typeof composeCastingDeck>) => deck.pages.every((page, index) => page.index === index && page.number === (index === 0 || index === deck.pages.length - 1 ? null : index + 1));

test('without copies 1.4.5 composes exactly the 1.4.4 pages', () => {
  const scenes: RefScene[] = [{ title: 'Kitchen', occurrences: [{ role: 0 }, { role: 2 }] }, { title: 'Garden', sequence: 'Party', occurrences: [{ role: 1, placement: 'repeat' }] }];
  const cases = [ABC, [role('Mother', 20, 0)], [role('Kids', 1, 0, 3), role('Father', 0)]];
  for (const roles of cases) for (const withScenes of [false, true]) for (const copies of [undefined, []]) {
    const grid = composeGrid(referenceReview(roles, { template: gridTemplate, scenes: withScenes ? scenes : [] }));
    const next = composeCastingDeck(review(roles, copies, withScenes ? scenes : []));
    assert.deepEqual(next, grid);
  }
  const reference = floward(); assert.deepEqual(composeCastingDeck({ ...reference, presentation: { ...reference.presentation!, copies: [] } }), composeGrid(reference));
});

test('a contiguous copy gets one Copy title page before its first slide', () => {
  const deck = composeCastingDeck(review(ABC, [{ slots: [[1, 0], [2, 0]] }]));
  assert.deepEqual(outline(deck), ['cover', 'Alpha.', 'copy:Copy 1', 'Bravo.', 'Charlie.', 'closing']);
  assert.ok(numbered(deck));
  const divider = deck.pages[2]; assert.equal(divider.copy, refId(12000));
  assert.deepEqual(deck.pages.map(page => page.copy ?? null), [null, null, refId(12000), refId(12000), refId(12000), null]);
  // The title page attributes to its first member page's first source (Bravo's Main is captured slide 2).
  assert.equal(divider.source_index, deck.pages[3].sources![0]); assert.deepEqual(divider.sources, [divider.source_index]);
});

test('a non-contiguous copy is pulled together at its first member', () => {
  const deck = composeCastingDeck(review(ABC, [{ slots: [[0, 0], [2, 0]] }]));
  assert.deepEqual(outline(deck), ['cover', 'copy:Copy 1', 'Alpha.', 'Charlie.', 'Bravo.', 'closing']);
  assert.ok(numbered(deck));
  assert.equal(deckCounts(deck).pages, 6);
});

test('automatic names follow the order copies are first printed; a renamed copy prints its title', () => {
  const roles = [role('Alpha', 1), role('Bravo', 1), role('Charlie', 1), role('Delta', 1)];
  // Listed order X (Delta), Y (Alpha, titled), Z (Bravo): printed Y, Z, X.
  const deck = composeCastingDeck(review(roles, [{ slots: [[3, 0]] }, { slots: [[0, 0]], title: '  Leads  ' }, { slots: [[1, 0]] }]));
  assert.deepEqual(outline(deck), ['cover', 'copy:Leads', 'Alpha.', 'copy:Copy 2', 'Bravo.', 'Charlie.', 'copy:Copy 3', 'Delta.', 'closing']);
  // Removing the titled copy renumbers the others.
  const fewer = composeCastingDeck(review(roles, [{ slots: [[3, 0]] }, { slots: [[1, 0]] }]));
  assert.deepEqual(outline(fewer), ['cover', 'Alpha.', 'copy:Copy 1', 'Bravo.', 'Charlie.', 'copy:Copy 2', 'Delta.', 'closing']);
});

test('the subtitle prints under the title only when there is one', () => {
  const deck = composeCastingDeck(review(ABC, [{ slots: [[0, 0]], title: 'Family', subtitle: 'Mother and daughter' }, { slots: [[1, 0]], subtitle: '   ' }, { slots: [[2, 0]], subtitle: null }]));
  const dividers = deck.pages.filter(page => page.layout === 'copy_divider');
  assert.deepEqual(dividers.map(texts), [['Family', 'Mother and daughter', '2'], ['Copy 2', '4'], ['Copy 3', '6']]);
  const [stack] = dividers[0].elements; assert.equal(stack.kind, 'stack');
  if (stack.kind !== 'stack') return;
  assert.deepEqual(stack.items.map(item => item.kind === 'text' ? [item.style, item.fit, item.clamp] : null), [['section', 'copy.title', 2], ['subtitle', 'copy.subtitle', 2]]);
  // Same type and position as the scene divider's title.
  const scene = composeCastingDeck(review(ABC, [], [{ title: 'Kitchen', occurrences: [{ role: 0 }] }])).pages.find(page => page.layout === 'section_divider')!;
  const sceneTitle = scene.elements[0]; assert.equal(sceneTitle.kind, 'text');
  if (sceneTitle.kind === 'text') { assert.deepEqual(stack.box.slice(0, 3), sceneTitle.box.slice(0, 3)); assert.equal(stack.items[0].kind === 'text' && stack.items[0].style, sceneTitle.style); }
  const markup = renderPageMarkup(deck, dividers[0].index);
  assert.match(markup, /data-layout="copy_divider"/u); assert.match(markup, /data-fit-field="copy\.title"/u); assert.match(markup, /data-fit-field="copy\.subtitle"/u);
  // Regions: title, subtitle when present, page number.
  const regions = (page: DeckPage) => flat(page).filter(element => (element.kind === 'text' || element.kind === 'runs') && element.region).length;
  assert.deepEqual(dividers.map(regions), [3, 2, 2]);
});

test('continuation pages follow their slot into the copy', () => {
  const roles = [role('Mother', 20), role('Father', 1), role('Kid', 1)];
  const deck = composeCastingDeck(review(roles, [{ slots: [[2, 0], [0, 0]] }]));
  assert.deepEqual(outline(deck), ['cover', 'copy:Copy 1', 'Mother (1).', 'Mother (2).', 'Kid.', 'Father.', 'closing']);
  assert.ok(numbered(deck));
});

test('a copy with no printed page is skipped and takes no number', () => {
  // Slots the review does not print (another workspace's slot, a removed slot) print nothing.
  const deck = composeCastingDeck(review(ABC, [{ slots: [[9, 9]], title: 'Gone' }, { slots: [[8, 0], [2, 0]] }]));
  assert.deepEqual(outline(deck), ['cover', 'Alpha.', 'Bravo.', 'copy:Copy 1', 'Charlie.', 'closing']);
  assert.ok(!deck.pages.some(page => page.copy === refId(12000)));
  assert.deepEqual(deck.pages.filter(page => page.copy).map(page => page.copy), [refId(12001), refId(12001)]);
});

test('a role a scene repeats is pulled into its copy at every place it prints', () => {
  const scenes: RefScene[] = [{ title: 'Kitchen', occurrences: [{ role: 0 }] }, { title: 'Garden', occurrences: [{ role: 1 }, { role: 0, placement: 'repeat' }] }];
  const deck = composeCastingDeck(review([role('Alpha', 1), role('Bravo', 1)], [{ slots: [[0, 0]] }], scenes));
  // Both printings of Alpha are pulled into the copy at its first place; Garden keeps Bravo.
  assert.deepEqual(outline(deck), ['cover', 'scene:Kitchen.', 'copy:Copy 1', 'Kitchen | Alpha.', 'Garden | Alpha.', 'scene:Garden.', 'Garden | Bravo.', 'closing']);
});

test('scenes and copies: a divider whose pages were all pulled away is dropped, a kept one points at its first remaining page', () => {
  const roles = [role('Alpha', 1), role('Bravo', 1), role('Charlie', 1), role('Delta', 1)];
  const scenes: RefScene[] = [{ title: 'Kitchen', occurrences: [{ role: 0 }] }, { title: 'Garden', occurrences: [{ role: 1 }] }, { title: 'Street', occurrences: [{ role: 2 }, { role: 3 }] }];
  const deck = composeCastingDeck(review(roles, [{ slots: [[0, 0], [1, 0], [2, 0]] }], scenes));
  assert.deepEqual(outline(deck), ['cover', 'scene:Kitchen.', 'copy:Copy 1', 'Kitchen | Alpha.', 'Garden | Bravo.', 'Street | Charlie.', 'scene:Street.', 'Street | Delta.', 'closing']);
  const street = deck.pages[6]; const delta = deck.pages[7];
  assert.equal(street.source_index, delta.sources![0]); assert.deepEqual(street.sources, [delta.sources![0]]);
  assert.ok(numbered(deck));
  // A copy that opens inside a scene keeps that scene's divider before it.
  const inside = composeCastingDeck(review(roles, [{ slots: [[3, 0], [0, 0]] }], scenes));
  assert.deepEqual(outline(inside), ['cover', 'scene:Kitchen.', 'copy:Copy 1', 'Kitchen | Alpha.', 'Street | Delta.', 'scene:Garden.', 'Garden | Bravo.', 'scene:Street.', 'Street | Charlie.', 'closing']);
  // Deterministic.
  assert.deepEqual(composeCastingDeck(review(roles, [{ slots: [[0, 0], [1, 0], [2, 0]] }], scenes)), deck);
});

test('the stage names Copy title pages c:<copy_id> and marks every page of a copy', () => {
  const draft = review(ABC, [{ slots: [[0, 0], [2, 0]], title: 'Leads' }]);
  const stage = stageDeck(draft as never);
  assert.equal(stage.template, '1.4.5');
  assert.deepEqual(stage.pages.map(page => [page.kind, page.label, page.copyId ?? null]), [
    ['cover', 'Cover', null], ['copy', 'Leads', refId(12000)], ['detail', 'Alpha · Slot 1', refId(12000)], ['detail', 'Charlie · Slot 1', refId(12000)], ['detail', 'Bravo · Slot 1', null], ['closing', 'Thank you', null]]);
  assert.equal(stage.pages[1].key, `c:${refId(12000)}`);
  // 1.4.4 stage pages never carry copyId.
  const grid = stageDeck(referenceReview(ABC, { template: gridTemplate }) as never);
  assert.ok(grid.pages.every(page => !('copyId' in page) && page.kind !== 'copy'));
});

test('1.4.5 snapshots always carry copies; earlier versions never accept them', () => {
  const draft = review(ABC, [{ slots: [[0, 0], [2, 0]], title: 'Leads', subtitle: null }]);
  const fail = (): never => { throw new Error('INVALID'); };
  const context = draft.presentation!; const slides = draft.slides.length;
  assert.deepEqual(parsePresentationContext(context, slides, fail, '1.4.5').copies, context.copies);
  const withoutCopies = { cover_note: context.cover_note, scenes: context.scenes, slides: context.slides };
  assert.throws(() => parsePresentationContext(withoutCopies, slides, fail, '1.4.5'), /INVALID/u);
  assert.throws(() => parsePresentationContext(context, slides, fail, '1.4.4'), /INVALID/u);
  assert.doesNotThrow(() => parsePresentationContext(withoutCopies, slides, fail, '1.4.4'));
  const bad = (copies: unknown) => () => parsePresentationContext({ ...context, copies }, slides, fail, '1.4.5');
  assert.throws(bad([{ copy_id: refId(1), title: null, subtitle: null, slot_ids: [] }]), /INVALID/u);
  assert.throws(bad([{ copy_id: refId(1), title: null, subtitle: null, slot_ids: [refId(5)] }, { copy_id: refId(2), title: null, subtitle: null, slot_ids: [refId(5)] }]), /INVALID/u);
  assert.throws(bad([{ copy_id: refId(1), title: 'x'.repeat(121), subtitle: null, slot_ids: [refId(5)] }]), /INVALID/u);
  assert.throws(bad([{ copy_id: refId(1), title: '   ', subtitle: null, slot_ids: [refId(5)] }]), /INVALID/u);
  assert.doesNotThrow(bad([]));
});
