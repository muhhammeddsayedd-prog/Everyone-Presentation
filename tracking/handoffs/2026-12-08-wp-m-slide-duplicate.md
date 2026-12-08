# Package M — Add a slide above / below, carrying cast over (item 13) — 2026-12-08

Branch `wp/m-slide-duplicate` from `cycle14/breadfast-fixes` 88ee80e1 (D, E, I merged). Worktree
`D:/Everyone/Presentation/EPS-wp/m-slide-duplicate`. **Not committed, not pushed, nothing deployed. No migration.**

## What it does
- **Strip +**: hovering or focusing a slide in the slide strip shows a small + centred in the 14px gap above and below it.
  Above adds a slide before it; below adds one after. Only the current slide's two + are in the Tab order (after its
  thumbnail). The + are hidden on touch screens (`hover: none` / `pointer: coarse`), on the collapsed strip and on the
  stacked layout under 1100px (the strip runs sideways there).
- **Action bar**: every single-slide action bar (right click, Shift+F10, long press) has **Add slide above** and
  **Add slide below**. This is the touch and keyboard path. Viewers see neither the + nor the actions.
- **New slide**: a new slot of the same role. The role's headcount goes up by 1 and the slot takes the next label
  (`resize_role_slots`, e.g. "Kids 3"). It is placed just before or after the source and joins the source's copy if it has one.
- **Empty slide**: added at once, with no popup.
- **Slide with cast**: opens package I's `AddToRoleDialog` with the new optional **`carry`** prop ("Carry cast over"). The
  slide's cast are listed with checkboxes, **none ticked**, plus **Select all**. The button reads "Add empty slide" or
  "Add slide with N". Cancel or Escape changes nothing.
- **Carried cast**: they keep their picture (it belongs to the person in the project, so nothing is copied) and their
  slide wording and presentation notes. They start in the Selection: not picked, not in Final, position option.
- **One Undo** (toast, history or Ctrl+Z) retires the new slot through `resize_role_slots` with `retire_slot_ids`. The
  headcount goes back down and the carried cast go with the slot. People stay in the project and library. It is package
  E's removal path, so it is recorded and can be restored like a deletion.

## Server / MCP parity
- `organise_slides` (`POST /workspaces/{id}/slide-changes`) gains `duplicate_slot_id`, `duplicate_position` (before/after,
  default after) and `carry_assignment_ids` (≤50, only casting choices on that slide). These fields must be sent on their own.
  - Code: `apps/web/lib/journey/slide-duplicate.ts`.
  - Steps (each with its own key derived from the idempotency key): `resize_role_slots` +1 → `reorder_workspace`
    `slot_ids_by_role` (skipped when already in place) → `set_copy_slots` (if the source is in a copy) → one `cast_slot_bulk`
    (lane pool, notes, slide order) → `update_assignment` `slide_wording` for those with wording.
  - Unfit carried people are re-sent with `override_requirements`, because they were already cast in this role.
- **Failure after the slot exists**: the new slot is retired again (`rollback` step), then the original error is reported. If
  that also fails, the error is `DUPLICATE_INCOMPLETE` with the slot id.
- **Replay limit**: a replayed key (resize answers with an unchanged role version) answers 409 `DUPLICATE_ALREADY_APPLIED`
  ("reload to see it"), because the stateless journey cannot tell which slot the first attempt made. It does not add a second slide.
- The editor's command calls the same endpoint (`components/slide-editor/insert-ops.ts`). Pure planning lives in
  `components/slide-editor/slide-insert.ts`, shared by the server and the editor.
- Contracts: `tools/update_wp_m_slide_duplicate_contracts.py` (OpenAPI `OrganiseSlidesInput` + MCP catalog, description),
  then `generate_runtime_contracts.py`. The Claude skills were updated: `everyone-studio-slides/SKILL.md` and
  `everyone-studio/references/tools.md`.

## Popup boundary (package I)
- Changed only through a new optional prop: `AddToRoleDialogProps.carry` (`{ where, roleName, onConfirm }`). With it,
  `AddToRoleDialog` renders `CarryCastOver.tsx`, a new file in I's folder that reuses I's modal, rows, classes and
  `readPeople`. Without it, I's popup is unchanged (its body was renamed to the internal `AddToRoleChooser`).
- Package E's slide layout is untouched. The only CSS is the new `app/styles/slide-insert.css`, imported in `globals.css`.

## Files
- New:
  - `apps/web/lib/journey/slide-duplicate.ts`
  - `apps/web/components/slide-editor/{slide-insert.ts,insert-ops.ts}`
  - `apps/web/components/add-to-role/CarryCastOver.tsx`
  - `apps/web/app/styles/slide-insert.css`
  - `tests/server/slide-duplicate.test.ts`
  - `tests/e2e/slide-editor-insert.spec.ts`
  - `tools/update_wp_m_slide_duplicate_contracts.py`
- Changed:
  - `writes-casting.ts`: organise_slides dispatch
  - `useSlideOrganizer.tsx`: insert, actions, carry dialog
  - `SlideEditor.tsx`: + buttons, dialog mount, shortcut text
  - `AddToRoleDialog.tsx`: carry prop
  - `globals.css`
  - `contracts/openapi.yaml`, `contracts/mcp-tool-catalog.json`, `apps/web/lib/generated-contracts.json`
  - the two skill docs
  - `tests/e2e/slide-editor-model.ts`: the model also returns `rows` and `bump`

## Evidence (local, synthetic data)
- `tests/server/slide-duplicate.test.ts`: 8/8.
  - insert order; cast listing
  - empty below
  - last slot (no reorder); copy join
  - carried bulk + wording only where present; refusals before any write
  - rollback on failure; replay
  - Every internal call is checked against its operation schema (`assertOperationInput`).
- With `journey-writes`, `slide-deletion` and `add-to-role-plan`: 29/29.
- `npm run test:unit`: 987/988. The one failure is the theme-literal baseline (`presentation-start.css`, `responsive.css`,
  `slide-editor.css`). It fails the same way on the base. `slide-insert.css` has no colour literals.
- `npm run test:contracts`: 13/13. `check_m07_parity.py`: PASS, 192 tools. `check-claude-skills.mjs`: ok.
- `tsc`: clean except the existing `cast-profile-inline-video.spec.ts(114)`. eslint: clean on every changed file.
- e2e `slide-editor-insert.spec.ts`: 5/5 (`EPS_E2E_PORT=3193`, mocked API):
  - mouse + below on an empty slide, order, Undo toast
  - carry popup: none ticked, Select all, axe clean, one carried with wording, Ctrl+Z removes slide and cast
  - keyboard: Tab to the +, Enter, Escape, Shift+F10 bar
  - touch emulation: no +, action bar adds
  - viewer: nothing
- Regression set (delete, copies, hide, add-to-role, lanes, side-panels, modes, workspace-bar, cast): 55 passed, 15 failed.
  - 14 of the failures are the same on the untouched base: 11 in `slide-editor-cast`, 1 in `slide-editor-modes`,
    2 in `slide-editor-workspace-bar`. They are stale lane names such as "Cast Shortlist", from before package D.
  - The 15th (`slide-editor-lanes:58`) was flaky under 2 workers. It passed 16/16 alone on this branch and on the base.

## Not done / open
- Not run against the live database or staging. Every step is an existing live operation (no migration), but there has been no real-browser run.
- The deck orders copy members itself (copy `slot_ids` are a set). Joining the source's copy is covered only by the server
  test. No browser test checks where a new slide inside a copy appears in the strip.
- The replay limit is described above. If a retry is needed, the person sees "already added; reload".
- Next: owner check, then commit, push, PR against `cycle14/breadfast-fixes`, and a slides/staging preview.
