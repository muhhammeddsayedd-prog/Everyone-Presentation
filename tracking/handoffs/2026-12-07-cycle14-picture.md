# Cycle 14 — picture tools (crop and zoom) — handoff 2026-12-07

Branch `cycle14/fix-picture` (worktree `D:/Everyone/Presentation/EPS-c14/picture`), based on 7ca71c3e. Not pushed.

## Cause (with evidence)
The data model and every renderer already supported zoom:
- `eps.cast_crop_valid` (m29) accepts `zoom` 1–4.
- `parsePortraitCrop` accepts it too.
- 1.4.5 `cropRect` is used by `html.ts` and `pptx.ts`.
- The editor's `frame-geometry.ts` uses the same rule.

The gaps were in what MCP agents saw and could send:
- The `set_picture` schema said only `"'auto' or {focal_x, focal_y, zoom}"`, with a bare `{type: object}` and no ranges or meaning.
- A crop could not be sent without picking the picture again.
- There was no face-based preset.
- `view_person` returned only `focal`, so zoom and the framing source were invisible.
- `contact_sheet`'s `coverCrop` centred the tile on `focal*size`, ignored zoom and auto framing, and used 4:5 tiles instead of the slot shape.

## What changed
- `packages/domain/src/framing-presets.ts` (commit 69ffe94f), exported from the domain index:
  - `FRAMING_PRESETS`: `head_to_chest` {0.26, 0.30, 3}; `head_and_shoulders` = the template's FRAMING.
  - `cropFromSubject` and `framingFromSubject` (the latter also returns limits).
  - `cropRectOf`, `PORTRAIT_SLOT_ASPECT` (464/499) and `PORTRAIT_SLOT_HEIGHT` (499).
  - The maths is copied from 1.4.5 `autoFraming`. The crop height is floored at cover/4, so zoom never goes above 4.
- `apps/web/lib/journey/picture.ts`: new home of `setPicture`.
  - `writes-casting.ts` only loses the function and gains one re-export line. The now-unused `listUnpaged` import is left in place to avoid a merge conflict with the casting agent.
  - `crop` is `'auto' | 'head_to_chest' | {focal_x, focal_y, zoom}`, validated with `parsePortraitCrop`. Errors are in plain words.
  - `candidate_id` + `crop` alone reframes the picture already chosen.
  - `head_to_chest` reads the face through the existing `request_portrait_framing` operation, so no migration was needed. It pins a new picture first, then writes the computed crop with the new `row_version`.
  - With no face it returns `status: framing_pending` or `no_face`, the reason (not finished / detection off / no face / could not read), and a manual-crop next action.
  - Also exports `readFraming` and `pictureFraming`.
- `people.ts`:
  - `view_person` `picture` now has `crop {focal_x, focal_y, zoom}` (the framing the slide draws), `framing` (manual / auto / pending / no_face / not_chosen / unknown) and `framing_note`.
  - Framing is read only when a pinned picture has no crop of its own. A viewer without write access gets `unknown`.
  - `contact_sheet` reads framing once per sheet.
- `images.ts`:
  - `coverCrop` orients the picture, then extracts the `cropRectOf` rectangle (zoom included), then resizes.
  - Tiles are slot-shaped (464:499).
  - The older `{x, y}` focal form is still accepted.
  - Side effect: `export.ts`'s sheet also gets slot-shaped tiles. export.ts itself is untouched.
- Contracts: `tools/update_cycle14_picture_contracts.py` (idempotent, checked by running it twice and comparing bytes). It updates:
  - `SetPictureInput.crop` with a full schema and descriptions;
  - the `set_picture`, `view_person` and `contact_sheet` descriptions;
  - `ViewPersonResult.picture`;
  - the parity `domain_source` for set_picture, which is now picture.ts.
  Then `generate_runtime_contracts.py` was run. `check_m07_parity.py` passes.
- Migrations: **none**. m64 was not needed.

## Tests (from the worktree root)
- `node tools/run-tests.mjs` on these files: 70 of 70 pass.
  - New: `tests/domain/framing-presets.test.ts`, `tests/server/journey-picture.test.ts`, `tests/server/picture-crop-parity.test.ts`.
  - Existing: `journey-bug-report`, `journey-writes`, `journey`, `journey-images`, `mcp-journey`, `mcp-every-tool`, `slide-editor-frame-geometry`, `template-1-4-3-framing`, `editorial-pptx`.
- The parity test covers 15 cases: 5 crops (including two from head_to_chest) × grid sizes 1, 4 and 9. For each, the editor `imageStyle`, the 1.4.5 HTML `<img>` box (what the PDF prints) and the real PPTX `srcRect` from `renderDeckPptx` match `cropRect` within 1 px.
- `npm run test:contracts`: 13 of 13 pass.
- `npm run test:unit`: 840 of 842 pass. The 2 failures are not caused by this change:
  - The literal-colours baseline (`styles/presentation-start.css`).
  - `REQUIRED_MIGRATIONS` in `server-info.ts` lacks m62.
- `npx tsc --noEmit -p .`: one error, in `tests/e2e/cast-profile-inline-video.spec.ts`, which this branch does not touch.

## Dry runs
- None.
- I tried a read-only `select` of the framing config and subject counts. The session's permission classifier denied it. It was not needed, because no SQL changed.

## Not verified yet
- Real-service behaviour: head_to_chest on live depends on the framing agent's worker fix, because framing jobs currently fail, so subjects stay pending. Until then head_to_chest honestly returns `framing_pending`.
- `view_person` and `contact_sheet` call `request_portrait_framing`, which may queue detection where it is missing. The app does the same when a presentation opens. Failed jobs are re-queued at most once an hour.

## Steps to verify on staging after release
1. `view_person` with a `workspace_id`, for a person with a pinned picture. Expect `picture.framing` and `picture.crop.zoom`.
2. `set_picture {candidate_id, crop: {focal_x: 0.5, focal_y: 0.3, zoom: 2}}` with no picture fields. Then:
   - `view_person` shows `framing: manual, zoom: 2`;
   - the editor frame, the PDF export and the PPTX export show the same tighter crop.
3. After framing jobs succeed, `set_picture {candidate_id, crop: 'head_to_chest'}`. Expect `status: pinned` and `preset: head_to_chest`, with the face about 26% of the frame height. Before then, expect `framing_pending` with a manual-crop suggestion.
4. `contact_sheet lane=shortlist`: the tiles match the slide framing.
