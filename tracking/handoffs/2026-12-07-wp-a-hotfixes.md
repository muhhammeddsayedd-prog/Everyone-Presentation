# Package A — Hotfixes (2026-12-07)

Branch `wp/a-hotfixes` from `cycle14/breadfast-fixes` 9e689d82. Worktree `D:/Everyone/Presentation/EPS-wp/a-hotfixes`.
Brief: package A in the "Studio Feedback Analysis & Fix Plan" doc (Work packages tab). Web only; no migration, no API change.

## 1. Tutorial cards off screen
- Cause: `Tour.tsx` assumed a 340×220 card and only tried below/above the landmark. Tall landmarks (`.se-rail`,
  `.se-side`, `.se-canvas`, `.cast-results`) put the card above the window top (e.g. strip at top 120, 660 tall in an
  800px window → card top −120px).
- Fix: `components/onboarding/tour-placement.ts` (pure): measured card size, tries below → above → right → left,
  else the roomiest side clamped inside the window, 16px margin; missing landmark → centred; under 640px a full-width
  sheet docked away from the landmark. Off-screen landmarks are scrolled into view first. CSS caps the card at
  `100dvh − 32px` with inner scroll.
- Test: `tests/server/tour-placement.test.ts` — 360/768/1280/1920 wide × 700/900/1200 tall × 625 landmark boxes ×
  3 card heights (>5000 cases) all whole inside the window; plus side choice and phone sheet cases. 4/4 pass.

## 2. Workspace scrolls into empty space
- Cause: in the stacked layout (≤1100px) `.slide-editor` had `min-height: calc(100dvh − top)` and the canvas / All
  pages list were flex-grown to fill it, so short content was padded with black space under the last slide.
- Fix (`slide-editor.css`, ≤1100px only): editor `min-height: 0`; canvas `flex: none`, `container-type: inline-size`,
  slide `width: 100%`; `.se-pages-wrap` grows with its content. Desktop (fixed-height editor with inner scrollers) unchanged.
- Harness (real `globals.css`, page skeleton, Playwright): blank under the last slide 164→26px (768×1024 slide view),
  155→20px (All pages); desktop 1280–1920 had and has 0px page overflow.

## 3. Logo × in its popup does nothing
- Cause: the popup's close × (`.se-popover-close`, absolute, no z-index) was painted over by the logo card's header
  (`.logo-card-head { position: relative }`, later in the DOM). Only 29% of the × was clickable; its centre hit the header.
- Fix: × gets `z-index: 3` and a 32px (44px touch) minimum target → 84% clickable (the rest is the rounded corners).
  Remove (trash) is now optimistic: the logo leaves the card and the slide at once, and comes back with an error toast
  plus the card notice if the save fails. The server already clears it (`eps_update_workspace` accepts null); new
  downloads and the live client link follow the workspace; saved versions keep their logo by design.

## Not verified here
- No local install: D: was at 0–4 GB free and C: ~4 GB; a hardlink copy of `node_modules` ran D: out of space and was
  removed. Type-check ran through a scratch tsconfig resolving packages from EPS-c13-mcp: no errors in changed files
  (25 setup-only errors elsewhere: package subpath exports, `ajv/dist/2020`). ESLint, the full unit suite, e2e and the
  real app at 360/768/1440 with screenshots are still to do before the PR.
- Next: `npm ci` in this worktree once there is room, then `npm run typecheck`, `npm run lint`, `npm run test:unit`,
  and check the three fixes in the browser with before/after screenshots.
