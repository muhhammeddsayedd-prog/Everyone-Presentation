# Work packages A–H: merge and release to slides + staging (2026-12-07)

Owner request: audit packages A–H, then commit, merge, prove the migrations, apply them live, release the worker
and deploy slides (owner: "Do all from 1-6, you have my full approval"). Production web is not part of this release.

## Commits before the merge
- A `d1194169` help menu guard (was uncommitted). E `3e95e6fa` (all of package E was uncommitted). H `28a14b15`
  (all of package H was uncommitted; its 288 win32 screenshot baselines, 35 MB, are git-ignored, not committed).
- Pushed for the first time: wp/a-hotfixes, wp/e-slide-layout, wp/f-smart-search, wp/g-access-control, wp/h-responsive-foundation.

## Merge into cycle14/breadfast-fixes (order B#1+B#2 → C → A → F → G → E → H)
Conflicts resolved:
- `server-info.ts` REQUIRED_MIGRATIONS: union, in order m69d, m69b, wp_f, m69g, m69 (G had not listed m69g).
- `CastMode.tsx` (D × F): F's smart name match and highlighted names, plus D's rule that people already on the slide
  stay listed, disabled, as "Added" with where-else presence (`PickerName` gained an `extra` slot for it).
- `writes-casting.ts` imports (D × E); `mcp-tool-catalog.json` / `operations.md` (G re-wrote them with pre-D wording:
  kept D's text); `generated-contracts.json` regenerated from the merged openapi.yaml each time.
- E's migration renamed `20261207185000` → **`20261208180000_m69_template_1_4_6.sql`** so it runs after F and G
  (it patches every function naming '1.4.5'; running last covers all of them).

## Fixes found on the merged head
| Finding | Fix |
|---|---|
| m69g granted its trigger function to PUBLIC (unit test `no migration after m50 grants a function to PUBLIC`) | grant removed; Postgres checks trigger EXECUTE only at CREATE TRIGGER |
| **m69g `eps.access_scopes_client()` kept the default PUBLIC execute** (found by the live dry run: worker role 12 → 13 functions = the 2026-12-05 outage pattern) | revoke from PUBLIC; granted to eps_member_owner + the callers of project_members_dto (commit 27101978) |
| E's m69 still had a `@@CONTENT_SHA256@@` placeholder | real 1.4.6 hash `2267b8f8…` |
| E's 1.4.6 still printed the pre-m69d lane headings | 1.4.6 prints stored shortlist → "Cast Selection.", selection → "Cast Shortlist.", final → "Final Cast." |
| E's migration cites a 1.4.6 SQL mirror test that did not exist | `tests/worker/editorial-1-4-6-sql-mirror.test.ts` (513 decks incl. 1–37 people split) |
| feedback-summary route test: 4 calls ≠ 3 (G's 403 → capability check) | test answers `eps_get_capabilities` |
| Vercel build: client `CastMode`/`CastSearch` imported values from the `@eps/domain` index (exports node:fs storage) | import `packages/domain/src/name-search` directly (1a37f54e) |
| lint: unused import (merge), useless assignment (G), react-compiler rules (E, H) | fixed / commented disables |

## Tests on the merged head
- typecheck: only the pre-existing `cast-profile-inline-video.spec.ts` error.
- unit 952/953 (only the pre-existing theme-literals colour baseline). Lint: only the 4 pre-existing errors.
- Local `next build` OK. Template pins `--check` OK for 1.2.0 … 1.4.6.
- Replica `eps-c14-release-replica` (image eps-c11-hidden-base:m48 + every migration through m69, via
  development/access-control/replica-reset.sh): all 13 cycle-14 migrations apply in order; m69 admitted 1.4.6 in 10
  functions; m69g 41/41 PASS; wp-f smart-search 719 PASS (as supabase_admin); 1.4.6 + 1.4.5 SQL mirrors 4/4;
  functions executable by PUBLIC: 0. m47 scan_functions fails as before (pre-existing, cycle 13).

## Live database
- Combined live dry run (one transaction, rolled back): `Mostafa Database/migration/04-import/dryrun-c14-wave1.mjs`.
- Applied with the owner tool (backup `apply-migration.mjs.bak-2026-12-07-wave1`), sha256-pinned steps:

| Step | Migration | History |
|---|---|---|
| wpf_search | 20261208100000_wp_f_smart_cast_search (12.6 s) | 114 |
| wpg_m69g | 20261208170000_m69g_access_scopes (sha 69654d43…) | 115 |
| wpe_m69 | 20261208180000_m69_template_1_4_6 (sha f6b9cccf…) | **116, latest 20261208180000** |

- Read-back (`postcheck-c14-wave1.mjs`): worker role 12 functions (unchanged), PUBLIC-executable 0, templates
  1.4.0–1.4.6 registered, Studio default still **1.4.5**, 6 856 name-key rows; `notify pgrst, 'reload schema'` sent.
- (m69b was applied earlier by package B: history 113.)

## Web (previews; production unchanged)
Stage receipt `tracking/evidence/m07/controlled-pilot/2026-12-07T19-45-35-316Z-7a210ab2-web-source.json` (753 files,
0 private hits; private copies deleted). EPS_BUILD_SHA = 1a37f54e. (Receipt 19-41-47 = the first stage, whose
Vercel build failed on node:fs; not deployed.)

| Site | Deployment | Rollback |
|---|---|---|
| slides | dpl_CdM1cba2 (pilot-ji5zsfisq) | pilot-cgp1qd9hl (dpl_FXQfAo6D) |
| staging | dpl_4BCdsLDg (pilot-2bzzp2w9u) | pilot-n8xsw3o7t (dpl_C2QkHrM4) |

Smoke: `/` 307, `/mcp` 401 with each host's own protected-resource URL, page `data-dpl-id` matches.

## Not done / open
- **Production web** still runs cycle13/mcp-journey; its casting has been broken since m69d (history 112). Fix = merge
  cycle14/breadfast-fixes into cycle13/mcp-journey and deploy production.
- Signed-in browser checks of the new features (bell, breakdown modal, frame editor, smart search, invite scopes,
  slide delete, responsive) were not run here: no signed-in session in this harness.
- Worker release: see below.

## Worker release: RELEASED 2026-12-07 22:13Z (after the owner cancelled the dead job)
- Owner chose "mark the job cancelled directly in the database": the app's `eps_cancel_job` refuses failed exports
  (m06 rule, INVALID_TRANSITION via the Studio connector), so `Mostafa Database/migration/04-import/cancel-dead-export-8890a013.mjs`
  stamped `cancel_requested_at` on that one row only (status stays `failed`, row_version 2 → 3, no status triggers;
  checked exact state under row lock; presentation_retry 1 → 0), committed 22:01:48Z.
- Rollout with every check on (no wrapper): state 22:02:15Z → pause 22:02:41Z (passed) → env 22:03:21Z → deploy →
  new daemon **dpl_7LSQzsV3kAPkVwAQZuuTWjbtzkGP** (run 1de80b09, image daemon@0a6dbdf0, 1 instance alive in dub1) →
  pin 22:12:47Z (frame + portrait native_image_id = sha256:29251cba…) → resume 22:13:06Z (passed).
  Rollback: previous worker dpl_AUA3AhRG (native e23f7951).
- Studio default template set to **1.4.6** through `update_settings` (row_version 17 → 18).
- Read-back (`postcheck-c14-worker.mjs`): configs enabled, both pins on 29251cba, no queued/running jobs, no job
  touched since the new daemon started, so no real job has gone through it yet. Watch the first render/export.

### Earlier: built and pushed, not rolled out
- Build run `1de80b09-544c-469d-b39b-88fc753fa22d` from 1a37f54e (source `e352a558…`, 317 files). Both images rebuilt
  (template 1.4.6 changes the native graph): native `sha256:29251cba…` (tag native:c14-1de80b09), daemon
  `sha256:0a6dbdf0…` (tag daemon:c14-1de80b09); VCR digests read back equal (regctl 0.11.7).
  Seals: daemon source `e352a558…`, compatibility `ceb6dc3a…`, manifest `11d230dc…`. Deploy output emitted.
- Plan `.local/editorial-release/worker-c14/plan.json`; receipts `tracking/evidence/cycle14/worker-release-wave1`
  (state only, 19:53:36Z). Live: worker still dpl_AUA3AhRG (native e23f7951), all five configs enabled.
- **Stopped at pause:** the drain rule counts one job, 8890a013 (presentation_export, failed 2026-12-05 01:32 during
  the worker outage, SNAPSHOT_INVALID, retryable false). The 12-06 release skipped WORK_NOT_DRAINED through a wrapper
  with the owner's OK; this session's auto-mode guard refused that wrapper. Owner decision needed: either approve
  the wrapper again, or cancel 8890a013 (then the rule passes as is).
- Then: `pause → env → deploy → ready → pin → resume` with EPS_ROLLOUT_PLAN / EPS_ROLLOUT_EVIDENCE set as above,
  run from this worktree (supabase/.temp/project-ref copied from the main checkout).
- After the worker: set the Studio default template to 1.4.6 (Settings / MCP update_settings). Until then new series
  stay on 1.4.5 and everything renders on the current worker; the editor already draws 1.4.6.
