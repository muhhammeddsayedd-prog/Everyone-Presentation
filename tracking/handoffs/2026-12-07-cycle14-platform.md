# Cycle 14 — platform: refusal texts, project archive and test label, project_status jobs (Agent 6)

Branch `cycle14/fix-platform` (from 7ca71c3e), worktree `D:/Everyone/Presentation/EPS-c14/platform`. Not pushed.
Migration: `supabase/migrations/20261207150000_m68_projects_archive_labels.sql` (not applied live).

## Causes found (evidence: read-only live queries, ids and counts only)

1. **"10 duplicate Breadfast projects, no way to archive them."** There are 11 Breadfast projects. 9 of them are *already
   archived* on the Projects page (the m42 Studio archive, `eps.project_folders.archived_at`), but `find_project` read
   `eps_list_projects`, which only knows `public.projects.archived_at`, so Claude kept seeing all 11. Claude also had no
   tool to archive or to mark a run as a test.
2. **Client name / logo "permission" failures.** 10 of the 11 Breadfast projects have no `client_id` (there is only one
   row in `public.clients`). `eps_update_project` answered `CAPABILITY_REQUIRED "Canonical client write permission is
   required."` for a missing client, which reads like a permission problem. No `update_project` failures are kept in the
   database (failures are not audited) and all 10 client_logo uploads of 12-06/12-07 came from the browser, so the exact
   MCP calls could not be read back; the shape (client_name on a project without a client) is the only path to that text.
   `bring_in_file kind=logo` sets the *presentation (workspace)* logo, not the client record; its summary said "is now the
   client logo", which added to the confusion.
3. **project_status jobs.** It listed queued + running only and called them all "running". The final Breadfast project
   (8b2852b8) has 169 failed `portrait_framing` jobs (PROCESSING_FAILED) that project_status never showed.

## Archive choice (explained, per brief)

`eps_api_owner` may update only `name,row_version,updated_at` on the shared `public.projects` (m01 grant), and no central
function sets `archived_at`. So Studio does **not** set `public.projects.archived_at`. Archive = the existing m42 Projects
page archive (restorable, team-wide, already in the UI). It hides the project from the Projects page and now from
`find_project`. Nothing deletes or changes a `public.projects` / `public.clients` row (owner decision: archive only).

## What changed

- **m68** `20261207150000_m68_projects_archive_labels.sql` (additive; target check `current_user='postgres'`; requires m42+m47;
  refuses a second run; owners/ACLs of replaced functions kept and re-checked). md5 pins (live bodies, checked 2026-12-07):
  - `public.eps_update_project(uuid,jsonb,text)` `09a50787ac6021a842fa068f0f6eba31` — refusals now `CLIENT_NOT_LINKED` (409),
    `CLIENT_WRITE_NOT_GRANTED` (403), `STALE_CLIENT_VERSION` (409, current client row_version), `CLIENT_LOGO_NOT_READY` (422).
    Rules otherwise unchanged.
  - `eps.project_folder_dto(uuid,text)` `902a76eff391f413f7f57008cb63aeec` — adds `labels`.
  - `public.eps_list_project_folders(jsonb)` `abb86320e42a1446cd1971611cfbe2cd` — new options `label` ('test') and `project_id`.
  - New `eps.project_labels` (project_id,label PK; removed_at, never deleted; RLS for eps_api_owner; closed to authenticated).
  - New `public.eps_set_project_label(uuid,jsonb,text)` (owner eps_api_owner, execute to authenticated; projects.write +
    write access; Idempotency-Key; audit `project_label.update`).
- **Central/domain**: `packages/central/src/errors.ts` (4 new codes with fixed messages saying what to do),
  `packages/domain/src/project-folders.ts` (labels, list options, `parseProjectLabelChange`, optional `setProjectLabel`),
  `packages/central/src/project-folders.ts`, fixture `apps/web/lib/project-folders-fixture.ts`, fixture `updateProject`
  codes in `packages/domain/src/index.ts`, HTTP `POST /projects/{id}/labels` in `apps/web/lib/project-folders-http.ts`.
- **Refusals** `apps/web/lib/mcp-refusals.ts` (new) + small hooks in `apps/web/lib/mcp.ts`: every MCP refusal of
  `CAPABILITY_REQUIRED` gets `details.can_do` (project managers, then editors, read with the caller's own
  `list_project_members` access; never the caller) and `details.say` (a ready sentence; without names it points at "a
  producer or the Studio administrator (the workspace owner)"); client codes get their own sentence. The message ends
  with `Tell the person: "…"`. `mcp-error-text.ts` passes `say`, `can_do`, `upload_page` to text-only clients. The
  journey `require` / step-gate messages now say "Nothing was changed: … needs <capability>".
- **Files** `apps/web/lib/journey/files.ts`: every file refusal (unknown kind, missing candidate_id, wrong type, too big,
  link unreachable/slow, upload-session/transfer refusals) carries `details.upload_page` and `details.say`; access codes
  keep their own text. Logo summary now says "is now the logo on this presentation's slides".
- **Lifecycle** `apps/web/lib/journey/lifecycle.ts` (new): journey tools `archive_project` (`POST /projects/{id}/archive`,
  body `{restore?}`) and `label_project` (`POST /projects/{id}/label-changes`, body `{label:'test', on?}`); routes in
  `journey-http.ts`, names in `mcp.ts` `JOURNEY_TOOLS`; `set_project_label` in `FOLDER_TOOLS`.
- **find_project** reads `list_project_folders` (scope all): archived projects left out unless `archived: true`;
  `label: test` filter; each row has `archived` and `labels`. Falls back to `list_projects` only when folders are not
  available (FEATURE_NOT_IMPLEMENTED).
- **project_status** (`apps/web/lib/journey/projects.ts`, `jobReport`): reads queued, running, waiting_for_input and
  failed (≤500, last 24 h). `jobs` = {queued, retrying ("retrying after <reason>"), running, stalled, waiting_for_input};
  `failed_last_24h` = total, by kind with reason counts, latest 5 (reason, message, can_retry). Summary line names them.
  Stalled: the Job contract has no `lease_expires_at`, so a running job with no update for 5 min (`STALL_AFTER_MS`; a
  stage lease is 90 s and each heartbeat/progress event moves `updated_at`) is stalled; if a later Job contract carries
  `lease_expires_at`, it is used instead. Hook for the export agent: failed export attempts can join `failed_last_24h`
  (comment on `jobReport`); nothing depends on it.
- **UI** Projects page action bar: "Mark as test" / "Not a test" (single) and "Mark all as test" / "Not tests" (many),
  flask icon (`Icon.tsx`), with Undo; a labelled folder's status reads "Test · …" (`FolderViews.tsx`). Archive was
  already there (m42).
- **Contracts** `tools/update_cycle14_platform_contracts.py` (idempotent: second run byte-identical) → openapi, catalog,
  parity; then `generate_runtime_contracts.py`. New: `set_project_label`, `archive_project`, `label_project`;
  `list_project_folders` + `label`, `project_id`; `ProjectFolderItem.labels` (required); `find_project` + `archived`,
  `label`; `ProjectStatusResult` documents `jobs`, `failed_last_24h`. 176 tools.

## Tests (worktree root, Node via tools/run-tests.mjs)

- `node tools/run-tests.mjs tests/server/cycle14-platform.test.ts` — 14/14 pass (refusal text snapshots for permission
  with/without names, client codes, central mapping, MCP end-to-end refusal with names; file refusals with upload page;
  project_status grouping; archive/restore; label on/off; find_project archived/label/fallback; journey HTTP routes;
  domain DTO/query).
- `node tools/run-tests.mjs "tests/contracts/*.test.ts" "packages/central/test/*.test.ts"` — 243/243 pass.
- `node tools/run-tests.mjs "tests/domain/*.test.ts" "tests/server/*.test.ts"` — 838 tests: 835 pass, 3 fail on the first run; fixed two (journey.test.ts HTTP find_project fake now serves list_project_folders; server-info REQUIRED_MIGRATIONS gains m62 `20261206231000`, which was already missing on 7ca71c3e, and m68 `20261207150000`). Remaining failure `theme-literals.test.ts` (styles/presentation-start.css) also fails on clean 7ca71c3e; not touched here. Re-run of the affected files: all pass.
- `python tools/check_m07_parity.py` — PASS (176 runtime = 176 catalog tools).
- `npx tsc --noEmit -p .` — only the pre-existing error in `tests/e2e/cast-profile-inline-video.spec.ts` (present on 7ca71c3e).
- Updated `tests/server/journey.test.ts` (find_project now reads list_project_folders) and `apps/web/lib/server-info.ts` REQUIRED_MIGRATIONS (staging reports the schema behind until m68 is applied).

## Dry runs on live (rolled back; `set local role postgres`, acting as a real project member via request.jwt.claims)

1. `tracking/evidence/cycle14-platform/m68-dry-run-1.sql` (m68 inlined; rerun from the main checkout with `npx supabase@2.122.0 db query --linked --file <abs path>`): m68 applied in **0.13 s**; whole run 0.71 s. PASS: client_name on 8b2852b8 (no client) →
   `CLIENT_NOT_LINKED`; label on (0.28 s) + replay; list label=test active (0.06 s) → 1; archived view → the archived
   0e53cead; `project_id` option returns an archived folder; q=breadfast active → 2 (0.13 s); label off; bad label →
   INVALID_REQUEST; stale project → STALE_RESOURCE_VERSION.
2. `tracking/evidence/cycle14-platform/m68-dry-run-2.sql`: on b10d4b05 (the one with a client; the acting user is a client writer) wrong client version →
   `STALE_CLIENT_VERSION`; unknown logo id → `CLIENT_LOGO_NOT_READY`; `eps.project_labels` not readable by
   authenticated (42501). `CLIENT_WRITE_NOT_GRANTED` is covered by unit tests only (no non-writer member on that project).
Both ended with `rollback`; nothing changed live.

## Breadfast projects for the owner to confirm (nothing archived by me)

| project id | created (UTC) | Projects page | client | roles | assignments | series | ready |
|---|---|---|---|---|---|---|---|
| d66759bf-41cf-421f-9fb6-b6870e284740 | 11-04 11:02 | archived | no | 14 | 1 | 1 | 1 |
| 0702ceea-ca80-4624-a39c-52d6d3471d68 | 11-05 10:30 | archived | no | 14 | 13 | 4 | 2 |
| 8d7f2c4d-1ee2-4f07-b011-3e802d826f62 | 11-05 11:32 | archived | no | 14 | 7 | 2 | 1 |
| 160677f9-043b-4b8c-8b3f-67b49ab0cc56 | 11-12 09:58 | archived | no | 14 | 24 | 2 | 1 |
| 76d79369-2f30-49c3-a73a-201a3bef6700 | 11-12 11:29 | archived | no | 14 | 6 | 1 | 1 |
| 1acaa6ee-82f4-4b85-8fc4-1fbed9216058 | 11-19 11:18 | archived | no | 14 | 3 | 1 | 1 |
| b10d4b05-ec55-45c8-86fc-cb84056b77fa | 12-06 11:23 | archived | yes | 0 | 0 | 0 | 0 |
| 0e53cead-c6cf-4ca7-86c9-0a24ad8c5b39 | 12-06 11:33 | archived | no | 0 | 0 | 0 | 0 |
| 171451d5-0efd-4e10-95b7-7715c47c88a5 | 12-06 11:37 | archived | no | 1 | 0 | 1 | 0 |
| 4ca5e831-5b39-4f0e-8879-b07ec1c9f71d | 12-06 16:28 | **active** | no | 14 | 50 | 1 | 0 |
| 8b2852b8-2561-433c-9034-c3d1cfef1103 | 12-06 20:29 | **active** | no | 14 | 130 | 3 | 0 |

"archived" = Projects page (m42) archive already set by someone in the UI; `public.projects.archived_at` is null for all.
8b2852b8 is the 130-person test project (169 failed framing jobs). Suggest: owner confirms whether 4ca5e831 should be
archived and whether all 11 should get the test label (once m68 is live: `label_project`, then `archive_project`).

## Still unverified

- Needs m68 live: labels, `project_id`/`label` list options, `set_project_label`, `archive_project`/`label_project`
  (they call `list_project_folders` with `project_id`, refused by central before m68), `find_project label=test`, the new
  client codes. Before m68 the web still works: labels read as [], find_project without label/archived works.
  **Apply m68 before (or with) the web release.**
- Refusal enrichment is on the MCP path (`invokeMcpTool`, tools/call gate, run_operation gate); the plain `/api/v1`
  HTTP path returns the old shapes (plus file details from journey routes).
- Stalled detection uses updated_at (5 min) until the Job contract carries `lease_expires_at`.
- Default toolset grows by 2 journey tools (`archive_project`, `label_project`): run `measure_mcp_toolsets` at merge.
- UI change not checked in a browser (no build/dev run per brief).

## Orchestrator: verify on staging after release

1. Apply m68 (`c14_m68`, after the m63–m67 steps); check `select md5(prosrc)…` changed for the 3 functions and
   `eps_set_project_label` exists, owner eps_api_owner.
2. MCP: `find_project q=breadfast` → only the active ones (2 today); `find_project q=breadfast archived=true` → 9.
3. `label_project` on 8b2852b8 → "labelled test"; `find_project label=test` lists it; Projects page shows "Test · Casting
   in progress" and the action bar toggle; `label_project on=false` → back.
4. `archive_project` on a staging-only test project → leaves Projects; `archive_project restore=true` → back.
5. `run_operation update_project` with `client_name` on 8b2852b8 → `CLIENT_NOT_LINKED` with `Tell the person: …`.
6. As a user without projects.write (or viewer), `archive_project` → `CAPABILITY_REQUIRED` with `can_do` names.
7. `bring_in_file kind=logo link=<non-image link>` → refusal with `upload_page` and `say`.
8. `project_status` on 8b2852b8 → summary "Jobs: … failed in the last 24 h (portrait framing …)" (after the framing fix
   the count depends on the window), `failed_last_24h.by_kind`.
