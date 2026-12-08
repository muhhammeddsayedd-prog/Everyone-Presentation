# Package O2 — responsive leftovers (2026-12-08)

Branch `wp/o2-responsive-leftovers`, cut from 404818fa (production), worktree D:/Everyone/Presentation/EPS-wp/o-responsive-audit.
Not pushed, not deployed, no migration, no database touched.

## Commits
- c2000c7a — presentation start: theme tokens for ink text and the video letterbox; theme-literals baseline 33 → 31.
- 175649b0 — profile column on laptops, Arabic names in "Needs you now", overview folder height.
- 089a6247 — 44px touch targets and full sheets on phones (responsive.css), issue log regenerated.
- 956c346a — Pulse label targets use a transparent border (padding let a third clamped line show).

## What changed
- `styles/responsive.css`, under 600px (package H phone breakpoint, no new breakpoints):
  - Minimum 44 × 44 for menu items, vertical segmented filters, sheet close/minimize/add-to-role, dock list close,
    slide-editor bar tools, rail toggles, lane tabs, status chip, Slide/All pages, canvas nav, Place/Cast tabs,
    tray "Add to…", logo-card actions, profile back link.
  - Invisible 44px targets (padding + equal negative margin, or a transparent border) for info tips, welcome-guide
    dots (now 36px apart), Pulse labels, workspace titles, cast names, the Library eyebrow and the workspace breadcrumb.
  - Sheets: minimized-panels list and welcome guide fill the screen; `.modal` bottom sheets stand ≥ 62% tall with
    the footer at the bottom (alertdialogs stay short).
- Profile: `--profile-column: 960px` under 1440 → at 1024 the column starts at x=32 (was 72).
- Home "Needs you now": project names wrap to two lines (line-height 1.45 for Arabic marks) and carry `title`.
  The long Arabic name was cut to "…" with no way to read it at 390.
- Project overview, stacked hero (≤1100): folder capped at `min(420px, 30dvh)`. "Resume casting" bottom:
  768×1024 870 → 789; 1024×768 ~838 (below fold) → 723.
- Theme: `--color-on-ink` (#fff) and `--color-media-bg` (#000) declared once in the dark root block (same value in both
  themes). presentation-start.css 35 → 31 literal colours; same colours, no visual change.

## Issue log (npm run responsive:report)
- Before: 22 issues (0 blocker, 0 major, 22 minor).
- After: 5 issues (0 blocker, 0 major, 5 minor). Responsive suite: 290 passed, 60 skipped.
- Left, on purpose:
  - R-a67147, R-6e2fef, R-6de950, R-c970e3 (slide editor screens, w360/w390): only the on-slide edit hotspots
    (`.se-hit`: cover title 203×10, cover note, logo spots, client name). They are drawn at the slide's scale (≈0.15 on a
    phone) and sit a few px apart; growing them to 44px would overlap one another. A real fix is a phone editing mode
    (tap the slide → a full-size slide or a field list), which is feature work.
  - R-ba1a2c Workspace tour: the coach mark must leave the highlighted control visible, so it is not a full-screen sheet.

## Checks
- `node tools/theme-literals.mjs`: no regressions; `npx tsx --test tests/server/theme-literals.test.ts`: 2/2.
- `npm run -s test:unit`: 992/992.
- eslint `apps/web/components/home/HomeView.tsx`: clean (only TSX changed).
- e2e (EPS_E2E_PORT=3214) on specs for touched screens: see results below.
- Before/after screenshots, dark and light, 17 touched screens at w360/ar390/w768/w1024/ar1280:
  `.local/o2/probe/shots/{base,new}`, side-by-side pairs in `.local/o2/ba`. Base = 404818fa versions of the changed files.
  The suite's own baselines were regenerated (`--update-snapshots`); the previous set is in `.local/o2/before`
  (it predated the wave-3 merge, so desktop editor screens differ there because of package N, not this work).

## E2E
22 specs for the touched screens (home, profile, overview/start, side panels, workspace bar, cast library, frame,
global pages, theme, tour, add-to-role, project cast panel, library hub, presentation p3, settings, projects folders,
candidate profile, invite modal, share drawer): 95 passed, 7 failed, 10 skipped. All 7 failures are on the base list
(.local/e2e-full-base-fails.txt): presentation-first-p3 share; project-overview-start-ui ×3; slide-editor-workspace-bar ×2;
workspace-tour. No new failures. No e2e spec edited. Log: .local/o2/e2e.log.

## Next
Owner looks at `.local/o2/ba`; merge into the release branch with the next wave. The two remaining kinds of minor issue
need product decisions (phone slide editing mode; tour presentation on phones).
