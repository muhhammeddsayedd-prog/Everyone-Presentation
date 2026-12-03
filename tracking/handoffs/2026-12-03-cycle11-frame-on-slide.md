# 2026-12-03 · Cycle 11 · Frame & picture on the slide

Branch `cycle11/slide-editor` (worktree `D:/Everyone/Presentation/EPS-c11-slides`). Committed as e2835c81 and pushed. Deployed only to the slides preview.

**Preview:** https://everyone-presentation-slides.vercel.app → dpl_DCj7uTv85aeQd37GvMcBqEjNTsao (pilot-h3kd3utk5), built from e2835c81 with `APP_BASE_URL` = the preview origin and `NEXT_PUBLIC_EPS_PREVIEW_GENERATION=off`. The stage receipt `2026-12-03T01-19-27-544Z-20b212a7` has 521 files and 0 private hits. Rollback: `vc alias set everyone-presentation-pilot-llscqszkr-muhammed-abdelrahman.vercel.app everyone-presentation-slides.vercel.app --scope muhammed-abdelrahman`. The staging alias is untouched.

## Owner request (2026-12-03)
- Automatic and manual framing of a person's picture should be reachable directly on the slide, from the card's action bar. Until now it was only in the candidate sheet.
- Clicking the action puts the picture into an edit state inside its own frame. There the user can zoom in and out, hold and move the picture, and replace it.
- Replace has two sources:
  - a frame or photo already on the candidate's profile;
  - the candidate's video, with an exact second to take the frame from.

## What was built
**No backend change.** It uses the existing calls:
- `PATCH /workspace-candidates/:id` with `portrait_crop`, `portrait_asset_id`/`portrait_source`;
- `POST /candidate-media/:id/frames/extract` with `timestamps_ms` (job `frame_extract`);
- `POST /media/:id/playback`;
- `POST /workspaces/:id/portrait-framing`.

Claude reaches the same operations through MCP: `update_workspace_candidate` (same `parseWorkspaceCandidatePatch`), `extract_candidate_frames`, `get_candidate_media` and `play_media`. There are no migrations and no template or worker change.

**The card action bar** (`CastMode.tsx` `CardToolbar`) has a new built-in **Frame & picture** button with a crop icon.
- If the person has a pinned picture, it enters frame mode.
- If not, it opens Replace picture first, then frame mode.
- The old "Choose picture" popover (`PicturePicker`/`pinFrame`) is removed.

**`FrameMode.tsx`** draws the picture inside the measured photo box with the template's own `cropRect`, at the cell's real aspect.
- Auto framing is computed for that grid cell's slot height, the same rule as `layouts.portraitCrop`.
- The rest of the slide is dimmed, and the other on-slide controls are hidden while framing.
- Gestures: drag to move, wheel or pinch zooms around the pointer, arrows nudge, +/− zoom, Enter saves, Esc cancels.
- The bar holds Auto | By hand, zoom − slider + with the zoom value, Replace, Cancel and Save.
- Zoom out stops at 1×, the whole picture; nothing is padded.
- Save sends `portrait_crop` (a crop, or null for Auto) with Undo. A draft overlay key `pool:<id>:portrait_crop` keeps the slide on the new crop until the saved row is re-read.

**`ReplacePicture.tsx`** is a side sheet with two tabs.
- **From profile:** archive photos and every introduction's frames. The current picture is marked.
- **From video:** a player with a `mm:ss.s` readout, ±0.1 s / ±1 s steps, "Go to second" and "Use this frame (00:12.4)".
  - It extracts the exact ms, with an Idempotency-Key per media+ms.
  - It polls the job for up to 3 minutes, finds the new frame by timestamp (within 100 ms, same source video) and pins it.
  - An existing frame within 40 ms is reused without extracting again.
  - Failures keep the current picture and say so, with a link to the job.
- Every new picture is pinned with `portrait_crop: null` (auto framing), then face detection is asked again. This adds `refreshFraming` to the draft context.

**Alerts:** "No picture" now opens Replace picture.

**Files:**
- New: `frame-geometry.ts`, `picture-commands.ts`, `FrameMode.tsx`, `ReplacePicture.tsx`.
- Edited: `CastMode.tsx`, `PresentationMode.tsx`, `WorkspaceEditor.tsx`, `draft-review.ts` (`draftKey.portraitCrop` and the overlay in `draftPresentation`), `WorkspaceDraftProvider.tsx` (`refreshFraming`), `Icon.tsx` (`crop`), `slide-editor.css`.
- The candidate sheet's `PortraitFramingEditor` is unchanged. It still previews with the 464×499 slot.

## Evidence (local, synthetic)
- **Unit:** `npm run test:unit` 633/633. New: `tests/server/slide-editor-frame-geometry.test.ts`, 7 tests.
  - Editor auto framing equals `layouts.portraitCrop` for grid sizes 1, 4, 7, 13 and 18.
  - Also covered: drag and zoom clamps, zoom about the pointer, time parsing and frame matching.
- **e2e** `tests/e2e/slide-editor-frame.spec.ts`, 5/5. Covered:
  - drag → Save → crop PATCH → Undo;
  - Auto → `null`;
  - "−" disabled at 1×;
  - Esc sends nothing;
  - Replace from profile pins a photo with crop null and returns to frame mode;
  - Replace from video at 4.3 s extracts `[4300]`, polls and pins the new frame;
  - a failed job keeps the picture and shows the message;
  - axe finds no serious or critical issues in frame mode.
- **Regression:** `slide-editor-*` and `portrait-framing-ui` give 48 passed and 4 failed. The 4 also fail on the unchanged branch (334a9b7e, checked with a stash), so this change did not cause them:
  - `portrait-framing-ui` ×3: they time out on the old panel route;
  - `slide-editor-people:89`: a sheet width assertion, 1120 vs >1120.
- `tsc --noEmit` and `npm run lint` are clean.
- Screenshots of frame mode and both Replace tabs were checked locally, with the synthetic model only.

## Not verified / next
1. Real data on the preview, signed in. To check:
   - a real face picture framed on 1-row and 2- or 3-row grids;
   - a real video's preview transcode timeline against the original. The player uses `preview_asset_id` and extraction uses `source_asset_id`; they are assumed to share a timeline.
   - Extraction needs the live worker. Its DB login `eps_specs_runtime` must be renewed before 2026-12-29.
2. The extract call needs the `cast.upload` capability. A producer without it sees the API's refusal in the sheet.
3. The two pre-existing e2e failures above should be rewritten for the panel-less editor.
