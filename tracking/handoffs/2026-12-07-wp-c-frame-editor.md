# 2026-12-07 — Package C: frame editor on the slide

Branch `wp/c-frame-editor` (worktree `D:/Everyone/Presentation/EPS-wp/c-frame-editor`), based on 9e689d82. Committed aa3deb45 and pushed to origin/wp/c-frame-editor. No migration, no worker change.

The worktree was first created on C:, which then ran out of space. It was recreated on D: with the same sparse checkout (`tracking/evidence/` left out). The changes were carried over as a patch plus a tar of the files, checked byte for byte.

## What changed

- **Framing saves by itself** (`frame-autosave.ts`, new and free of React):
  - Every change shows at once and is written about 400 ms after the last one.
  - One write runs at a time, and the latest framing wins.
  - The row version comes from the last write's answer, so there is no cast-list re-read before each save.
  - A 409 re-reads the row once and tries again, unless the picture itself was changed elsewhere in the meantime.
- **FrameMode** (frame & picture on the slide):
  - Done, Escape and a click outside the frame all save and close. Closing without a change writes nothing. A session gives one Undo.
  - Status reads Saving / Saved / error. Auto clears a crop made by hand. Zooming out stops at the whole picture.
  - **− and +** are real buttons: 5 % per press, repeat while held, work from the keyboard, and are disabled at the limits.
    - They hold the pointer, so a release outside the button still stops the repeat. Before this fix, holding + overshot by about 0.1×.
  - **The slider** applies its value in the same event. A controlled range input reset to its old value when the update waited for the next animation frame.
  - Drag and wheel still update on the next animation frame, using transform only (no layout).
- **ReplacePicture:**
  - "From the profile" has a bigger grid (a dialog with 3+ columns). Click previews, Enter uses it, and the picture is pinned with automatic framing.
  - "From the video" takes the frame at the exact second.
  - If a newer frame of the same video stopped a frame request, the request is sent again.
  - If a frame cannot be taken, the current picture is kept and an alert says so.
- Smaller supporting edits: `frame-geometry.ts` (clamping helpers), `picture-commands.ts`, `commands.tsx`, `draft-review.ts`, `slide-editor.css`.

## Tests (local, Windows, Chromium, mocked API from `tests/e2e/slide-editor-model.ts`)

- `tests/server/slide-editor-frame-autosave.test.ts`: **11/11 pass**.
- `tests/e2e/slide-editor-frame.spec.ts`: **10/10**, and **20/20 with `--repeat-each=2`**. Three test-only fixes:
  - The stale-frame test now asks for 6.0 s. 5.0 s already existed in the mock, so no extraction was requested.
  - The limits test reaches 4.00× with the slider's End key.
  - The Auto test checks the saved row, not the first, deliberately stale write.
- Related specs, all pass: slide-editor cast / copies / download / frame / hide / lanes / modes (tests 1–70), people, requirements, side-panels, specs, workspace-bar and frame-ui.
- **Four failures that are not from this package.** The same specs on the branch without these changes, at 9e689d82 with them stashed, fail the same way:
  - `portrait-framing-ui.spec.ts`: 3 fail. The tests click "Edit project material for …", which they can no longer reach.
  - `slide-editor-picker-layout.spec.ts`: 1 fails. ClickSpark (`components/motion/bits/ClickSpark.tsx`) calls `arc` with a negative radius, which logs a console error. It depends on timing: on the plain branch it broke a different picker test.
- Full `npm run test:unit`: 258 passed, 0 failed, then the run stopped producing output and was stopped after about 30 minutes. Only `slide-editor-frame-autosave.test.ts` was run on its own to the end (11/11).
- `tsc --noEmit`: the only error is in `tests/e2e/cast-profile-inline-video.spec.ts`, which this package does not touch. ESLint is clean on the changed files.

## Next

1. Done: committed and pushed; the C:→D: backup is deleted.
2. Merge with the other packages. FrameMode, ReplacePicture and the slide-editor model may overlap with package E (slide layout).
3. Check in a signed-in preview: frame a person, reload, and confirm the crop stuck.
