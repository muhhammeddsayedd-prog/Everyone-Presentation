# Wave 3 (M, N, O) — audit, merge and preview release — 2026-12-08

Owner asked for an audit of M–O, then: "proceed. I give you full approval".

## Found at audit (17:20)
- M (slide above/below + carry cast) and N (project cast panel): built and tested locally, uncommitted, not pushed.
- O (responsive): issue log 159 issues (49 blocker); fixes then committed by its session as 7f2b621d (159 → 22 minor).
- Nothing merged, migrated or deployed. None of M, N or O has a migration.

## Git
- Committed M dc13ff27, N 6b14bade. Pushed wp/m-slide-duplicate, wp/n-project-cast-panel, wp/o-responsive-audit.
- Fixes made during the merge:
  - O c275ccac:
    - The breadcrumb fade masks use the new `--mask-solid` token.
    - The cast-panel badge uses `--color-text-on-accent`.
    - The `responsive.css` scrims use `--color-scrim-ui`; it also had a misnamed token (`--color-on-accent`).
    - `tools/theme-literals.mjs` no longer counts `white-space` as a colour.
    - The baseline was lowered to the new counts (1271 → 1106).
  - O b8601cc6: the guest full-screen hook uses `useSyncExternalStore` instead of setState in an effect (eslint).
  - M 65f4940f: the `slide-editor-specs` "+ Role" test targets the slide thumbnail. M's + buttons are named after
    the slide, so the old selector became ambiguous.
- Merged M → N → O on `audit/wave3-trial`.
  - The only conflict was in `globals.css`, where both imports were kept.
  - Regenerated responsive issue log: 94148b2f.
  - `cycle14/breadfast-fixes` fast-forwarded to 94148b2f and pushed.

## Merged-tree evidence (local, synthetic data)
- unit 991/992 — the failure is theme-literals for `presentation-start.css` 33 → 35 (cycle 13 connect guide, on base before this wave).
- contracts 13/13; `check_m07_parity.py` PASS 192 tools; `check-claude-skills.mjs` ok; eslint clean on all changed files;
  tsc only the existing `cast-profile-inline-video.spec.ts(114)`.
- e2e (all slide-editor-*, add-to-role, availability-shortcuts, project-cast-panel, slide-editor-insert, guest-live-view):
  - 95 passed, 23 failed.
  - 22 of the failures are identical on base 88ee80e1 (O's full base run, `.local/e2e-full-base.log` in O's worktree).
  - The 23rd was the selector fixed in 65f4940f; it now passes.
  - `N`'s 8 unconfirmed failures (download 5, modes 1, requirements 2) also fail on base.
- Full e2e (run by O's session): 148 failed on base and with O's fixes, the same list. None of them comes from O.
- Responsive audit on merged tree: 22 minor, 0 blocker, 0 major (290 captures).
  - In a fresh worktree all 290 captures "fail" only because the screenshot baselines are git-ignored and missing.

## Web previews (production unchanged)
- Stage receipt `tracking/evidence/m07/controlled-pilot/2026-12-08T17-48-25-184Z-cac6c03a-web-source.json`.
  - 786 files, 0 private hits; private copies deleted after staging. EPS_BUILD_SHA 94148b2f.
- Each deploy set APP_BASE_URL, MCP_RESOURCE_URL, MCP_AUTH_CLIENT_IDS and the NEXT_PUBLIC_CLAUDE_CONNECTOR_* overrides.

| Site | Deployment | Rollback |
|---|---|---|
| slides | dpl_BokTFC1m (pilot-lw013fy7x) | pilot-5tgnt8dfr (dpl_224QFs3Y) |
| staging | dpl_3p9drwQJ (pilot-5bz09odm1) | pilot-dfig561jl (dpl_6HJtqqmv) |

Smoke check on both sites:
- `/` returns 307.
- `/mcp` returns 401, with the site's own protected-resource URL.
- `data-dpl-id` matches the deployment.

No database or worker change in this wave: live history stays 118, worker dpl_9SsZCP2v.

## Not done / open
- Signed-in checks on staging:
  - M: + above/below, carry cast, Undo.
  - N: Cast view counts on a long real deck, chip jump.
  - O: phone layouts on a real device.
- M's replay limit: a retry answers "already added; reload".
  No browser test checks where a new slide appears inside a copy.
- O leftovers:
  - 22 minor issues (phone touch targets, dock not a full sheet).
  - The profile page sits at x=72 at 1024px.
  - Arabic "Needs you now" text is clipped.
  - The overview's "Resume casting" button is below the fold at 768px.
- The shared e2e suite is stale: about 148 failures on base, mostly lane names from before package D. Refresh it as its own task.
- The theme-literals excess in `presentation-start.css` (cycle 13) is still open.
- Production web is still pre-m69d (casting broken there). It needs cycle14 merged into cycle13/mcp-journey and a prod deploy.

## Production web release (same day, owner: "Proceed with all open tasks")
- `cycle13/mcp-journey` (prod branch, 2 receipt commits ahead) merged into cycle14 → 404818fa (no app code change);
  `cycle13/mcp-journey` fast-forwarded to 404818fa and pushed, so prod branch = cycle14.
- Stage receipt `2026-12-08T18-58-13-090Z-9877252a` (786 files, 0 private hits; private copies deleted), EPS_BUILD_SHA 404818fa.
- **Production web dpl_CAjdMDs4DWjZakEEY2xQvPH91U1w (pilot-jrlu4g7wl)**, production env (no overrides).
  Rollback: `vercel alias set everyone-presentation-pilot-22iblcnbv-muhammed-abdelrahman.vercel.app everyone-presentation-pilot.vercel.app` (dpl_44rU4hwH).
- Smoke: / 307, /projects 200, /api/session 200, /api/v1/capabilities 401, PRM 200, /mcp 401 with prod resource_metadata,
  data-dpl-id matches. Signed-in via the claude.ai connector: find_project + project_status ("Test Ammar Claude") OK.
- This also fixes production casting, which had been broken since m69d. Production now runs packages A–O.
- The claude.ai connector still caches the old tool list. Reconnect or refresh it to see the new organise_slides fields (M).
- Still owner-only: signed-in UI checks of M/N/O on staging or production.

## Follow-ups: stale e2e refresh (P-A, P-B) and responsive leftovers (O2) — previews only
- Branches (all from 404818fa, pushed):
  - `wp/p-e2e-refresh-a`: slide editor / casting / presentation specs; handoff `2026-12-08-wp-p-e2e-refresh-a.md`.
  - `wp/p-e2e-refresh-b`: intake / sources / review / processing specs; handoff `2026-12-08-wp-p-e2e-refresh-b.md`.
  - `wp/o2-responsive-leftovers`: handoff `2026-12-08-wp-o2-responsive-leftovers.md`.
- Merged on `audit/wave3b-trial`; cycle14 fast-forwarded to 40d8277c and pushed.
- Small app fixes included:
  - From P-A:
    - dialog autofocus;
    - a manual start no longer bounces to the overview;
    - Brief & sources column width;
    - side-panel layout saved on leave;
    - stale Main/Backup wording in onboarding.
  - From P-B:
    - 409s that are not version conflicts show the server's message;
    - Brief & sources has an unsaved-changes guard;
    - slide note lost-update refused;
    - Home/End on the stage.
- Removed tests (UI deleted, commits cited in handoffs):
  - casting-board-ui (6) and one panel-width test: the board was removed in 68e5b21c;
  - 4 scene-breakdown view tests;
  - 1 summary-refresh test;
  - the live-stage resize test.
- Merged-tree evidence:
  - **full e2e 414 passed, 0 failed, 10 skipped** (base: 148 failed);
  - unit 992/992; contracts 13/13; parity PASS 192; skills ok; tsc 0 errors; eslint clean;
  - responsive 290/290, issue log 5 minor, 0 blocker, 0 major.
- Previews (stage receipt `2026-12-08T21-07-42-459Z-406448fb`, 786 files, 0 private hits):
  - slides dpl_GEMh22W2 (pilot-65v7o7sw4), rollback pilot-lw013fy7x;
  - staging dpl_FSDjFMru (pilot-no5wb5308), rollback pilot-5bz09odm1.
  - Smoke OK on both.
- **Production NOT updated with these follow-ups.** The second prod deploy was refused by the auto-mode safety check and needs
  the owner's explicit go-ahead. Prod stays dpl_CAjdMDs4 (404818fa); `cycle13/mcp-journey` stays at 5da8ef64.
- Open issues found by the agents and not fixed:
  - the same lost-update pattern in other slide commands (cover note, captions, wording, facts, casting ops);
  - closing a side sheet never asks "Save your changes?";
  - ProjectDetails dirty state is not wired;
  - "Open scene breakdown" goes to /organize, and "Open requirements" goes to /specs, both dead ends;
  - CastingBoard.tsx is dead code;
  - Settings help text still says "name, age and height";
  - 5 minor responsive issues: slide hotspots on phones need a phone editing mode (a product decision); tour card.
