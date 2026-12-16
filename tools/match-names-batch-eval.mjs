// c17 B4: the Floward NY deck (tests/fixtures/match-names-floward-ny.tsv) through the list search on a THROWAWAY local
// replica that holds the name-only snapshot, as the seeded internal reader. Never point it at a shared or live database.
//
//   node tools/match-names-batch-eval.mjs [--container eps-c17-m77] [--concurrency 12] [--gate]
//
// 1. Times public.eps_search_candidates_batch for the whole deck in calls of at most 100 names.
// 2. Compares every name's options with the first rows (tiers 0-4) of public.eps_search_candidates for the same name:
//    same people, order, match details and other profiles.
// 3. With --concurrency N: N list calls at once while N Library pages (no search, a name search, facet counts) load,
//    and counts statement time-outs (57014) and other errors.
// Prints aggregate numbers only; per-name differences go to .local/c17-eval/batch.json (git-ignored).
// --gate exits 1 when a call takes 5 s or more, any name differs, or any call times out.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import console from 'node:console';
import process from 'node:process';
import { URL } from 'node:url';

const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const container = opt('container', 'eps-c17-m77');
const concurrency = Number(opt('concurrency', '0'));
const gate = args.includes('--gate');
const reader = 'c1700000-0000-4000-8000-000000000001';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');

const fixture = readFileSync(path.join(root, 'tests/fixtures/match-names-floward-ny.tsv'), 'utf8')
  .split('\n').filter(line => line && !line.startsWith('#')).slice(1)
  .map((line, i) => ({ i, name: line.split('\t')[0] }));
const chunks = [];
for (let i = 0; i < fixture.length; i += 100) chunks.push(fixture.slice(i, i + 100));

const asReader = String.raw`
\set ON_ERROR_STOP on
select set_config('request.jwt.claims', json_build_object('sub','${reader}','role','authenticated')::text, false) \g /dev/null
select set_config('request.jwt.claim.sub', '${reader}', false) \g /dev/null
`;
const sql = asReader + String.raw`
create temp table deck as select (e->>'i')::int i, e->>'q' q from jsonb_array_elements(convert_from(pg_read_binary_file('/tmp/c17-batch.json'),'UTF8')::jsonb) e;
create temp table calls(n int, ms numeric, names int);
create temp table batch_out(i int, body jsonb);
create temp table single_out(i int, body jsonb);
-- A warm-up call (a pooled API connection is warm), then each chunk of at most 100 names.
select public.eps_search_candidates_batch('["warm up"]'::jsonb) \g /dev/null
do $b$declare c int; t0 timestamptz; b jsonb; begin
 for c in 0..(select max(i) from deck)/100 loop
  t0 := clock_timestamp();
  b := public.eps_search_candidates_batch((select jsonb_agg(q order by i) from deck where i/100 = c), '{}'::jsonb);
  insert into calls values (c + 1, extract(epoch from clock_timestamp() - t0) * 1000, jsonb_array_length(b->'data'));
  insert into batch_out select c * 100 + (n - 1)::int, x from jsonb_array_elements(b->'data') with ordinality t(x, n);
 end loop;
end$b$;
do $s$declare r record; begin
 for r in select * from deck order by i loop
  insert into single_out values (r.i, public.eps_search_candidates(jsonb_build_object('q', r.q, 'limit', 3)));
 end loop;
end$s$;
\copy (select jsonb_build_object('calls', (select jsonb_agg(jsonb_build_object('n', n, 'ms', round(ms), 'names', names) order by n) from calls))) to stdout
\copy (select jsonb_build_object('i', d.i, 'batch', (select coalesce(jsonb_agg(jsonb_build_object('id', o->>'candidate_id', 'match', o->'match', 'other', o->'other_profiles') order by n), '[]') from batch_out b cross join lateral jsonb_array_elements(b.body->'options') with ordinality t(o, n) where b.i = d.i), 'confidence', (select b.body->>'confidence' from batch_out b where b.i = d.i), 'single', (select coalesce(jsonb_agg(jsonb_build_object('id', x->>'id', 'match', x->'match', 'other', x->'other_profiles') order by n), '[]') from single_out s cross join lateral jsonb_array_elements(s.body->'data') with ordinality t(x, n) where s.i = d.i and (x->'match'->>'tier')::int < 5)) from deck d order by d.i) to stdout
`;

const work = path.join(tmpdir(), `c17-batch-${process.pid}`);
mkdirSync(work, { recursive: true });
writeFileSync(path.join(work, 'names.json'), JSON.stringify(fixture.map(f => ({ i: f.i, q: f.name }))));
writeFileSync(path.join(work, 'batch.sql'), sql);
const env = { ...process.env, MSYS_NO_PATHCONV: '1' };
const docker = (...cmd) => {
  const out = spawnSync('docker', cmd, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env });
  if (out.status !== 0) throw new Error(`docker ${cmd.slice(0, 2).join(' ')} failed: ${out.stderr}`);
  return out.stdout;
};
docker('cp', path.join(work, 'names.json'), `${container}:/tmp/c17-batch.json`);
docker('cp', path.join(work, 'batch.sql'), `${container}:/tmp/c17-batch.sql`);
const output = docker('exec', container, 'psql', '-U', 'supabase_admin', '-d', 'postgres', '-q', '-At', '-f', '/tmp/c17-batch.sql');
const lines = output.split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line));
const calls = lines[0].calls;
const rows = lines.slice(1);
if (rows.length !== fixture.length) throw new Error(`Expected ${fixture.length} names, got ${rows.length}.`);

// The single search orders by tier first, so its first 3 rows at tiers 0-4 are exactly the list's (up to 3) options.
const differs = rows.filter(r => JSON.stringify(r.batch) !== JSON.stringify(r.single)
  || (r.batch[0]?.match?.confidence ?? 'not_found') !== r.confidence);
const report = {
  names: fixture.length,
  calls: calls.length,
  call_ms: calls.map(c => c.ms),
  max_call_ms: Math.max(...calls.map(c => c.ms)),
  names_per_call: calls.map(c => c.names),
  same_as_single_search: `${rows.length - differs.length}/${rows.length}`,
  confidence: rows.reduce((acc, r) => ({ ...acc, [r.confidence]: (acc[r.confidence] ?? 0) + 1 }), {}),
};

if (concurrency > 0) {
  // N list calls and N Library loads at once, each in its own connection.
  const load = [
    `select public.eps_search_candidates_batch((select jsonb_agg(e->>'q') from jsonb_array_elements(convert_from(pg_read_binary_file('/tmp/c17-batch.json'),'UTF8')::jsonb) e where (e->>'i')::int < 100), '{}'::jsonb) \\g /dev/null`,
    `select public.eps_search_candidates('{"limit":48}'::jsonb) \\g /dev/null`,
    `select public.eps_search_candidates('{"q":"mohamed","limit":48}'::jsonb) \\g /dev/null`,
    `select public.eps_candidate_facets('{}'::jsonb) \\g /dev/null`,
  ];
  const once = (statement) => new Promise(resolve => {
    const child = spawn('docker', ['exec', '-i', container, 'psql', '-U', 'supabase_admin', '-d', 'postgres', '-q', '-At'], { env });
    let err = '';
    child.stderr.on('data', d => { err += d; });
    child.on('close', code => resolve({ code, timeout: /57014|statement timeout/.test(err), busy: /SEARCH_BUSY/.test(err), err: err.trim().split('\n')[0] }));
    child.stdin.end(`${asReader}${statement}\n`);
  });
  // c19 (m 20261216190000): an account runs at most 6 searches at once; the Studio server waits and tries again when
  // the database answers SEARCH_BUSY, and so does this check (the wait counts in the call's time).
  const run = async (statement) => {
    const started = Date.now(); let queued = 0; let result;
    while ((result = await once(statement)).busy && Date.now() - started < 60_000) { queued += 1; await new Promise(r => setTimeout(r, 150 + Math.floor(Math.random() * 250))); }
    return { ...result, ms: Date.now() - started, queued };
  };
  const jobs = [];
  for (let n = 0; n < concurrency; n++) jobs.push(run(load[0]), run(load[1 + (n % 3)]));
  const done = await Promise.all(jobs);
  const batchRuns = done.filter((_, k) => k % 2 === 0);
  report.concurrent = {
    list_calls: batchRuns.length, library_calls: done.length - batchRuns.length,
    timeouts_57014: done.filter(d => d.timeout).length,
    queued_retries: done.reduce((sum, d) => sum + (d.queued ?? 0), 0),
    other_errors: done.filter(d => d.code !== 0 && !d.timeout).map(d => d.err),
    list_call_ms_max: Math.max(...batchRuns.map(d => d.ms)),
    library_call_ms_max: Math.max(...done.filter((_, k) => k % 2 === 1).map(d => d.ms)),
  };
}
docker('exec', container, 'rm', '-f', '/tmp/c17-batch.json', '/tmp/c17-batch.sql');

mkdirSync(path.join(root, '.local/c17-eval'), { recursive: true });
writeFileSync(path.join(root, '.local/c17-eval/batch.json'), JSON.stringify({ report, differs }, null, 1));
console.log(JSON.stringify(report, null, 2));
if (gate) {
  const failures = [];
  if (calls.length > 3) failures.push(`${calls.length} calls`);
  if (report.max_call_ms >= 5000) failures.push(`a call took ${report.max_call_ms} ms`);
  if (differs.length) failures.push(`${differs.length} names differ from the single search`);
  if (report.concurrent && (report.concurrent.timeouts_57014 || report.concurrent.other_errors.length)) failures.push('errors under concurrent use');
  if (failures.length) { console.error(`list search gate FAILED: ${failures.join('; ')}`); process.exitCode = 1; }
  else console.log('list search gate passed');
}
