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

## Staging (2026-11-29)

- Staging had moved to the consistent-portraits build (`dpl_ABQ23TdF…`, 6fd470ee). That build has neither filters-ui nor this fix.
- So staging was built from the integration branch `cycle10/staging-panel-width`. It is a91e8a80 merged with 6fd470ee: a clean merge giving df36e219, pushed.
  - It contains the portrait work, the filters-ui restyle and this fix.
  - `tsc` is clean and e2e passed 225/225 on df36e219.
- **Receipt:** `tracking/evidence/m07/controlled-pilot/2026-11-29T09-20-19-704Z-506723ea-web-source.json` (472 entries, 0 private hits).
- **Deployment:** preview `dpl_3WnuGgKDR75SdXuxqLFA6gThdeVQ` is aliased to https://everyone-presentation-staging.vercel.app.
- **Smoke checks:**
  - `/api/session` reports mode supabase.
  - The served CSS has `.facet-panel[hidden]`, `container: cast-filters`, `.lib-facet-group>summary` and the Specs `grid-auto-flow: row`.
- **Rollback** (to the portraits build): `vc alias set everyone-presentation-pilot-cnxr3k5op-muhammed-abdelrahman.vercel.app everyone-presentation-staging.vercel.app`.
- **For the next deploy:** staging must keep all three lines (consistent-portraits, filters-ui, sidebar-responsive). Build it from `cycle10/staging-panel-width` or a branch that contains it.

## Next

1. The owner drags the panel on staging while signed in.
2. Merge `cycle10/sidebar-responsive` and `cycle10/filters-ui` into the main release line, `cycle9/latest-design`.
