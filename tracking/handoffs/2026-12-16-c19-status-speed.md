# c19 S3b — project_status view counts made light (m86)

Branch `c19/status-speed` (from `c19/agent-speed` b23c1bb6), worktree `C:/Everyone/EPS-c19-agent-speed`. Local commits only;
not pushed, not applied to any live database, not deployed.

## Why

Production, 2026-12-16 (history 136, head 20261216230000, worker backfill loading the DB): `project_status` view counts for a
154-person / 162-assignment project took 6–17 s. Per call: `get_workspace_summary` 3.9 s, `list_jobs` (queued, page of 50)
1.9 s and called twice (queued and running), `get_workspace_role_counts` (m82) 41 ms. The summary paid the review_scope
policies per row (~3 ms per row, as found for m82); list_jobs checked each of ~6000 queued backfill rows against the jobs
policies and `frame_user_can_read` to fill one page. The answer also listed the same queued jobs twice (`active_jobs` and
`jobs.queued`).

## What

- `supabase/migrations/20261217100000_m86_status_speed.sql` (additive):
  - `public.eps_get_workspace_summary(uuid)`: same check (`workspaces.read`, `eps.review_require(ws,false)`), same errors,
    same output. Its counts come from `eps.status_summary_counts(uuid,boolean)`, owned by m82's `eps_status_owner`
    (no BYPASSRLS, SELECT policies true), executable only by `eps_review_owner`. The replaced body is md5-pinned
    (`ee67bb53957cd1b261d718c794295c17`, from the replica; it is m69d's body) → `M86_SUMMARY_DRIFT` if live differs.
    `eps.cast_is_reviewed` is written inline (its body md5-pinned, `0a5aa5969cfea60d45b7fe76f13684c4`); library rows only
    with cast.read, as before. The header explains why the policies' other conditions are always true here.
  - `public.eps_workspace_job_counts(uuid)` (owner `eps_jobs_owner`, 8 s budget, execute: authenticated): list_jobs' checks
    (sign-in; workspaces.read, operations.read or cast.read) and row rule (other kinds with `jobs_can_access(ws,'read')`,
    frame_extract only the caller's own with cast.read), then `eps.status_job_counts` (owner `eps_status_owner`, executable
    only by `eps_jobs_owner`) counts queued/running/waiting jobs by kind and state (queued, retrying, running, stalled,
    waiting_for_input) with up to 5 example ids, returned as list_jobs' DTOs (`eps.jobs_dto`). `eps_list_jobs`' body is
    md5-pinned (`0cfba16aa9c05be02d4f72a9ccbb6afc`) because the rule is mirrored. No new index: `jobs_workspace_status_id`
    already serves the grouped read.
  - eps_status_owner gains column SELECT on presentation_series, presentation_versions, jobs and two candidates columns,
    policies `status_series_read`, `status_versions_read`, `status_jobs_read` (true, for that role only), and execute on
    `eps.cast_fingerprint`, `eps.cast_canonical`.
- API/MCP: `get_workspace_job_counts` — `GET /workspaces/{workspace_id}/job-counts` (shared workspace summary handler,
  central studio; examples parsed by the job DTO contract; PGRST202 → 501 FEATURE_NOT_IMPLEMENTED). Capability string as
  list_jobs. Contracts via `tools/update_c19_status_speed_contracts.py` (idempotent) + generate_runtime_contracts; parity
  PASS (198 tools, 244 operations); skills reference rebuilt; check-claude-skills ok.
- `apps/web/lib/journey/projects.ts`: views counts and slides make one `get_workspace_job_counts` call instead of two
  list_jobs pages. `jobs = { total, complete, by_state, by_kind[{kind,state,count}] }`, `active_jobs` = at most 5 examples
  (running first); the summary line counts per state with kinds. Without m86 (501): the old two pages, counted the same
  way, `complete: false` when a page was full, still at most 5 shown, never listed twice. View full is unchanged.
- `apps/web/lib/server-info.ts`: `'20261217100000'` after m85 in REQUIRED_MIGRATIONS.

## Timings (disposable replica `eps-c19-s3b`, synthetic data only)

Workspace: 162 people, 36 roles, 108 slots, 160 assignments; 6000 queued frame jobs requested by someone else (invisible to
the reader) plus 53 readable jobs. Best of three after a warm-up, as the reader:

| read | before | after |
|---|---|---|
| get_workspace_summary | 2187 ms (m82 test), 2430 ms (old body, same data) | 12–53 ms |
| job reads in view counts | list_jobs queued 505–579 ms + running 21 ms (two calls) | get_workspace_job_counts 27–33 ms (one call) |
| get_workspace_role_counts (unchanged) | 8–15 ms | 8–9 ms |

Old and new summary bodies returned identical JSON (with and without cast.read) and identical errors for broken ready
pointers on the same data (scratch comparison against a copy of the old body). Live numbers were higher (3.9 s / 1.9 s) under
backfill load; the per-row policy cost is what m86 removes.

## Tests

- `tests/db/c19/m86-status-speed.sql`: 28 checks pass (summary equals a direct count, nocast null, reviewed rule equals
  `eps.cast_is_reviewed`, ready versions listed, broken pointers still 503, refusals unchanged; job counts equal what
  list_jobs pages through for reader, no-cast, outsider and no-workspaces.read; examples equal `eps_get_job`; inner
  functions refused; owners/budget; times). `tests/db/c19/project-status-reads.sql` (m82) still 34/34.
- `npm run typecheck` ok; `test:unit` 1097/1097; `test:contracts` 17/17; `test:central` 244/244 (new
  `packages/central/test/workspace-job-counts.test.ts`).
- Pre-existing, not caused by m86: `tests/db/m07-workspace-summary.sql` still expects the pre-m69d two-lane
  `assignment_count` and fails its first assertion on any database after m69d.

## Release order

Migration first, then web (either order is safe):
- m86 alone does not change any answer: the summary's output is identical and only gets faster (the current production web
  benefits at once); `eps_workspace_job_counts` is new and unused until the web ships.
- The web alone also works (501 → the old list_jobs pages, deduplicated), but server info reports `missing_migrations`
  until m86 is applied, and the job reads stay slow.
- Before applying, optionally confirm the pins on live (read-only):
  `select md5(prosrc) from pg_proc where oid in ('public.eps_get_workspace_summary(uuid)'::regprocedure, 'public.eps_list_jobs(uuid,text,uuid,integer)'::regprocedure, 'eps.cast_is_reviewed(eps.candidates)'::regprocedure);`
  expected `ee67bb53957cd1b261d718c794295c17`, `0cfba16aa9c05be02d4f72a9ccbb6afc`, `0a5aa5969cfea60d45b7fe76f13684c4`.
  The migration checks these itself and stops (M86_SUMMARY_DRIFT / M86_LIST_JOBS_DRIFT / M86_REVIEWED_RULE_DRIFT) before
  changing anything. It needs m82 live (it is: history 136).
- Apply as `postgres` in one transaction (`psql -1`), like m82. Next migration after it: previous = 20261217100000.

## Rollback / forward fix

Prefer a forward fix. Full rollback (no data involved): `create or replace function public.eps_get_workspace_summary` with
the body from `20261207160000_m69d_casting_model.sql` (md5 ee67bb53…); `drop function public.eps_workspace_job_counts(uuid),
eps.status_job_counts(uuid,boolean,uuid), eps.status_summary_counts(uuid,boolean)`; drop policies status_series_read,
status_versions_read, status_jobs_read; revoke the new grants from eps_status_owner. The web then falls back to list_jobs by
itself (501).

## Migration file

- sha256 `5d22964620fa83404f56b3b4a2307ed1fa0043b90cc52c13ada04d79ff578d14`
- md5 `12539009faa109f809780b416eae3eb8`

## Next

Review, merge into c19/agent-speed, apply m86 (owner authorisation for production migrations), deploy the web; then measure
`project_status` counts on the 154-person project again (expect well under 1 s).
