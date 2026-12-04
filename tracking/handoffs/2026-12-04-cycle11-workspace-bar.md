# 2026-12-04 — Cycle 11: workspace header band removed (cycle11/slide-editor)

Owner request (sketch `cleaning UI workspace.pdf` + message): remove the workspace header band so the presentation
gets bigger, and move its controls into the slide bar.
Plan: `C:\Users\iway\.claude\plans\in-the-presentation-workspace-pure-kay-of-daa3d3ff-b246-43b0-a20a-4b1a63c37330.md`.

## Owner decisions
- The band (big title, Unpublished badge, tool buttons, lanes, lane actions) is gone. One breadcrumb line remains:
  Projects › Client › Presentations › Project.
  - The client crumb opens `/projects?q=<client>`, and only when a client is set.
  - The project crumb is the current page.
- Shortlist · Selection · Final sits centred in the slide bar.
- The save status shows only the dot and the chevron; its words are the accessible name, the tooltip and a live region.
- Two icon buttons sit beside Slide / All pages:
  - **Project settings** opens a popup with People & uploads, Brief & sources and Project & logos.
  - **Share** opens a popup with the version, Unpublished changes, Generate, the PDF/PowerPoint downloads, the review link and the guest feedback switch. The button shows an amber dot while there are unpublished changes.
- Creative motion is a scoped exception, recorded in `apps/web/components/motion/README.md`.

## Status: pushed (6dfb9d8d + 5b0a49e4) and on the slides preview; implemented_unverified until the owner checks it signed in
Slides preview `dpl_8fuk3Pi1FFrLKWctSTUUiHZxTaM3` (pilot-i0ahkmsgo) → https://everyone-presentation-slides.vercel.app, built from 5b0a49e4 with `APP_BASE_URL` = preview origin, Generate on.
- Stage receipt `2026-12-04T20-39-34-795Z-12f33b75`: 582 files, 0 private hits. The private inputs were copied in for the stage and deleted afterwards.
- Smoke: `/` 307, `/api/session` 200, `/api/v1/settings` 401. The served CSS contains `bar-popover`, `se-bar-tool` and `crumb-current`.
- Rollback: `vc alias set everyone-presentation-pilot-d7n76zqwa-muhammed-abdelrahman.vercel.app everyone-presentation-slides.vercel.app --scope muhammed-abdelrahman` (dpl_AnWdB4ix, side panels).
- No staging alias or production change was made.
Client-only: no migration, API or MCP change.

### What changed
- New `slide-editor/WorkspaceMenus.tsx` (`BarMenu`, `PopTile`, `PopItem`):
  - Each popup is portalled, anchored and clamped to the window.
  - Focus is trapped; Escape or an outside click closes it, and focus returns to the button.
  - Motion: the popup grows out of its button, its tiles stagger in, a GlareHover glare crosses the tiles, the buttons have a Magnet pull, and Generate fires a ClickSpark.
- `SlideEditor.tsx`:
  - New props `heading` (a visually hidden h1), `center` and `tools`.
  - The bar is a 3-column grid.
  - The hint moved into the `?` dialog.
  - The save state is dot-only: it breathes while saving, ripples when a change lands, and shakes on error.
- `WorkspaceEditor.tsx`: the band markup is removed; the lanes are passed as `center` and the menus as `tools`.
- `WorkspaceView.tsx`: the header is now only the breadcrumb.
- `ProjectList.tsx`: reads `?q=`.
- `onboarding/tours.ts`: steps retargeted to the new buttons. The workspace tour now has 6 steps.
- `Popover.tsx`: an on-slide card that would run past the bottom of the window now moves up. This was found when the taller stage pushed the Add person picker off screen, which stopped its Cast Library list loading more.
- CSS:
  - `slide-editor.css`: a new block at the end. Container queries on `.se-bar` make Slide / All pages icon-only, then hide the lane counts, so the lanes stay centred at 1280–1920.
  - `frame.css`: the breadcrumb line.
  - `latest-mobile.css`.

### Checks (worktree EPS-c11-slides, fixture server, Windows, Chromium)
- `npx tsc --noEmit` and `npx eslint apps tests/e2e --max-warnings 0` both pass.
- Playwright `tests/e2e/slide-editor-*`, `workspace-tour`, `motion-ui` and `global-pages-ui`: 86 passed, 0 failed.
  - New spec: `slide-editor-workspace-bar.spec.ts` (5 tests).
  - Updated specs: lanes, specs, people-model, workspace-tour.
  - `slide-editor-people.spec.ts`: the stacked-sheet width check now waits for the 0.32 s width transition.
- `panel-width-ui.spec.ts`: 4 tests fail. They fail the same way on the unchanged branch (stash baseline); they are cycle 10 step-bar tests.
- Screenshots were taken at 1920, 1440, 1024 and 390 (mock data) and are not committed.

### Next
1. The owner signs in on https://everyone-presentation-slides.vercel.app and checks the breadcrumb, the centred lanes, and both popups (Project settings, Share).
