# c23 — video popups: nothing covers the content, more room (2026-12-23)

Owner request: audit every popup/modal with a video so the video never overlays anything, and give each one more
space and padding; then "Yes go ahead" (fixes + deploy to the slides and staging previews).

## Audit (code read of c22/previews)
- Root cause: `.ps-connect-video { position: sticky }` (presentation-start.css) was meant for the two-column start
  page, but the welcome guide's Connect Claude step and the Connect Claude dialog render the guide in one column, so
  the recording stayed pinned while the steps and copy fields scrolled under it.
- Also affected: Connect Claude dialog → "Connect on another device" (same guide).
- Cramped, not overlapping: welcome tour copy column, Video tutorials side column, guest comments panel video (420px).
- OK as they were: project start page, guest Watch video modal, cast profile video, Replace picture → From video.

## Change (aaeed2e9, branch c23/video-popups from c22/previews, not pushed)
- `apps/web/app/styles/guides.css`: Connect Claude in a dialog = two columns (recording on a tinted stage, steps beside
  it), dialogs 1200px with more padding; the "Not working?" notes moved to the steps column because a sticky grid item
  is bounded by the whole grid, not its column; one column and not sticky below 1000px. Welcome tour 1320px with a
  360px minimum copy column. Video tutorials 1360x880; steps under the video below 1400px.
- `apps/web/app/guest.css`: comments panel widens to 640px while the original introduction plays.

## Tests (Windows, Node 24, synthetic mocks)
- New: home-ui "Connect Claude … never covers the steps" at 1440/1280/900/390 for the welcome step and the dialog
  (scrolls 0–100% and checks boxes); 18/18 with --repeat-each=2. On the old guides.css both fail at 25% scroll.
- New: guest-watch-video "Comments panel widens …" passes.
- home-ui + project-overview-start-ui + guest-watch-video + claude-prompts-smart-blanks: 34 passed, 1 skipped,
  1 failed — "roles check … notes only when given" fails identically on the old CSS (pre-existing, unrelated).
- guest-live-view "full screen" failed once on a slow first load under 2 workers; passes 2/2 alone.

## Deployed (web only)
- Stage receipt 2026-12-23T02-44-27-368Z-fdf705ba (879 files, 0 private hits; copied private inputs deleted).
- slides: pilot-2a3y8ylkq / dpl_CjMBmog6 (rollback pilot-3ri5u2grp). staging: pilot-kj2oaepe2 / dpl_2bQkUGis
  (rollback pilot-hscs1k9on). Per-host APP_BASE_URL / MCP / connector overrides set.
- Smoke on aliases: sign-in 200, /mcp 401, the served CSS holds the c23 rules.
- Production web, worker and database unchanged.

## Next
- Owner checks the popups signed in on a preview. Production needs a branch with c23 + the c18/c21/c22 lines.
