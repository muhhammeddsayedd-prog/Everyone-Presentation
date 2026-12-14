# 2026-12-14 — c16 cast library frames (0:00 frame selected for everyone)

Owner request: every cast library person must have pictures and chosen frames, with the 0:00 frame as the selected frame;
full audit of the library.

## Audit (live, read-only, 2026-12-14 13:20 UTC)

- 6,839 active people: 6,358 with a tape, 479 with only an archive cover photo, 2 with no tape and no photo (cannot be
  fixed without material; already in the staff list `.local/data-review/library-audit-2026-12/staff-issues.csv`).
- m73 backfill was only 39% done: 2,472 succeeded, 5 failed (PROCESSING_FAILED), 3,862 still queued. The hosted worker was
  paused 2026-12-13 14:22 → 2026-12-14 ~13:00 UTC (see downloads audit), so the queue stalled.
- No tape had its 0:00 frame chosen: 6,237 of 6,358 newest tapes had zero chosen frames (m73 extracts but never selects),
  so the profile poster, Library portrait fallback and project frame strip showed "no frames".
- 1,852 older tapes (people with several tapes) had no frames at all; m73 covered only the newest tape.
- The frame-before-photo web change (de008179) had never been deployed.

## Done (owner approved: "Apply all", "Previews only")

- **m76 `20261214120000_m76_frame_zero_selected.sql` LIVE** (apply-migration step `c16_m76`, previous 20261214110000,
  history 125; backup `apply-migration.mjs.bak-2026-12-14-c16-m76`). Commit 7e0ce1b4 on `c16/frame-zero`.
  - `eps.frame_zero_select(media)`: 0:00 frame first in the tape's chosen frames (earlier picks kept after it, max 3).
    Picks pushed out are in `eps.frame_zero_selection_backup` (115 rows; 113 lost a 3rd pick).
  - Project rows on that tape with no chosen frames get [0:00]; rows with hand-chosen frames untouched (372 filled).
  - DEFERRED constraint trigger `frame_zero_select` on candidate_media_frames (manual frame completion inserts frames,
    then bumps the tape row_version with a version check; an immediate trigger would fail every frame job).
  - Sweep at apply: 2,523 tapes. Dry run `dryrun-c16-m76.mjs` (rolled back) proved the worker check still passes.
  - `eps.frame_zero_backfill_older` (postgres only): 1,877 jobs queued for older tapes
    (`backfill-c16-m76-older.mjs`), scheduled after the newest-tape jobs, last available 17:38 UTC.
- The 5 failed tapes were re-requested via MCP `extract_candidate_frames` [0] (jobs 8356e8d3, d299361d, fbba94af,
  abfc258a, d0f04186).
- Verified after apply: 0 tapes with a ready 0:00 frame that is not their first chosen frame.
- Web: branch `c16/library-frames-preview` (this worktree) = cycle15/speed-release + c16/frame-zero (merge 65da7a1a;
  conflicts in journey/people.ts and server-info.ts resolved) + the peer's invitee fix 8d311150 (as b942198f).
  tsc 0, unit 1030/1030, eslint 0 on changed files.
  - slides dpl_ciutSfvkdGQgAgrUDR4dNTysLqh9 (pilot-rof3vm1i5), rollback pilot-nz496t6ke
  - staging dpl_A3Eg4ichEPuRm3GNCTU59u3L3zF9 (pilot-3membaxbf), rollback pilot-6s39oapwl
  - smoke: / 307, /mcp 401 on both. Production untouched (needs an explicit owner OK). Not pushed.

## Open

1. Queue drains on its own (~400 jobs/h): ~5,650 0:00 jobs at 13:40 UTC, so roughly 14 h. Check:
   `select status,count(*) from eps.jobs where correlation_id like 'frames-zero:%' group by 1` and the invariant
   query above; re-run the two backfill scripts if anything is left without a 0:00 job.
2. Production web: ship de008179's web part on top of the prod commit (cycle15/mcp-speed) when the owner says so.
3. 2 people with no material and the 479 photo-only people keep their archive photo (nothing to extract).
