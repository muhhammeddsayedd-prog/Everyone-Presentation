# 2026-12-02 · Cycle 11 · Cast panel (People in this project)

Owner request, 2026-12-02. Plan approved the same day.

## What changed (commit 5a30e78f on `cycle11/cast-panel`, fast-forwarded into `cycle11/slide-editor`, both pushed)
- **Panel header:** four actions: Upload new candidates · Choose from Library · In this project (N) · Add manually.
  - Removed: the "Project candidates" heading, the "Choose from Library" heading and its description, Add manually / Done · Back to project, role filter suggestions, Reload saved candidates and the Specs/Casting step footer.
  - "Open Processing" is now a link in the note under the project list.
- **Library cards inside a project:** portrait, name and age only. All bottom buttons (Select, Add to project, Open profile) are gone, and so is batch select.
  - The corner "+" adds the person at once and the panel stays open.
  - A person in the project shows a green tick. On hover or focus it turns into a red "−", which removes them. It asks first only if the person is on a slide, and the existing Undo banner follows. The remove call is `POST /workspace-candidates/:id/remove` with the pool row's `row_version`.
- **Card click:** opens the profile (`CandidateDetailView`) in a side sheet stacked above the People sheet.
- **Add manually:** `ManualCandidateSheet`, a stacked sheet.
  - Basics: Name, Casting ID, Gender (select), Age, City. Below them, every structured profile group (dropdowns, checkboxes, units, size systems), reusing `Control`/`initialInput`/`profileChanges` exported from `CandidateProfile.tsx`.
  - Saving runs create → profile PATCH (only values entered) → add to project. A fit 409 asks first.
  - A retry resumes from the step that failed, so the person is never created twice.
- **Stacked side sheets:** `SideSheet` now renders into the page body. `sheet-stack.ts` holds the order.
  - Each sheet behind is 56 px wider per step, dimmed and slightly scaled, and its left edge shows.
  - A click on that edge brings the sheet to the front. Sheets stay mounted, so they keep their state.
  - Escape and the backdrop close only the front sheet. `raiseFocusTrap` was added to `ui/Overlay.tsx`.
- No migrations and no API changes. MCP parity already covers add, remove, create and profile.

## Tests
- Unit: 617/617, including the new `tests/server/slide-editor-sheet-stack.test.ts`.
- e2e slide-editor-*: 32/32, including the new `slide-editor-people.spec.ts` (4 tests).
- cast-library-ui + cast-photos-ui: 2/2.
- tsc and eslint: clean.

## Release (slides preview only; staging untouched)
- Receipt: `tracking/evidence/m07/controlled-pilot/2026-12-02T18-24-17-702Z-453591f1-web-source.json` (512 entries, 0 private hits). The private inputs were copied in and deleted afterwards.
- `dpl_5MkgDphJozqQPHkJKT49yHW1owhd` (pilot-6f5k4gzmb) is aliased to https://everyone-presentation-slides.vercel.app. It was built with `APP_BASE_URL` set to the slides origin and `NEXT_PUBLIC_EPS_PREVIEW_GENERATION=off`.
- Checks: `/api/session` returns mode supabase, and the served CSS has the stacked-sheet rules.
- **Not verified on live data:** a signed-in add/remove on a real project. This needs the owner's session.
- Rollback: `vc alias set everyone-presentation-pilot-dh9t8use7-muhammed-abdelrahman.vercel.app everyone-presentation-slides.vercel.app --scope muhammed-abdelrahman`.

## Next
- Owner tests on the preview. Use a test project when trying add and remove.
