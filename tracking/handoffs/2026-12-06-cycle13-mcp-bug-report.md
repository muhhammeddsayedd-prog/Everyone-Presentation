# 2026-12-06 — Cycle 13: MCP connector bug report (EPS-01..EPS-10, DATA-01..03)

Owner decisions: fix + live DB + slides/staging (production web unchanged); EPS-06 template 1.4.6 if needed; ages fixed;
duplicates under the 29 Nov rule only (casting ID / same video / face check), name-only pairs to a review list.

Branch `cycle13/mcp-bugfix` (worktree EPS-c13-mcp): fix 484996d9, merge of mcp-journey bd6be307 = 3c49d4c2. Not pushed.

## Causes found and fixes
| ID | Cause (verified) | Fix | Live? |
|---|---|---|---|
| EPS-01 | review_fit worker allow-listed overflow field names from before template 1.4.x (caption_name, caption_details, cover_note, copy.*). An overflow on those failed the proof check, the error was re-thrown, no failed event was published, the lease expired 3× → PROCESSING_FAILED, empty details (live jobs e5aca567/5e70d556 confirm: stage_attempts 3, details {}). Not the photos. | Accept any bounded field path; publish `failed` at once with `details.reason_code`. Long names now show as a real "does not fit" block. | **NO — worker release blocked** (Docker engine unresponsive; D: 140 MB free). |
| EPS-02 | `listAll` always added `limit`/`cursor`; list_candidate_photos takes neither. | `listUnpaged`; journey tests now validate every internal call against its catalog schema (`tests/server/journey-contract.ts`). | slides + staging |
| EPS-03 | `eps_submit_specs` took **14.3 s** (live rolled-back dry run): specs_submit idempotency policies matched `jobs.id::text`, scanning all jobs and running specs_scope per row (1,041 ms vs 19 ms per check). | m58: uuid comparison. Live: **0.31 s**. | **live (m58)** |
| EPS-04 | Filtered search ran role_candidate_fits per library person twice and computed cast_search_match for every row before the limit: 16.4 s under MCP claims. Background load (UI polling eps_list_jobs/get_workspace_summary) adds to it. | m59: fitting set once (quick gender/playing-age/age pre-check), match details only for the page. Live: 2.4 s. Web: one retry on 57014, then DATABASE_BUSY. 8 parallel find_people on prod: 8/8 OK. | **live (m59)** + web on slides/staging |
| EPS-05 | `cast_supplied_age_bounds` read only "13"/"30-40"; archive bands and "N years old" gave no age → nobody fitted male 35–50. | m59: lenient parser (bands, "N years", "Age 65+", Child/Teen, Arabic digits; TS mirror), playing-age fallback; 6,852/6,856 people now have an age. | **live (m59)** |
| EPS-06 | Slides were framed on the detected face (faces centred on the 4 named people, framing status found). The off-frame pictures were the **contact sheet**: sharp `position:'attention'` chased bright backdrop. | Centre / stored focus crop. No template 1.4.6 needed. | slides + staging |
| EPS-07 | adjust_roles passed partial requirements to update_role; unknown keys/wrong types surfaced as the internal schema. | Normalise the 11 keys, merge on update, refuse headcount 0, errors name the journey tool (+ `details.operation`); catalog lists the keys. | slides + staging |
| EPS-08 | Claim cleared `error`; DTO kept only cause_code. | m60 `last_attempt_error` (cycle 13 clients only, contract 2026-12-cycle13); wait_for_job shows attempt + previous error. | **live (m60)** + web |
| EPS-09 | Non-JSON facets → bare INVALID_REQUEST. | Object accepted; errors name /facets and the facet keys. | slides + staging |
| EPS-10 | `{}` filters → fits:true. | find_people says "no filters set" and suggests suggest_candidate_filters. | slides + staging |
| DATA-01 | 29 Nov rule: 0 safe pairs (0 casting-ID, 0 two-profile same-video). 157 name clusters / 354 people are name-only. | Not merged. Review list (real names, not committed): `.local/data-review/2026-12-06-library-review.md`. | — |
| DATA-02 | 7 records without a name. | Listed in the same review file. | — |

## Live database (owner tool, backup `apply-migration.mjs.bak-2026-12-06-m58-m60`)
- Each migration was dry-run on live inside a rolled-back transaction first (m58+m59+m60 together passed their checks).
- `c13_m58` (sha 4f4f682e…) → history 102; `c13_m59` (sha 119ae93b…) → 103; `c13_m60` (sha 4af434d0…) → **104, latest 20261206222000**.
- All backward compatible with the production web (policy only; same response shapes; m60 field only for cycle 13 clients).

## Web
Stage receipt `2026-12-06T14-41-38-902Z-51c7a2ef` (714 files, 0 private hits; private copies deleted). Per-host MCP env + APP_BASE_URL + EPS_BUILD_SHA 484996d9.
| Site | Deployment | Rollback |
|---|---|---|
| Slides | pilot-62dn1er9g (dpl_aCn2Don5) | pilot-l7ssm0lxc (dpl_J3isQD9S) |
| Staging | pilot-5b7z8ftv4 (dpl_9v2b8YBr) | pilot-d1e64vm31 (dpl_5xHAWe9T) |
Signed-out smoke on both: `/` 307, `/projects` + `/api/session` 200, `/mcp` + `/api/v1/journey/projects` 401, PRM names each site's own /mcp.
Production web unchanged (dpl_JBRGSrCn line) — the claude.ai connector on prod has the DB fixes but not the web fixes.

## Tests
- unit 820/822 (2 failures: theme-literals guard — pre-existing; every-tool probe — fixed after the run, rerun 2/2), contracts 13/13, central 230/230,
  worker review-fit/runtime/framing 24 pass / 0 fail, journey + new bug-report tests 49/49.
- No local DB replica (Docker unresponsive): SQL verified by live rolled-back dry runs instead.

## Next
1. Free space on D: and restart Docker Desktop, then release the worker (native + daemon rebuild: packages/domain changed) — this is what fixes EPS-01.
2. Signed-in retest on staging/slides through a connector to that host: EPS-02/06/07/09/10, export (after worker).
3. Owner: production web deploy after retests; review the duplicate list; delete/archive the test projects.

## 2026-12-06 16:45 UTC — breakdown stuck behind the cast rescan (m62)
- Report: cast breakdown upload sat at "The reading service is busy" (12%). Cause: `eps.claim_job_outbox` was strictly oldest-first; the cast-audit rescan had ~380 candidate_scan jobs queued (356 dispatches ahead of specs job 03fff9cb, each scan stage re-queued at the back). Worker healthy (2 loops).
- Fix m62 `20261206231000_m62_interactive_jobs_first.sql`: bulk kinds (candidate_scan, frame_extract, candidate_appearance, portrait_framing) are offered after every other ready dispatch; order within a group unchanged. md5-pinned, owner/ACL re-checked. Dry run on live (rolled back) OK; owner approved; applied with owner tool step `c13_m62` (tool backup `.bak-2026-12-06-m62`). Live history 106, latest 20261206231000.
- Result: job 03fff9cb went queued → extract_specs → succeeded (apply_specs) within ~2 min of applying.
- Owner then asked to stop the rescan: all 379 remaining candidate_scan jobs cancelled through `public.eps_cancel_job` acting as their requester (reason "Owner stopped the cast rescan 2026-12-06"). Earlier finished scans and filled facts unchanged. No web/worker deploy needed (DB-only change).
- Test: tests/server/claim-interactive-first.test.ts (2) + worker-role-public-grants (2): 4/4 pass.
