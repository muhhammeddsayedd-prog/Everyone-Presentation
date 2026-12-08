# Package P (half B) — stale e2e specs refreshed: intake, specs, stage, sharing — 2026-12-08

Branch `wp/p-e2e-refresh-b` cut from `404818fa` (what production runs). Worktree `D:/Everyone/Presentation/EPS-wp/n-project-cast-panel`.
**Committed locally, not pushed, nothing deployed, no database touched, no migration.**

Slice: `cycle7-a1-intake-ui`, `live-stage-ui`, `source-intake-ui`, `file-source-intake-ui`, `cycle7-review-fixes-ui`,
`logo-upload-recovery-ui`, `scene-breakdown-ui`, `review-audience-ui`, `summary-contracts-ui`, `processing-ui`, `specs-ui`.
Another agent owns the slide-editor / casting / presentation specs (`slide-editor-model.ts` was used read-only).

## Result

| | tests | passed | failed |
|---|---|---|---|
| Before (base `404818fa`, `.local/e2e-full-base.log` of o-responsive-audit) | 94 | 8 | 86 |
| After (this branch, `EPS_E2E_PORT=3212`, 1 worker) | 86 | 86 | 0 |

Final run of all eleven files together: **86 passed (6.7 min)**, no retries. 94 → 86 tests: 8 removed or merged with the
screens they covered (listed below); everything else was rewritten against the replacement.

Unit (`npm run -s test:unit`): 992 tests, 991 pass, 1 fail — `tests/server/theme-literals.test.ts` "no stylesheet adds literal
colours beyond the committed baseline" flags `styles/presentation-start.css` lines 33–35. This branch changes no stylesheet, so it
is pre-existing on `404818fa`. ESLint on every changed file: clean.

Why most tests were stale: the owner removed the workspace step bar on 2026-12-02 (`4f0894e1`, "one presentation
workspace — Shortlist · Selection · Final lanes, no step bar"). The former step addresses (`/project`, `/specs`, `/cast`,
`/organize`, `/presentations`, `/share`) now redirect to the user's last lane. Their content moved into the slide editor:
Brief & sources sheet (`182ec1c4`), People in this project sheet (`68e5b21c`, `5a30e78f`, upload tray `bc607428`),
Project & logos sheet, and the slides themselves. The role editor was redesigned in the roles check (`8453b5ad`), the
profile in `1531b6c0`, and the offered template is 1.4.6 (`3e95e6fa`).

New shared helper: `tests/e2e/workspace-sheets.ts` — `openBrief()`, `chapter()`, `openPeople()`, `uploadsRegion()`,
`libraryTab()`. Mocks that only answered their own workspace now fall back to the shared synthetic model
(`slide-editor-model.ts`, unchanged) for Studio reads they do not own, and still refuse unknown writes.

## Per spec

- **processing-ui** (3 failing → pass, `4ec19189`). The shell reads `GET /api/v1/me/onboarding` on every page since m40
  (`1c2f8acd`); the mock logged it as unexpected. The "polls durable state and stops" test now counts detail reads only:
  the job list beside the drawer refreshes every 10 s by design (`processingDelay(list=true)`, unchanged since `c2df325b`).
- **summary-contracts-ui** (4 → 3 + batch test, `4c9f4987`). The step bar, "Working output" and "Next up" were removed
  (`4f0894e1`); nothing reads the workspace summary now. Rewritten against the lane-tab people counts: counts from saved
  assignments; an unreadable draft shows no count (never 0) and recovers; no count while loading. **Removed** "a failed
  summary refresh drops counts from an older workspace revision" (the summary's revision-keyed counts left with `4f0894e1`).
- **review-audience-ui** (5 → 5, `1f2b628a`). Series are created per lane from the slide bar without an audience
  (Share → Review link → Start sharing). Missing default → recovery text, never the code. "Share review context creates a
  separate series" is replaced by "an internal-audience lane offers no guest link": the review-context picker only renders in
  `ShareWorkspace` workspace mode, which has had no caller since `4f0894e1`. Settings tests follow 1.4.6.
- **logo-upload-recovery-ui** (8 → 8, `d02a9ac5`). Logo cards in Project & logos: Resume / Apply it / Choose another.
  All recovery checks kept (one reserve, one PUT, no cancel, identical retries, no overwrite of a concurrent branding).
- **specs-ui** (3 → 3, `c2682b49`). Brief & sources sheet; role name edited in place, Remove role in the actions menu
  (`8453b5ad`). The stale-edit navigation guard is checked through the breadcrumb with the sheet minimized.
- **source-intake-ui** (10 → 10, `9c7851af`) and **file-source-intake-ui** (9 → 9, `6433eaed`). Source brief chapter.
  Idempotency (same key/body, no second job), no provider diagnostics, stale versions, dirty-form locks all kept. The file
  mock answers the slides' portrait-framing POST so "no request sent" still means no upload/Spec request.
- **scene-breakdown-ui** (6 → 2, `37475bd0`). The "Standard view | Scene breakdown" casting view was unmounted when Casting
  moved onto the slides (`68e5b21c`, "/organize redirects to /cast"; `CastingViews`/`SceneBreakdown` have no caller).
  Rewritten: confirmed scenes print dividers on the slides; a proposal prints nothing until explicitly confirmed (scene, then
  link); Scenes chapter axe + phone. **Removed** (no UI left): view toggle persistence, Main chosen from a scene, scene
  renumber/reorder/remove, linking a role to a scene. Their data rules stay in `tests/db/cycle7/a2-*.sql`.
- **cycle7-a1-intake-ui** (15 → 15, `f65caf99`). People sheet; uploads behind the Uploads button; Library tab; `+`/`−`
  cards. Dropped one assertion: the Arabic-name line on project Library cards (cards are name and age only, owner decision
  `e22d569b`). "Tab change from an unsaved manual entry asks first" became "leaving with an unsaved manual entry asks first"
  (Add manually is its own sheet since `5a30e78f`).
- **cycle7-review-fixes-ui** (8 → 8, `fb0d361d`). Profile breadcrumb (`.cp-crumbs`, `1531b6c0`); People sheet. Re-add after a
  lost add response is finished by Retry (same key) since the project list lost "Reload saved candidates"; removal by `−`,
  re-add with a new key; MEMBERSHIP_REMOVED path unchanged.
- **live-stage-ui** (15 → 12, `adf607e7`). LiveStage (P2) has no caller; rewritten on the slide editor (see the commit for
  the list). The three "Preview as" template tests became one ("earlier series/defaults never change the drawn template").
  **Removed** "the config panel can be resized" (no Casting panel since `68e5b21c`/`4f0894e1`).

## App bugs found and fixed (all small)

1. `df246d20` — slide-editor commands reported **every 409** as "this changed elsewhere". A missing default audience
   (`AUDIENCE_DEFAULT_REQUIRED`) or `ROLE_REQUIREMENTS_NOT_MET` showed a false conflict. Only `STALE_*`/`*_CONFLICT` keep that
   wording now; other 409s show the server's message.
2. `2921e438` — **Brief & sources lost the unsaved-changes guard** (`onDirtyChange={() => undefined}` since the sheet
   replaced the Specs page). Leaving the workspace with a stale role edit or an unconfirmed source request dropped it
   silently. The sheet's dirty state is registered with the unsaved-changes registry again.
3. `3bdcce2b` — **lost update on the Slide note**: the command read the slot fresh before saving and compared against the
   refreshed draft, so a note changed by a colleague/Claude while the form was open was overwritten silently. The form keeps
   the note it opened with; a different saved note is refused as `STALE_RESOURCE_VERSION`.
4. `408827a2` — Home/End on the stage (the earlier DeckStage had them).

## Found, not fixed (needs a decision or is bigger)

- **Same fresh-read lost-update pattern in other on-slide commands** (cover note, captions/slide wording, facts edits,
  assignment changes in `PresentationMode.tsx`, `ProjectMode.tsx`, `casting-ops.ts`): each re-reads the record just before
  writing and sends its newest `row_version`, so a concurrent change is overwritten instead of meeting the stale check.
  Only the slide note was fixed (covered by a test). Worth one pass over `commands`/`*-ops` with "expected value" checks.
- **Closing any side sheet (X, Escape, Cancel) never asks "Save your changes?"** — e.g. Add manually with a typed name,
  Brief & sources with an unsaved role edit. Navigation away is guarded (and now the brief sheet too), closing is not.
- **ProjectDetails in the cover popover / Project & logos sheet** also passes `onDirtyChange={() => undefined}` (same gap as
  item 2, not covered by my slice).
- **"Open scene breakdown"** link in the Scenes chapter (`SpecsScenes.tsx`) points to `/organize`, which only redirects to
  the lane: a dead end since the breakdown view was unmounted (`68e5b21c`).
- `/processing` "Open requirements" still links to `/specs` (redirects to the last lane; the brief is then one click away).
- The lane counts hide below a 906px slide bar (container query) together with their screen-reader text.
- Settings help text still says "name, age and height under their portrait" while slides print the name only (m61).
- `npm run typecheck` fails in `tests/e2e/cast-profile-inline-video.spec.ts:114` (not in this slice, pre-existing).

## How to run

`EPS_E2E_PORT=3212 npx playwright test <files> --reporter=line`. For quick loops a local config in `.local/pw-reuse.config.ts`
reuses a dev server started with `EPS_E2E_PORT=3212 node tools/dev-test-server.mjs` (not committed).

## Commits

```
4ec19189 test(e2e): processing-ui answers the shell's onboarding read; count detail reads only after completion
4c9f4987 test(e2e): summary-contracts-ui checks the lane counts that replaced the step bar and Next up
df246d20 fix(web): slide-editor commands call only version conflicts "changed elsewhere"
1f2b628a test(e2e): review-audience-ui creates lane series from the slide bar; Settings offers 1.4.6
d02a9ac5 test(e2e): logo-upload-recovery-ui runs on the logo cards in the Project & logos sheet
2921e438 fix(web): unsaved work in Brief & sources asks "Save your changes?" before leaving the workspace
c2682b49 test(e2e): specs-ui drives the Brief & sources sheet; brief-sheet helper
9c7851af test(e2e): source-intake-ui drives the Source brief chapter of the Brief & sources sheet
6433eaed test(e2e): file-source-intake-ui uploads the brief document in the Brief & sources sheet
37475bd0 test(e2e): scene-breakdown-ui checks scenes where they live now; remove tests of the removed breakdown view
f65caf99 test(e2e): cycle7-a1-intake-ui runs in the People in this project sheet
fb0d361d test(e2e): cycle7-review-fixes-ui follows the profile breadcrumb and the People sheet
3bdcce2b fix(web): a slide note changed elsewhere is not overwritten by a note opened before it
408827a2 fix(web): Home and End jump to the first and last slide on the stage
adf607e7 test(e2e): live-stage-ui keeps the P2 live-draft guarantees on the slide editor
```
