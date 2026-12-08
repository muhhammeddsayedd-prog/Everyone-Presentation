# WP P — e2e refresh, slice A (2026-12-08)

Branch `wp/p-e2e-refresh-a` from 404818fa (what production runs). Worktree `D:/Everyone/Presentation/EPS-wp/m-slide-duplicate`.
Commits 05460a22..dcbb5b5d (18). Committed, not pushed, nothing deployed, no database touched, no migration.

Slice: slide-editor-{cast,download,requirements,workspace-bar,modes}, casting-board-ui, casting-retirement-ui, role-order-ui,
retirement-undo-ui, panel-width-ui, portrait-framing-ui, candidate-pagination-ui, english-candidate-ui, guest-live-view,
live-search-ui, presentation-first-p3, presentation-recovery, presentation-ui, presentations-index-ui, project-create-ui,
project-overview-start-ui, studio-time-zone, workspace-tour, foundation. (Intake/source/review/processing specs belong to slice B.)

## Result
- Before (base log `EPS-wp/o-responsive-audit/.local/e2e-full-base.log`): 113 tests in the slice, **62 failed**, 51 passed.
- After (this branch, port 3211, one worker, full slice in one run): **106 tests, 106 passed, 0 failed** (7.3 min). 7 tests were removed
  (6 casting-board-ui + 1 panel-width casting-column test) because the UI they covered left the app (cited below).
- `npx tsc --noEmit`: clean (the known cast-profile-inline-video.spec.ts(114) error is fixed, types only).
- `npm run -s test:unit`: 992 tests, 991 pass, 1 fail — `theme-literals` (literal colours in `styles/presentation-start.css`),
  pre-existing on base (file unchanged; package J's handoff lists it too).

## What was stale, per spec (and the commit that changed the app)
- **guest-live-view**: output `shortlist` prints "Cast Selection" since m69d (27231051).
- **english-candidate-ui**: opening a profile now POSTs `/candidates/{id}/auto-frames` (package J, 2eb49469; readers get status).
  The write list now expects exactly that request; no facts write.
- **presentation-recovery**, **studio-time-zone**: every studio page reads `/api/v1/me/onboarding` (1c2f8acd). That one path is
  allowed; any other unexpected request still fails.
- **project-overview-start-ui**: lane radio "Cast Selection" for stored `shortlist` (27231051); the share prompt says
  "Create a live client link" (23d3e942); the connector guide shows the bound production `/mcp`, never the page origin (f37076f7).
- **slide-editor-workspace-bar / -download / -modes / -requirements**: lane names follow m69d (stored `shortlist` = Cast
  Selection, `selection` = Cast Shortlist); cards outside Final carry no Main/Backup word (27231051).
- **slide-editor-cast**: Main/Backup exist only in Final (27231051), so positions + Undo, retry-same-key and the B shortcut run
  in Final on Actor One (its Main). The + picker lists someone already on the slide as disabled ("Added") instead of hiding them.
- **workspace-tour**: lanes step title "Selection · Shortlist · Final" (27231051).
- **presentation-ui**: the Presentation step (series picker, Generate, step links) went with the step bar (4f0894e1). The test
  now checks that old `/review`, `/presentations` and `/share` links (with `series_id`) open the last lane.
- **presentation-first-p3** (share test): the Share step is gone (4f0894e1); the same screen is `/presentations/series/{id}/sharing`.
  The internal-series check opens that series' own page (the page is fixed to one series).
- **presentations-index-ui**: was a real bug, see below.
- **live-search-ui**: since package F (d77deac4) a cleared search shows the earlier full list from cache with no new request.
  The test checks the full list comes back and that no other search was sent.
- **project-create-ui** (folder upload): `/cast` is the People & uploads panel (4f0894e1) and uploads live behind one Uploads icon
  with a popup (bc607428). Same checks: Choose files/folder present, both files start at once, refused reservations shown,
  unsupported file rejected. The popup has no "Close upload panel" button any more.
- **casting-retirement-ui / retirement-undo-ui / candidate-pagination-ui / portrait-framing-ui / role-order-ui**: the Cast and
  Specs steps are the People & uploads / Brief & sources panels (4f0894e1), opened with `?open=people|brief`. Brief & sources has
  single-open chapters (182ec1c4), so role tests open "Roles and individual slots". Remove role is in the role's actions menu
  (a8ec7783). retirement-undo: the "Reload saved candidates" button left in 5a30e78f, so that one lock assertion is gone.
- **panel-width-ui**: the draggable step panel is gone (4f0894e1); the side panels follow the window. Narrowest/widest checks run at
  390 and 1920 px on People, Choose from Library (a tab since 5a30e78f), Brief & sources (each chapter measured while open) and
  Project & logos. The fixture now answers `/projects/{id}/members` with 404 (its catch-all returned a list, which crashed
  ProjectMembers — a fixture contract error, not an app bug).
- **foundation** (dev adapter journey): projects open from the overview ("Resume casting"); on the development adapter the
  workspace shows the shared project details and branding in place of the slides. 503 FEATURE_NOT_IMPLEMENTED reads the adapter
  answers by design (teams, shared presentations, series, summary, scenes, settings, jobs) are not counted as console errors.
  The M01 "Implementation pending" step loop is gone; the first-sign-in welcome guide (1c2f8acd) is skipped.
- **casting-board-ui**: deleted. The Casting board left the app in 68e5b21c (C11-001); `CastingBoard.tsx` is not rendered
  anywhere. slide-editor-cast and slide-editor-lanes cover its behaviours on the slides.

## App bugs found and fixed
1. `ui/Overlay.tsx` useFocusTrap (f040493b): a dialog's first open focused the dialog box, not its `[data-autofocus]` field, because
   effect runs were counted (React dev double-run looked like a return). Now only a real `active` false → true counts.
2. `start/PresentationStart.tsx` (3fdb733a): Fully manual created the workspace, and the new workspace id fired the
   "already started → overview" redirect while pushing into the workspace; the overview often won. The redirect waits now.
3. `styles/slide-editor.css` (0bc558e4): Brief & sources' 920 px centred column shrank to the open chapter (about 720 px at 1920,
   the old 72ch squeeze) because the sheet body is a flex column. `width: 100%` fixes it.
4. `sheets/WorkspaceSheets.tsx` (1371c40f): side-panel arrangement is saved 250 ms after a change, and a pending save was dropped on
   navigation/unmount, so a panel closed just before a reload came back. Pending saves are now written on `pagehide` and unmount.
5. Copy (b5b4b9b8): the "Adding people" tour and the Main/Backup glossary still said "Main, Backup or Option; at most one Main".

## Not fixed (noted)
- `workspace/scenes/SpecsScenes.tsx` "Open scene breakdown" links to `/organize`, which now just redirects to the last lane.
- `CastingBoard.tsx` (and its CSS) is dead code since 68e5b21c.
- The foundation journey depends on the persisted dev store `.local/e2e-studio/synthetic-studio.json` (a workspace now exists
  for the first synthetic project; the test handles both states).

## Next
Merge after slice B; rerun the whole suite on the merged tree.
