# Package J: background auto frames (2026-12-08)

Branch `wp/j-auto-frames` (worktree `D:/Everyone/Presentation/EPS-wp/j-auto-frames`), from `cycle14/breadfast-fixes` 4f5a2f32 (B and C merged).
Commits: c5f7128f (DB), 662af6ed (worker/native), 0b0a46f9 (migration slot), 2eb49469 (web/API/MCP). Not pushed, not merged, nothing applied live.

## What it does
- When a tape is **uploaded** (its processing job is now tracked in the bell, and when it finishes the run starts) or **opened**
  (profile page, Replace picture on a slide, Claude's `view_person`), one background job per tape finds 6-12 real frames with a sharp, clear face.
- Frames arrive in the frame grid without a reload, marked **Auto**. The person who started the run sees progress and
  "Found N good frames…" in notifications (package B's job centre). Others see a status line ("Finding good frames in the video · 33%").
- Manual "cut a frame at this time" is unchanged. Frames are always real decoded frames of the tape; never generated.

## How
- **DB** `supabase/migrations/20261209110000_wpj_auto_frames.sql` (K holds 20261209100000). An auto run is a `frame_extract` job whose frozen
  configuration is `frame-auto.v1` (no timestamps); it reuses claim/lease/events/outputs/recovery. Adds `candidate_media_frames.auto_picked`,
  `eps.auto_frames_client()` (contract `2026-12-cycle14-j`; earlier clients see no `auto` key and a strict-parser-safe outcome),
  `public.eps_request_auto_frames(candidate)` (one job per tape by dedupe key; readers get status, only the starter gets the job id),
  auto branches in frame_validate_stage / apply_frame_extraction / reserve_frame_job_output (frame_0..11) / frame_user_outcome /
  frame_source_matches (auto depends on the tape, not the introduction's row_version; auto apply does not bump row_version,
  skips frames within 250 ms of existing ones, stops at the 100-frame cap). Patched bodies md5-pinned to live (history 116). PUBLIC revoked.
- **Native** new sandbox task `video_auto` (`apps/worker/src/video-auto*.ts`, `video-auto-process.mjs`): one ffmpeg pass (key frames; full
  decode if <12) selecting by time + scene change (up to 40), sharpness = Laplacian variance on the face, the pinned YuNet detector,
  then `pickAutoFrames` (strict: face score ≥900, face sharpness ≥0.75 × tape median; relaxed only to reach 6: ≥750 / ≥0.5; never faceless,
  badly exposed or flat; spread in time, no near-identical stills). Host side parses the result byte for byte (`video-auto-container.ts`).
  Frame executor writes the chosen frames with real progress events. Local Docker: `apps/worker/Dockerfile.auto-frames`, env `EPS_FRAME_AUTO_IMAGE_ID`.
- **App/API/MCP** `POST /api/v1/candidates/{id}/auto-frames` = `request_auto_frames` (catalog 190 tools; parity + skills check pass).

## Evidence
- Replica (`eps-wp-j-replica`, all migrations + this one): `tests/db/cycle14/wpj-auto-frames.sql` 24 checks pass; m03 frame kernel/user-jobs/resubmission pass.
  Replica needed `grant usage on schema extensions to public` to match live (base image gap, not part of the migration).
- Real tape, local network-less container: 22 s 800×480 intro → 32 candidates, all with a face, 9 frames chosen (strict), 30 s.
  A 2:12 1080p 252 MB promo (UI graphics) → 16 candidates, 0 chosen, `NO_CLEAR_FACE`, 130 s (mostly moving 252 MB as base64 into the container;
  the key-frame pass itself took 4.5 s).
- Tests: worker auto-frames 11/11, frame-stage-executor + native limits pass; server auto-frames-http 4/4; journey + mcp-every-tool pass;
  e2e slide-editor-frame 11/11 (incl. new auto-frames test); profile specs 11/11; tsc clean except pre-existing cast-profile-inline-video.spec.
- Pre-existing failures, unchanged: editorial-presentation "1.2.0 fit" (fails on base too), theme-literals baseline (presentation-start.css,
  responsive.css, slide-editor.css unchanged from base). slide-editor-frame's card helper was broken by package D's labels; fixed here.
- Not verified: real cloud run (needs the migration live, a worker release with a rebuilt native image, and a web deploy).

## Release needs (owner approval)
1. Apply the migration live (dry run in `begin … rollback` first; check the worker role's function count does not change).
2. Rebuild and pin the native image (new task changes the native source seal), release the worker; the frame config's
   `native_image_id` then names the new image (m63 trigger keeps portrait framing aligned).
3. Deploy web (contract 2026-12-cycle14-j). Older web keeps working (gated keys).

## Notes for others
- Never use `git stash` here: the stash stack is shared by all worktrees (J and K's stashes crossed on 2026-12-08; both recovered).
- Package C's Replace picture sheet has axe findings (tabs with aria-pressed, ±second buttons whose labels differ from their text).
- Possible follow-ups: frames arrive per tape when its job finishes (not one by one); large tapes pay the base64 transfer into the sandbox.
