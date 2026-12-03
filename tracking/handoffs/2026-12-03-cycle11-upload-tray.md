# 2026-12-03 — cycle11: uploads behind one animated icon

Owner request: in the slide editor's "People in this project" sheet, the upload rows and progress move behind one
icon. A click opens a popup with all upload data. The icon animates for running / finished / needs attention and
shows how many files are in progress.

## What changed (commit bc607428 on cycle11/slide-editor, pushed)
- `apps/web/components/UploadTray.tsx` (new). A round 56px icon at the end of the cast panel action row:
  - ring: byte progress while a file transfers, a turning arc while the server processes
  - green badge: number of files in progress (server uploading + processing + files chosen in this tab that are not reserved yet)
  - green check with a burst (2.2 s) when an upload finishes
  - amber dot that shakes once when one needs attention or fails
  - the first server read is the baseline, not news
  - reduced motion turns every animation off
- The popup has an ink header (dot texture, green glow, In progress / Ready / Attention counts, a segmented meter) and a paper body. The body holds the `CandidateResumableUploads` queue plus the `CandidateUploadStatus` rows. It stays mounted while closed, so transfers and the file chooser keep working. Escape (preventDefault, so the sheet stays open) or an outside press closes it.
- `CandidateUploadStatus` gained `onSummaryChange` and a `data-state` on each row.
- `WorkspaceCandidatesView`: "Upload new candidates" now only opens the file chooser. The inline upload panel, the status list above the people, and the "Uploading" tab badge are removed.
- `.cast-panel-actions` is now a flex row (pills `flex: 1 1 190px`, the icon `flex: none`).

## Tests
- e2e slide-editor-*: 57/57. The new test in `slide-editor-people` covers running → done, the counts, Escape and focus return. 15/15 on repeat.
- `slide-editor-people:89` (sheet width) failed once on a repeat. It is a known flake.
- unit 635/636. The one failure is the pre-existing `auth-sign-in` DotGrid.css import.
- tsc clean; eslint clean on the changed files.

## Slides preview
- Stage receipt `2026-12-03T17-47-31-744Z-e83363ed`: 553 files, 0 private hits. The private inputs were copied in and deleted afterwards.
- `dpl_G1JTNwGcNC7Db2Qeuza6BBv2CddC` (pilot-eq8er2p1b) is aliased to https://everyone-presentation-slides.vercel.app.
- Built with `APP_BASE_URL` set to the preview origin. Generate stays on.
- Smoke: `/` 307, `/api/session` 200, `/api/v1/settings` 401.
- Rollback: `vc alias set everyone-presentation-pilot-exn5x6eq4-muhammed-abdelrahman.vercel.app everyone-presentation-slides.vercel.app --scope muhammed-abdelrahman`

## Not verified
- A real signed-in upload on the preview has not been run; the owner's session is needed.
- No backend or migration change.
