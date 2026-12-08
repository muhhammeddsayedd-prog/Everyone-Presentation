# Package I — Add to role from side panels (item 10) — 2026-12-08

Branch `wp/i-add-to-role` from `origin/cycle14/breadfast-fixes` 4f5a2f32 (package D merged). Worktree
`D:/Everyone/Presentation/EPS-wp/i-add-to-role`. Not committed, not pushed, nothing deployed. **No migration.**

## What it does
- **One reusable popup** `apps/web/components/add-to-role/AddToRoleDialog.tsx` (props for packages M and N: `people`,
  `skipped`, `project` + `lockProject`, `title`, `description`, `defaultLane`, `onAdded`, `onCloseAdded`).
  - Project picker: the last project used, then recently opened presentations, then search (`/api/v1/projects?q=`).
    Projects without a presentation or view-only are shown disabled.
  - Role cards ("Set all to…" / "Set N selected to…"): slides, open slides, the role's cast filters, "x of n fit".
  - One row per person: own role/slide select (optgroups per role), tick rows to send several to one role.
  - Per-row status: doesn't fit → explicit "Add anyway" tick (sent as `override_requirements`); a slide the person is
    already on is disabled in their select and the row reads "Already on this slide" (never sent); "In this
    presentation · Father" is shown and allowed.
  - Lane: Selection (default) / Selection + Shortlist / Selection + Final with Main, Backup or "Main if none, else Backup".
  - Footer summary ("2 to Kids, 1 to Father · 1 needs override"), one Add.
  - **One request** for the batch (≤30 people per request, so normally one), **one Undo** (in the popup and as a toast
    after closing). Failed rows keep their error and stay for retry with the same Idempotency-Key per request.
  - Last project + role remembered per user in this browser (`eps:add-to-role:v1:<actor>`).
  - After success: "Close the added side panels" (only the added profiles), never automatic.
  - Arrow keys move between rows; Shift+A opens it from a focused profile panel or a focused card in the minimized list.
  - Package H `ResponsiveModal`; full-screen sheet under 768px (brief), rows become cards.
- **Button** (`user-plus`): profile panel header (`SideSheet` got an optional `actions` slot); minimized list right-click
  bar for one card or a group; the multi-selection bar. Not rendered when the panel/group/selection has no cast profile,
  nor for viewers (needs `workspaces.write`). Mixed: "Add 3 to role (1 other panel stays)"; other panels untouched.
- **Package D rules unchanged.** Writes go through `casting-moves` (Claude's `cast_people`, one `cast_slot_bulk`
  transaction per slide) with the new **`add_only: true`**:
  - anyone already on the target slide is reported `already_on_slide` and not sent (their lanes are not touched);
  - with `role_id` only, a slide of the role they are not on yet is chosen;
  - a slide that fails is reported `failed` (code, reason) on its own moves while the other slides are written
    (without `add_only` the old behaviour stays: the error ends the call);
  - removals are refused in the same call (the Undo sends them in its own call).
- Extension point (flagged): `WorkspaceEditor` re-reads its slides on `eps:casting-changed` for its workspace.

## Files
- New: `apps/web/components/add-to-role/{plan.ts,targets.ts,data.ts,AddToRoleDialog.tsx,AddToRole.tsx}`,
  `apps/web/app/styles/add-to-role.css`, `tests/server/add-to-role-plan.test.ts`, `tests/e2e/add-to-role.spec.ts`,
  `tools/update_wp_i_add_to_role_contracts.py`.
- Changed: `apps/web/lib/journey/writes-casting.ts` (add_only), `SideSheet.tsx` (actions slot), `GlobalSheets.tsx`
  (provider + button), `MinimizedTray.tsx` (actions + Shift+A), `WorkspaceEditor.tsx` (refresh listener),
  `globals.css` (import), contracts (`openapi.yaml`, `mcp-tool-catalog.json`, generated runtime contracts),
  `claude-skills/everyone-studio-casting/SKILL.md` (+ regenerated operations reference), `tests/server/journey-cast-bulk.test.ts`,
  `tools/theme-literals.baseline.json` (+ `styles/add-to-role.css: 4` — the four are `white-space: nowrap`, which the
  literal regex reads as the colour "white"; no colour literals).

## Evidence (local, synthetic data)
- `tests/server/journey-cast-bulk.test.ts` + journey writes/audit: 40/40 (5 new add_only tests).
- `tests/server/add-to-role-plan.test.ts`: 8/8 (set all, 5+5 split, once per slide, override, lanes, per-row results and
  retry, one undo + 30-move chunks, mixed groups count only profiles).
- `npm run test:unit` 965/966 — the one failure is the theme-literal baseline for `presentation-start.css` and
  `responsive.css`, which fails the same way on the untouched base (960/961).
- `npm run test:contracts` 13/13; `node tools/check-claude-skills.mjs` ok; `generate_runtime_contracts` + parity run.
- `tsc` clean except the existing `cast-profile-inline-video.spec.ts(114)`; eslint clean on every changed file
  (the existing `cycle14-platform.test.ts` `_labels` error is not ours).
- e2e (`EPS_E2E_PORT=3187`, mocked API): `add-to-role.spec.ts` 6/6 (single profile + undo, mixed group with
  per-person roles and Close added panels + toast Undo, no button on non-cast panels, multi-select, 360/768/1440 px
  layout with screenshots in `test-results/add-to-role-{360,768,1440}.png`); regression `global-side-panels`,
  `slide-editor-side-panels`, `cast-library-panels`, `slide-editor-lanes` 20/20.

## Not done / open
- Not run against the live database: the path is the existing `cast_slot_bulk` (m66/m69d, live), only the journey
  layer changed, so no migration — but no real-browser run on staging yet.
- Race: if someone is placed on the same slide between the read and the write *and* the batch asked for the
  Shortlist/Final lane, `cast_slot_bulk` updates that person's lanes before the result reports `already_on_slide`.
  Selection-only batches (the default) leave them untouched. Closing it fully needs an "insert only" flag in
  `eps_cast_slot_bulk` (package D's function) — left for D's owner.
- "Already in this presentation" names slides by role/slot label, not page number (page numbers need the deck
  layout, which the popup does not have off the editor).
- Package L's modal pieces do not exist yet; the popup uses package H's modal and existing tokens.
- Next: commit, open the PR against `cycle14/breadfast-fixes`, staging preview, owner check on a real project.
