# 2026-12-10 — Cycle 15 MCP speed (cycle15/mcp-speed)

Branch `cycle15/mcp-speed` (worktree `D:/Everyone/Presentation/EPS-c15-speed`), cut from `cycle14/breadfast-fixes` b94dc86d.
Not pushed. Nothing deployed, no live migration, no worker release. Plan and audit: `docs/MCP_SPEED_PLAN.md`,
`docs/MCP_SPEED_AUDIT.md`; owner answers in `tracking/DECISIONS.md` (2026-12-10).

## Done (commits)
| Commit | Package | What |
|---|---|---|
| 62732171, 0ab5583d | docs | verified audit + plan; owner decisions (n8n bypass approved) |
| d96198a5 | WP1 | A9 duplicate placement on retry fixed; N2 share/invite retries replay; A10 256 KB brief bound; B1 capabilities reused; A7 auto frames only for project people without frames; N4/B3/A11 repeated reads; D5 PPTX build cache |
| 6a0704a1 | WP0 | `tools/mcp-timing-harness.mts`, baseline (46 Claude calls), 7k search bench scripts |
| 318a5f13 | WP2 | find_people role_ids/paging/filters/in_project; wait_for_job 120 s + role/slot ids; project_status roster; set_picture pictures[]; export 140 s budget + fullest lane default; share needs lane; contracts script `tools/update_cycle15_speed_contracts.py` |
| 80dd2e5f | WP8 | skills teach the fast path (zips rebuilt locally in claude-skills/dist, owner uploads) |
| 21c5d992 | WP3 | migration `20261210120000_c15_search_speed.sql` (NOT applied live): identical results, search 3–5× faster |
| 7036b10f | WP2+ | set_picture `use: library` (no ids needed) |

## Evidence
- Unit + server tests 1006/1006, tsc 0, MCP route probe 191/192 reached + 1 handler, parity PASS (192 tools),
  skills check ok. Harness fast path: **11 Claude calls** (was 46); budget test fails above 15.
- WP3 on a throwaway replica snapshot with 7 000 synthetic people: 41 316 result rows over 28 queries identical
  before/after; ranked q 325–612 → 75–124 ms; full search q 750–840 → ~240 ms; tests/db wp-f/smart-search (719),
  cycle7 c8 (36), a1, cycle15/search-speed (11) pass. Bench output: `tracking/perf/2026-12-10-wp3-search-bench-after.txt`.
- Pre-existing, not touched: 2 lint errors in `apps/web/lib/journey/export.ts:75` (unused `_stage`, `_code`).

## Not done yet (next, in order)
1. WP3 rest: role-fit precompute (fit scan still 200–290 ms); multi-slot casting RPC `eps_cast_slots_bulk` (every slot
   write locks the workspace row, so cast_people's 6–30 slot calls stay sequential until then).
2. WP4 worker interactive lane (claim_job_outbox lane overload), WP5 render image cache/parallel reads/downscale
   (owner side-by-side check), WP6 brief reading progress + error mapping + parallel OCR, WP7 scans/frames,
   WP9 n8n routing bypass (approved; measure first).
3. Release (each needs the owner's go-ahead): web deploy to slides/staging previews, then prod; apply 20261210120000
   live; skills zips upload; reconnect the claude.ai connector (tool list is cached).

## Containers
- `eps-c15-search` (+ image `eps-c15-search:tmp`): throwaway snapshot of eps-wp-k-replica with the 7k synthetic seed and
  the migration applied. Delete with `docker rm -f eps-c15-search && docker rmi eps-c15-search:tmp` when WP3 is done.
