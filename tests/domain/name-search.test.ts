import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  explainNameMatch, nameKeys, nameMatchBare, nameMatchFold, nameMatchPerson, nameMatchTier, nameMatchWord, nameQuery, nameSkeleton, nameTokens,
  normaliseName, typoQueryKeys, typoStoredKeys,
} from '../../packages/domain/src/name-search.ts';

type Person = { id: number; name: string; name_ar: string | null; casting_id: string };
const cases = JSON.parse(readFileSync(new URL('../fixtures/name-search-cases.json', import.meta.url), 'utf8')) as {
  normalise: [string, string][]; tokens: [string, string[]][]; skeletons: [string, string[]][]; people: Person[];
  tiers: { q: string; tiers: Record<string, number | null> }[]; keys: { person: number; keys: ReturnType<typeof nameKeys> }[];
  scores: {
    fold: [string, string][]; words: [string, string, number, string | null, boolean][];
    people: { q: string; name: string | null; name_ar: string | null; variant: string; score: number; missing: number; strong: boolean; first_strong: boolean;
      in_order: boolean; prefix: boolean; exact_full: boolean; reason: string | null }[];
  };
};

test('shared fixture: normalisation, words and sound keys (the SQL test reads the same cases)', () => {
  for (const [input, expected] of cases.normalise) assert.equal(normaliseName(input), expected, input);
  for (const [input, expected] of cases.tokens) assert.deepEqual(nameTokens(normaliseName(input)), expected, input);
  for (const [input, expected] of cases.skeletons) assert.deepEqual(nameTokens(normaliseName(input)).map(nameSkeleton), expected, input);
});

test('shared fixture: stored keys and the tier of every query against every person', () => {
  for (const { person, keys } of cases.keys) {
    const p = cases.people.find(item => item.id === person)!;
    assert.deepEqual(nameKeys(p.name, p.name_ar, p.casting_id), keys, p.name);
  }
  for (const { q, tiers } of cases.tiers) for (const p of cases.people) {
    assert.equal(nameMatchTier(nameQuery(q), nameKeys(p.name, p.name_ar, p.casting_id)), tiers[String(p.id)], `${q} → ${p.name}`);
  }
});

test('the spellings named in the brief share one sound key across scripts', () => {
  const key = (name: string) => nameTokens(normaliseName(name)).map(nameSkeleton).join(' ');
  for (const group of [['Mohamed', 'Muhammad', 'Mohammed', 'Mohamad', 'Mo7amed', 'محمد', 'مُحَمَّد', 'ﻣﺤﻤﺪ'],
    ['Ahmed', 'Ahmad', 'أحمد', 'احمد'], ['Youssef', 'Yousef', 'Yusuf', 'Yousif', 'يوسف'],
    ['Abdel Rahman', 'Abdelrahman', 'Abd El-Rahman', 'عبد الرحمن', 'عبدالرحمن'], ['Abdullah', 'Abdallah', 'عبدالله', 'عبد الله'],
    ['Khaled', 'Khalid', 'خالد'], ['Elsayed', 'El Sayed', 'Sayed', 'السيد'], ['Fatma', 'Fatima', 'فاطمة'], ['Tarek', 'Tariq', 'طارق']]) {
    const keys = new Set(group.map(key)); assert.equal(keys.size, 1, `${group.join(' / ')} → ${[...keys].join(' | ')}`);
  }
  // Distinct names stay distinct.
  assert.notEqual(key('Layla'), key('Ali')); assert.notEqual(key('Mamdouh'), key('Mahmoud')); assert.notEqual(key('Omar'), key('Ali'));
});

test('Arabic normalisation: tashkeel, tatweel, hamza seats, ى/ي, ة/ه and Arabic-Indic digits', () => {
  assert.equal(normaliseName('مُحَمَّــد'), 'محمد');
  assert.equal(normaliseName('أحمد إبراهيم آمال'), 'احمد ابراهيم امال');
  assert.equal(normaliseName('مؤمن هانئ'), 'مومن هاني');
  assert.equal(normaliseName('منى فاطمة'), 'مني فاطمه');
  assert.equal(normaliseName('٠١٢٣ ۴۵۶'), '0123 456');
  assert.equal(normaliseName('  José-Luis  Núñez  '), 'jose luis nunez');
  assert.equal(normaliseName("Ja'far O’Neil"), 'jafar oneil');
});

test('typo keys overlap at exactly one edit, not two', () => {
  const close = (a: string, b: string) => typoQueryKeys(a).some(key => typoStoredKeys(b).includes(key));
  assert.ok(close('kld', 'xld'));     // swapped class
  assert.ok(close('mhmd', 'mhmmd') || close('mhmmd', 'mhmd')); // one extra
  assert.ok(close('rhmn', 'rhmnn'));
  assert.ok(close('ksrn', 'ksrnt'));  // one missing (five classes)
  assert.ok(!close('hmd', 'mhmd') && !close('mhmd', 'hmd')); // Ahmed is not a typo of Mohamed
  assert.ok(!close('rhmn', 'brhm'));  // two edits
  assert.ok(!close('ab', 'ac'));      // too short to guess
});

test('ranking tiers: exact, starts with, contains, sounds like, similar spelling', () => {
  const keys = nameKeys('Mohamed Salah', 'محمد صلاح', 'EPS-101');
  const tier = (q: string) => nameMatchTier(nameQuery(q), keys);
  assert.equal(tier('mohamed salah'), 0); assert.equal(tier('EPS 101'), 0);
  assert.equal(tier('moh'), 1); assert.equal(tier('salah moh'), 1); assert.equal(tier('صلا'), 1);
  assert.equal(tier('hamed'), 2); assert.equal(tier('eps-10'), 2);
  assert.equal(tier('Muhammad'), 3); assert.equal(tier('mohamad salah'), 3);
  assert.equal(tier('Mohanmed Salah'), 4); assert.equal(tier('Mohamed Zalah'), null); // two-class keys are too short to guess a typo
  assert.equal(tier('Omar'), null); assert.equal(tier(''), null); assert.equal(tier('   '), null);
  // A typed number must start a name word, even in a sound match: Person 1 is not Person 57.
  const numbered = nameKeys('Synthetic Person 57', null, 'C8-SYN-57');
  assert.equal(nameMatchTier(nameQuery('person 1'), numbered), null); assert.equal(nameMatchTier(nameQuery('persen 5'), numbered), 3);
});

test('explainNameMatch highlights the matched part in the original spelling', () => {
  const person = { name: 'Mohamed Salah', name_ar: 'مُحَمَّد صلاح', casting_id: 'EPS-101' };
  const slice = (q: string) => { const e = explainNameMatch(q, person)!; const text = e.field === 'name' ? person.name : e.field === 'name_ar' ? person.name_ar : person.casting_id; return [e.label, e.field, e.ranges.map(([a, b]) => text.slice(a, b))]; };
  assert.deepEqual(slice('moh'), ['Starts with', 'name', ['Moh']]);
  assert.deepEqual(slice('محمد'), ['Starts with', 'name_ar', ['مُحَمَّد']]);
  assert.deepEqual(slice('Muhammad'), ['Sounds like', 'name', ['Mohamed']]);
  assert.deepEqual(slice('eps-1'), ['Contains', 'casting_id', ['EPS-1']]);
  assert.equal(explainNameMatch('Omar', person), null);
});

test('the SQL parity test embeds exactly this fixture', () => {
  const sql = readFileSync(new URL('../db/wp-f/smart-search.sql', import.meta.url), 'utf8');
  const embedded = /\$fixture\$([\s\S]*?)\$fixture\$/u.exec(sql)?.[1];
  assert.ok(embedded, 'fixture block missing');
  assert.deepEqual(JSON.parse(embedded), cases);
});

test('c17 scored match: fold, word similarity and person score equal the database (shared "scores" cases)', () => {
  const close = (a: number, b: number) => Math.abs(a - b) < 1e-6;
  for (const [input, expected] of cases.scores.fold) assert.equal(nameMatchFold(nameMatchBare(normaliseName(input))), expected, input);
  for (const [a, b, sim, kind, strong] of cases.scores.words) {
    const got = nameMatchWord(normaliseName(a), normaliseName(b));
    assert.ok(close(got.sim, sim) && got.kind === kind && got.strong === strong, `${a}/${b}: ${JSON.stringify(got)}`);
  }
  for (const c of cases.scores.people) {
    const got = nameMatchPerson(c.q, { name: c.name, name_ar: c.name_ar })!;
    const want = { variant: c.variant, missing: c.missing, strong: c.strong, firstStrong: c.first_strong, inOrder: c.in_order, prefix: c.prefix, exactFull: c.exact_full, reason: c.reason };
    const have = { variant: got.variant, missing: got.missing, strong: got.strong, firstStrong: got.firstStrong, inOrder: got.inOrder, prefix: got.prefix, exactFull: got.exactFull, reason: got.reason };
    assert.deepEqual(have, want, `${c.q} / ${c.name ?? c.name_ar}`);
    assert.ok(close(got.score, c.score), `${c.q} / ${c.name ?? c.name_ar}: ${got.score} vs ${c.score}`);
  }
});

test('c17 scored match: Mohamed and Mahmoud stay apart; spellings of one name stay together', () => {
  assert.equal(nameMatchWord('mohamed', 'mahmoud').strong, false);
  assert.equal(nameMatchWord('mohamed', 'muhammad').strong, true);
  assert.equal(nameMatchWord('ashraf', 'sherif').sim < 0.7, true);
  assert.equal(nameMatchPerson('Salah Mohamed', { name: 'Mohamed Salah' })!.inOrder, false);
});

test('the c17 SQL test embeds exactly the "scores" cases', () => {
  const sql = readFileSync(new URL('../db/c17/name-match.sql', import.meta.url), 'utf8');
  const embedded = /\$cases\$([\s\S]*?)\$cases\$/u.exec(sql)?.[1];
  assert.ok(embedded, 'cases block missing');
  assert.deepEqual(JSON.parse(embedded), cases.scores);
});
