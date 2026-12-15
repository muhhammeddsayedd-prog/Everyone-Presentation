// c17: scores the Cast Library search against the Floward NY test set (tests/fixtures/match-names-floward-ny.tsv).
// Runs public.eps_search_candidates once per deck name on a THROWAWAY local replica that holds the name-only snapshot
// (development/c17/load-snapshot.sh), as the seeded internal reader. Never point it at a shared or live database.
//
//   node tools/match-names-eval.mjs [--container eps-c17-search-replica] [--label baseline] [--gate]
//
// Prints aggregate metrics only; per-name ids are written to .local/c17-eval/<label>.json (git-ignored).
// --gate exits 1 when any confident match is wrong or first place is below 95% (the c17 pass criteria).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import console from 'node:console';
import process from 'node:process';
import { URL } from 'node:url';

const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const container = opt('container', 'eps-c17-search-replica');
const label = opt('label', 'run');
const gate = args.includes('--gate');
const reader = 'c1700000-0000-4000-8000-000000000001';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');

const fixture = readFileSync(path.join(root, 'tests/fixtures/match-names-floward-ny.tsv'), 'utf8')
  .split('\n').filter(line => line && !line.startsWith('#')).slice(1)
  .map((line, i) => {
    const [name, expected, cls, dups, namesakes, options] = line.split('\t');
    const list = value => (value ?? '').split(',').filter(Boolean);
    return { i, name, expected, cls, dups: list(dups), namesakes: list(namesakes), options: list(options) };
  });

const sql = String.raw`
\set ON_ERROR_STOP on
select set_config('request.jwt.claims', json_build_object('sub','${reader}','role','authenticated')::text, false) \g /dev/null
select set_config('request.jwt.claim.sub', '${reader}', false) \g /dev/null
create temp table eval_in as select (e->>'i')::int i, e->>'q' q from jsonb_array_elements(convert_from(pg_read_binary_file('/tmp/c17-eval.json'),'UTF8')::jsonb) e;
create temp table eval_out(i int, ms numeric, body jsonb, tiers jsonb, n01 int);
do $eval$declare r record; t0 timestamptz; b jsonb; begin
 for r in select * from eval_in order by i loop
  t0 := clock_timestamp();
  b := public.eps_search_candidates(jsonb_build_object('q', r.q, 'limit', 10));
  insert into eval_out(i, ms, body) values (r.i, extract(epoch from clock_timestamp() - t0) * 1000, b);
  -- Today's tiers for the rows returned, and how many distinct active names reach tier 0/1 (the audit's safe rule).
  update eval_out o set
   tiers = (select jsonb_object_agg(k.id, k.tier) from eps.cast_library_ranked(jsonb_build_object('q', r.q)) k
     where k.id in (select (d->>'id')::uuid from jsonb_array_elements(b->'data') d)),
   n01 = (select count(distinct eps.name_search_norm(c.facts->>'name')) from eps.cast_library_ranked(jsonb_build_object('q', r.q)) k
     join eps.candidates c on c.id = k.id where k.tier <= 1 and c.archived_at is null and c.merged_into_candidate_id is null)
  where o.i = r.i;
 end loop;
end$eval$;
\copy (select jsonb_build_object('i', i, 'ms', round(ms), 'n01', n01, 'rows', coalesce((select jsonb_agg(jsonb_build_object('id', d->>'id', 'match', d->'match', 'other', d->'other_profiles', 'tier', (tiers->>(d->>'id'))::int) order by n) from jsonb_array_elements(body->'data') with ordinality x(d, n)), '[]'::jsonb)) from eval_out order by i) to stdout
`;

const work = path.join(tmpdir(), `c17-eval-${process.pid}`);
mkdirSync(work, { recursive: true });
writeFileSync(path.join(work, 'names.json'), JSON.stringify(fixture.map(f => ({ i: f.i, q: f.name }))));
writeFileSync(path.join(work, 'eval.sql'), sql);
const docker = (...cmd) => {
  const out = spawnSync('docker', cmd, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, MSYS_NO_PATHCONV: '1' } });
  if (out.status !== 0) throw new Error(`docker ${cmd.slice(0, 2).join(' ')} failed: ${out.stderr}`);
  return out.stdout;
};
docker('cp', path.join(work, 'names.json'), `${container}:/tmp/c17-eval.json`);
docker('cp', path.join(work, 'eval.sql'), `${container}:/tmp/c17-eval.sql`);
const started = Date.now();
const output = docker('exec', container, 'psql', '-U', 'supabase_admin', '-d', 'postgres', '-q', '-At', '-f', '/tmp/c17-eval.sql');
docker('exec', container, 'rm', '-f', '/tmp/c17-eval.json', '/tmp/c17-eval.sql');
const results = output.split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line));
if (results.length !== fixture.length) throw new Error(`Expected ${fixture.length} results, got ${results.length}.`);

// A row "is" the expected person when its id, or any profile folded into its duplicate group, is the expected id or a
// listed same-person duplicate.
// After Part D merges, an expected profile may now be linked into another one: that profile is the same person.
const linked = new Map(docker('exec', container, 'psql', '-U', 'supabase_admin', '-d', 'postgres', '-q', '-At', '-F', ',', '-c',
  'select id, merged_into_candidate_id from eps.candidates where merged_into_candidate_id is not null').split('\n').filter(Boolean).map(line => line.split(',')));
const ids = row => [row.id, ...(Array.isArray(row.other) ? row.other.map(o => (typeof o === 'string' ? o : o.id)) : [])];
const people = f => [f.expected, ...f.dups].filter(Boolean).flatMap(prefix => [prefix, ...[...linked].filter(([source]) => source.startsWith(prefix)).map(([, target]) => target)]);
const isPerson = (row, f) => row && ids(row).some(id => people(f).some(p => id.startsWith(p)));
const hasConfidence = results.some(r => r.rows.some(row => row.match && row.match.confidence));
const rules = hasConfidence
  ? { confidence: (r) => r.rows[0]?.match?.confidence === 'matched' }
  : { 'tier0': (r) => r.rows[0]?.tier === 0, 'tier0+only-name': (r) => r.rows[0]?.tier === 0 && r.n01 === 1 };

const matched = fixture.filter(f => f.cls === 'matched');
const byI = new Map(results.map(r => [r.i, r]));
const first = matched.filter(f => isPerson(byI.get(f.i).rows[0], f)).length;
const firstExact = matched.filter(f => byI.get(f.i).rows[0]?.id === f.expected).length;
const top3 = matched.filter(f => byI.get(f.i).rows.slice(0, 3).some(row => isPerson(row, f))).length;
const returned = matched.filter(f => byI.get(f.i).rows.some(row => isPerson(row, f))).length;
const ms = results.map(r => r.ms);
const report = {
  label, rows: fixture.length, matched: matched.length, none: fixture.filter(f => f.cls === 'none').length, ambiguous: fixture.filter(f => f.cls === 'ambiguous').length,
  first_place: `${first}/${matched.length} (${(100 * first / matched.length).toFixed(1)}%)`,
  first_place_exact_profile: `${firstExact}/${matched.length} (${(100 * firstExact / matched.length).toFixed(1)}%)`,
  top3: `${top3}/${matched.length}`, returned_in_top10: `${returned}/${matched.length}`,
  none_with_results: fixture.filter(f => f.cls === 'none' && byI.get(f.i).rows.length).length,
  search_ms: { mean: Math.round(ms.reduce((a, b) => a + b, 0) / ms.length), max: Math.max(...ms), wall_s: Math.round((Date.now() - started) / 1000) },
  confident: {},
};
for (const [rule, isConfident] of Object.entries(rules)) {
  const tally = { right: 0, wrong_person: 0, not_in_library: 0, ambiguous: 0 };
  for (const f of fixture) {
    const r = byI.get(f.i);
    if (!isConfident(r)) continue;
    if (f.cls === 'matched') tally[isPerson(r.rows[0], f) ? 'right' : 'wrong_person']++;
    else tally[f.cls === 'none' ? 'not_in_library' : 'ambiguous']++;
  }
  const wrong = tally.wrong_person + tally.not_in_library + tally.ambiguous;
  report.confident[rule] = { ...tally, confident_wrong: wrong, matched_share: `${tally.right}/${matched.length} (${(100 * tally.right / matched.length).toFixed(1)}%)` };
}
if (hasConfidence) {
  const levels = {};
  for (const r of results) { const c = r.rows[0]?.match?.confidence ?? 'not_found'; levels[c] = (levels[c] ?? 0) + 1; }
  report.confidence_levels = levels;
}

mkdirSync(path.join(root, '.local/c17-eval'), { recursive: true });
writeFileSync(path.join(root, `.local/c17-eval/${label}.json`), JSON.stringify({ report, rows: fixture.map(f => ({ ...f, result: byI.get(f.i) })) }, null, 1));
console.log(JSON.stringify(report, null, 2));

if (gate) {
  const rule = report.confident.confidence;
  const failures = [];
  if (!rule) failures.push('results carry no match.confidence');
  else if (rule.confident_wrong > 0) failures.push(`${rule.confident_wrong} confident wrong`);
  if (first / matched.length < 0.95) failures.push(`first place ${(100 * first / matched.length).toFixed(1)}% < 95%`);
  if (failures.length) { console.error(`search accuracy gate FAILED: ${failures.join('; ')}`); process.exitCode = 1; }
  else console.log('search accuracy gate passed');
}
