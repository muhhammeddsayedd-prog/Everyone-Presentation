# Handoff — MCP/API audit, fixes and Claude skills (2026-12-06)

**Branch:** `cycle13/claude-skills` in worktree `D:/Everyone/Presentation/EPS-c13-skills`, cut from `cycle13/mcp-journey` at `67b5833a`. It is committed locally only: not pushed, not deployed, no migrations.

## What was done
- `docs/MCP_API_AUDIT.md` covers:
  - architecture, toolsets and auth;
  - the 22 default tools;
  - the 154 operations by area;
  - conventions and domain rules;
  - 27 findings with status: 17 fixed, 9 deferred, 1 unconfirmed.
- Code fixes:
  - `apps/web/lib/journey/` (writes-sharing, writes-casting, writes-setup, projects, people, feedback, jobs, export);
  - `apps/web/lib/mcp.ts` (field-level schema errors, unknown-tool 404, import time budget, `find_operations` limit);
  - `apps/web/lib/mcp-error-text.ts`, `apps/web/lib/mcp-meta.ts`, `apps/web/lib/server-info.ts`;
  - `packages/central/src/errors.ts`;
  - `tools/check_live_mcp.mts`.
- Contract updates: `tools/update_cycle13_claude_skills_contracts.py`, then `generate_runtime_contracts.py` and `check_m07_parity.py`. They change descriptions, plus `invite_people` `openWorldHint`.
- Wording fixes:
  - `components/claude-prompts/prompts.ts`: "export" instead of "Generate"; Final = Main + Backup; Like/Dislike;
  - the upload-page wording in `docs/CLAUDE_CONNECTOR_SETUP.md` and `ConnectClaudeGuide.tsx`.
- Claude skills in `claude-skills/`: `everyone-studio` (core) plus `-start`, `-casting`, `-slides`, `-export`, `-sharing`, `-files` and `-operations`. The README covers install and upkeep; the zips are in `claude-skills/dist/`.
- Tools:
  - `tools/build_claude_skills_reference.py` generates `operations.md` and the tool table;
  - `tools/check-claude-skills.mjs` validates the skills;
  - `tools/package_claude_skills.py` builds the zips with portable paths. PowerShell's `Compress-Archive` writes backslashes, so don't use it.

## Evidence
- `tests/server/journey-audit-fixes.test.ts`: 15/15.
- `npm run test:unit`: 813/814. The one failure, "no stylesheet adds literal colours beyond the committed baseline", is pre-existing; no CSS changed.
- `test:contracts` 13/13; `test:central` 230/230; parity PASS.
- `tsc` shows only the pre-existing `tests/e2e/cast-profile-inline-video.spec.ts` error. ESLint on the changed files is clean.
- `node tools/check-claude-skills.mjs` is ok: 8 skills, names checked against 173 catalog tools.
- Live, read-only on production (pre-fix): `find_project`, `project_status` (test project "Test Ammar") and `find_operations`. They confirmed finding 3 (no slot IDs) and finding 8 (the `find_people` next action pointed at the first role).

## Release
- **Released to production 2026-12-06 (owner asked "commit and deploy")**: prod dpl_JBRGSrCn (pilot-khnuc0zp6) from cycle13/claude-skills = these commits + merge of cycle13/mcp-journey d1b83969 (includes the empty-project start card, not previously in prod). Rollback: `vercel alias set everyone-presentation-pilot-dczs10by0-muhammed-abdelrahman.vercel.app everyone-presentation-pilot.vercel.app` (dpl_AFtzeYhi). Stage receipt tracking/evidence/m07/controlled-pilot/2026-12-06T12-43-13-728Z-b39f0a72-web-source.json (714 files, 0 private hits). Smoke: / 307, /projects and /api/session 200, /api/v1/capabilities 401, PRM 200, /mcp 401 with resource_metadata; signed-in project_status (Test Ammar) shows slots and points find_people at the open role. **Production now runs cycle13/claude-skills: merge it before any other prod deploy.** Staging and slides not redeployed.

## Next exact actions
1. Owner: approve merging `cycle13/claude-skills` into `cycle13/mcp-journey` and a production deploy.
   - Tool descriptions change, so claude.ai users must reconnect or refresh the connector to see them.
   - Run `tools/check_live_mcp.mts` afterwards; it now uses the full toolset.
2. Owner: upload the eight zips from `claude-skills/dist/` in Claude (Settings → Capabilities → Skills), or provision them for the organisation. Upload `everyone-studio` first.
3. Deferred items, which need decisions or migrations: see audit §6 rows 18–27.

## Gotchas
- D: is nearly full; 1.5 GB was free after `npm ci` here.
- The owner approved deleting `node_modules` in EPS-c13-connect, EPS-c11-slides, EPS-c13-theme and EPS-c13-connect-release. Another session (cycle13/cast-audit) reinstalled in EPS-c13-connect; leave it alone.
- After any contract change, rerun `build_claude_skills_reference.py`, then `check-claude-skills.mjs`, then `package_claude_skills.py`.

## Release 2 — all cycle 13 lines to production (2026-12-06, owner: "commit, merge, push and deploy all")
- `cycle13/mcp-bugfix` (22ba9e1f: EPS-01..10 fixes, m61 slides name only, capability prechecks) fast-forwarded into `cycle13/mcp-journey` and `cycle13/claude-skills`; every cycle13 branch is now contained in mcp-journey. Pushed: mcp-journey, claude-skills, mcp-bugfix (new on origin), cast-audit.
- Production web: dpl_44rU4hwH4Fb5hB24omQ8AqsSJ9LS (pilot-22iblcnbv) built with EPS_BUILD_SHA 22ba9e1f. Rollback: `vercel alias set everyone-presentation-pilot-khnuc0zp6-muhammed-abdelrahman.vercel.app everyone-presentation-pilot.vercel.app` (dpl_JBRGSrCn). Stage receipt 2026-12-06T15-54-41-112Z-6a37b50c (714 files, 0 private hits; private copies deleted).
- Smoke: / 307, /projects and /api/session 200, /api/v1/capabilities 401, PRM 200, /mcp 401 with resource_metadata; signed-in find_project + find_people (no role) on Test Ammar OK.
- Staging/slides already run the same code (1f3109c6); not redeployed. DB unchanged (history 105).
- NOT released: worker (EPS-01 review_fit fix). Docker engine still unresponsive (docker version timed out); D: has 9.1 GB free now. Next: restart Docker Desktop, then the worker release recipe.

## Worker release — EPS-01 review_fit fix (2026-12-06, owner: "Release the worker")
- Docker Desktop was hung; restarted it with `wsl --shutdown`. Note: Docker's disk image is on C: (150 GB vhdx, C: had 3.3 GB free) — the likely cause of the hang. Build outputs went to D:.
- Build run `344ab6bc-7368-4c54-af65-2ba213a5666c` from 22ba9e1f, source `97ef651d…`. The native graph changed (packages/domain), so both images were rebuilt: native `sha256:e23f7951…` (tag native:c13-344ab6bc), daemon `sha256:2b796163…` (tag daemon:c13-344ab6bc). Registry digests read back equal (buildx OCI → regctl 0.11.7).
- Seals: daemon source `97ef651d…`, compatibility `2fad60bf…`, manifest `88ea9802…`.
- Rollout receipts `tracking/evidence/cycle13/worker-release-eps01`: state → pause 16:25:46Z → env → deploy → ready → pin → resume 16:27:28Z (~100 s paused). Worker deployment **dpl_AUA3AhRGXs9CAHcRMsry9h5CHCR9**, 1 instance alive on the new daemon; frame_extraction_config.native_image_id 70d37181 → e23f7951.
- **Owner override:** 378 candidate_scan jobs were queued (created 15:44–15:57 UTC) and 2 running, so the drain rule could not be met; the owner chose to release anyway. The pause ran through a wrapper that skips only WORK_NOT_DRAINED (counters recorded in the pause receipt). The 2 running scans were interrupted and retry on lease expiry.
- Logs: specs_worker_started, hosted_worker_source_identity, recovery_completed; dispatch_rejected only during the pause; prepare_candidate callbacks committing after resume.
- Rollback (inside a pause): deploy/promote dpl_66GNhnHV (daemon c7f1df8e), set the three seal env values back from the `-env.json` receipt `before`, pin native back to `sha256:70d37181…`.
- Open: the candidate scans were slow before the release (two scans ~20 min on prepare_candidate, none finished in 3 h). Watch whether they now complete.
