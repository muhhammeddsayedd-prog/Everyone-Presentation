# Package N — Project cast panel (item 21) — 2026-12-08

Branch `wp/n-project-cast-panel` from `origin/cycle14/breadfast-fixes` 88ee80e1 (D, F, I, J, K, L merged). Worktree
`D:/Everyone/Presentation/EPS-wp/n-project-cast-panel`. Not committed, not pushed, nothing deployed. **No migration.**

## What it does
- The slide editor's right-hand panel now has a **Place / Cast** switch in its header (kept per browser,
  `eps.slideEditor.sideView`). Place is the existing people tray, unchanged. Cast is the new project cast panel.
- **Cast panel** lists everyone in the project's pool and nobody from the library. Each row has:
  - the picture, the name (opens the profile), and the availability dot;
  - lane badges for every presentation the person is in (Selection / Shortlist / Final, from active casting choices);
  - a count ("3 slides", "1 slide", "No slides");
  - slide-number chips in print order. After 12 chips a "+N" toggle shows the rest. The chip for the slide on screen is
    marked, and hidden slides get a dashed chip.
- **Counts match the slides by construction.** They are read from the same `StagePage` list the strip draws, with the
  same numbers (`page.index + 1`), never from assignments:
  - only pages that draw people count (detail and overview pages);
  - cover, dividers, copy title pages and the closing page never count;
  - a person counts once per page;
  - hidden slides count, because they stay in the strip.
- **Chip → jump.** A chip calls the editor's `goTo`, which also leaves All pages. Then a ring fades over the person's card
  for 1.8s (`CastFlash` in the slide layer, from the hit-map rects; static under reduced motion). On screens of 1100px
  or less the panel sits under the slide, so the slide is scrolled back into view. A polite live region names the slide.
- **Search** uses package F's rules (`explainNameMatch`: sound, near spelling, casting ID) with `CastSearchTerm` /
  `MatchedText` / `MatchReason` for the highlight and the reason. There are filters by presentation and by role (the
  roles people are cast in), and sort by name or by slide count. People on no slide are always listed last.
- **Row actions:** availability (package K `AvailabilityEditor` in a `ResponsiveModal`, store shared with slide cards
  and tray) and Add to role (package I `AddToRoleDialog` with `project` + `lockProject`, default lane = the open
  presentation). Add to role is shown only with `workspaces.write` for non-external users, the same rule as I.
  The dialog's `eps:casting-changed` event already makes the editor re-read its slides.
- No new write or read endpoint. The actions reuse existing operations (`casting-moves`, availability API), so API/MCP
  parity is unchanged. A per-person "slides used" read for Claude could be a follow-up if wanted.

## Files
- New: `apps/web/components/project-cast/{cast-usage.ts, ProjectCastPanel.tsx, CastFlash.tsx, CastSide.tsx}`,
  `apps/web/app/styles/project-cast.css`, `tests/server/project-cast-panel.test.ts`, `tests/e2e/project-cast-panel.spec.ts`.
- Changed:
  - `WorkspaceEditor.tsx`: aside switch and `<CastFlash>` in the layer.
  - `CastMode.tsx`: `PeopleTray` gets an optional `tabs` slot in its header. This is the flagged extension point, and the
    tray's behaviour is unchanged.
  - `globals.css`: the import.

## Evidence (local, synthetic data)
- `tests/server/project-cast-panel.test.ts` 4/4: strip numbers, dividers and copy pages excluded, once per page,
  hidden pages, pool only, lanes and roles from active choices, sort and filters, "no slides" last.
- `tests/e2e/project-cast-panel.spec.ts` 4/4 (`EPS_E2E_PORT=3187`, mocked API). It covers:
  - counts and chips equal the strip number of the Father slide;
  - the jump from the last slide and from All pages, with the ring over the card, the ring fading and the current chip;
  - search by name and casting ID, the lane and role filters, sort by slides, and "Clear search and filters";
  - availability save, the Add to role dialog, and the view kept after reload;
  - axe: no serious or critical findings.
- Screenshots at 1440/768/360 were looked at (scratchpad only, not committed). At 1440 the panel sits beside the slide;
  at 768 and 360 it sits under it.
- `npm run test:unit` 983/984. The one failure is the theme-literal baseline for `presentation-start.css`,
  `responsive.css` and `slide-editor.css`, none of them touched here; `project-cast.css` adds 0 literals.
- `tsc`: only the existing `cast-profile-inline-video.spec.ts(114)` error.
- eslint is clean on every changed file. The 4 existing errors are in `lib/journey/export.ts`,
  `project-folder-team.spec.ts` and `cycle14-platform.test.ts`, which are not ours.
- Regression e2e (`add-to-role`, `availability-shortcuts`, every `slide-editor-*`, this spec): 89 passed, 21 failed.
  - `slide-editor-cast` (11) and `slide-editor-workspace-bar` (2) are byte-identical to base, last edited 2026-12-06.
    They still expect `/shortlist` to read "Cast Shortlist" and Selection cards to carry a position. Since package D's
    rename (27231051, 2026-12-07) the base renders "Cast Selection", so these fail on base too.
  - `slide-editor-download` (5), `-modes` (1) and `-requirements` (2) also failed. They were **not re-run on the
    untouched base**: the throwaway baseline worktree was refused. They should be checked on base before N merges.
- Pre-existing, not N: at 360px the page is 841px wide because of the breadcrumb (`crumb-current`), in both Place and
  Cast. This is package O / H territory.

## Open
- Commit, PR and screenshots attached to the PR: waiting for the owner.
- Run the 8 unverified e2e failures on base, and refresh the stale specs that predate D's lane rename (owned by D/E,
  not N).
- Staging check with a long real presentation (only the synthetic 6-page deck was tried in a browser; the unit test
  covers arbitrary page lists).
