# 2026-12-06 — Cycle 13: everything merged and released (owner: "merge, commit and deploy all")

Branch `cycle13/mcp-journey`, HEAD 23ae766f + this record. Local only (not pushed).

## Merged into cycle13/mcp-journey
- `cycle13/claude-connect-release` bf595673: light and dark mode (m57), the Build with Claude connect guide and the theme toggle. It contains the rebased `cycle13/claude-connect`.
  - Conflicts: `mcp.ts` (the journey tool set plus the preferences tools), the generated contracts (rebuilt with `update_cycle13_preferences_contracts.py` and the phase 0 script), PROGRESS.md (both kept).
- `cycle13/light-mode` f8376b4b: the light mode pass. Clean merge; the phase 2 consent changes are intact.
- `cycle11/slide-editor` 33d63c4d: release notes. HANDOFF.md kept both sides; progress.json took this branch's two entries in code, so the JSON stays valid.
- Result: 173 tools. Probe: 172 reach a service, 1 answered by the handler. Parity PASS. Default toolset 22 tools / 24.1 KB.
- Every cycle 13 and cycle 11 branch's commits are now in this line.

## Live database
- **m57** `20261206210000_m57_user_display_preferences` (sha256 77c731fe…).
- Dry run (`dryrun-m57.mjs`, rolled back): worker 12→12; table and role created; 2 functions, authenticated only; no anon or PUBLIC; a second run is refused.
- Applied with step `c13_m57` (backup `.bak-2026-12-06-m57`). **History 101, latest 20261206210000.**

## Deploys
Receipt `2026-12-06T11-06-59-928Z-921c1109` (714 files, 0 private hits).

| Site | Deployment | Rollback |
|---|---|---|
| Production | `dpl_2XWV6HnEY5XcHhuGAxx3xFDTTzrX` (pilot-nx696v83v) | pilot-hkwbj4827 |
| Staging | pilot-53egr1s4y | pilot-xx2brz1e7 |
| Slides preview | pilot-87xuknoec | pilot-bbz0ypke4 (`dpl_4zc8RRZR…`) |

Smoke, signed out:
- pages: 200 or 307;
- `/api/v1/me/preferences`, `/api/v1/journey/projects` and `/mcp`: 401;
- the owner's Claude Code `list_projects` call: OK.

## Tests on the merged tree

| Suite | Result |
|---|---|
| unit | 793/794 — the failure is inherited (see below) |
| contracts | 13/13 |
| jobs | 19/19 |
| integrations | 95/96 — the failure is pre-existing (OpenAI SDK timeout) |
| worker | 320 pass, 8 skipped |
| central | 230/230 |
| parity | PASS |

## Inherited, not changed here
- `tests/server/theme-literals.test.ts` fails on both source branches too. The connect guide put 5 colours into `styles/presentation-start.css` beyond the baseline (38 vs 33): four `#fff` on ink chips, plus shadows using the sanctioned `--shadow-k` pattern.
  - `--bi-paper` (#f2f2ef) is not white, so swapping it in would change the design.
  - Left for that work's owner: either use tokens, or consciously raise the baseline with `node tools/theme-literals.mjs --write`.
- The older stale e2e specs (casting-retirement, role-order) are unchanged.

## Not pushed
Nothing was pushed to GitHub (not asked).

## Disk
D: was down to 1.75 GB free. This session keeps one deploy snapshot and the worktree node_modules.
