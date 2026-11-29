# Cycle 10: workspace panel responds to its own width (2026-11-29)

Branch `cycle10/sidebar-responsive`, worktree `D:/Everyone/Presentation/EPS-c10-sidebar`. Base `cycle10/filters-ui` 589355ea, which is what staging runs (dpl_5zYAyJET…) and includes the cast filter restyle. Not committed or pushed. The work was started on aa8fcb95 and moved onto 589355ea; the one conflict (`workspace.css`, the narrow facet-panel grid) keeps the filters-ui version.

## Owner report

On staging, when the workspace side panel is dragged wider, its content breaks. The screenshot shows the Candidates › Cast Library tab: the search, filter and result cards are stacked in a ~220 px column inside an ~840 px panel.

## Root cause

The embedded Cast Library grid (`screens.css`) keeps a fixed 220 px filter column. When the panel's content is wider than 720 px (the `workspace-panel` container query), the grid stays two columns even while the filters are closed (`.facet-panel[hidden]`), so the results sit in the 220 px filter column.

## Audit method

- A Playwright harness (gitignored, under `.local/audit/`) runs against mocked APIs that give every step real content.
- It covers 8 panel views: Project, Specs, Candidates (In this project), Cast Library with filters closed, Cast Library with filters open, Casting standard view, Casting scene breakdown, Presentation checks and Share links.
- It runs at 5 window widths (1024, 1280, 1440, 1920 and 2560) and drags the panel to 280, 400, 560, 640, 720 and 900 px, plus a drag past the maximum.
- Each combination is measured for overflow past the panel, overlapping siblings, text squeezed into a sliver, narrow content in a wide panel and page horizontal scroll. Full-length panel screenshots were reviewed as contact sheets.

## Fixes (CSS only)

| Where | Problem | Fix |
|---|---|---|
| Cast Library, filters closed | Results squeezed into the 220 px filter column | `screens.css`: one column while `.facet-panel[hidden]` |
| Cast Library, review filter (≤300 px filter column) | "Unreviewed" is clipped in a 280 px panel and in the 220 px filter column of a wide panel | `filters.css`: `.cast-filters` is a container; the review pill wraps |
| Cast Library Grid/List toggle | On aa8fcb95 the pressed "Grid" label was white text on a white pill. filters-ui already shows it; the rule stays as a guard | `latest-d.css`: the pill is ink on paper panels |
| Candidate source tabs (narrow) | The "Cast Library" tab is clipped | `workspace.css`: tabs wrap |
| Candidates rows (≤360 px) | The name breaks one letter per line beside the frames | `latest-b.css`: frames move to their own row |
| Casting standard view | The column shrinks to its content (451 of 852 px), inheriting `align-items: start` | `workspace.css`: stretch; role cards side by side when ≥780 px |
| Casting assignment card (≤300 px) | The control row overflows the card, so the menu and check mark spill out | `screens.css`: `minmax(0, 1fr)` and wrapping controls; `latest-b.css`: the picture stacks above the name |
| Scene breakdown (≤320 px) | The role name is broken by the status badge | `scenes-latest.css`: the badge drops under the name |
| Specs (≤360 px) | Section-jump tabs overlap, and chapter titles break mid-word beside their aside | `specs-panel.css`: 2 × 2 jump grid; the aside goes under the title |
| Presentation draft card (narrow) | Contents are 17 px wider than the card | `presentation.css`: `minmax(0, 1fr)` column; `presentation-step.css`: fact tiles wrap |

## Tests

- Added `tests/e2e/panel-width-ui.spec.ts` and the fixture `tests/fixtures/panel-workspace.ts`. It has 3 tests:
  - every step at the narrowest and widest panel;
  - the Library uses the full width;
  - Casting stretches and shows its role cards side by side.
- All 3 tests fail on the old CSS (verified by stashing the CSS) and pass with the fixes.
- `tsc --noEmit` is clean. eslint is clean on the new files.
- The full e2e suite passed: 221/221 on base 589355ea plus these changes (local fixture server, Chromium).

## Not changed

- No API, MCP, database, worker or component (TSX) changes.
- The stage's "Preview as" series select truncates long series titles at every width. That is in the stage, not the panel, and was left as is.

## Next

1. The owner reviews the change.
2. Commit, then make a staging deploy from a clean worktree, as in `2026-11-19-cycle9-latest-design.md`.
