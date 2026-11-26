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

1. **P7 extraction v2.** New integration call (prompt `candidate-profile-v1`, strict schema generated from the registry's
   `video` fields, value as JSON text + raw + quote/segment evidence validated like v1) in `apps/worker/src/candidate-scan.ts`,
   non-blocking like frame selection. Then a migration patching the stage recorder (`eps.record_candidate_job_event`, payload
   shape) and `eps.apply_candidate_scan` (20 KB, owner `eps_candidate_apply_owner`) to write `video` rows into
   `eps.candidate_profile_values` (never staff rows) and `candidate_media.duration_ms` from the probe. Worker release needed.
   Re-extraction tool for stored transcripts: dry run by default.
2. **P8 appearance on upload.** Taxonomy v2 (`eye_colour`, `hair_style`, `piercings`), prompt `appearance-v2`; queue
   `candidate_appearance` after a scan applies when a new `appearance_config.on_upload` is true; no spend cap (owner).
3. **P9 slate text** behind a setting, off by default.
4. Browser check of the profile panel and Library filters (needs a worktree with real node_modules, or merge into a
   checkout that can run `npm run dev`), e2e coverage.
5. Release with owner approval: m26, m27, m28 via the owner's direct-DB tool (pinned preimages), then worker (P7/P8), web.
   The archive first-time video scan (8,192 videos) stays deferred.

## Worktree notes

- `node_modules` here is a real folder of junctions into `EPS-c9-design/node_modules`, except `@eps/*`, which point at
  this worktree. Remove with `cmd /c rmdir` per junction, never a recursive delete.
- `tracking/evidence/` is excluded by sparse checkout (`git sparse-checkout list`).
- Generators: `node tools/cycle10/generate-profile-registry.mjs`; contracts with the main checkout's
  `.venv-skills` Python: `tools/update_cycle10_profile_contracts.py` then `tools/generate_runtime_contracts.py`.
