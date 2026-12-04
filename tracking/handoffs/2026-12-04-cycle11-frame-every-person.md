# 2026-12-04 — cycle11: Frame & picture frames every person in place

Owner report: on a slot slide only the first person's crop button opened framing on the slide; people added later
opened the Replace picture sheet instead.

## Cause and fix (commit 2ca88bb6 on cycle11/slide-editor, pushed)
- Frame mode required a pinned project picture. People added later show their first chosen video frame (the deck's
  fallback) with no pinned picture, so `startFraming` sent them to Replace.
- `FrameMode.shownPicture()` now returns the picture the slide draws: pinned picture, else the first chosen frame.
  Frame mode opens on it; Replace stays in the frame bar.
- Saving a crop on an unpinned frame pins that frame with the crop in one PATCH (`pinPicture(..., crop)`); Undo clears
  the pin (asset/source/crop null), which returns the slide to the unpinned first frame. Only a person with no picture
  on the slide goes straight to Replace.
- No backend or migration change.

## Tests
- New e2e `slide-editor-frame` "a person without a pinned picture is framed in place…": fails without the fix, passes with it.
- slide-editor-*: 57 passed, 1 failed (`slide-editor-people:130` upload tray). It passes alone both with and without the change, so it is flaky.
- tsc clean.

## Slides preview
- Stage receipt `2026-12-04T14-36-56-772Z-e330ab2b`: 553 files, 0 private hits. The private inputs were copied in and deleted afterwards.
- `dpl_ERVKFTNAnYUJcTQbzbaH76GUU9um` (pilot-8b0p371tg) → https://everyone-presentation-slides.vercel.app, built with
  `APP_BASE_URL` set to the preview origin. Generate stays on.
- Smoke: `/` 307, `/api/session` 200, `/api/v1/settings` 401.
- Rollback: `vc alias set everyone-presentation-pilot-eq8er2p1b-muhammed-abdelrahman.vercel.app everyone-presentation-slides.vercel.app --scope muhammed-abdelrahman`

## Not verified
- Not yet framed signed in with real data on the preview.
