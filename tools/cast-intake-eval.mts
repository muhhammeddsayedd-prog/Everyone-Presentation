// c18: run the Bring-in-cast check (packages/domain checkCastFiles, the same code the API and Claude use) for a real
// folder against a THROWAWAY local replica holding the name-only snapshot. Never point it at a shared or live database.
//
//   node --import tsx tools/cast-intake-eval.mts --folder "<batch folder>" [--container eps-c18-snapshot]
//
// Reads every file once (sha256 for tapes; photos are matched by perceptual hash in the app, which this script does not
// compute). Prints aggregate numbers only; the per-person result goes to .local/c18-eval/check.json (git-ignored).
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import console from 'node:console';
import { checkCastFiles, parseCastIntakeCheck, fileKind, type CastIntakePorts } from '../packages/domain/src/cast-intake.ts';

const args = process.argv.slice(2);
const opt = (name: string, fallback?: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const folder = opt('folder'); if (!folder) throw new Error('--folder is required');
const container = opt('container', 'eps-c18-snapshot')!;
const reader = 'c1700000-0000-4000-8000-000000000001';
const work = path.join(tmpdir(), `c18-eval-${process.pid}`); mkdirSync(work, { recursive: true });
const env = { ...process.env, MSYS_NO_PATHCONV: '1' };
const docker = (...cmd: string[]) => {
  const out = spawnSync('docker', cmd, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, env });
  if (out.status !== 0) throw new Error(`docker ${cmd.slice(0, 2).join(' ')} failed: ${out.stderr}`);
  return out.stdout;
};
let calls = 0; const times: Record<string, number[]> = {};
/** One RPC as the seeded internal reader; the request travels as a file so no value is ever spliced into SQL text. */
function rpc(fn: string, request: unknown[]): unknown {
  const n = ++calls; const file = path.join(work, `req-${n}.json`);
  writeFileSync(file, JSON.stringify(request)); docker('cp', file, `${container}:/tmp/c18-req.json`);
  const sql = String.raw`
\set ON_ERROR_STOP on
select set_config('request.jwt.claims', json_build_object('sub','${reader}','role','authenticated')::text, false) \g /dev/null
select set_config('request.jwt.claim.sub', '${reader}', false) \g /dev/null
create temp table req as select convert_from(pg_read_binary_file('/tmp/c18-req.json'),'UTF8')::jsonb r;
grant select on req to authenticated;
set role authenticated;
\copy (select ${fn === 'lookup' ? `public.eps_cast_intake_lookup(r->0, r->1)` : `public.eps_search_candidates_batch(r->0, r->1)`} from req) to stdout
`;
  writeFileSync(path.join(work, 'call.sql'), sql); docker('cp', path.join(work, 'call.sql'), `${container}:/tmp/c18-call.sql`);
  const start = Date.now();
  const out = docker('exec', container, 'psql', '-U', 'supabase_admin', '-d', 'postgres', '-q', '-At', '-f', '/tmp/c18-call.sql');
  (times[fn] ??= []).push(Date.now() - start);
  return JSON.parse(out.trim().split('\n').at(-1)!.replace(/\\\\/gu, '\\'));
}

// 1. The listing, as the browser builds it (paths relative to the dropped folder, sha256 for tapes).
const started = Date.now(); const files: { path: string; size: number; sha256?: string }[] = [];
const walk = (dir: string) => { for (const name of readdirSync(dir)) { const full = path.join(dir, name); const s = statSync(full);
  if (s.isDirectory()) walk(full); else { const rel = path.relative(folder, full).split(path.sep).join('/');
    files.push({ path: rel, size: s.size, ...(fileKind(name) === 'tape' ? { sha256: createHash('sha256').update(readFileSync(full)).digest('hex') } : {}) }); } } };
walk(folder);
const listed = Date.now();

// 2. The check through the replica.
const ports: CastIntakePorts = {
  async searchNames(names) {
    const body = rpc('search', [names.map(n => ({ ref: n.ref, name: n.name })), { max_options: 3 }]) as { data: { ref: string; confidence: 'matched' | 'check' | 'not_found'; options: Record<string, unknown>[] }[] };
    return body.data.map(block => ({ ref: block.ref, confidence: block.confidence, options: block.options.map(o => ({ candidate_id: o.candidate_id as string, name: o.name as string | null,
      name_ar: o.name_ar as string | null, thumbnail_asset_id: o.thumbnail_asset_id as string | null, tape_count: o.tape_count as number })) }));
  },
  async lookup(list, ids) { return rpc('lookup', [list, ids]) as Awaited<ReturnType<CastIntakePorts['lookup']>>; },
};
const result = await checkCastFiles(parseCastIntakeCheck({ files }), ports);
const done = Date.now();

const out = path.resolve('.local/c18-eval'); mkdirSync(out, { recursive: true });
writeFileSync(path.join(out, 'check.json'), JSON.stringify(result, null, 1));
const reasons: Record<string, number> = {}; for (const p of result.people) for (const r of p.reasons) reasons[r] = (reasons[r] ?? 0) + 1;
console.log(JSON.stringify({ counts: result.counts, check_reasons: reasons, matched_by: {
  file: result.people.filter(p => p.matched_by.includes('file')).length, name: result.people.filter(p => p.matched_by.includes('name')).length },
  ms: { read_and_hash: listed - started, check: done - listed, per_call: times }, calls }, null, 1));
