# 2026-12-10 → 2026-12-12 — Cycle 15 MCP speed (cycle15/mcp-speed)

Branch `cycle15/mcp-speed` (worktree `D:/Everyone/Presentation/EPS-c15-speed`), cut from `cycle14/breadfast-fixes` b94dc86d.
Plan and audit: `docs/MCP_SPEED_PLAN.md`, `docs/MCP_SPEED_AUDIT.md`; owner answers in `tracking/DECISIONS.md` (2026-12-10).
2026-12-12 the owner approved building the worker packages and releasing ("Proceed … keep building the worker and to
release when you're done with the worker. Go ahead and release also"). Release status: see the last section.

## Done (commits)
| Commit | Package | What |
|---|---|---|
| 62732171, 0ab5583d | docs | verified audit + plan; owner decisions (n8n bypass approved) |
| d96198a5 | WP1 | A9 duplicate placement on retry fixed; N2 share/invite retries replay; A10 256 KB brief bound; B1 capabilities reused; A7 auto frames only for project people without frames; N4/B3/A11 repeated reads; D5 PPTX build cache |
| 6a0704a1 | WP0 | `tools/mcp-timing-harness.mts`, baseline (46 Claude calls), 7k search bench scripts |
| 318a5f13 | WP2 | find_people role_ids/paging/filters/in_project; wait_for_job 120 s + role/slot ids; project_status roster; set_picture pictures[]; export 140 s budget + fullest lane default; share needs lane; contracts script `tools/update_cycle15_speed_contracts.py` |
| 80dd2e5f | WP8 | skills teach the fast path (zips rebuilt locally in claude-skills/dist, owner uploads) |
| 21c5d992 | WP3 | search speed migration (now `20261212100000_c15_search_speed.sql`): identical results, search 3–5× faster |
| 7036b10f | WP2+ | set_picture `use: library` (no ids needed) |
| e75bfbce | WP3 rest + WP4 SQL | migration `20261212110000_c15_cast_lanes_fit.sql`: `public.eps_cast_slots_bulk` (+ operation `cast_slots_bulk`, cast_people sends every slide in one call, falls back per slide); role-fit scan + `eps.role_fits`; duplicate flag from stored lower-cased values; claim lane (in-place claim patch); search migration renumbered |
| (next commit) | WP4 worker, WP6, WP7, WP9 | worker loop 0 claims the interactive lane; scanned PDF pages read 4 at a time; manual frames seek first (`-ss … -copyts -start_at_zero`, proven identical); tape scan's three OpenAI readings run together; `N8N_ROUTING=direct` in-process router (default off) |

**Renumbering:** the owner-review branch's m72 (`c15/downloads`, pptx cache) took `20261210120000`, so the search
migration is now `20261212100000`. If these two go live before m71/m72 (owner-review, unapplied), those must be renumbered
after `20261212110000` (the owner tool refuses a step whose `previous` is not the live latest).

## Evidence
- Unit + server 1009/1009, central 237/237, tsc 0, parity PASS (193 tools), worker suite: see the commit / section below.
- Harness fast path: **11 Claude calls** (was 46); cast_people 4 sequential rounds (was 8).
- On the throwaway 7k-people copy (`eps-c15-search`):
  - search-speed 11/11; cast-lanes-fit **34/34**: two slots in one call, replay identical, an isolated refusal, stop_on_error
    skips later slots, a requirements refusal does not stop, a reader is refused, shape checks, grants; the patched fit scan
    equals the old rule and `role_fits` equals `role_cast_fit` for every person under 15 filters; the duplicate flag equals
    the old rule for every active person; claim lane (interactive vs any).
  - Full role search as an internal user (RLS on): ~650–850 ms → ~360–690 ms (median ~430). Biggest costs found:
    `cast_duplicate_exists` ~7 ms per result row (row security stopped index use on lower(...)), role_cast_fit ~145 µs
    per person.
  - Note: the 2026-12-10 "full search ~240 ms" figure was measured as postgres (no row security); under RLS it is higher.
- Frame seek: `tracking/perf/2026-12-12-frame-seek.txt` — 52 cuts on 4 synthetic clips (offset start, VFR jump, WebM):
  0 differences in timestamp or JPEG sha256 with `-copyts -start_at_zero` (12 differences without `-start_at_zero`),
  34.8 s → 19.7 s. `tests/worker/frame-seek.test.ts` repeats it when ffmpeg is on PATH.

## Not done (decided or deferred)
- WP5 render cache / parallel reads / validate reuse: already built on `c15/downloads` (owner-review line, unmerged);
  not duplicated here. Worker-side image downscaling would need an image library in the worker image (not done).
- WP6 progress events during brief reading: deferred (ordering against heartbeats; the brief pipeline is core).
  Quota/account stream errors were already non-retryable (`streamErrorClass`). Measuring tokens/timeouts on 5 real
  briefs needs live runs.
- WP7: parallel transcription chunks (tapes are almost always one chunk), one FFmpeg graph for auto frames, frame
  thumbnails (asset-purpose migration) — not done.
- WP9: the live n8n hop was not measured (live read-only query refused by the auto-mode guard); `N8N_ROUTING` stays unset
  (n8n) until measured. Measure: `delivered_at - (lease_expires_at - 90 s)` per kind on eps.outbox_events.

## Release
- Live dry run script: `Mostafa Database/migration/04-import/dryrun-c15-speed.mjs` (both migrations, one transaction,
  rolled back; worker role 12 → 12, PUBLIC 0, search identical for 13 queries, duplicate flag identical for 500 people).
- Owner tool steps to add: `c15_search` (20261212100000, previous = live latest) and `c15_cast` (20261212110000,
  previous 20261212100000), sha256-pinned.
- Order: migrations (safe for the current web and worker) → worker (native image changes: video-native.ts) → web
  previews → production web → owner uploads the skills zips and reconnects the claude.ai connector.

## Containers
- `eps-c15-search` (+ image `eps-c15-search:tmp`): throwaway copy with the 7k synthetic seed and both migrations.
  Originals of the patched functions are saved in `public.c15_orig` there (scratchpad `revert-fast.sql` restores them).
  Delete with `docker rm -f eps-c15-search && docker rmi eps-c15-search:tmp` when no longer needed.
