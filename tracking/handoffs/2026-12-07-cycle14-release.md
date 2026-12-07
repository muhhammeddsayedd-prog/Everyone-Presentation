# Cycle 14 — Breadfast MCP report fixes: release record (2026-12-07)

Six parallel agents, one per issue area, each with its own branch:
- `cycle14/fix-framing`
- `cycle14/fix-picture`
- `cycle14/fix-export`
- `cycle14/fix-casting`
- `cycle14/fix-briefs`
- `cycle14/fix-platform`

All were merged into **`cycle14/breadfast-fixes`**, based on 7ca71c3e (cycle13/mcp-bugfix). A combined code review found 8 issues; they were fixed on the `cycle14/review-*` branches, also merged. Not pushed. Details for each area are in `2026-12-07-cycle14-<area>.md`.

## Live database
Applied with the owner tool `Mostafa Database/migration/04-import/apply-migration.mjs` (backup `.bak-2026-12-07-c14`), steps `c14_m63…c14_m68`, each sha256-pinned. Before that, all five were dry-run together, in order, in one rolled-back transaction (24 s, OK).

| Step | Migration | History |
|---|---|---|
| c14_m63 | 20261207100000_m63_framing_errors | 107 |
| c14_m65 | 20261207120000_m65_export_speed | 108 |
| c14_m66 | 20261207130000_m66_bulk_casting | 109 |
| c14_m67 | 20261207140000_m67_search_age_reliability | 110 |
| c14_m68 | 20261207150000_m68_projects_archive_labels | **111, latest 20261207150000** |

m64 was not needed. Checks after applying:
- the frame and portrait native pins are both e23f7951;
- `eps_generate_version` has statement_timeout=50s, and `eps_get_workspace_review` has 25s;
- `notify pgrst, 'reload schema'` was sent.

## Web (previews only; production unchanged)
The stage receipt is `tracking/evidence/m07/controlled-pilot/2026-12-07T12-57-24-966Z-aee7ec66-web-source.json` (720 files, 0 private hits; the private copies were deleted). Each preview was built with per-host MCP env, APP_BASE_URL, and EPS_BUILD_SHA set to the merge head.

| Site | Deployment | Rollback |
|---|---|---|
| staging | dpl_Hchys1rG (pilot-3t5obqqd0) | pilot-1p8t9negw |
| slides | dpl_An6cnakv (pilot-1voxg1g41) | pilot-lzqs2g948 |

Smoke test: `/mcp` returns 401 and `/` returns 307 on both. **Production web (dpl_44rU4hwH, cycle13/mcp-journey) is unchanged.** Before a production deploy, merge this branch into cycle13/mcp-journey.

## Worker: NOT released
- The worker release rebuilds the native image and the daemon in Docker. Docker's disk is on C:, which had 2.6 GB free. Docker hung for exactly this reason on 2026-12-06.
- These worker changes are not yet live:
  - framing error mapping and reasons;
  - sandbox NATIVE_TIMEOUT;
  - OpenAI stream error classification;
  - `worker_rollout.py pin`, which now moves both pins.
- Framing itself works without the release: m63 realigned the stale portrait pin, which was the cause, and now keeps it aligned.
- Next step: free space on C:, then run `wsl --shutdown`, restart Docker, and do the worker release from this branch.

## Tests on the merge head
- **Passing:** unit 883, central 232, contracts 13, jobs 19, integrations 96, worker 323, parity PASS (180 tools); `next build` OK.
- **Failing (3), all also failing on 7ca71c3e:**
  - theme-literals (presentation-start.css 38>33)
  - specs-sdk-errors connection timeout class
  - editorial-presentation 1.2.0 font check
- **Typecheck:** only the error in tests/e2e/cast-profile-inline-video.spec.ts, which was already there.

## Retest
See the "Retest" section below. It is filled in after the run.
