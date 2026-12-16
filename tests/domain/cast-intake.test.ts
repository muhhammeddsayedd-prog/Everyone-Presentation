import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  checkCastFiles, parseCastIntakeStart, startCastIntake, decideGroup, dHash, parseCastIntakeCheck, CastIntakeInputError, folderLabels, sameTape, groupIntake, hammingDistance, intakeFile, mergeWithinBatch, namesAgree, parseFileName, parseFolderName, tidyName,
  type IntakeFileInput,
} from '../../packages/domain/src/cast-intake.ts';

// A synthetic batch with the same shape as a real one (audited 2026-12-16): batch → category → person, loose Arabic-named
// tapes, Latin-named person folders full of generic photo names, the same person in two batches, a folder whose tape names
// someone else, nickname folders, and country / gender category folders. All names are invented.
const MB = 1024 * 1024;
const BATCH: IntakeFileInput[] = [
  { path: 'Hero B2/Hero/كريم سامي الحداد.mp4', size: 5 * MB },
  { path: 'Hero B2/Hero/طارق نبيل منصور.mp4', size: 4 * MB },
  { path: 'Hero B2/Hero/طارق نبيل منصوري.mp4', size: 6 * MB },
  { path: 'Hero B2/Hero/Tarek Hosny/طارق حسني عبده.mp4', size: 7 * MB },
  { path: 'Hero B2/Hero/Tarek Hosny/omar hosny (1).jpg', size: 200_000 },
  { path: 'Hero B2/Hero/Tarek Hosny/IMG_4411.jpg', size: 150_000 },
  { path: 'Hero B2/Hero/Mohamed El Sayad/محمود الصياد.mp4', size: 6 * MB },
  { path: 'Hero B2/Hero/Mohamed El Sayad/PHOTO-2026-01-10-14-43-39.jpg', size: 90_000 },
  { path: 'Hero B2/Hero Women/سلمى عادل.mp4', size: 5 * MB },
  { path: 'Hero B2/Hero Women/Lamia Farouk/PHOTO-2026-09-06-01-15-27.jpg', size: 80_000 },
  { path: 'Hero B2/Hero Women/Lamia Farouk/VIDEO-2026-09-06-01-15-24.mp4', size: 1.4 * MB },
  { path: 'Hero B2/Hero Women/Lamia Farouk/WhatsApp Image 2025-06-17 at 16.47.09_34a1293e.jpg', size: 70_000 },
  { path: 'Hero B2/Hero Women/Lamia Farouk/WhatsApp Image 2025-06-17 at 16.47.09_6fd4d36a.jpg', size: 70_000 },
  { path: 'Hero B2/Hero Women/Dodo/IMG_1.WEBP', size: 60_000 },
  { path: 'Hero B3/Female/سلمى عادل.mp4', size: 7 * MB },
  { path: 'Hero B3/Female/Lamia Farouk/PHOTO-2026-09-06-01-15-27.jpg', size: 80_000 },
  { path: 'Hero B3/Female/Lamia Farouk/Screenshot 2026-01-02 at 10.11.12 AM.png', size: 300_000 },
  { path: 'Hero B3/Male/Ziad Kamel/IMG_0001.jpg', size: 100_000 },
  { path: 'Real/الامارات/Hind/hind K (1).jpg', size: 100_000 },
  { path: 'Real/الامارات/Hind/hind K (2).jpg', size: 100_000 },
  { path: 'Real/باسبور/بنات/نورا الشمري.mp4', size: 4 * MB },
  { path: 'Real/مواليد/شباب/fares adel/فارس عادل الشهري.mp4', size: 5 * MB },
  { path: 'Real/مواليد/شباب/fares adel/fares adel M (1).jpg', size: 100_000 },
  { path: 'Real/مواليد/شباب/حسام و ياسر.mp4', size: 9 * MB },
  { path: 'Hero B2/notes.pdf', size: 10_000 },
  { path: 'Hero B2/Hero/long tape.mov', size: 300 * MB },
];

test('file names: generic camera and app names say nothing; takes, copies, dates and code letters are tidied away', () => {
  for (const generic of ['IMG_6196.jpg', 'PHOTO-2026-09-06-01-15-27 2.jpg', 'PHOTO-2021-02-03-20-29-11_1.jpg', 'WhatsApp Video 2022-06-12 at 5.33.40 PM.mp4',
    'WhatsApp Image 2025-06-17 at 16.47.09_34a1293e.jpg', 'VIDEO-2026-09-06-01-15-24.mp4', 'Screenshot 2026-01-02 at 10.11.12 AM.png', '20.jpg',
    'M3.jpg', '467894_10150_8899_n.jpg', 'someuser_1700000000_123456_789.jpg', 'IMG_4411.WEBP']) {
    assert.equal(parseFileName(generic).generic, true, generic);
  }
  assert.equal(parseFileName('hind K (3).jpg').name, 'hind');
  assert.equal(parseFileName('fares adel M (1).jpg').name, 'fares adel');
  assert.equal(parseFileName('omar hosny (1).jpg').name, 'omar hosny');
  assert.equal(parseFileName('طارق نبيل منصور.mp4').name, 'طارق نبيل منصور');
  assert.equal(parseFileName('Salma Adel take 2 final.mp4').name, 'Salma Adel');
  assert.deepEqual(parseFileName('حسام و ياسر.mp4').names, ['حسام', 'ياسر']);
  assert.deepEqual(parseFileName('Hossam & Yasser.mp4').names, ['Hossam', 'Yasser']);
  assert.equal(parseFileName('EPS-1234 Salma Adel.mp4').castingId, 'EPS-1234');
  assert.equal(tidyName('Nour  M'), 'Nour');
  assert.equal(tidyName('K'), 'K');
  assert.equal(parseFolderName('Tarek Hosny'), 'Tarek Hosny');
});

test('category folders: gender on by default, a country only offered; project words give nothing', () => {
  assert.deepEqual(folderLabels('Female').map(l => [l.kind, l.value, l.on]), [['gender', 'female', true]]);
  assert.deepEqual(folderLabels('Hero Women').map(l => l.value), ['female']);
  assert.deepEqual(folderLabels('Male').map(l => l.value), ['male']);
  assert.deepEqual(folderLabels('بنات').map(l => l.value), ['female']);
  assert.deepEqual(folderLabels('شباب').map(l => l.value), ['male']);
  assert.deepEqual(folderLabels('الامارات').map(l => [l.kind, l.value, l.on]), [['country', 'United Arab Emirates', false]]);
  for (const project of ['Hero', 'Real', 'Hero B2', 'باسبور', 'مواليد']) assert.deepEqual(folderLabels(project), [], project);
});

test('names agree across scripts, but Mohamed and Mahmoud stay different people', () => {
  assert.equal(namesAgree('Fares Adel', 'فارس عادل الشهري'), true);
  assert.equal(namesAgree('hind', 'Hind'), true);
  assert.equal(namesAgree('Mohamed El Sayad', 'محمود الصياد'), false);
  assert.equal(namesAgree('Tarek Hosny', 'omar hosny'), false);
});

test('a listing becomes people: loose tapes, person folders, labels, skipped files', () => {
  const listing = groupIntake(BATCH);
  const byRef = new Map(listing.groups.map(g => [g.ref, g]));
  assert.deepEqual(listing.skipped.map(f => [f.name, f.skip]), [['notes.pdf', 'unsupported'], ['long tape.mov', 'too_big']]);

  const loose = byRef.get('Hero B2/Hero/كريم سامي الحداد.mp4')!;
  assert.equal(loose.layout, 'loose_tape'); assert.equal(loose.name, 'كريم سامي الحداد'); assert.deepEqual(loose.labels, []);

  const tarek = byRef.get('Hero B2/Hero/Tarek Hosny')!;
  assert.equal(tarek.layout, 'person_folder'); assert.equal(tarek.files.length, 3);
  assert.equal(tarek.name, 'طارق حسني عبده'); assert.equal(tarek.nameAr, 'طارق حسني عبده'); assert.equal(tarek.nameLatin, 'Tarek Hosny');
  assert.ok(tarek.flags.includes('sources_disagree'), 'photos named for someone else');

  assert.ok(byRef.get('Hero B2/Hero/Mohamed El Sayad')!.flags.includes('sources_disagree'));

  const lamia = byRef.get('Hero B2/Hero Women/Lamia Farouk')!;
  assert.equal(lamia.name, 'Lamia Farouk'); assert.deepEqual(lamia.labels.map(l => l.value), ['female']); assert.deepEqual(lamia.flags, []);
  assert.ok(byRef.get('Hero B2/Hero Women/Dodo')!.flags.includes('one_word_name'));
  assert.deepEqual(byRef.get('Hero B3/Male/Ziad Kamel')!.labels.map(l => l.value), ['male']);

  const hind = byRef.get('Real/الامارات/Hind')!;
  assert.equal(hind.layout, 'person_folder'); assert.deepEqual(hind.labels.map(l => [l.kind, l.on]), [['country', false]]);
  const fares = byRef.get('Real/مواليد/شباب/fares adel')!;
  assert.equal(fares.nameLatin, 'fares adel'); assert.equal(fares.nameAr, 'فارس عادل الشهري'); assert.deepEqual(fares.flags, []);
  assert.ok(byRef.get('Real/مواليد/شباب/حسام و ياسر.mp4')!.flags.includes('several_names'));
  assert.deepEqual(byRef.get('Real/باسبور/بنات/نورا الشمري.mp4')!.labels.map(l => l.value), ['female']);
  assert.ok(listing.categories.some(c => c.path === 'Hero B3/Female'));
});

test('duplicates inside one batch: same bytes or same name merge; sound-alike names are only linked; group tapes never merge', () => {
  const listing = groupIntake(BATCH);
  const digests = BATCH.filter(f => !intakeFile(f).skip).map(f => ({ path: f.path, sha256: f.path.replace(/^Hero B[23]\/(Hero Women|Female)\//u, '') }));
  // The two WhatsApp copies in one folder are the same bytes.
  digests.find(d => d.path.endsWith('_6fd4d36a.jpg'))!.sha256 = digests.find(d => d.path.endsWith('_34a1293e.jpg'))!.sha256;
  const people = mergeWithinBatch(listing.groups, digests);
  const lamia = people.find(p => p.name === 'Lamia Farouk')!;
  assert.deepEqual(lamia.mergedRefs, ['Hero B3/Female/Lamia Farouk']);
  assert.equal(lamia.repeatPaths.length, 2, 'the shared photo across batches and the WhatsApp copy');
  assert.equal(people.filter(p => p.name === 'سلمى عادل').length, 1, 'same name in two batches');
  const tarek1 = people.find(p => p.name === 'طارق نبيل منصور')!;
  assert.deepEqual(tarek1.similarRefs, ['Hero B2/Hero/طارق نبيل منصوري.mp4']);
  assert.equal(people.length, listing.groups.length - 2);
});

test('photo perceptual hash: identical pictures 0 apart, a small change a few bits, unrelated far apart', () => {
  const ramp = Array.from({ length: 72 }, (_, i) => (i * 37) % 256);
  const nudged = ramp.map((v, i) => (i === 10 ? v + 1 : v));
  const other = ramp.map(v => 255 - v);
  assert.equal(dHash(ramp).length, 16);
  assert.equal(hammingDistance(dHash(ramp), dHash(ramp)), 0);
  assert.ok(hammingDistance(dHash(ramp), dHash(nudged)) <= 2);
  assert.ok(hammingDistance(dHash(ramp), dHash(other)) > 20);
});

test('verdicts, automatic: strong files or a confident name = known; any doubt = new and linked; group tapes skipped', () => {
  const people = mergeWithinBatch(groupIntake(BATCH).groups, []);
  const get = (ref: string) => people.find(p => p.ref === ref)!;
  const matched = (group: ReturnType<typeof get>, id: string) => group.sources.map(source => ({ source, confidence: 'matched' as const, options: [{ candidate_id: id, name: null, name_ar: null }] }));
  const none = (group: ReturnType<typeof get>) => group.sources.map(source => ({ source, confidence: 'not_found' as const, options: [] }));
  const verdicts = new Set<string>();

  // Confident name, one tape the library holds, one re-saved (same length, size within 2 %).
  const lamia = get('Hero B2/Hero Women/Lamia Farouk');
  const tape = lamia.files.find(f => f.kind === 'tape')!;
  const photos = lamia.files.filter(f => f.kind === 'photo');
  const photo = photos[0]!;
  let d = decideGroup(lamia, matched(lamia, 'c-lamia'), [{ ref: photo.path, how: 'perceptual', candidate_ids: ['c-lamia'] }],
    [{ candidate_id: 'c-lamia', duration_ms: 31_000, size_bytes: tape.size * 1.01 }], [{ path: tape.path, duration_ms: 31_200 }]);
  assert.equal(d.verdict, 'known'); assert.equal(d.candidate_id, 'c-lamia'); assert.deepEqual(d.matched_by, ['file', 'name']); assert.deepEqual(d.maybe_same, []);
  assert.equal(d.files.find(f => f.path === tape.path)!.verdict, 'already_there');
  assert.equal(d.files.find(f => f.path === photo.path)!.verdict, 'already_there');
  assert.ok(d.files.filter(f => f.kind === 'photo' && f.path !== photo.path).every(f => f.verdict === 'new_photo'));

  // A different tape of a known person is added to their profile.
  d = decideGroup(lamia, matched(lamia, 'c-lamia'), [], [{ candidate_id: 'c-lamia', duration_ms: 90_000, size_bytes: 1 }], [{ path: tape.path, duration_ms: 31_000 }]);
  assert.equal(d.files.find(f => f.path === tape.path)!.verdict, 'new_tape');

  // No match anywhere: a new person, every file new, nothing linked.
  d = decideGroup(lamia, none(lamia), [], []);
  assert.equal(d.verdict, 'new'); assert.equal(d.candidate_id, null); assert.deepEqual(d.maybe_same, []);

  // The tape is proof: it wins over a name pointing elsewhere.
  d = decideGroup(lamia, matched(lamia, 'c-other'), [{ ref: tape.path, how: 'sha256', candidate_ids: ['c-lamia'] }], []);
  assert.equal(d.verdict, 'known'); assert.equal(d.candidate_id, 'c-lamia'); assert.deepEqual(d.matched_by, ['file']); assert.deepEqual(d.reasons, ['files_and_name_disagree']);
  assert.equal(d.files.find(f => f.path === tape.path)!.verdict, 'already_there');

  // Two photos on one profile are strong; one photo alone is not (new, linked).
  d = decideGroup(lamia, none(lamia), photos.slice(0, 2).map(p => ({ ref: p.path, how: 'perceptual' as const, candidate_ids: ['c-pics'] })), []);
  assert.equal(d.verdict, 'known'); assert.equal(d.candidate_id, 'c-pics');
  d = decideGroup(lamia, none(lamia), [{ ref: photo.path, how: 'perceptual', candidate_ids: ['c-pics'] }], []);
  assert.equal(d.verdict, 'new'); assert.deepEqual(d.maybe_same, ['c-pics']);

  // Files on two profiles: the one with more files wins; the confident name breaks a tie.
  d = decideGroup(lamia, matched(lamia, 'c-b'), [{ ref: tape.path, how: 'sha256', candidate_ids: ['c-a'] }, ...photos.slice(0, 2).map(p => ({ ref: p.path, how: 'perceptual' as const, candidate_ids: ['c-b'] }))], []);
  assert.equal(d.candidate_id, 'c-a', 'a tape outweighs photos');

  // A file several profiles hold (a group tape, or library duplicates) never decides: new, linked to them.
  d = decideGroup(lamia, none(lamia), [{ ref: tape.path, how: 'sha256', candidate_ids: ['b', 'a'] }], []);
  assert.equal(d.verdict, 'new'); assert.ok(d.reasons.includes('files_on_several_profiles')); assert.deepEqual(d.maybe_same, ['a', 'b']);
  // ...but with the name pointing at one of them, that one.
  d = decideGroup(lamia, matched(lamia, 'b'), [{ ref: tape.path, how: 'sha256', candidate_ids: ['b', 'a'] }], []);
  assert.equal(d.verdict, 'known'); assert.equal(d.candidate_id, 'b'); assert.equal(d.files.find(f => f.path === tape.path)!.verdict, 'already_there');

  // Uncertain name answers: one likely person / several namesakes → new, linked to them (at most four).
  const uncertain = (n: number) => lamia.sources.map(source => ({ source, confidence: 'check' as const, options: Array.from({ length: n }, (_, i) => ({ candidate_id: `c${i}`, name: null, name_ar: null })) }));
  d = decideGroup(lamia, uncertain(1), [], []); assert.equal(d.verdict, 'new'); assert.deepEqual(d.reasons, ['name_uncertain']); assert.deepEqual(d.maybe_same, ['c0']);
  d = decideGroup(lamia, uncertain(6), [], []); assert.equal(d.verdict, 'new'); assert.deepEqual(d.reasons, ['namesakes']); assert.deepEqual(d.maybe_same, ['c0', 'c1', 'c2', 'c3']);

  // Folder and tape names point at different people: the tape's full name decides when it is confident…
  const sayad = get('Hero B2/Hero/Mohamed El Sayad');
  const bySource = (ids: (string | null)[]) => sayad.sources.map((source, i) => ids[i] ? { source, confidence: 'matched' as const, options: [{ candidate_id: ids[i]!, name: null, name_ar: null }] } : { source, confidence: 'not_found' as const, options: [] });
  d = decideGroup(sayad, bySource(['c-tape', 'c-folder']), [], []); assert.equal(d.verdict, 'known'); assert.equal(d.candidate_id, 'c-tape');
  // …and only the folder name matching is not enough: new, linked to it.
  d = decideGroup(sayad, bySource([null, 'c-folder']), [], []); assert.equal(d.verdict, 'new'); assert.deepEqual(d.maybe_same, ['c-folder']); assert.ok(d.reasons.includes('sources_disagree'));

  // A one-word name is never enough alone (new, linked); two of its photos on the profile are.
  const dodo = get('Hero B2/Hero Women/Dodo');
  d = decideGroup(dodo, matched(dodo, 'x'), [], []); assert.equal(d.verdict, 'new'); assert.deepEqual(d.reasons, ['one_word_name']); assert.deepEqual(d.maybe_same, ['x']);
  assert.equal(decideGroup(dodo, matched(dodo, 'x'), [{ ref: dodo.files[0]!.path, how: 'perceptual', candidate_ids: ['x'] }], []).verdict, 'new');

  // Several people in one tape: skipped, never given to one of them.
  d = decideGroup(get('Real/مواليد/شباب/حسام و ياسر.mp4'), [], [], []);
  assert.equal(d.verdict, 'skip'); assert.ok(d.reasons.includes('several_names'));
  for (const group of people) verdicts.add(decideGroup(group, none(group), [], []).verdict);
  assert.ok(!verdicts.has('check' as never), 'no verdict asks a person');

  assert.equal(sameTape({ duration_ms: 1000, size_bytes: 100 }, { duration_ms: null, size_bytes: 100 }), false);
});

test('the whole check: one name search per distinct name, one lookup, people with verdicts and counts', async () => {
  const sha = (c: string) => c.repeat(64);
  const files = BATCH.map(f => ({ ...f, size: Math.round(f.size) }));
  const input = parseCastIntakeCheck({ files: files.map(f => f.path.endsWith('Lamia Farouk/VIDEO-2026-09-06-01-15-24.mp4') ? { ...f, sha256: sha('a') } : f) });
  const searched: string[] = []; const lookups: number[] = [];
  const result = await checkCastFiles(input, {
    async searchNames(names) {
      searched.push(...names.map(n => n.name));
      return names.map(n => n.name === 'سلمى عادل' ? { ref: n.ref, confidence: 'matched' as const, options: [{ candidate_id: 'c-salma', name: 'Salma Adel', name_ar: n.name, thumbnail_asset_id: null, tape_count: 1 }] }
        : { ref: n.ref, confidence: 'not_found' as const, options: [] });
    },
    async lookup(list, ids) {
      lookups.push(list.length);
      return { hits: list.filter(f => f.sha256 === sha('a')).map(f => ({ ref: f.ref, how: 'sha256' as const, candidate_ids: ['c-lamia'] })),
        tapes: ids.includes('c-salma') ? [{ candidate_id: 'c-salma', duration_ms: 1, size_bytes: 1 }] : [] };
    },
    async people(ids) { return ids.map(id => ({ candidate_id: id, name: 'Lamia F', name_ar: null, thumbnail_asset_id: null, tape_count: 1 })); },
  });
  assert.equal(new Set(searched).size, searched.length, 'each distinct name searched once');
  assert.equal(searched.filter(n => n === 'سلمى عادل').length, 1, 'the same person in two batches is one search');
  assert.equal(lookups[0], 1, 'only files with a fingerprint are looked up');
  const lamia = result.people.find(p => p.name === 'Lamia Farouk')!;
  assert.equal(lamia.verdict, 'known'); assert.equal(lamia.candidate_id, 'c-lamia'); assert.deepEqual(lamia.matched_by, ['file']);
  assert.equal(result.library['c-lamia']!.name, 'Lamia F');
  const salma = result.people.find(p => p.name === 'سلمى عادل')!;
  assert.equal(salma.verdict, 'known'); assert.deepEqual(salma.files.map(f => f.verdict), ['new_tape', 'new_tape']);
  assert.equal(result.counts.skipped, 2); assert.equal(result.counts.people, result.people.length);
  assert.equal(result.counts.known + result.counts.new + result.counts.skipped_people, result.counts.people);
});

test('check input is validated: shape, limits, hex, duplicate paths, no escaping the folder', () => {
  const bad = (body: unknown) => assert.throws(() => parseCastIntakeCheck(body), CastIntakeInputError);
  bad(null); bad({ files: [] }); bad({ files: [{ path: 'a.mp4', size: 1 }], extra: 1 });
  bad({ files: [{ path: '../a.mp4', size: 1 }] }); bad({ files: [{ path: 'a.mp4', size: -1 }] });
  bad({ files: [{ path: 'a.mp4', size: 1, sha256: 'ABC' }] }); bad({ files: [{ path: 'a.mp4', size: 1 }, { path: './a.mp4', size: 2 }] });
  bad({ files: Array.from({ length: 5001 }, (_, i) => ({ path: `${i}.mp4`, size: 1 })) });
  assert.equal(parseCastIntakeCheck({ files: [{ path: 'x\\y.mp4', size: 3 }] }).files[0]!.path, 'x/y.mp4');
});

test('start: new people are created (with Arabic name and country), people without tapes join the project, failures stay per person, retries reuse keys', async () => {
  const W = 'c18c0000-0000-4000-8000-00000000d001'; const B = 'c18c0000-0000-4000-8000-00000000ba01'; const K = 'c18c0000-0000-4000-8000-000000000101';
  const input = parseCastIntakeStart({ workspace_id: W, batch_id: B, people: [
    { ref: 'B/Female/Synthetic Rana', action: 'new', name: 'Synthetic Rana', name_ar: 'رنا تجريبية', gender: 'female', country: 'Kuwait', has_tapes: false },
    { ref: 'B/Male/سامر تجريبي.mp4', action: 'new', name: 'سامر تجريبي', has_tapes: true, maybe_same: [K.toUpperCase()] },
    { ref: 'B/Known', action: 'existing', candidate_id: K, has_tapes: false },
    { ref: 'B/Picky', action: 'existing', candidate_id: 'c18c0000-0000-4000-8000-000000000102', has_tapes: false },
  ] });
  const calls: string[] = []; let made = 0;
  const ports = {
    keyFor: (batch: string, ref: string, step: string) => `${batch}:${step}:${ref}`,
    createPerson: async (p: { name: string; gender: string | null }, key: string) => { calls.push(`create ${p.name} ${p.gender} ${key}`); made++; return { candidate_id: `c18c0000-0000-4000-8000-00000000020${made}`, row_version: 1 }; },
    setProfile: async (id: string, version: number, fields: Record<string, string>) => { calls.push(`profile ${id} ${version} ${JSON.stringify(fields)}`); },
    addToProject: async (ws: string, id: string) => {
      calls.push(`add ${id}`);
      if (id.endsWith('102')) throw Object.assign(new Error('This person does not fit any open role in this project.'), { code: 'ROLE_REQUIREMENTS_NOT_MET' });
      return { already_member: id === K };
    },
    linkMaybeSame: async (id: string, others: string[], batch: string) => { calls.push(`link ${id} ${others.join(',')} ${batch}`); return { linked: others.length }; },
  };
  const result = await startCastIntake(input, ports, 1);
  assert.deepEqual(result.people.map(r => [r.project, r.created, r.error?.code ?? null]), [
    ['added', true, null], ['with_tape', true, null], ['already_member', false, null], ['refused', false, 'ROLE_REQUIREMENTS_NOT_MET']]);
  assert.ok(calls.includes(`create Synthetic Rana female ${B}:create:B/Female/Synthetic Rana`));
  assert.ok(calls.some(c => c.startsWith('profile') && c.includes('"name_ar":"رنا تجريبية"') && c.includes('"country_of_residence":"Kuwait"')));
  assert.ok(!calls.some(c => c === 'add c18c0000-0000-4000-8000-000000000202'), 'a person with a tape joins when the tape is scanned');
  assert.equal(calls.filter(c => c.startsWith('profile')).length, 1, 'no profile call when there is nothing beyond the name');
  assert.deepEqual(calls.filter(c => c.startsWith('link')), [`link c18c0000-0000-4000-8000-000000000202 ${K} ${B}`], 'only the new person with maybe_same is linked');
  assert.equal(result.people[1]!.linked, 1);
});

test('start without a project: the library only, nobody is added to any project', async () => {
  const B = 'c18c0000-0000-4000-8000-00000000ba01'; const K = 'c18c0000-0000-4000-8000-000000000101';
  const input = parseCastIntakeStart({ batch_id: B, people: [
    { ref: 'B/Female/Synthetic Rana', action: 'new', name: 'Synthetic Rana', has_tapes: false, maybe_same: [K] },
    { ref: 'B/Male/Synthetic Samer.mp4', action: 'new', name: 'Synthetic Samer', has_tapes: true },
    { ref: 'B/Known', action: 'existing', candidate_id: K, has_tapes: true },
  ] });
  assert.equal(input.workspace_id, undefined);
  const calls: string[] = []; let made = 0;
  const result = await startCastIntake(input, {
    keyFor: (batch: string, ref: string, step: string) => `${batch}:${step}:${ref}`,
    createPerson: async () => { made++; return { candidate_id: `c18c0000-0000-4000-8000-00000000020${made}`, row_version: 1 }; },
    setProfile: async () => {},
    addToProject: async (ws: string, id: string) => { calls.push(`add ${ws} ${id}`); return { already_member: false }; },
    linkMaybeSame: async (_id: string, others: string[]) => ({ linked: others.length }),
  }, 2);
  assert.deepEqual(result.people.map(r => [r.project, r.created]), [['library', true], ['library', true], ['library', false]]);
  assert.deepEqual(calls, [], 'no project call at all');
  assert.equal(result.people[0]!.linked, 1, 'probable duplicates are still linked');
});

test('start: input is checked before anything is created', () => {
  const W = 'c18c0000-0000-4000-8000-00000000d001'; const B = 'c18c0000-0000-4000-8000-00000000ba01';
  const bad = (people: unknown, extra: Record<string, unknown> = {}) => assert.throws(() => parseCastIntakeStart({ workspace_id: W, batch_id: B, people, ...extra }), CastIntakeInputError);
  bad([]);
  bad([{ ref: 'a', action: 'new', has_tapes: false }]);
  bad([{ ref: 'a', action: 'existing', candidate_id: 'nope', has_tapes: false }]);
  bad([{ ref: 'a', action: 'existing', candidate_id: B, name: 'x', has_tapes: false }]);
  bad([{ ref: 'a', action: 'new', name: 'A B', has_tapes: false }, { ref: 'a', action: 'new', name: 'C D', has_tapes: false }]);
  bad([{ ref: 'a', action: 'new', name: 'A B', has_tapes: 'yes' }]);
  bad([{ ref: 'a', action: 'new', name: 'A B', gender: 'other', has_tapes: false }]);
  bad([{ ref: 'a', action: 'new', name: 'A B', has_tapes: false }], { batch_id: 'x' });
  bad([{ ref: 'a', action: 'new', name: 'A B', has_tapes: false }], { extra: 1 });
  bad([{ ref: 'a', action: 'new', name: 'A B', has_tapes: false, maybe_same: ['nope'] }]);
  bad([{ ref: 'a', action: 'new', name: 'A B', has_tapes: false, maybe_same: [W, B, W, B, W] }]);
  bad([{ ref: 'a', action: 'existing', candidate_id: B, has_tapes: false, maybe_same: [W] }]);
  assert.equal(parseCastIntakeStart({ workspace_id: W, batch_id: B, people: [{ ref: ' a ', action: 'new', name: ' A B ', has_tapes: false }] }).people[0]!.name, 'A B');
});
