# c19 — worker queue: recovery finishes, finishing stages not starved (m87)

Branch `c19/worker-queue` (from `c19/agent-speed` 21453ce4), worktree `C:/Everyone/EPS-c19-agent-speed`. Local commits only;
not pushed, not applied to any live database, not deployed. The worker deployment is untouched.

## Why

Production, 2026-12-16 (history 137, head 20261217100000): every worker recovery run logged `recovery_unconfirmed` /
`RUNTIME_UNAVAILABLE` after ~10 s (gateway query timeout 10 s, statement_timeout 8 s). `eps.recover_job_stages` and the
per-kind recoveries it calls looked at every queued job on every run: `recover_framing_job_stages` locked and checked all
~255 queued portrait_framing jobs; `recover_frame_job_stages` ran `frame_source_matches` (~2.5 ms each) on the ~5,655 queued
frames-zero cuts; the specs and candidate loops did the same for theirs. The transaction never finished, so two frame_extract
leases that expired 2026-12-14 19:34 were never re-queued and rejected (INPUT_CHANGED) dispatches never moved to
waiting_for_input. Separately, `eps.claim_job_outbox` (m85) ordered `apply_frames` (database-only, ~0.14 s) inside the bulk
group behind thousands of older extract_frames rows, and the c15 interactive lane (loop 0) also took frames-zero backfill cuts.

## What

`supabase/migrations/20261217150000_m87_worker_queue.sql` (database-only, additive, run as postgres, refused twice):

1. Recovery examines only jobs that can need it: every **running** job (expired lease, or obsolete while running — as
   before) and **queued jobs with a rejected dispatch** (an outbox row pending/leased with `last_error`, which
   `finish_job_outbox(accepted=false)` writes when the claim fails, e.g. INPUT_CHANGED or PERMISSION_CHANGED). At most 50 per
   kind per run, running first (oldest lease), then the rejected dispatches due soonest; the rest next run. Each of the eight
   loops (`recover_job_stages`' specs loop, `recover_framing/appearance/export/presentation/review/candidate/frame_job_stages`)
   gets ` and /* m87 */ id=any(array(<scope>))` in its candidate query; nothing else in the bodies changes (same locks,
   checks, errors, backoff, outbox rows, `{"recovered":n}` with n ≤ p_limit). The scope is an `array(...)` init-plan, so the
   expensive source checks run only on the ≤50 scoped rows whatever plan is chosen; the ids it starts from (running jobs ∪
   rejected dispatches) are a second init-plan. A first version used `s.id in(select … union all …)`: on a fresh replica
   whose jobs table looked empty to the planner it became a nested-loop semi-join that re-read the rejected dispatches once
   per queued job (7.8 s for the frame loop with 3,000 rejected); the init-plan form does not depend on statistics.
   At most 50 per kind per run (with p_limit 25 changes per run) keeps the worst case (thousands of rejected dispatches that
   did not change) to ~50 source checks per kind.
   New partial index `eps.outbox_rejected_dispatch` on `eps.outbox_events(job_id, available_at) where status in('pending',
   'leased') and last_error is not null` (empty in normal operation).
2. `eps.claim_job_outbox(integer)`: order key `j.kind in('candidate_scan','frame_extract','candidate_appearance') and o.stage
   not in('apply_frames','apply_candidate')`, so the database-only finishing stages of bulk kinds are offered with interactive
   work; the interactive lane also skips `frame_extract` with `correlation_id like 'frames-zero:%'`. Inside each group
   `(available_at, id)`; locking, lease, eligibility, dead-letter rules and m85's portrait_framing priority unchanged.
   (`apply_specs` was already in the first group; other kinds have no database-only stage in the bulk group.)

All nine bodies are md5-pinned before (`M87_TARGET_CHANGED`) and after (`M87_NOT_APPLIED`); owners, ACLs, SECURITY DEFINER
and `search_path` are re-checked (`M87_ACL_CHANGED`). No function, role or grant is added, so the worker login's executable
set (checked by the worker at start, `z-compat-runtime`) is unchanged.

`apps/web/lib/server-info.ts`: `'20261217150000'` after m86 in REQUIRED_MIGRATIONS.

### Behaviour difference (deliberate, owner's spec)

A queued job whose source changes (or whose requester loses access) **before it is ever dispatched** is no longer found by a
full scan. Its next dispatch is refused by the claim (INPUT_CHANGED / PERMISSION_CHANGED, unchanged), the worker reports
`dispatch_rejected` and calls `finish_job_outbox(false)`, and the next recovery run (every 30 s) moves it to
waiting_for_input / failed exactly as before. Window: the outbox gives 5 attempts with doubling backoff before it gives up
(DISPATCH_UNAVAILABLE); the rejected dispatches due soonest are examined first. Test F7 shows both behaviours.

## Timings (disposable replica `eps-c19-m87`, synthetic: snapshot tape metadata, 6,000 queued frames-zero cuts via
`eps.frame_zero_backfill`, 250 queued face detections via `eps.framing_enqueue`, 2 expired frame leases, 3 rejected
dispatches of changed tapes; `eps.recover_job_stages(25)` as `eps_jobs_executor`)

| run | before m87 | after m87 |
|---|---|---|
| scale run (recovers the 5) | 15,416–16,615 ms (36 s on a cold first try); `recover_frame_job_stages` alone 15.2 s, framing 0.53 s | 36–87 ms |
| idle queue of that size | ~15.8 s | 5–9 ms |
| worst case: 3,000 dispatches rejected at once (nothing changed) | (old scans all queued jobs anyway) | 188–277 ms (50 examined per kind) |

The old run returned the right outcome but needs ~15 s, past the worker's 10 s/8 s limits — matching production.

## Tests

- `tests/db/c19/m87-worker-queue.sql` (new; supabase_admin; one JSON line; rolled back):
  - with m87: **31 checks passed** (outcomes F1–F7, P1–P3, per-run limit + rest next run, second run idle, scale outcomes
    and timings < 2 s / idle < 0.5 s, mass-rejection bound, claim order, one-at-a-time, interactive lane, owners/rights,
    no new functions, index definition, result shapes).
  - `-v pre=1` on a replica **without** m87: the shared outcome checks (19) pass with the old recovery (recovered 8 incl.
    F7 via full scan; new: 7, then F7 after its rejection) — same outcomes for F1–F6, P1–P3 and the limit behaviour; it
    reports the old scale timing (15,416 and 16,615 ms on two fresh replicas).
- Existing, on the m87 replica: `tests/db/c19/m85-framing-first.sql` passed (13), `tests/db/cycle15/cast-lanes-fit.sql`
  passed (35, incl. `interactive_lane`, `any_lane_unchanged`), `tests/db/cycle7/a6-portrait-framing.sql` passed (incl.
  `recovery`), `tests/db/cycle7/z-compat-runtime.sql` passed (13; worker login's executable set unchanged),
  `tests/db/c19/m86-status-speed.sql` passed (28).
- Migration applied to a fresh replica (m76 snapshot + c17 + 202612161*/2*/20261217100000 + m87) as postgres with `-1`;
  a second run is refused `M87_ALREADY_APPLIED`. Rollback script below tested on the replica: restores all nine md5s.
- The test runs `analyze` on jobs/outbox/frame_extraction_requests after seeding (live statistics always show thousands of
  rows). Without it, on a fresh replica whose jobs table the planner thinks is empty, the three review-owned loops
  (export, presentation, review) took ~1.1 s each in the 3,000-rejected worst case (their outbox policy checks the parent
  job per row); live statistics do not produce that plan.
- npm (worktree, Windows): typecheck ok; test:unit 1097 pass; test:jobs 19 pass; test:central 244 pass; test:worker 343
  pass, 1 fail — `1.2.0 fit through the real stage executor: nine-font measurement…` (tests/worker/editorial-presentation
  .test.ts:76, expected STAGE_INPUT_INVALID for a 1.1.0 font set; editorial fonts, no worker or SQL code touched here).

## Compatibility with the worker in production (dpl_9SsZCP2v, 2026-12-08, native image 475bfdbb)

Same function names, signatures, owners, grants and result shapes: `recover_job_stages(integer) → {"recovered":n}`,
`n ≤ limit`; `claim_job_outbox(integer) → {"leases":[…]}` with the same envelope; the lane still travels as
`eps.claim_lane`. No worker or web change is needed; no redeploy. Queued jobs stay pinned to their native image.

## Applying while the old worker runs (risk)

- `create index` takes a SHARE lock on `eps.outbox_events` for the build: claim/finish/enqueue writes wait for it
  (milliseconds to ~1 s at tens of thousands of rows). `lock_timeout 5s`: if an in-flight write transaction holds the table
  longer, the migration fails cleanly (nothing applied) — rerun. Worker calls waiting behind it stay under their 10 s timeout.
- `create or replace function` does not disturb an in-flight call; the next transaction uses the new body. A recovery call
  running the old body at that moment still times out as today.
- First recovery run after apply does the backlog of real work at once, bounded by 25 changes per run: the two expired
  frame leases are re-queued (or failed RETRY_EXHAUSTED if they already had 3 attempts) and rejected obsolete dispatches move
  to waiting_for_input. Expected and wanted.
- From the next claim, lane 0 (interactive) no longer takes frames-zero cuts, and apply_frames / apply_candidate go first on
  the other lanes. Bulk extraction order inside its group is unchanged.

## Read-only pin check for live (run first; expect the "before" values and no index)

```sql
select p.oid::regprocedure as fn, md5(replace(p.prosrc,chr(13),'')) as md5
from pg_proc p where p.oid in ('eps.claim_job_outbox(integer)'::regprocedure,'eps.recover_job_stages(integer)'::regprocedure,
 'eps.recover_framing_job_stages(integer)'::regprocedure,'eps.recover_appearance_job_stages(integer)'::regprocedure,
 'eps.recover_export_job_stages(integer)'::regprocedure,'eps.recover_presentation_job_stages(integer)'::regprocedure,
 'eps.recover_review_job_stages(integer)'::regprocedure,'eps.recover_candidate_job_stages(integer)'::regprocedure,
 'eps.recover_frame_job_stages(integer)'::regprocedure) order by 1;
select to_regclass('eps.outbox_rejected_dispatch') as index_present,
 (select count(*) from eps.outbox_events) as outbox_rows,
 (select count(*) from eps.outbox_events where status in('pending','leased') and last_error is not null) as rejected_dispatches;
```

| function | before (pin) | after m87 |
|---|---|---|
| claim_job_outbox(integer) | cdcb6db4720d160744be9baa529dfccf | 3fb30e208ed858f4d8f67b28ab2c8b49 |
| recover_job_stages(integer) | 356280b04dced0bedb26e4d0afb44176 | c9c727c67e02c6546848aa3fac7ea06e |
| recover_framing_job_stages(integer) | 4ad54596f4f35734ae7b4e42c28c3d2b | f67e081427a4f9a529bee2ff7f4e910c |
| recover_appearance_job_stages(integer) | b13257d65821050187e6cba8b6459084 | 22bfc303ce61340a264d8b06bf5b3c76 |
| recover_export_job_stages(integer) | d7b442ff98c919739ae3ceaecf9fe3f1 | e02a12aab8891f0ce1a71aa378ddcfe9 |
| recover_presentation_job_stages(integer) | 4b584c0f37c8c0a9d560f4cba106da26 | dd75e9741ab9dffc820a334956a4a626 |
| recover_review_job_stages(integer) | e29ce1f2bfc348625e2054126dfd1e3d | bfc11808c5c916248d3d1c1471d94f9b |
| recover_candidate_job_stages(integer) | a1cf2554e38235f93904abb0f9dde913 | bfec586278e7610aa717560260ab00e3 |
| recover_frame_job_stages(integer) | 38a6234cbb0b1c022952d49db96526d3 | 1f1fa96b305767f0ffbe21057088658e |

Migration file sha256: `dea9e2ec5fc7316a61039e8cfa365f582c899d70f5355e6a4b7eb1be049ed36d` (`supabase/migrations/20261217150000_m87_worker_queue.sql`).
Apply: as postgres, `psql -v ON_ERROR_STOP=1 -1 -f supabase/migrations/20261217150000_m87_worker_queue.sql`, then record
version 20261217150000 in the migration history as for m85/m86. Afterwards the pin query must show the "after" column and
`index_present = eps.outbox_rejected_dispatch`; the worker log should show `recovery_completed` within one 30 s cycle.

## Rollback (tested on the replica: restores the nine "before" md5s exactly)

As postgres, one transaction:

```sql
set local search_path='';set local lock_timeout='5s';
do $m87_back$declare f regprocedure;def text;begin
 foreach f in array array['eps.recover_job_stages(integer)','eps.recover_framing_job_stages(integer)','eps.recover_appearance_job_stages(integer)',
  'eps.recover_export_job_stages(integer)','eps.recover_presentation_job_stages(integer)','eps.recover_review_job_stages(integer)',
  'eps.recover_candidate_job_stages(integer)','eps.recover_frame_job_stages(integer)']::regprocedure[] loop
  def:=pg_get_functiondef(f);
  if position('/* m87 */' in def)=0 then raise exception'M87_BACK_SHAPE %',f;end if;
  def:=regexp_replace(def,' and /\* m87 \*/ [a-z_.]*id=any\(array\(select s\.id .*? limit 50\)\)','');
  -- export, presentation and review had no space before "order by".
  if f in('eps.recover_export_job_stages(integer)'::regprocedure,'eps.recover_presentation_job_stages(integer)'::regprocedure,'eps.recover_review_job_stages(integer)'::regprocedure)
   then def:=replace(def,'in(''queued'',''running'') order by','in(''queued'',''running'')order by');end if;
  execute def;
 end loop;
 def:=pg_get_functiondef('eps.claim_job_outbox(integer)'::regprocedure);
 def:=replace(def,'or j.kind=''frame_extract'' and (j.input#>>''{configuration,implementation_version}''=''frame-auto.v1'' or j.correlation_id like ''frames-zero:%'')))',
  'or j.kind=''frame_extract'' and j.input#>>''{configuration,implementation_version}''=''frame-auto.v1''))');
 def:=replace(def,'/* m87: database-only finishing stages join the first group */ order by j.kind in(''candidate_scan'',''frame_extract'',''candidate_appearance'') and o.stage not in(''apply_frames'',''apply_candidate''),o.available_at,o.id',
  'order by j.kind in(''candidate_scan'',''frame_extract'',''candidate_appearance''),o.available_at,o.id');
 execute def;
 -- then compare the nine md5s with the "before" column above and raise if any differs
end$m87_back$;
drop index eps.outbox_rejected_dispatch;
```

Rollback brings back the slow recovery (it never completes at today's queue size). Forward fix instead, if a single loop
misbehaves: re-patch that one body (same needle method), or raise the per-kind scope limit (`limit 50` inside the scope).
No data is changed by m87 itself; job state changes after apply are ordinary recovery outcomes and stay.

## Next

1. Owner OK → run the pin check on live → apply m87 (no web/worker deploy needed; web REQUIRED_MIGRATIONS lists it, so
   server-info reports it missing until applied).
2. Watch one worker cycle: `recovery_completed`; the 2026-12-14 expired frame leases re-queued; apply_frames leased promptly.
3. Merge `c19/worker-queue` into the c19 release branch with the other c19 lines.
