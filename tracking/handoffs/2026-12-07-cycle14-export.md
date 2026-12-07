# Cycle 14 — Agent 3 (exports): handoff, 2026-12-07

Branch `cycle14/fix-export` (worktree `D:/Everyone/Presentation/EPS-c14/export`), based on 7ca71c3e. Not pushed.
Migration `20261207120000_m65_export_speed.sql` is **not applied**; everything SQL below was verified only by
rolled-back dry runs on live (`begin … rollback`, never committed).

## Cause (evidence: live, read-only, rolled back, acting as a real writable Breadfast member)

Breadfast = workspace `f6ee747f-f9bf-4eb0-9b91-bc976adc390e` (130 assignments, 15 slots, series final `76afa124…`,
selection `e91010b4…`, shortlist `aa50ef04…`, all template 1.4.5). Role defaults on live: `authenticated` statement_timeout
**8 s** (`anon` 3 s); the central client aborts at 15 s.

Before (old code), wall-clock ms; the database was shared with five other agents, so numbers vary ±30 %:

| call | final (41 slides) | selection (54) | shortlist (132) |
|---|---|---|---|
| eps_get_workspace_review | 1,478–2,657 | 1,929–2,416 | 4,876–8,846 |
| review_snapshot_data as eps_review_owner | 1,335–1,611 | 1,726–1,735 | 4,482–5,803 |
| eps_generate_version (fit measured) | 5,667–12,103 | 7,940–13,108 | not reachable (fit unmeasured) |

Breakdown of one old generate (final): source locks 904, review capture 2,352, inventory 1,290, hashes 1,067,
slide/asset inserts 3,101, transcript capture 3,190 ms. So:
1. **The review capture was slow** and run twice per export round (review, then again inside generate). Per row RLS
   is the main cost: every `presentation_scope`/`review_scope` check costs 2–3 ms (200 calls: 607 / 412 ms) and
   runs per row read; the row-by-row PL/pgSQL (lookups per assignment, array caches, jsonb appends, the facts
   fingerprint twice) adds ~40 %.
2. **Generation exceeds 8 s** even for 41 slides under load, so it hits 57014; the whole transaction rolls back,
   which is why **nothing was recorded**.
3. The m46 reuse check ran *after* the locks and the second capture, so asking again for content already rendered
   still paid the full price.
4. Transcript capture was quadratic: the insert check of `presentation_video_transcripts` scanned `version_slides`
   (RLS per row) for each transcript.
5. PPTX: one `eps_get_version` per image (N+1).

## What changed

### m65 `supabase/migrations/20261207120000_m65_export_speed.sql` (after m62; md5 pins checked before any change)
- `eps.review_snapshot_data(uuid,uuid,text)` replaced (pin `875b756e301fc0016ac608802d0b9095`): one set-based
  statement (CTEs, point lookups by id kept so RLS is evaluated once per row as before, each candidate's fingerprint
  once). **Output identical**: rolled-back old-vs-new comparison over 14 series (Breadfast ×3 and 5 other workspaces,
  templates 1.1.0, 1.2.0, 1.3.0, 1.4.4, 1.4.5): `old = new` and `old::text = new::text` for all 14.
  Only difference: with >1000 slides or >8 MB the REVIEW_TOO_LARGE / ASSIGNMENT_STATE_INVALID error precedence may
  differ (same codes).
- `public.eps_generate_version` patched by an exact-once needle (pin `75054de974f7620fd6d95a8e026514e9`): the m46
  reuse check now also runs **before** `presentation_lock_sources` and the review capture, when the workspace row
  version and draft are the ones the caller reviewed (uses `expected_input_fingerprint`). The late m46 check stays.
- Index `presentation_versions_series_fingerprint (series_id, input_fingerprint)`.
- Policy `presentation_video_transcript_capture` (insert check, eps_review_owner): the "slide of this video" test
  reads the version's frozen `snapshot->'slides'` instead of scanning `version_slides` through RLS. Same slides
  (generate inserts `version_slides` from that array; both immutable). Guarded: refuses if the policy text changed.
- Function-level `statement_timeout` (PostgREST applies it per RPC; Supabase docs "Timeouts → Function level"):
  `eps_generate_version` 50 s, `eps_get_workspace_review` 25 s, `eps_request_workspace_review_fit` 25 s.
- `eps.export_attempts` table (RLS forced; read = `presentation_scope(workspace)`, insert/update = own row) and
  RPCs owned by eps_review_owner, execute to `authenticated` only:
  `eps_start_export_attempt(series, {format, request_id?, client_type?})`,
  `eps_update_export_attempt(id, {stage?, status?, stage_ms?, error_code?, error_detail?, version_id?, job_id?})`
  (stage_ms merged; finished_at set when status ≠ running; own attempts only; 1-day window),
  `eps_list_export_attempts(workspace, {series_id?, limit 1–50})`. Rows report `abandoned` when still running
  3 minutes after their last update. Rate guard: 300 starts per user per 10 min.
- `eps.profile_slide_facts` deliberately **not** changed (computing the effective profile once was no faster on
  545 candidates; output identical either way).

### Code
- `apps/web/lib/journey/export.ts`: every export call starts an attempt before packaging and updates it per stage
  (`reviewing`, `measuring`, `rendering`, `finished`) with `stage_ms` (review_ms, fit_ms, generate_ms, version_ms,
  sign_ms, workspace_ms, series_ms, wait_measure_ms, wait_render_ms, total_ms), and at the end with status
  ready/pending/blocked/failed, error code/detail, version and job. A recording outage never stops an export.
  A 57014 becomes `DEPENDENCY_UNAVAILABLE` / `reason_code: DATABASE_BUSY` with `attempt_id` and words for Claude.
  After a render starts, later rounds only read that version (`followVersionId`): no new review or generation.
  Reply gains `attempt_id`.
- `check_export` returns `attempts` (last 5 for that lane, each with `summary` in words); for a lane never exported
  the error says what the last try ran into.
- **Helper for the platform agent (project_status):** `recentExportAttempts(ctx, workspaceId, { series_id?, limit? })`
  in `apps/web/lib/journey/export.ts` → `[{ id, lane, format, status, stage, started_at, duration_ms, stage_ms, error,
  version_id, job_id, summary }]`, `[]` when attempt records are not wired. `ctx.exportAttempts` is wired in
  `journeyContext` (mcp.ts) from `services.presentation`.
- `apps/web/lib/package-http.ts`: `packagePresentation(..., options?: { followVersionId?, now? })`; returns
  `timings`; the ready PDF link reuses the version already read (`downloadVersionPdf(actor, id, known)`).
- `apps/web/lib/presentation-pptx.ts`: one `getVersion`, images read 6 at a time with the known version
  (`getVersionMediaContent(actor, id, asset, known)`).
- `packages/central/src/presentation.ts`: `known` version on `downloadVersionPdf` / `getVersionMediaContent`;
  `startExportAttempt` / `updateExportAttempt` / `listExportAttempts` (optional on `PresentationOperations`).
- `packages/central/src/client.ts` (small, shared): per-RPC client deadline — 55 s for `eps_generate_version`, 30 s
  for the review and fit request, 15 s for everything else.
- `apps/web/lib/server-info.ts`: REQUIRED_MIGRATIONS gains `20261206231000` (m62, missing at base — that test was
  already failing) and `20261207120000` (m65). Other agents will add theirs: merge the list.
- Contracts: `tools/update_cycle14_export_contracts.py` (idempotent; checked by running twice) updates the export /
  check_export descriptions and adds optional `CheckExportResult.attempts`; then `generate_runtime_contracts.py`
  (277 schemas) and `check_m07_parity.py` → PASS. No new tools.

## Dry runs (live, rolled back), after m65 — ms

| call | final | selection | shortlist |
|---|---|---|---|
| review_snapshot_data (owner) old → new | 1,339 → 1,047 | 1,735 → 1,348 | 4,570 → 3,185 |
| eps_get_workspace_review | 1,210 | 1,626 | 3,588 |
| eps_generate_version, new content | 5,010 | 6,341 | 13,617 (fit faked in the txn) |
| eps_generate_version, same content again | 23 | 23 | 25 |
| start / update / list attempt | 15 / 11 / 21 | | |

Second dry run of the final migration file: generate 5,438 / 6,601 / 13,831; again 41 / 25 / 24.
Shortlist generate breakdown after m65: locks 781, review 3,605, inventory 434, hashes 891, inserts 3,151,
transcripts 4,719 (was 6,813). **Generation is still over 5 s at 130 people** (and over 8 s), which is why m65 also
sets the 50 s function budget. With it, all three lanes fit comfortably; without it, Shortlist would still time out.

## Fallback not built (needs your decision)
`presentation_capture` job: `export` would enqueue a capture job and return its `job_id` (wait_for_job works),
the worker would run the capture under the user's authority in its own transaction (no PostgREST 8 s limit).
Needs: m29-style job kind (check constraints, `eps.jobs` kind lists, stage entry points), the code allow-lists
(packages/central/src/jobs.ts, specs-runtime-gateway.ts, packages/jobs/src/types.ts, attempt-trace.ts,
integrations n8n-dispatch.ts, worker runtime-types/n8n-orchestrator/runtime-main/runtime.ts, n8n builder, labels),
an n8n workflow change and a worker release, plus acting-user authority in the worker (it has none today). I
recommend the function budget (in m65) instead, and, as the next speed lever, making `eps.presentation_scope` /
`eps.review_scope` cheaper (2–3 ms each, evaluated per row by RLS everywhere in this path). Tell me if you want the job.

## Tests (worktree root)
- `node tools/run-tests.mjs tests/server/export-attempts.test.ts` → 7/7 (new: attempt stages and timings,
  57014 leaves a failed attempt, blocked/failed reasons, recording outage, check_export last-try text,
  follow-version path, PPTX single version read, client deadlines).
- `tests/server/editorial-pptx.test.ts` → 9/9 (now asserts the known version is passed to every image read).
- `packages/central/test/presentation-assets.test.ts` → 3/3 (new: no extra `eps_get_version` with a known version).
- MCP/journey set (mcp-every-tool, mcp-journey, journey*, package-download, presentation-http,
  m06-transcript-contracts, export-attempts, editorial-pptx) → 81/81.
- `npm run test:central` → 231/231. `npm run test:contracts` → 13/13. `tests/server/server-info.test.ts` → 4/4.
- `npm run test:unit` → 829/831 before the server-info fix; the remaining failure
  `tests/server/theme-literals.test.ts` (styles/presentation-start.css) is unrelated and was already failing.
- `npx tsc --noEmit -p .` → only the existing error in `tests/e2e/cast-profile-inline-video.spec.ts`.
- `tests/db/*.sql` not run (no local database).
- Dry-run harnesses: `tracking/evidence/cycle14-export/` (head + m65 + tail; set the actor id).

## Unverified / needs release
- m65 live (apply after 20261206231000 with the owner tool step `c14_m65`; then `notify pgrst, 'reload schema'` if
  PostgREST does not pick up the function settings by itself). The function budget is documented by Supabase but
  not yet observed end to end through PostgREST here.
- Web code needs the slides/staging deploy. No worker or n8n change.
- The browser Download dialog uses the same packaging (faster) but does not record attempts (MCP/API export does).

## Verify on staging after release
1. `select proconfig from pg_proc where oid='public.eps_generate_version(uuid,jsonb,text)'::regprocedure` shows
   `statement_timeout=50s`; `select count(*) from eps.export_attempts` works.
2. MCP `export` Breadfast (newest of the duplicates: the one with 130 assignments and 3 lanes) `lane: final`,
   then `selection`, then `shortlist`, `format: pdf` — each `ready` (shortlist may say `pending`: wait_for_job, then
   export again with the same key).
3. `check_export` with each returned version_id: slides listed, `attempts[0].status = ready`, stage_ms present.
4. Export the same lane again with a new key: answers in well under a second with the same version (early reuse).
5. Forced failure: export a lane with a blocking issue (e.g. a pinned picture deleted) → `check_export` / attempts
   show `blocked` with the reason.

## Review fixes (branch cycle14/review-export from 2c75c40f)
1. **Early reuse is opt-in.** `eps_generate_version` accepts an optional boolean `reuse_checked_review` (anything
   else → VALIDATION_FAILED). Only when it is `true` does the m46 reuse run before the source locks and the review.
   Library facts, review status, media/frame and logo availability do not bump the draft, so every other caller keeps
   the full locks + review + INPUT_CHANGED path. The flag cannot come from user input: `parseGenerateVersion` still
   refuses unknown keys; the central client adds it only through `generateVersion(..., { reuseCheckedReview: true })`,
   which only `packagePresentation` (it has just reviewed) passes. The migration now patches two exact-once needles
   (the `review_body` allowed keys, and the lock line); the target md5 pin is unchanged
   (`75054de974f7620fd6d95a8e026514e9`), and the self-check also looks for both new texts.
2. `eps_start_export_attempt`: a missing or null `format` (and a null `client_type`) is VALIDATION_FAILED; in
   `eps_update_export_attempt` a null `stage`/`status` is VALIDATION_FAILED too (was a silent no-op).
3. `export.ts failure()`: an unexpected (non-DomainError) error is recorded as `EXPORT_FAILED` with the generic
   detail "An unexpected error stopped the export."; the error is still rethrown to the server's error projection.

Dry run of the revised m65 (live, rolled back, Breadfast Final):
| step | ms | result |
|---|---|---|
| flagged generate, new content | 5,307 | queued |
| flagged generate again | 23 | early reuse |
| plain generate, same content | 2,061 | full path, late m46 reuse |
| change one library fact (draft and row unchanged) | – | – |
| plain generate, now-stale fingerprint | 2,054 | INPUT_CHANGED |
| flag "yes" | – | VALIDATION_FAILED |
| start attempt without format / with null format | – | VALIDATION_FAILED / VALIDATION_FAILED |
| update attempt with null status | – | VALIDATION_FAILED |
Harness: `tracking/evidence/cycle14-export/review-fixes-tail.sql`.

Tests: new cases in `packages/central/test/presentation.test.ts` (flag only via options; flag in input refused
before any call), `tests/server/package-download.test.ts` (packaging asks for the reuse),
`tests/server/export-attempts.test.ts` (generic detail, raw text never stored). `test:central` 232/232; server set
(export-attempts, package-download, editorial-pptx, mcp-journey, mcp-every-tool, mcp-error-projection,
presentation-http, journey-files-export, server-info) 52/52; typecheck clean apart from the existing e2e error.
