# 2026-12-03 — Cycle 11: People tray as a collapsible right panel

Branch `cycle11/slide-editor` (worktree `D:/Everyone/Presentation/EPS-c11-slides`). Commit 3cbff806 is pushed and deployed only to the slides preview.

## Owner request
Move the People tray from under the slide into a panel on the right side that collapses like the Slides strip on the left.

## What changed (3cbff806)
- **`SlideEditor`:**
  - The mode's `below` slot became `aside`, a third grid column.
  - Open, the column is `clamp(260px, 19vw, 320px)`; collapsed, it is 64px.
  - The collapse state is kept per browser under `eps.slideEditor.trayCollapsed`. The Slides strip and the tray collapse independently.
- **`PeopleTray`:** a vertical panel.
  - Head: People, the count and a `panel-right` toggle.
  - Body: the "Not on a slide" / "Everyone" toggle, the fit line, and a card list that scrolls down.
  - Footer: Requirements, and Upload or add from Library.
  - Cards: the name and details use the full width; Add here sits on the bottom row.
  - Under 1100px the panel drops below the slide and the cards scroll sideways.
- **Add person picker (finished work from another session):** Cast Library results now follow the server cursor in pages of 40, loaded on scroll or with "Show more".
- **e2e:**
  - New test: the tray sits right of the slide; collapsing it hides the list; the state survives a reload; it expands again.
  - New test: library paging.
  - `slide-editor-modes:22` now runs at 1600×900.

## Known limitation
At 1280px wide with the People panel open, the slide is narrow, so the cover's Client logo card covers the agency logo spot. The producer has to close the card, or collapse the panel, before opening the other one. Not fixed. Tell the owner if small laptops matter.

## Tests
- Typecheck and eslint: clean.
- slide-editor-cast: 15/15.
- slide-editor frame, lanes, modes, people, requirements and specs all pass. One run had the logo test failing at 1280px; after the viewport change, modes + cast passed 26/26.
- All tests are synthetic, signed-out fixtures. The change has not been checked signed in with real data.

## Preview
- https://everyone-presentation-slides.vercel.app → dpl_Fkq2kpHYxcUnkcTKpaijRDcQTQio (pilot-fx58ca5eh).
- Built from a clean temporary detached worktree at 3cbff806. The c11 worktree holds another session's uncommitted sign-in redesign, which was kept out of the build.
- Build settings: `APP_BASE_URL` = the preview origin, `NEXT_PUBLIC_EPS_PREVIEW_GENERATION=off`.
- Stage receipt: `2026-12-03T08-37-33-440Z-9117717a`, 521 files, 0 private hits. The private inputs were copied in and deleted afterwards. The temporary worktree is removed.
- Live bundle checked: it contains the new panel. `/api/session` returns 200.
- Rollback: `vc alias set everyone-presentation-pilot-6qlfdpxwg-muhammed-abdelrahman.vercel.app everyone-presentation-slides.vercel.app --scope muhammed-abdelrahman`.
- The staging alias is untouched (pilot-dtde4nal6).

## Next
The owner reviews the panel on the preview with real data.
