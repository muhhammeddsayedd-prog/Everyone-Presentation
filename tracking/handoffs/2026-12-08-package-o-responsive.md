# Package O — responsive fixes, whole app (2026-12-08)

Branch `wp/o-responsive-audit` (worktree D:/Everyone/Presentation/EPS-wp/o-responsive-audit). Not pushed, not deployed, no migration.

## Result
- Package H checker, 290 screen × width captures: before 159 issues (49 blocker, 91 major, 19 minor); after 22 (0 blocker, 0 major, 22 minor). Log: docs/responsive/ISSUE_LOG.md.
- `npm run test:responsive`: 290 passed, 60 skipped.
- Full `npx playwright test`: 148 failed, 10 skipped, 272 passed on base AND with these changes; the failing lists are identical (no new failures). Known cause for the slide-editor ones: package D renamed lanes (Cast Shortlist).
- Before/after screenshots: .local/before-after/<width>/before and /after (screenshots are git-ignored by package H).

## Main fixes
- Slide editor no longer makes the page wider than the phone (root cause of off-screen side sheets, rail links, invite close, tour); rail actions become 44px round icons under 1100px; Add role reachable on tablet/phone; bar popovers are bottom sheets on phones; canvas nav beside counter; safe-area bottom padding.
- Top bar: breadcrumb scrolls to its end with edge fade; tablet nav pill sizing.
- Tour and bar popovers measure the real viewport (clientWidth) and stay on screen.
- Side panels: title padding, compact headers on short windows, profile hero name scales.
- Projects: toolbar wraps when both side panels are open; phone hides hint/jump-to; config panel grabber on phones.
- Cast library cards, settings, home Pulse labels, onboarding dialog gutters, Arabic alignment.
- Guest view: column layout under 768px, one 48px Prev/counter/Next bar, pinch-zoom allowed, logo kept on phones.
- Checker (tests/responsive/layout-audit.ts): a fixed tab bar or a panel footer over a control that can scroll into view is not counted as covered; mock adds session capabilities and candidate routes; screens follow the Cast Shortlist rename.

## Remaining
- 22 minor: touch targets under 44px on phones (sheet minimize/close 38px, info tips 22px, breadcrumb links), dock list not full-width sheet on phones.
- Not captured: presentation-start (redirects to the overview).
- Seen in review, not fixed: profile page starts at x=72 at 1024; Arabic "Needs you now" rows clip at the left; overview "Resume casting" just below the fold at 768.
