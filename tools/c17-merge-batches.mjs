#!/usr/bin/env node
// c17 Part D: link the owner-approved duplicate profiles (certain + likely rows of tmp/cast-cleanup/duplicates-review.csv)
// through the normal "Link to this profile" path (public.eps_resolve_candidate_duplicate -> eps.cast_link_duplicate), in
// batches of at most 50, with a before/after state for every batch and a tested undo. Nothing here talks to a database:
// it only writes SQL files into the git-ignored tmp/cast-cleanup/merge/ folder. Running them is a separate, approved step.
//
//   node tools/c17-merge-batches.mjs plan                                  -> batches.json + batches.csv
//   node tools/c17-merge-batches.mjs apply --batch 1 --actor <uuid> --run <id>  -> apply-01.sql
//       The apply file is one transaction. It returns one JSON row: {batch, run, merged, skipped, before, after}.
//       Save that row as result-01.json: it is the before-state file and the input of the undo.
//   node tools/c17-merge-batches.mjs undo --batch 1 --result <result-01.json> -> undo-01.sql
//       The undo restores every row the merge changed (profiles, tapes, photos, labels, project picks, assignments) to
//       its before value, refuses to run if any of those rows changed again after the merge, and never deletes a row.
//
// Privacy: the files hold candidate ids, names and database rows of those people; they stay in tmp/ (git-ignored).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';

const ROOT = new URL('..', import.meta.url);
const OUT = new URL('tmp/cast-cleanup/merge/', ROOT);
const REVIEW = new URL('tmp/cast-cleanup/duplicates-review.csv', ROOT);
const BATCH_MAX = 50;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

// Rows a link can change, by table: how to find them from the batch's people (sources + kept profiles).
// History tables (audit_events, assignment_change_events, idempotency_records) are kept as they are.
export const STATE_TABLES = [
  ['candidates', 'id', 'id = any(ids)'],
  ['candidate_media', 'id', 'candidate_id = any(ids)'],
  ['candidate_photos', 'id', 'candidate_id = any(ids)'],
  ['candidate_attributes', 'candidate_id', 'candidate_id = any(ids)'],
  ['candidate_profiles', 'candidate_id', 'candidate_id = any(ids)'],
  ['candidate_profile_values', 'id', 'candidate_id = any(ids)'],
  ['candidate_support', 'id', 'candidate_id = any(ids)'],
  ['candidate_observation_media', 'id', 'candidate_id = any(ids)'],
  ['workspace_candidates', 'id', 'candidate_id = any(ids)'],
  ['assignments', 'id', 'workspace_id = any(spaces)'],
  ['slots', 'id', 'workspace_id = any(spaces)'],
];

function parseCsv(text) {
  const rows = []; let row = []; let cell = ''; let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i += 1; } else if (ch === '"') quoted = false; else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; } else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; } else if (ch !== '\r') cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  const [head, ...body] = rows;
  return body.map(r => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}
const csv = rows => rows.map(r => r.map(c => { const t = String(c ?? ''); return /[",\n]/u.test(t) ? `"${t.replace(/"/gu, '""')}"` : t; }).join(',')).join('\n') + '\n';
const pad = n => String(n).padStart(2, '0');
const sqlText = value => `'${String(value).replace(/'/gu, "''")}'`;
const dollar = (tag, body) => { if (body.includes(`$${tag}$`)) throw new Error('quote tag clash'); return `$${tag}$${body}$${tag}$`; };
function arg(name) { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; }

// Approved pairs: every certain/likely "link into" row; groups are never split across batches.
export function planBatches(reviewRows) {
  const groups = new Map();
  for (const row of reviewRows) {
    if (!['certain', 'likely'].includes(row.class) || !row.proposed_action.startsWith('link into ')) continue;
    if (!UUID.test(row.candidate_id) || !UUID.test(row.keep_candidate_id) || row.candidate_id === row.keep_candidate_id) throw new Error(`bad row ${row.group}`);
    const list = groups.get(row.group) ?? [];
    list.push({ group: row.group, class: row.class, source: row.candidate_id, source_name: row.name, target: row.keep_candidate_id, target_name: row.keep_name });
    groups.set(row.group, list);
  }
  const sources = new Set(); const targets = new Set();
  for (const list of groups.values()) for (const p of list) { if (sources.has(p.source)) throw new Error(`source twice ${p.source}`); sources.add(p.source); targets.add(p.target); }
  for (const t of targets) if (sources.has(t)) throw new Error(`a kept profile is also linked away: ${t}`);
  const batches = []; let current = [];
  for (const list of [...groups.values()].sort((a, b) => a[0].group.localeCompare(b[0].group))) {
    if (list.length > BATCH_MAX) throw new Error(`group ${list[0].group} has more than ${BATCH_MAX} links`);
    if (current.length + list.length > BATCH_MAX) { batches.push(current); current = []; }
    current.push(...list);
  }
  if (current.length) batches.push(current);
  return batches.map((pairs, i) => ({ batch: i + 1, pairs }));
}

// One jsonb object with the rows of every state table for the given people (ids) and their projects.
function snapshotSql(idsExpr) {
  const parts = STATE_TABLES.map(([table, key, where]) =>
    `'${table}',coalesce((select jsonb_agg(to_jsonb(t) order by t.${key}) from eps.${table} t where ${where}),'[]')`);
  return `(select jsonb_build_object(${parts.join(',')}) from (select ${idsExpr} ids,
 coalesce((select array_agg(distinct w.workspace_id) from eps.workspace_candidates w where w.candidate_id = any(${idsExpr})),'{}') spaces) scope)`;
}

export function applySql({ batch, pairs }, actor, run) {
  if (!UUID.test(actor)) throw new Error('--actor must be the uuid of the acting staff user');
  if (!/^[a-z0-9-]{4,40}$/u.test(run)) throw new Error('--run must be a short id such as 20261216a');
  const list = JSON.stringify(pairs.map(p => ({ source: p.source, target: p.target, group: p.group })));
  const ids = `array(select distinct x from (select (p->>'source')::uuid x from jsonb_array_elements(current_setting('c17.pairs')::jsonb) p union select (p->>'target')::uuid from jsonb_array_elements(current_setting('c17.pairs')::jsonb) p) s)`;
  return `-- c17 Part D merge batch ${batch} of the owner-approved duplicates (${pairs.length} links), run ${run}.
-- Each pair goes through the normal "Link to this profile" action as the acting staff user; a pair that fails, or whose
-- profiles are already linked or archived, is skipped and reported, never forced. One transaction. Returns one JSON row
-- with the before and after state of every row a link can change: save it as result-${pad(batch)}.json (needed for undo).
begin;
set local search_path='';
set local statement_timeout='10min';
do ${dollar('c17_scope', `begin
 perform set_config('c17.pairs',${sqlText(list)},true);
 perform set_config('c17.before',${snapshotSql(ids)}::text,true);
 perform set_config('request.jwt.claims',jsonb_build_object('sub',${sqlText(actor)},'role','authenticated','is_anonymous',false)::text,true),
  set_config('request.jwt.claim.sub',${sqlText(actor)},true);
end`)};
set local role authenticated;
do ${dollar('c17_merge', `declare p jsonb;s jsonb;t jsonb;merged jsonb:='[]';skipped jsonb:='[]';begin
 for p in select value from jsonb_array_elements(current_setting('c17.pairs')::jsonb) loop
  begin
   s:=public.eps_get_candidate((p->>'source')::uuid);t:=public.eps_get_candidate((p->>'target')::uuid);
   if (s->>'merged_into_candidate_id') is not null or (t->>'merged_into_candidate_id') is not null or (s->>'archived')::boolean or (t->>'archived')::boolean then
    skipped:=skipped||jsonb_build_array(p||'{"error":"already linked or archived"}');continue;end if;
   perform public.eps_resolve_candidate_duplicate((p->>'source')::uuid,jsonb_build_object('row_version',(s->>'row_version')::bigint,'action','link_existing',
    'existing_candidate_id',p->>'target','existing_candidate_row_version',(t->>'row_version')::bigint),'c17-merge-${run}-'||(p->>'source'));
   merged:=merged||jsonb_build_array(p);
  exception when others then skipped:=skipped||jsonb_build_array(p||jsonb_build_object('error',sqlerrm));
  end;
 end loop;
 perform set_config('c17.merged',merged::text,true);perform set_config('c17.skipped',skipped::text,true);
end`)};
reset role;
do ${dollar('c17_check', `declare bad integer;begin
 select count(*) into bad from jsonb_array_elements(current_setting('c17.merged')::jsonb) p join eps.candidates c on c.id=(p->>'source')::uuid
  where c.merged_into_candidate_id is distinct from (p->>'target')::uuid;
 if bad>0 then raise exception 'C17_MERGE_NOT_LINKED:%',bad;end if;
end`)};
select jsonb_build_object('batch',${batch},'run',${sqlText(run)},'merged',current_setting('c17.merged')::jsonb,'skipped',current_setting('c17.skipped')::jsonb,
 'before',current_setting('c17.before')::jsonb,'after',${snapshotSql(ids)}) as c17_merge_result;
commit;
`;
}

export function changedRows(before, after) {
  const outB = {}; const outA = {};
  for (const [table, key] of STATE_TABLES) {
    const b = new Map((before[table] ?? []).map(r => [r[key], r])); const a = new Map((after[table] ?? []).map(r => [r[key], r]));
    const keys = [...new Set([...b.keys(), ...a.keys()])].filter(k => JSON.stringify(b.get(k)) !== JSON.stringify(a.get(k)));
    outB[table] = keys.filter(k => b.has(k)).map(k => b.get(k)); outA[table] = keys.filter(k => a.has(k)).map(k => a.get(k));
  }
  return { before: outB, after: outA };
}

export function undoSql(result) {
  const { batch, run, merged } = result; let { before, after } = result;
  if (!Array.isArray(merged) || !before || !after) throw new Error('result file must be the JSON row the apply returned');
  const ids = [...new Set(merged.flatMap(p => [p.source, p.target]))];
  // Only rows the merge changed (or removed/added) matter to the undo; unchanged rows are left out to keep the file small.
  ({ before, after } = changedRows(before, after));
  for (const id of ids) if (!UUID.test(id)) throw new Error(`bad id ${id}`);
  const tables = JSON.stringify(STATE_TABLES.map(([table, key]) => ({ table, key })));
  return `-- c17 Part D undo of merge batch ${batch} (run ${run}): ${merged.length} links. Restores every row the links changed to
-- its before value (row_version moves forward so open screens reload). Stops without changing anything if one of those
-- rows changed again after the merge. Never deletes a row: rows added after the merge stay and are counted.
-- Runs as the database owner (postgres), like a migration. One transaction; returns one JSON row.
begin;
set local search_path='';
set local statement_timeout='10min';
do ${dollar('c17_scope', `begin
 perform set_config('c17.before',${dollar('c17b', JSON.stringify(before))},true),set_config('c17.after',${dollar('c17a', JSON.stringify(after))},true),
  set_config('c17.tables',${sqlText(tables)},true),set_config('c17.ids',${sqlText(JSON.stringify(ids))},true);
end`)};
do ${dollar('c17_undo', `declare spec jsonb;tab text;keycol text;cols text;sets text;conflicts jsonb:='[]';n bigint;restored jsonb:='{}';added jsonb:='{}';
 inserted bigint;people uuid[];spaces uuid[];before jsonb:=current_setting('c17.before')::jsonb;after jsonb:=current_setting('c17.after')::jsonb;begin
 if current_user<>'postgres' then raise exception 'C17_UNDO_ROLE:%',current_user;end if;
 people:=array(select jsonb_array_elements_text(current_setting('c17.ids')::jsonb)::uuid);
 spaces:=array(select distinct (r->>'workspace_id')::uuid from jsonb_array_elements(before->'workspace_candidates') r);
 -- 1. Every row the merge left must still hold what the merge left (row_version/updated_at may have moved: a later
 -- batch's undo bumps them without changing content).
 for spec in select value from jsonb_array_elements(current_setting('c17.tables')::jsonb) loop
  tab:=spec->>'table';keycol:=spec->>'key';
  execute format('lock table eps.%I in share row exclusive mode',tab);
  execute format('select coalesce(jsonb_agg(jsonb_build_object(''table'',%L,''key'',a->>%L)),''[]'') from jsonb_array_elements($1) a
   left join eps.%I t on t.%I=(a->>%L)::uuid where t is null or to_jsonb(t)-''row_version''-''updated_at'' is distinct from a-''row_version''-''updated_at''',tab,keycol,tab,keycol,keycol)
   into spec using after->tab;
  conflicts:=conflicts||spec;
 end loop;
 if jsonb_array_length(conflicts)>0 then raise exception 'C17_UNDO_CHANGED_SINCE_MERGE:%',left(conflicts::text,2000);end if;
 -- 2. Restore each before row (content as before, row_version forward); re-create a row the merge removed.
 set constraints all deferred;
 for spec in select value from jsonb_array_elements(current_setting('c17.tables')::jsonb) loop
  tab:=spec->>'table';keycol:=spec->>'key';
  select string_agg(format('%I',column_name),',' order by ordinal_position),
   string_agg(case when column_name='row_version' then 'row_version=t.row_version+1' else format('%1$I=b.%1$I',column_name) end,',' order by ordinal_position)
   into cols,sets from information_schema.columns where table_schema='eps' and table_name=tab and is_generated='NEVER' and column_name<>keycol;
  execute format('update eps.%1$I t set %2$s from jsonb_populate_recordset(null::eps.%1$I,$1) b where t.%3$I=b.%3$I and to_jsonb(t) is distinct from to_jsonb(b)',tab,sets,keycol)
   using before->tab;
  get diagnostics n=row_count;restored:=restored||jsonb_build_object(tab,n);
  execute format('insert into eps.%1$I(%3$I,%2$s) select %3$I,%2$s from jsonb_populate_recordset(null::eps.%1$I,$1) b where not exists(select 1 from eps.%1$I t where t.%3$I=b.%3$I)',tab,cols,keycol)
   using before->tab;
  get diagnostics inserted=row_count;if inserted>0 then restored:=restored||jsonb_build_object(tab||' (re-created)',inserted);end if;
  execute format('select count(*) from jsonb_array_elements($1) a where not exists(select 1 from jsonb_array_elements($2) b where b->>%1$L=a->>%1$L)',keycol)
   into n using after->tab,before->tab;
  if n>0 then added:=added||jsonb_build_object(tab,n);end if;
 end loop;
 set constraints all immediate;
 -- 3. Projects and search keys see the change.
 update eps.workspaces set row_version=row_version+1,draft_revision=draft_revision+1,has_unpublished_changes=true,updated_at=clock_timestamp()
  where id=any(spaces) and archived_at is null;
 perform eps.refresh_candidate_projection(x) from unnest(people) x;
 perform set_config('c17.undo',jsonb_build_object('restored',restored,'kept_rows_the_merge_added',added,'projects',cardinality(spaces))::text,true);
end`)};
select jsonb_build_object('batch',${batch},'run',${sqlText(run)},'undone',${merged.length},'detail',current_setting('c17.undo')::jsonb) as c17_undo_result;
commit;
`;
}

function main() {
  const command = process.argv[2];
  mkdirSync(OUT, { recursive: true });
  if (command === 'plan') {
    const batches = planBatches(parseCsv(readFileSync(REVIEW, 'utf8')));
    writeFileSync(new URL('batches.json', OUT), JSON.stringify(batches, null, 1));
    writeFileSync(new URL('batches.csv', OUT), csv([['batch', 'group', 'class', 'link_candidate_id', 'link_name', 'into_candidate_id', 'into_name'],
      ...batches.flatMap(b => b.pairs.map(p => [b.batch, p.group, p.class, p.source, p.source_name, p.target, p.target_name]))]));
    console.log(JSON.stringify({ batches: batches.length, links: batches.reduce((n, b) => n + b.pairs.length, 0), sizes: batches.map(b => b.pairs.length) }));
  } else if (command === 'apply') {
    const batches = JSON.parse(readFileSync(new URL(arg('from') ?? 'batches.json', OUT), 'utf8'));
    const batch = batches.find(b => b.batch === Number(arg('batch')));
    if (!batch) throw new Error('unknown --batch');
    const file = new URL(`apply-${pad(batch.batch)}.sql`, OUT);
    writeFileSync(file, applySql(batch, arg('actor') ?? '', arg('run') ?? ''));
    console.log(file.pathname);
  } else if (command === 'undo') {
    const raw = readFileSync(arg('result') ?? '', 'utf8').trim();
    const result = JSON.parse(raw);
    const file = new URL(`undo-${pad(result.batch)}.sql`, OUT);
    writeFileSync(file, undoSql(result));
    console.log(file.pathname);
  } else {
    console.error('usage: plan | apply --batch N --actor <uuid> --run <id> | undo --result <file>');
    process.exit(2);
  }
}
if (process.argv[1]?.endsWith("c17-merge-batches.mjs")) main();
