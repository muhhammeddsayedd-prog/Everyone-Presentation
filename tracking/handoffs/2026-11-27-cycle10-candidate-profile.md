# Cycle 10 candidate profile — handoff (2026-11-27)

Branch `cycle10/candidate-profile` (not pushed). Worktree `D:/Everyone/Presentation/EPS-c10-profile`, based on
`cycle9/latest-design` b40c2b53. Plan: `development/cycle10/candidate-profile/PLAN.md`. Decisions: `tracking/DECISIONS.md` C10-001.
Nothing is applied to any cloud database. No worker release. No deployment.

## Done

| Phase | Commit | What |
|---|---|---|
| P1 | 0c15c3ba | Registry `contracts/candidate-profile-fields.json` (55 fields, 8 groups, units cm/kg/years, size systems); `packages/domain/src/profile.ts` validation, update parsing, precedence, unit conversion/display, legacy height/measurements reader |
| P2 | cd3cfe3d | m26: `eps.candidate_profiles`, `eps.candidate_profile_values`, derived archive/appearance/parsed sources, `eps_get_candidate_profile`, `eps_update_candidate_profile`, `candidate_media.duration_ms` |
| P3+P4 | 260e1178 | Central adapter, fixture, HTTP + MCP (`get_candidate_profile`, `update_candidate_profile`, `list_candidate_profile_fields`; 115 tools), contracts, profile panel on the candidate page |
| P7 | cb4d1131 | m31 + worker + provider adapter: stated profile values from introduction videos (quote evidence, never staff rows), tape duration; switch eps.candidate_asset_config.profile_extraction_version (null = off) |
| P8a | 97d45546 | m32: appearance suggestions after every scan (one-person batch per scan job, no practical cap); switch eps.appearance_config.on_upload (default false) |
| P8b | 3b95d5b4 | m33 + worker + adapter: appearance taxonomy/prompt v2 (eye colour, hair style, visible piercings); v1 jobs unchanged; switch = set prompt_version/taxonomy_version to the v2 pair |
| Re-read | ca6a7925 | m34 + tools/cycle10/reread-profiles.mts: owner-run read of already stored transcripts (dry run default, --execute --max-usd, both prices; owner direct connection only) |
| P5+P6 | 793aceec | m27 Library facets from the profile (25 new facets incl. height/weight/age bands); m28 slide height "178 cm", weight never on slides; lookup speed-up |

## Evidence (local only)

- Replica (`python -X utf8 development/cycle10/staging/replica.py apply`, container `eps-c10-profile-replica`, canonical
  live state + m15..m28): SQL `c10-profile` 58 checks, `c10-library-facets` 13, `c10-slide-height` 9 passed; parser
  mirror 38/38 cases equal between TypeScript and SQL.
- Cycle 7/8 SQL suite on the same replica: all pass except `a5-template-1-4-1` registration, which already fails since m25
  registered a seventh template (base-branch issue).
- tsc pass; lint pass; unit 575/575; contracts, jobs, integrations pass. Worker suite: 47 failures, all `spawn UNKNOWN`
  (child processes cannot start in this worktree's linked node_modules); no worker/template/integration code changed.
- Server test files time out only under the full parallel run; each passes alone.
- `tools/check_m07_parity.py` crashes on `WorkspaceReviewView.tsx`, removed by cycle 9 (existing).
- Not verified: the profile panel in a browser (no dev server/e2e in this worktree), any hosted run.
- m27 projection rebuild measured ~47 ms per person on the replica: expect ~5-6 min on the live Library.

## Remaining (in order)

1. **P7 follow-ups.** Turn on with `update eps.candidate_asset_config set profile_extraction_version='1.0'` after the worker release. Stored transcripts: run tools/cycle10/reread-profiles.mts (dry run first) after m34 and the extraction model are configured.
2. **P8 done** (m32, m33). To enable after the worker release: appearance_config enabled + model + prices, on_upload=true, prompt_version='appearance-v2', taxonomy_version='appearance-taxonomy.v2'.
3. **P9 slate text** behind a setting, off by default.
4. Browser check done (00598ad9): tests/e2e/candidate-profile-ui.spec.ts 4/4 (Playwright on the fixture server, EPS_E2E_PORT=3230). Not yet seen against a real database.
5. Release with owner approval: m26–m28 and m31–m35 via the owner's direct-DB tool (pinned preimages), then worker (P7/P8), web.
   The archive first-time video scan (8,192 videos) stays deferred.

## Update 2026-11-29

- Worktree now has its own `npm ci` node_modules; full gate green: tsc, lint, unit 575, contracts 13, jobs 19, integrations 96, worker 299 (5 skipped), central 222.
- Replica m15..m31: c10-profile 58, c10-library-facets 13, c10-slide-height 9, c10-video-profile 22; cycle 7/8 suite passes except the pre-existing a5 template count.
- Another session has uncommitted Library-filter restyle edits in this worktree (globals.css, workspace.css, CastLibraryView.tsx, LibraryFacetFilters.tsx, next-env.d.ts). Not mine; left untouched.

## Worktree notes

- `tracking/evidence/` is excluded by sparse checkout (`git sparse-checkout list`).
- Generators: `node tools/cycle10/generate-profile-registry.mjs`; contracts with the main checkout's
  `.venv-skills` Python: `tools/update_cycle10_profile_contracts.py` then `tools/generate_runtime_contracts.py`.

## Update 2026-11-29 (later)

- P8a/P8b committed. Replica m15..m33: c10-profile 58, c10-library-facets 13, c10-slide-height 9, c10-video-profile 22, c10-appearance-upload 11, c10-appearance-v2 11; cycle 7/8 suite passes except a5. App gate green.
- Remaining: P9 slate text (off by default), re-reading stored transcripts (needs a small job path), browser check of the profile panel and Library filters, release.

- Stored-transcript reader committed (ca6a7925); replica c10-profile-reread 14 checks pass. Not run against any real database.

- Browser check: profile panel e2e 4/4 + appearance spec 4/4; screenshot reviewed. Another session keeps uncommitted Library-filter restyle edits here (now also apps/web/app/styles/filters.css).

## Update 2026-11-29 (integration with the live cycle 10 line)

- Merged `origin/cycle10/auto-merge` 1a5061d1 (consistent portraits m29, filters-ui, panel width, auto-merge m30/m30b; all live or on
  staging). Conflicts: DECISIONS (both kept), openapi wrapping (theirs) then profile contracts regenerated: 116 tools.
  The filters session's leftover uncommitted copy in this worktree equalled its commit 03aa093d; backed up to `.local/filters-leftover-*.patch` and dropped.
- Renumbered so versions follow production history (…m29 20261128120000, m30 20261130120000, m30b 20261130130000):
  m26 20261130131000, m27 20261130132000, m28 20261130133000; former m29–m32 are now m31 profile_from_video 20261130140000,
  m32 appearance_on_upload 20261130150000, m33 appearance_taxonomy_v2 20261130160000, m34 profile_reread_stored 20261130170000
  (error codes and quote tags renamed with them).
- New m35 `20261130180000_m35_profile_merge.sql`: `eps.profile_absorb` called from m30's `eps.candidate_absorb`, so a merged person's
  profile values (staff, video) move to the kept person: staff conflict → newer profile wins (as facts), video conflict → newer statement.
- Replica (production order m15..m30b, then m26..m35): all cycle10 suites (c10-* incl. new c10-profile-merge) and the auto-merge suites
  m30-auto-merge, m30-cleanup-script pass. App gate on the merged tree: tsc, lint, unit 590, contracts 13, jobs 19, integrations 96,
  worker 311 (6 skipped), central 224.
- Release order (each step owner-approved): owner tool steps c10_m26, c10_m27, c10_m28, c10_m31…c10_m35 (previous chain from
  20261130130000), worker release (profile extraction + appearance v2; the production worker is down since 2026-11-28 — expired
  `eps_specs_runtime` login, owner action), then staging web from this branch. Staging web needs m26+ live first: the profile panel and
  Library profile facets call functions that do not exist before m26/m27.
