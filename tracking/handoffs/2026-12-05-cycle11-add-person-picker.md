# 2026-12-05 · Cycle 11 · Add-person picker: icon buttons, list gets the space

Owner sketch "Add cast popup.pdf": the slide "+" popup gave the people list too little room.

## Done
- 7e7edd7c (`cycle11/slide-editor`, pushed): `PeoplePicker` in `slide-editor/CastMode.tsx`.
  - Row 1: In project / Cast Library tabs plus round Search, Upload ("Upload or manage") and Requirements (settings icon, "Set/Edit requirements") buttons.
  - Search opens a bar and turns into ×. Enter hides the bar and keeps the filter (accent dot). Escape hides only the bar. × clears it.
  - The "Who fits" chips moved into the Requirements button tooltip, with a count badge.
  - Row 2: Add as. The list (`.se-picker-scroll`) fills a fixed `min(640px, 82vh)` card; the Popover has a new `className` prop, here `se-popover-fill`.
- Tests: new `tests/e2e/slide-editor-picker-layout.spec.ts`. Updated the cast, requirements and specs specs. 31/31 pass locally (synthetic mock).
- Client-only: no migration, API or MCP change.

## Preview
- https://everyone-presentation-slides.vercel.app → dpl_FaomXuSx33yzUYAZcddB3oESZbjL (pilot-f108whvk1), built from 7e7edd7c with `APP_BASE_URL` = preview origin and Generate on.
- Stage receipt `2026-12-05T00-25-59-159Z-99618b87`: 591 files, 0 private hits. The private copies were deleted.
- The live CSS contains `se-popover-fill`.
- Rollback: `vc alias set everyone-presentation-pilot-kuiqzupm4-muhammed-abdelrahman.vercel.app everyone-presentation-slides.vercel.app --scope muhammed-abdelrahman`.
- The staging alias is untouched.

## Next
- The owner checks the popup signed in, with real cast. Status: implemented_unverified until then.
