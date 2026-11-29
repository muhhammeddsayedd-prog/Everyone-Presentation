# 2026-11-29 — Specs side panel follows the panel width

**Branch:** `cycle10/specs-panel-responsive` (worktree `EPS-c10-specs`), based on `3597c823`, the panel-width commit that every
current cycle 10 line contains. The Specs files are identical on all lines, so this merges cleanly into any of them. Uncommitted.

## Owner report
Content inside the Specs panel did not respond when the panel was dragged wider or narrower.

## Found (audit: 3 data sets × 1440/1920/2560 viewports × closed/all-open × 9 panel widths, 280–1600 px)
- The brief card and the editor column shrank to their content (~72ch). The cause was `.specs-layout { align-items: start }` from the full-page layout, which applied inside the panel's flex column.
- The "No scenes yet" box and the stale-proposal notice were capped by the global `p { max-width: 72ch }`.
- The empty roles box was broken: `.chapter-mark { grid-area: mark }` created an implicit two-column grid, putting the title beside the text and the icon below.
- The Add a role grid stayed two columns down to 280 px, which clipped the placeholders ("Needs c…").
- Error notices squeezed their message into a one-word column beside "Try again".
- At ≤360 px the chapter descriptions stayed indented under the icon.
- With a single action, the Roles reload button sat alone on its own row.
- The slot count and its save state were misaligned.

## Changed
- `apps/web/app/styles/specs-panel.css`: container-based fixes for all of the above (the panel container is `workspace-panel`; the new-role form has its own `add-role` container; role cards use `role-card`).
- `tests/fixtures/panel-workspace.ts`: new `emptySpecs` option.
- `tests/e2e/panel-width-ui.spec.ts`: new "Specs chapters follow the panel width at both ends" test. It fails on the old CSS (card 677 px in an 848 px panel).

## Evidence
- Audit after the fix: 0 issues in 162 measured states. The harness is `.local/audit/specs-audit.spec.ts` (gitignored) with `SPECS_MODE=empty|normal|full`.
- e2e on port 3196 passed 39/39 across panel-width, specs, role-order, source-intake, file-source-intake, scene-breakdown and retirement-undo. panel-width then passed 4/4 with the new test.

## Next
Commit when the owner asks. Merge into the current staging line before any redeploy; staging must keep every cycle 10 line.
