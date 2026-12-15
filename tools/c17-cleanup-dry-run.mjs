#!/usr/bin/env node
// c17 Part D (dry run only): proposes cast data cleanup for the owner to review. Changes nothing anywhere.
//
// Inputs (all local, git-ignored): the name-only snapshot (.local/c17-snapshot/people.json), the duplicate edges the
// Library uses (eps.candidate_duplicate_edges on a replica with m77 and the snapshot), the A6 gate run
// (.local/c17-eval/gate.json) and the deck test set (tmp/cast-cleanup/match-names-test-set.tsv).
// Outputs (git-ignored): tmp/cast-cleanup/duplicates-review.csv, names-review.csv, aliases-review.csv, summary.json.
// Privacy: people appear by candidate id and name only. Evidence is words ("same tape file"), never values.
//
//   node --import tsx tools/c17-cleanup-dry-run.mjs [--container eps-c17-m77]
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { normaliseName, nameTokens, nameSkeleton, nameMatchWord } from '../packages/domain/src/name-search.ts';

const args = process.argv.slice(2);
const container = args.includes('--container') ? args[args.indexOf('--container') + 1] : 'eps-c17-m77';
const OUT = 'tmp/cast-cleanup';
mkdirSync(OUT, { recursive: true });

const people = JSON.parse(readFileSync('.local/c17-snapshot/people.json', 'utf8'));
const byId = new Map(people.map(p => [p.id, p]));
const active = p => p && !p.archived_at && !p.merged_into;
const tapes = p => new Set(p.tape_sha ?? []).size;
const ARABIC = /[؀-ۿ]/u; const LATIN = /[A-Za-z]/u;
const fold = name => normaliseName(name ?? '');
const csv = rows => rows.map(row => row.map(cell => { const text = cell === null || cell === undefined ? '' : String(cell); return /[",\n]/u.test(text) ? `"${text.replace(/"/gu, '""')}"` : text; }).join(',')).join('\n') + '\n';
const link = id => `/library/cast/${id}#same-person`;
/** Representative: reviewed, then most tapes, then newest, then id (the Library's rule). */
const better = (a, b) => (Number(b.reviewed) - Number(a.reviewed)) || (tapes(b) - tapes(a)) || String(b.created_at).localeCompare(String(a.created_at)) || b.id.localeCompare(a.id);

// 1. Duplicates -----------------------------------------------------------------------------------------------------
const edgeText = execFileSync('docker', ['exec', '-i', container, 'psql', '-U', 'postgres', '-d', 'postgres', '-At', '-F', '\t', '-c',
  'select key, a, b from eps.candidate_duplicate_edges'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const links = new Map(); // "a|b" -> Set of evidence words
const addLink = (a, b, why) => { if (a === b) return; const key = a < b ? `${a}|${b}` : `${b}|${a}`; if (!links.has(key)) links.set(key, new Set()); links.get(key).add(why); };
for (const line of edgeText.split('\n').filter(Boolean)) {
  const [key, a, b] = line.split('\t');
  if (!active(byId.get(a)) || !active(byId.get(b))) continue;
  addLink(a, b, key.startsWith('c|') ? 'same supplied casting ID' : 'same name, gender and overlapping age band');
}
// Same file uploaded to two active profiles (sha256 of the tape or photo).
for (const [field, word] of [['tape_sha', 'tape'], ['photo_sha', 'photo']]) {
  const owners = new Map();
  for (const p of people.filter(active)) for (const sha of new Set(p[field] ?? [])) { if (!owners.has(sha)) owners.set(sha, []); owners.get(sha).push(p.id); }
  for (const ids of owners.values()) if (ids.length > 1 && ids.length <= 6) for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) addLink(ids[i], ids[j], `same ${word} file`);
}
// The deck test set's own duplicate notes (dup:<id prefix>) are owner evidence too.
const testSet = readFileSync(`${OUT}/match-names-test-set.tsv`, 'utf8').split(/\r?\n/u).slice(1).filter(Boolean).map(line => { const [deck, expected, note = ''] = line.split('\t'); return { deck, expected, note }; });
for (const row of testSet) for (const prefix of row.note.match(/\b[0-9a-f]{8}\b/gu) ?? []) {
  const other = people.find(p => p.id.startsWith(prefix) && active(p));
  if (other && row.expected && active(byId.get(row.expected))) addLink(row.expected, other.id, 'listed as the same person in the deck test set');
}
// Groups: connected components over all links.
const parent = new Map(); const find = x => { while (parent.get(x) !== x) { parent.set(x, parent.get(parent.get(x))); x = parent.get(x); } return x; };
for (const key of links.keys()) for (const id of key.split('|')) if (!parent.has(id)) parent.set(id, id);
for (const key of links.keys()) { const [a, b] = key.split('|'); parent.set(find(a), find(b)); }
const groups = new Map();
for (const id of parent.keys()) { const root = find(id); if (!groups.has(root)) groups.set(root, []); groups.get(root).push(byId.get(id)); }
const duplicateRows = []; const counts = { certain: 0, likely: 0, check: 0 };
let groupNo = 0;
for (const members of [...groups.values()].sort((x, y) => fold(x[0].name).localeCompare(fold(y[0].name)))) {
  members.sort(better); const keep = members[0]; groupNo++;
  const gid = `G${String(groupNo).padStart(4, '0')}`;
  const evidenceFor = id => { const words = new Set(); for (const other of members) { const key = id < other.id ? `${id}|${other.id}` : `${other.id}|${id}`; for (const w of links.get(key) ?? []) words.add(w); } return [...words]; };
  const names = new Set(members.map(p => fold(p.name)));
  const kept = new Set(members.filter(p => p.duplicate_resolution === 'keep_new').map(p => p.id));
  const start = duplicateRows.length;
  for (const p of members) {
    const evidence = evidenceFor(p.id);
    // Only the direct link to the kept profile counts. A chain through a third profile (for example a group tape shared
    // with someone else) once joined different people, and 28 such links had to be undone on live (2026-12-15).
    const direct = [...(links.get(p.id < keep.id ? `${p.id}|${keep.id}` : `${keep.id}|${p.id}`) ?? [])];
    const files = direct.filter(w => w.startsWith('same tape') || w.startsWith('same photo'));
    const named = direct.some(w => w.startsWith('same name') || w.startsWith('same supplied') || w.startsWith('listed as'));
    const sameName = fold(p.name) === fold(keep.name);
    // certain: a direct shared file plus the same (folded) name or another direct identity signal. likely: a direct name
    // rule only. check: anything else (a different name, only a chain, or someone earlier marked "Different person").
    let cls = files.length && (sameName || named) ? 'certain' : named ? 'likely' : 'check';
    if (kept.size) cls = 'check';
    const isKeep = p.id === keep.id;
    if (!isKeep) counts[cls]++;
    duplicateRows.push([gid, cls, isKeep ? 'keep (representative)' : cls === 'check' ? 'none until a person checks' : `link into ${keep.id}`,
      p.id, p.name ?? '', isKeep ? '' : keep.id, isKeep ? '' : keep.name ?? '',
      [...evidence, ...(names.size > 1 ? ['names differ in the group'] : []), ...(kept.has(p.id) ? ['earlier marked Different person'] : [])].join('; '),
      p.reviewed ? 'yes' : 'no', tapes(p), new Set(p.photo_sha ?? []).size, link(p.id), cls === 'certain' ? '' : members.map(m => m.id).join(' '), '']);
  }
  const others = duplicateRows.slice(start).filter(row => !row[2].startsWith('keep'));
  const groupClass = ['certain', 'likely', 'check'].find(c => others.some(row => row[1] === c)) ?? 'check';
  for (const row of duplicateRows.slice(start)) if (row[2].startsWith('keep')) { row[1] = groupClass; if (groupClass !== 'certain') row[12] = members.map(m => m.id).join(' '); }
}
writeFileSync(`${OUT}/duplicates-review.csv`, csv([['group', 'class', 'proposed_action', 'candidate_id', 'name', 'keep_candidate_id', 'keep_name', 'evidence',
  'reviewed', 'tapes', 'photos', 'profile_link', 'contact_sheet_ids', 'approve (yes/no)'], ...duplicateRows]));

// 2. Names ----------------------------------------------------------------------------------------------------------
const nameRows = [];
const PARTICLES = new Set(['el', 'al', 'abd', 'abu', 'abou', 'bin', 'ben', 'de', 'da', 'del', 'la', 'le', 'van', 'von']);
const titleWord = word => word.split(/([-'])/u).map(part => PARTICLES.has(part) ? part : /^[a-z]+$/u.test(part) || /^[A-Z]{2,}$/u.test(part) ? part[0].toUpperCase() + part.slice(1).toLowerCase() : part).join('');
for (const p of people.filter(active)) {
  const name = p.name ?? '';
  if (name) {
    const issues = []; let proposed = name.replace(/\s+/gu, ' ').trim();
    if (proposed !== name) issues.push('extra spaces');
    const family = /\b(family|mother|father|daughter|son|sons|kids|brothers|sisters|twins|siblings)\b/iu.test(name);
    if (family) { nameRows.push([p.id, name, 'name', name, '', 'a family or group profile', 'none (a group profile)', 'library profile', '']); continue; }
    if (/\+|&|\band\b|\bو /u.test(name)) issues.push('two people in one profile?');
    if (/[0-9_*#@()[\]{}<>|\\/]|^[.,\-]|[.,\-]$/u.test(proposed)) issues.push('stray characters');
    if (proposed.split(' ').some(w => /^[A-Za-z]$/u.test(w))) issues.push('single letter');
    if (LATIN.test(proposed) && ARABIC.test(proposed)) issues.push('mixed Arabic and Latin letters');
    if (LATIN.test(proposed) && !ARABIC.test(proposed)) {
      const cased = proposed.split(' ').map(titleWord).join(' ');
      if (cased !== proposed) { issues.push(proposed === proposed.toUpperCase() ? 'all capitals' : 'lower-case word'); proposed = cased; }
    }
    const autoOnly = issues.every(i => ['extra spaces', 'all capitals', 'lower-case word'].includes(i));
    if (issues.length) nameRows.push([p.id, name, 'name', name, autoOnly ? proposed : '', issues.join('; '), autoOnly ? 'fix (staff entry; original stays visible)' : 'check', 'library profile', '']);
    if (ARABIC.test(name) && !LATIN.test(name) && !p.name_ar)
      nameRows.push([p.id, name, 'name_ar', '', name.replace(/\s+/gu, ' ').trim(), 'Arabic name in the English name field; name_ar empty', 'copy to name_ar (English name stays as is)', 'library profile', '']);
  }
  if (p.name_ar && LATIN.test(p.name_ar) && !ARABIC.test(p.name_ar)) {
    const copy = fold(p.name_ar) === fold(name);
    // A copy of the English name says nothing; another Latin spelling still helps search, so it becomes an alias first.
    const close = !copy && name && nameTokens(fold(p.name_ar)).some(w => nameTokens(fold(name)).some(l => nameMatchWord(w, l, nameSkeleton(w), nameSkeleton(l)).sim >= 0.6));
    nameRows.push([p.id, name, 'name_ar', p.name_ar, name ? '' : p.name_ar, copy ? 'name_ar is a copy of the English name (archive import)' : close ? 'name_ar holds another Latin spelling of the name' : 'name_ar holds a different Latin name',
      !name ? 'move to name' : copy ? 'clear name_ar (it stays visible as the source value)' : close ? 'add as an alias to this person, then clear name_ar' : 'check', 'library profile', '']);
  }
}
// The client deck as a source: its Arabic spelling for people whose profile has no Arabic name.
for (const row of testSet) {
  const p = byId.get(row.expected);
  if (!p || !active(p) || !ARABIC.test(row.deck) || LATIN.test(row.deck)) continue;
  if (!p.name_ar) nameRows.push([p.id, p.name ?? '', 'name_ar', '', row.deck.trim(), 'the client deck (Floward NY) gives this Arabic name', 'set name_ar (staff entry, source: client deck)', 'client deck', '']);
}
for (const row of testSet.filter(r => /typo/iu.test(r.note))) {
  for (const prefix of row.note.match(/\b[0-9a-f]{8}\b/gu) ?? []) { const p = people.find(x => x.id.startsWith(prefix)); if (p) nameRows.push([p.id, p.name ?? '', 'name', p.name ?? '', '', `deck test set: possible typo of "${row.deck}"`, 'check', 'deck test set', '']); }
}
writeFileSync(`${OUT}/names-review.csv`, csv([['candidate_id', 'name', 'field', 'current', 'proposed', 'issue', 'proposed_action', 'source', 'approve (yes/no)'], ...nameRows]));

// 3. Aliases --------------------------------------------------------------------------------------------------------
const gate = JSON.parse(readFileSync('.local/c17-eval/gate.json', 'utf8')).rows;
const today = new Map(gate.map(r => [r.name, r]));
// A word that is itself a common first/family name in the library is a different name, not a spelling (Mohamed ≠ Mahmoud).
const wordCount = new Map();
for (const p of people.filter(active)) for (const w of new Set(nameTokens(fold(p.name)))) wordCount.set(w, (wordCount.get(w) ?? 0) + 1);
const aliasRows = []; const wordPairs = new Map();
for (const row of testSet) {
  const p = byId.get(row.expected); if (!p || !active(p)) continue;
  const variants = [row.deck, ...(/variants?:/u.test(row.note) ? row.note.replace(/^.*variants?:\s*/u, '').split(',').map(v => v.replace(/\bx\d+\b/u, '').trim()) : [])];
  for (const variant of variants.filter(Boolean)) {
    const deckFold = fold(variant); const libFold = fold(p.name); const arFold = fold(p.name_ar);
    if (!deckFold || deckFold === libFold || deckFold === arFold) continue;
    const g = today.get(row.deck); const top = g?.result?.rows?.[0];
    const found = top?.id === p.id || top?.other?.some(o => o.id === p.id);
    const now = found ? `first, ${top.match.confidence}` : g ? 'not first' : 'not run';
    const deckWords = nameTokens(deckFold); const libWords = nameTokens(ARABIC.test(variant) ? arFold || libFold : libFold);
    const missing = libWords.length > deckWords.length;
    const pairs = []; let different = false; let unmatched = false;
    for (const w of deckWords) {
      if (libWords.includes(w)) continue;
      const best = libWords.map(l => ({ l, m: nameMatchWord(w, l, nameSkeleton(w), nameSkeleton(l)) })).sort((a, b) => b.m.sim - a.m.sim)[0];
      if (!best || best.m.sim < 0.5) { unmatched = true; continue; }
      if ((wordCount.get(w) ?? 0) >= 20 && (wordCount.get(best.l) ?? 0) >= 20 && nameSkeleton(w) !== nameSkeleton(best.l)) different = true;
      pairs.push(`${w}→${best.l}`);
      if (!best.m.strong && !ARABIC.test(w)) { const key = `${w}|${best.l}`; wordPairs.set(key, [...(wordPairs.get(key) ?? []), p.id]); }
    }
    const kind = ARABIC.test(variant) && !p.name_ar ? null : different ? 'different name' : unmatched ? 'different words' : missing && !pairs.length ? 'shorter form' : missing ? 'spelling + shorter form' : 'spelling';
    if (!kind) continue; // handled in names-review (name_ar from the deck)
    const propose = kind === 'spelling' || (kind === 'spelling + shorter form' && now !== 'first, matched');
    aliasRows.push(['person', p.id, p.name ?? '', variant, kind, pairs.join(' '), now,
      kind === 'different name' || kind === 'different words' ? 'no (a different name)' : propose ? 'add alias to this person' : 'optional (search already finds them)', 'deck test set', '']);
  }
}
for (const [key, ids] of wordPairs) {
  const [w, l] = key.split('|');
  const common = (wordCount.get(w) ?? 0) >= 20 && (wordCount.get(l) ?? 0) >= 20;
  aliasRows.push(['word (global)', '', '', `${w} = ${l}`, 'word spelling', `${ids.length} deck name(s)`, '', common ? 'no (both are common names: likely different)' : 'check: true same-name spelling only', 'deck test set', '']);
}
writeFileSync(`${OUT}/aliases-review.csv`, csv([['scope', 'candidate_id', 'name', 'alias', 'kind', 'word_pairs', 'search_today', 'proposed_action', 'source', 'approve (yes/no)'], ...aliasRows]));

const summary = {
  generated_at: new Date().toISOString(), container, profiles_active: people.filter(active).length,
  duplicates: { groups: groupNo, rows: duplicateRows.length, to_link: { certain: counts.certain, likely: counts.likely }, check: counts.check },
  names: nameRows.reduce((acc, r) => { acc[r[6]] = (acc[r[6]] ?? 0) + 1; return acc; }, {}),
  aliases: aliasRows.reduce((acc, r) => { acc[`${r[0]}: ${r[7]}`] = (acc[`${r[0]}: ${r[7]}`] ?? 0) + 1; return acc; }, {}),
};
writeFileSync(`${OUT}/summary.json`, JSON.stringify(summary, null, 2) + '\n');
console.log(JSON.stringify(summary, null, 2));
