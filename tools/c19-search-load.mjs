// c19 S2: load test for the Cast Library search. Re-runnable; prints aggregate numbers only (no names, no ids).
//
// Two phases, each repeated --rounds times:
//   A. --single N (default 20) single name searches at once (find_people q / eps_search_candidates, limit 10);
//   B. --batches N (default 6) list searches at once, --batch-size names each (default 40; find_people names /
//      eps_search_candidates_batch).
// The names are the Floward NY deck (tests/fixtures/match-names-floward-ny.tsv), as one user (the agents of one room share
// a Studio account, the worst case for the per-user search limit).
//
// Database mode (default), on a THROWAWAY local replica that holds the c17 name-only snapshot, as the seeded reader:
//   node tools/c19-search-load.mjs --container eps-c19-search-snap [--rounds 3] [--statement-timeout 8s]
// Each call is its own psql connection with the live statement_timeout of the authenticated role (8 s). A call the
// database refuses with SEARCH_BUSY (c19 per-user search slots, m 20261216190000) is retried the way the Studio server
// does (a short jittered wait, at most --queue-ms), then counted as rate_limited.
//
// API mode, against a preview (never production without the owner's yes), with a signed-in bearer token:
//   EPS_TOKEN=... node tools/c19-search-load.mjs --api https://<preview-host> --workspace <workspace id> [--rounds 1]
// Calls GET /api/v1/workspaces/{id}/people (q, or names) and counts statuses, DATABASE_BUSY and RATE_LIMITED.
//
// --json <file> writes the report as JSON as well.
import { readFileSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import console from 'node:console';
import process from 'node:process';
import { URL } from 'node:url';

const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const container = opt('container', 'eps-c19-search-snap');
const api = opt('api', null);
const workspace = opt('workspace', null);
const rounds = Number(opt('rounds', '3'));
const singles = Number(opt('single', '20'));
const batches = Number(opt('batches', '6'));
const batchSize = Number(opt('batch-size', '40'));
const statementTimeout = opt('statement-timeout', '8s');
const queueMs = Number(opt('queue-ms', '2500'));
const jsonOut = opt('json', null);
const reader = 'c1700000-0000-4000-8000-000000000001';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/u, '$1')), '..');

const names = readFileSync(path.join(root, 'tests/fixtures/match-names-floward-ny.tsv'), 'utf8')
  .split('\n').filter(line => line && !line.startsWith('#')).slice(1).map(line => line.split('\t')[0].trim()).filter(Boolean);
if (names.length < Math.max(singles, batchSize)) throw new Error('The deck fixture has too few names.');

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const percentile = (values, p) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p / 100 * sorted.length) - 1))];
};
const lit = value => `'${String(value).replace(/'/gu, "''")}'`;

/** One database call in its own connection: { ms (server time), wall, outcome: ok | timeout | busy | error }. */
function databaseCall(statement) {
  const sql = [
    '\\set ON_ERROR_STOP on',
    `set statement_timeout=${lit(statementTimeout)};`,
    `select set_config('request.jwt.claims', json_build_object('sub',${lit(reader)},'role','authenticated')::text, false) \\g /dev/null`,
    `select set_config('request.jwt.claim.sub', ${lit(reader)}, false) \\g /dev/null`,
    'select clock_timestamp() as t0 \\gset',
    `${statement} \\g /dev/null`,
    "select 'ms=' || round(extract(epoch from clock_timestamp() - :'t0'::timestamptz) * 1000);",
  ].join('\n') + '\n';
  return new Promise(resolve => {
    const started = Date.now();
    const child = spawn('docker', ['exec', '-i', container, 'psql', '-U', 'supabase_admin', '-d', 'postgres', '-q', '-At'], { env: { ...process.env, MSYS_NO_PATHCONV: '1' } });
    let out = ''; let err = '';
    child.stdout.on('data', data => { out += data; });
    child.stderr.on('data', data => { err += data; });
    child.on('close', code => {
      const ms = Number((/ms=(\d+)/u.exec(out) ?? [])[1]);
      const outcome = code === 0 ? 'ok' : /57014|statement timeout/u.test(err) ? 'timeout' : /SEARCH_BUSY/u.test(err) ? 'busy' : 'error';
      resolve({ ms: Number.isFinite(ms) ? ms : null, wall: Date.now() - started, outcome, error: outcome === 'error' ? err.trim().split('\n')[0].slice(0, 200) : undefined });
    });
    child.stdin.end(sql);
  });
}

/** The Studio server's handling of SEARCH_BUSY: wait 150-400 ms and try again, for at most queueMs in all. */
async function queued(call) {
  const started = Date.now(); let attempts = 0; let result;
  for (;;) {
    attempts += 1; result = await call();
    if (result.outcome !== 'busy' || Date.now() - started > queueMs) break;
    await sleep(150 + Math.floor(Math.random() * 250));
  }
  return { ...result, outcome: result.outcome === 'busy' ? 'rate_limited' : result.outcome, attempts, total: Date.now() - started };
}

async function apiCall(query) {
  const token = process.env.EPS_TOKEN;
  if (!token) throw new Error('Set EPS_TOKEN to a signed-in bearer token for the preview.');
  const started = Date.now();
  const response = await fetch(`${api.replace(/\/$/u, '')}/api/v1/workspaces/${encodeURIComponent(workspace)}/people?${new URLSearchParams(query)}`,
    { headers: { Authorization: `Bearer ${token}` } });
  const body = await response.json().catch(() => ({}));
  const code = body?.error?.code;
  const outcome = response.ok ? 'ok' : code === 'DATABASE_BUSY' || body?.error?.details?.database_code === '57014' ? 'timeout' : code === 'RATE_LIMITED' ? 'rate_limited' : 'error';
  return { ms: Date.now() - started, wall: Date.now() - started, total: Date.now() - started, outcome, attempts: 1, status: response.status,
    retry_after_seconds: body?.error?.details?.retry_after_seconds, error: outcome === 'error' ? `${response.status} ${code ?? ''}`.trim() : undefined };
}

const single = i => {
  const q = names[i % names.length];
  return api ? apiCall({ q, limit: '10' })
    : queued(() => databaseCall(`select public.eps_search_candidates(jsonb_build_object('q', ${lit(q)}, 'limit', 10))`));
};
const batch = i => {
  const list = Array.from({ length: batchSize }, (_, k) => names[(i * batchSize + k) % names.length]);
  return api ? apiCall({ names: JSON.stringify(list) })
    : queued(() => databaseCall(`select public.eps_search_candidates_batch(${lit(JSON.stringify(list))}::jsonb, '{}'::jsonb)`));
};

function summarise(label, results) {
  const time = results.map(row => row.total ?? row.wall);
  const server = results.filter(row => row.outcome === 'ok' && row.ms !== null).map(row => row.ms);
  const count = outcome => results.filter(row => row.outcome === outcome).length;
  return { phase: label, calls: results.length, ok: count('ok'), timeouts_57014: count('timeout'), rate_limited: count('rate_limited'), other_errors: count('error'),
    errors: [...new Set(results.filter(row => row.error).map(row => row.error))].slice(0, 5),
    queued_calls: results.filter(row => (row.attempts ?? 1) > 1).length,
    p50_ms: percentile(time, 50), p95_ms: percentile(time, 95), max_ms: Math.max(...time),
    server_p50_ms: percentile(server, 50), server_p95_ms: percentile(server, 95) };
}

const report = { mode: api ? 'api' : 'database', target: api ? new URL(api).host : container, rounds, statement_timeout: api ? 'server' : statementTimeout,
  started_at: new Date().toISOString(), phases: [] };
if (!api) await databaseCall("select public.eps_search_candidates('{\"q\":\"warm up\",\"limit\":1}'::jsonb)");
const all = { single: [], batch: [] };
for (let round = 0; round < rounds; round += 1) {
  all.single.push(...await Promise.all(Array.from({ length: singles }, (_, i) => single(round * singles + i))));
  all.batch.push(...await Promise.all(Array.from({ length: batches }, (_, i) => batch(round * batches + i))));
}
report.phases.push(summarise(`${singles} single searches at once`, all.single));
report.phases.push(summarise(`${batches} list searches of ${batchSize} names at once`, all.batch));
console.log(JSON.stringify(report, null, 2));
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(report, null, 2) + '\n');
