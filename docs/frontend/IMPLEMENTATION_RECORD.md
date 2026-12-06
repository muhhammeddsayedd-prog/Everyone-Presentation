# Frontend implementation record

This record covers the frontend redesign (presentation and interactions) only. Codex owns the canonical milestone progress, `tracking/*` and the handoff files.

| Item | Value |
|---|---|
| Branch | `frontend/redesign` |
| Worktree | `D:\Everyone\Presentation\Everyone-Presentation-Studio-Frontend` |
| Baseline | `main` @ `93981ca`; `main` @ `009536e` merged in as `91b8e9d` (canonical English transcript types) |
| Design references | `redesign-output/` (copied untracked from the main checkout), `Design Elements/assets/brand/tokens.css`, `docs/experience/SITEMAP_AND_PAGES.md`, `docs/experience/PRESENTATION_TEMPLATE.md`, `docs/integrations/ENGLISH_TRANSCRIPT.md` |
| Route / interaction map | [ROUTE_INTERACTION_MATRIX.md](ROUTE_INTERACTION_MATRIX.md) |

## Presentation-first redesign (from 2026-11-05)

A second redesign brings the app to the approved concept in `Screenshots 2 Improved Design/` (204 screens, same names as `Screenshots 2/`). It runs on branch `frontend/presentation-first` in worktree `D:\Everyone\Presentation\Everyone-Presentation-Studio-PresentationFirst`, from `main` @ `def3c848`. The approved plan has six phases (P0–P5), each merged to `main` only after its gate passes.

Owner decisions (2026-11-05):
- The live slide preview is computed in the browser, using the existing `projectReviewSlides` and `composeCastingDeck`. The server review stays the authority for checks and for generating versions.
- Rollout is phased.
- The uncommitted collapsible sidebar on `frontend/responsive` is superseded and will not be merged.
- The UI font is General Sans. It is self-hosted under the ITF Free Font License, which permits self-hosting. This replaces decision 2 below.

| Phase | Scope | Status |
|---|---|---|
| P0 + shell | General Sans. Frame tokens. `components/shell/Frame.tsx`: `AppFrame`, `TopBar`, `IconRail`, `RailLink`, `FramePortal`. `components/shell/PageFrame.tsx`: `PageFrame` with `ConfigPanel` and `RightPanel`. `components/shell/preferences.ts`: panel state stored as `eps.panel.v1` (try/catch), plus `useMediaQuery` and `useHydrated`. `app/styles/frame.css`. The icon rail replaces the sidebar and menu sheet. The workspace title, output toggle and Review & generate move into the top bar. The six steps become the rail's second group with unchanged link names. Under 768 px the rail is a bottom tab bar. Recent workspaces are in a rail menu that opens beside it. The panel collapses with Ctrl/Cmd+\ at ≥1280, is an overlay at 768–1279 and a bottom sheet under 768. Ported from `frontend/responsive`: fixed-position `ActionMenu`, the share-drawer aria-busy wait, and the media-query hooks. | Verified (mock) |
| P1 global pages | Pages: Projects, Project overview, Cast Library (page mode), Candidate profile, Presentations index, Processing, Settings, and Page not found. Each uses `PageFrame`.
- **Panels:** filters and sections; the overview's shared details; the profile's supplied facts.
- **Cover grids:** `shell/Cover.tsx` draws an editorial cover from record fields only. It is not a rendered slide.
- **Portraits:** real candidate frames from `CandidatePortrait`, read lazily on view. The initial shows when there is no frame.
- **Other:** quick actions; a closable project details panel; filter counts given as accessible descriptions; module cards on the overview; processing quick filters next to the `Status` select; a Settings section nav; a 404 state.
- **Unchanged:** contracts, routes, mutations, permissions and visible texts that specs depend on. | Verified (mock) |
| P2 workspace editor + live stage | Project, Specs, Candidates and Casting become config panels beside a live slide stage (`components/workspace/`).
- **Draft data:** `WorkspaceDraftProvider` reads the saved records (roles, slots, pool, assignments, profiles, selected introductions, series, settings) and holds unsaved panel edits as an overlay.
- **Projection:** `draft-review.ts` (`buildDraftReview`) projects them exactly as the server review does.
- **Rendering:** `StageSlide` draws pages with the worker's own registered renderer (1.0/1.1 `renderRegisteredReviewDocument`, 1.2.0 `renderPageMarkup`) in a shadow root.
- **Stage:** `LiveStage` adds status, the previewed series and template, Slide or All pages, a pager, keyboard navigation and a lazy `SlideStrip`.
- **Selection sync:** panels declare `data-draft-focus` and `data-draft-field`, so the stage and the panel select each other and the edited field is highlighted.
- **Unchanged:** saves, permissions, conflicts and generation; the server stays the authority. | Verified (mock); connected read-only parity |
| P3 review, versions, sharing | Review, Versions and Share & feedback become panel + stage (+ right panel) screens; the saved-version viewer and its original-introduction page move into the same frame.
- **Shared stage:** `workspace/DeckStage.tsx` (status chip, Slide / All pages, pager, keyboard, thumbnail strip, toned field highlight) now draws every draft deck; `LiveStage` uses it. `workspace/useStageDeck.ts` puts a server review on it.
- **Review** (`review/ReviewWorkspace.tsx`): series and creation in the panel; server checks grouped as Information, Images and video, Profiles not reviewed, Pending slots and Layout fit, each with the server's severity; a check shows its slide with the named field marked (overflow red, notes amber), and Fix opens the inspector (Facts, Video & transcript, Wording). The stage is the server-checked draft, labelled with its revision; an unsaved wording/availability edit or an unapplied AI suggestion is previewed on it and labelled as such. A draft moved after the check is reported, not silently re-checked.
- **Versions** (`WorkspacePresentationView.tsx`): series, working-draft card (changes since the last ready version, blocking checks, Generate), saved history and paging in the panel. The stage shows either the server-checked working draft (what Generate captures) or the selected saved version's own snapshot (`presentation/saved-version.tsx`), never a mix. Generation keeps the expected row version, draft revision and fingerprint, the same idempotency key on confirm, and the 409 stale refusal.
- **Share & feedback** (`share/ShareWorkspace.tsx`): one component for `/presentations/series/{id}/sharing` and a new workspace step `share`. Links (create, edit, rotate, revoke, copy-once URL) stay the existing `ReviewLinksPanel`; the stage shows the version guests see; the right panel is the feedback for the slide on the stage, and choosing a candidate there moves the stage. Unsent comments are protected on slide or version change.
- **Viewer** (`PresentationVersionView.tsx`): slide list with comment counts in the panel, the saved stage (App view carousel / PDF preview), feedback beside it, PDF/PowerPoint/Share actions; queued, failed and missing states.
- **Media:** `/presentations/versions/{id}/media/{asset}` and the guest `/m` page get a player stage with the captured transcript beside it; access is still requested only on Play.
- **Top bar:** Share on every step; Generate version on Review (it opens Versions, where generation lives). | Verified (mock); connected read-only viewer check |
| P4 guest, mobile, OAuth + template 1.3.0 only (2026-11-12) | Owner request: the full app in the new design on a hosted staging URL, with Everyone Film Editorial 1.3.0 (design kit) as the only template.
- **Template 1.3.0 generates:** worker editorial support is version-aware (1.2.0/1.3.0); fit regions on slot pages name their own captured slide (`data-fit-source`); PDF/stage proof takes the provided-fact count from the composer; PowerPoint routes 1.3.0; migration m13 (staged, not applied) with SQL mirror; see [TEMPLATE_1_3_HANDOFF.md](TEMPLATE_1_3_HANDOFF.md).
- **Only 1.3.0 offered:** Settings, Review, Versions and the live stage offer only 1.3.0; earlier-template series stay readable in Presentations; creating a series is blocked with an explanation while the Studio default is an earlier template. Saved-version viewer and guest view draw 1.3.0 snapshots (`presentation/editorial.ts`: `editorialTemplateOf`, `pagesForSlide`).
- **Guest review:** black stage like the Studio; top bar (project · output, version, Check for updates, PDF), slide list | stage | feedback panel; phones show the slide, a slide strip, then feedback. The light guest theme is retired.
- **Mobile workspace:** below 768 px the live slide is first and the step's panel is a bottom sheet above the step tab bar.
- **OAuth consent:** CSS-only restyle to one centred card; text, fields and posted values unchanged. | Verified (mock); connected generation blocked on the database release |
| P5 | Hardening | Not started |

P3 checks (2026-11-05, branch `frontend/presentation-first-p3`):
- Gate: `npm run lint`, `npm run typecheck`, `npm test` and `npm run check:production-guard` pass. `npx playwright test`: 172 passed, 0 failed (163 earlier + 2 P2 follow-up + 7 P3). Unit suites 1,057 passed (477 domain/server incl. the 2 new parity tests; the worker suite skips one by design).
- New `tests/e2e/presentation-first-p3.spec.ts` (7 tests, axe on every P3 screen):
  - a check brings its slide with the named field marked; Fix opens the inspector on the right tab and field; typed wording is previewed and labelled unsaved, and discarding restores the checked draft;
  - a draft moved after the check is reported (revision n → m) and "Check again" re-reads the review;
  - a measured overflow opens its page with the field marked as overflowing and its wording ready to shorten;
  - Versions shows either the server-checked draft or the selected snapshot, never content from the other; an unregistered template is reported, not approximated; a stale draft is refused by the server and Generate stays disabled; the request body carries the expected row version, draft revision and fingerprint;
  - Share: links in the panel, internal series without link controls, feedback follows the slide and choosing a candidate in feedback moves the stage; an unsent comment is protected;
  - viewer slide list, keyboard paging (arrows, End) and comment counts; queued version without PDF; missing version;
  - the original-introduction page at 1440, 1024 and 390 px without sideways scrolling.
- P2 follow-up in `tests/e2e/live-stage-ui.spec.ts` (+2): a remote change to the record being edited never replaces the unsaved text (field and slide), and saving it meets the server's stale-version check; a remote change to another record shows on its slide while the edit elsewhere is kept.
- New `tests/domain/saved-version-parity.test.ts` (2 tests): the viewer's `reviewFromPresentationVersion` equals the worker's `reviewFromRenderSnapshot`; 1.1.0 registered markup and every 1.2.0 composed page are identical to what the worker prints (with the worker's `editorialSnapshotOptions`, for logo on the cover and on every slide).
- Investigated mismatch: the worker composes 1.2.0 PDFs with the logo's retained pixel size; the viewer did not. The markup was already identical in the fixtures, but the viewer now passes the decoded logo size so the composed deck is identical too. Fit measurement composes without it, so the draft stages already match the server's measurement.
- Specs adjusted to the new structure (behaviour unchanged): `review-ui` (stage thumbnail + "Review Father 1", tabs, the inspector region), `presentation-ui` ("Versions" heading, history list instead of a select, the server-check line instead of a cover heading), `presentation-recovery` (the viewer may also read feedback for the same version, still never the live library), `guest-sharing-recovery` (panel heading "Share & feedback").
- Fixed while checking: slide buttons named by `aria-label` showed text that was not in their names (axe); the person and comment count are now a description beside the button. Inspector tabs no longer carry `aria-pressed`. The wide-panel grid outranked the narrow reset for non-workspace frames (media page side by side at 390 px). P2 used an unstyled `notice-warn` class; it is `notice-warning` now.
- Connected, read-only: the latest ready version of the release-verification series (1.1.0, version 2) passes the viewer's path — frozen-content check, registered template identity, 2 rendered pages for 2 saved slides, all 3 retained frames and the version label. No 1.2.0 version is ready anywhere in the pilot (the Editorial fit issue stays isolated). Nothing was written; the read was deleted from the scratch area. No staging exists, so generation, link creation/rotation/revocation and comments were verified with mocks only.
- Vercel: the production project `everyone-presentation-pilot` has no Git repository linked (`link: null`) and Git deployments disabled; every deployment is a CLI upload. Merging P2 to `main` (0e74a811) created no deployment.

Owner feedback after P3 (2026-11-05):
- The live stage showed Everyone Casting 1.1.0 for a workspace without a series, because the Studio default template is still 1.1.0. The design kit (`everyone_template_design_kit/`) is the registered Everyone Film Editorial 1.2.0 template. Without a 1.2.0 series (and while 1.1.0 is the default) the stage now offers "Everyone Film Editorial 1.2.0 · preview only" and says which template the workspace still generates with. The default and generation are unchanged: moving the default to 1.2.0 is a production setting and waits for the staged 1.2.0 fit-font database fix (f7693ed8).
- Owner decision: show only provided information, two or three people per slide (one page per slot, Main/Option/Backup side by side, provided facts under each portrait, no separate detail page, Pending pages list only provided requirements). Built as template 1.3.0 in `packages/templates/versions/1.3.0/` (1.2.0 unchanged, registry check passes; 1.3.0 registry `cce5ad15…`), rendered by the registered renderer and previewable on the live stage ("Everyone Film Editorial 1.3.0 (2–3 people per slide) · preview only"). A slot whose provided facts cannot fit under the portraits falls back to one person per page, so nothing provided is dropped. Generating with 1.3.0 needs the backend, database and contract changes in [TEMPLATE_1_3_HANDOFF.md](TEMPLATE_1_3_HANDOFF.md). Tests: `tests/domain/template-slot-pages.test.ts` (5), `live-stage-ui` 1.3.0 preview.
- The config panel is resizable: drag its right edge, or use the handle's keys (←/→ 16 px, Shift 64 px, Home/End, Enter or double-click resets). Widths are remembered per panel kind in `eps.panel.width.v1` (guarded storage) and clamped so the page keeps 480 px. Only the grid's panel column changes; the stage, slide scaling, strip, right panel and drawers follow. The embedded Cast Library stacks its filters above the results when the panel is under 720 px (container query). Test: `live-stage-ui` "the config panel can be resized…".

Differences from the P3 mockups (deliberate or deferred):
- Review's stage shows the server-checked draft, not the browser-recomputed live draft, because Review is where the server's result is read; unsaved inspector edits are previewed on it and labelled. The live draft stays on Project, Specs, Candidates and Casting.
- Review's footer opens Versions ("Open Presentation") instead of generating from Review: generation keeps one place with its fingerprint, idempotency and confirmation flow.
- The inspector does not show per-field source citations ("video 0:04", "agent sheet"): the API has no per-field provenance. Reviewed is a one-way confirmation button, not a toggle, as in the API.
- Transcripts are the captured English text, not timestamped lines with an Original toggle: the contract provides no segments, and original-language text is never a display fallback. "Click a line to jump" is therefore not offered.
- Saved versions keep "App view" (one frame at a time) and "PDF preview" (all frames) — the product rule; drafts use "Slide" / "All pages". No zoom control.
- History cards, the viewer's slide list and the saved strip have no image thumbnails: they would read every version's images up front. They show number, role / slot, person and comment counts.
- "Preview as guest" is not offered: guest URLs are shown once and not stored, and there is no tokenless guest preview. "New URL" is "Rotate URL"; the link form stays visible instead of opening from a button.
- Feedback counts are shown for the selected version (and per slide), not for every version in the list, which would need one request per version. Comments are per slide, not pinned to positions on the slide.
- Collaborator avatars and notifications are not shown (no presence API).
- "Back to slide" on the media page opens the saved version, which has no per-slide address.
- Below 1024 px the panel, stage and right panel stack; the bottom-sheet pattern is P4.

P2 checks (2026-11-05):
- Gate: `npm run lint`, `npm run typecheck`, `npm test` and `npm run check:production-guard` all pass. `npx playwright test`: 163 passed, 0 failed (156 earlier specs + 7 new). The unit suites pass in full (1,055 tests; the worker suite skips one by design).
- New `tests/domain/workspace-draft-preview.test.ts` (6 tests):
  - server order and field rules (trimmed facts, saved wording, casting-ID fallback, Pending slots);
  - Selection versus Shortlist;
  - each overlay key, and that clearing it restores the saved slide;
  - foreign frames are dropped and reported;
  - inconsistent records, unreadable profiles and unknown templates pause the preview;
  - 1.2.0 page kinds and focus lookup;
  - 1.0/1.1 pages match the registered document.
- New `tests/e2e/live-stage-ui.spec.ts` (7 tests):
  - typed notes reach the slide before saving, are written once, and stay after the refresh and a reload;
  - discard restores the saved slide;
  - an edit made elsewhere (draft revision moved) appears on focus;
  - a failed read offers Try again and recovers;
  - an unreadable profile pauses instead of inventing facts;
  - stage ↔ panel selection and keyboard navigation;
  - 1.2.0 ↔ 1.1.0 switching, and All pages;
  - axe (WCAG 2.1 AA), and no sideways scroll at 390 px.
- Specs adjusted where the preview legitimately adds reads:
  - `specs-ui` now expects exactly one preview slot read per role. The editor still pages no slots before a role is opened.
  - `casting-retirement-ui` arms its one-time preview failure after the stage has loaded, so the removal review's own read is the one that fails.
- Fixed while checking:
  - Role queries reach into open shadow roots, so the slide's own headings duplicated the panel's. The canvas is now `aria-hidden`, and the stage is a single named image ("Slide n of N: …").
  - Absolute screen-reader text in the thumbnails escaped the strip's clipping and widened the page to 856 px at 390 px. Thumbnails are now positioned.
  - Thumbnail names now contain their visible text (axe `label-content-name-mismatch`).
  - `.specs-source` was sticky inside the scrolling panel and overlapped the roles.
  - A drawer opened from the panel was painted under the sticky stage.
  - `ActionMenu` closed on any scroll anywhere. The live strip and a focus-scrolled panel closed menus a frame after they opened, failing `casting-board-ui` 2–3 times in 10. Menus now follow their button when a container holding it scrolls, close only when the button leaves the screen, and ignore unrelated scrolls; afterwards 10/10. The strip now scrolls only itself, never the page.
- Connected parity, read-only, against the live pilot with the designated "Release verification · Casting" test workspace:
  - The same records the browser reads (roles, slots, pool, assignments, profile, introductions) were run through `buildDraftReview`.
  - The result equals `GET /workspaces/{id}/review` for its 1.1.0 and 1.2.0 Selection series: slides, cover and template identity.
  - The registered renderer produced byte-identical markup for both templates.
  - Nothing was written. Private record data was not stored in the repository.
- Scale (node, synthetic): about 600–680 slides cost 13–40 ms to rebuild per keystroke, and 8 visible 1.2.0 pages under 1 ms to render. The stage defers edits (`useDeferredValue`), so typing is not blocked. The thumbnail strip renders pages only when they near view. A live pilot workspace has 657 Pending slides.

Differences from the P2 mockups (deliberate or deferred):
- The stage toggles are "Slide" and "All pages", not "App view" and "PDF preview". The stage always shows the printed page, and the saved-version viewer keeps its app carousel. There is no zoom control yet.
- The top bar keeps "Review & generate". Share and Generate version move into the bar with P3.
- Specs uses jump links instead of tabs, in page order (Brief, General, Roles) and marking the section in view. Every section stays mounted, so unsaved edits survive. Candidates keeps its existing tabs.
- A drawer opened from the panel (for example assignment notes) covers the panel only, so its slide stays in view. Below 1024 px drawers keep their full-width behaviour.
- Below 1024 px the panel is the page and the stage follows it. The mockup's bottom-sheet pattern for workspace steps is planned for P4.
- Review and Presentation keep their own layouts until P3.

P1 checks (local, `local_fixture` and mocked API, 2026-11-05):
- `npm run lint`, `npm run typecheck`, `npm test` and `npm run check:production-guard`: all pass.
- `npx playwright test`: 156 passed, 0 failed.
- New `tests/e2e/global-pages-ui.spec.ts` (5 tests):
  - the filter panel and its loaded counts (descriptions);
  - the cover grid and the closable details panel;
  - collapse by button and by Ctrl+\, remembered across a reload;
  - the 1024 px overlay with focus trap, Escape returning focus to the toggle, and the 390 px bottom sheet;
  - Cast Library portraits from real frames, with initials otherwise;
  - the Presentations output filter and the Settings section links;
  - axe (WCAG 2.1 AA) on each page.
- Fixed while checking:
  - Panel titles must not repeat a page h1, so they are named "Filters" or "Sections".
  - Hidden absolute-positioned text added a space to button names, so counts became descriptions.
  - Cover buttons had an `aria-label` that did not contain their visible text; they are now named by hidden text.
  - Planned module cards were faded with opacity, which failed contrast.
  - `.candidate-portrait` collided with the workspace thumbnail class; the new class is `.library-portrait`.
  - Fact chips duplicated text, which broke an exact-text spec; they were removed.
- Visual check: 83 screens re-captured from the real app with the screenshot harness (synthetic API, 1440 px and 390 px) and compared with `Screenshots 2 Improved Design/`.

Differences from the P1 mockups (deliberate or deferred):
- Project and series covers are editorial covers built from record fields, not rendered presentation pages, and they do not load client logos.
- The candidate profile shows a hero, facts and media instead of the mockup's slide preview. The slide preview needs the P2 draft-deck renderer.
- The sign-in screens keep their existing layout inside the new frame.
- Below 1280 px the right details panel stacks under the page instead of opening as a drawer.
- Processing keeps the `Status` select, which specs depend on, and adds quick-filter links beside it.
- The Cast Library embedded in the workspace Candidates step keeps its previous layout until P2.

P0 checks (local, `local_fixture` and mocked API, 2026-11-05):
- `npm run lint`, `npm run typecheck`, `npm test` and `npm run check:production-guard`: all pass.
  - In one earlier interrupted run, 8 worker child-process tests failed under machine load. `npm run test:worker` then passed 270/270 on this branch and on `main`, and the rerun of the gate passed.
- `npx playwright test`: 150 of 151 passed. The failure was `processing-ui` "controlled active detail polls…", a test race.
  - Cause: the list and the detail refresh on the same tick, and a list read still in flight landed after the read count was taken. It failed 1 in 6 on this branch and 0 in 6 on `main`.
  - Fix: the spec now waits for the read count to settle before fast-forwarding 30 s. It then passed 12/12.
- New `tests/e2e/frame-ui.spec.ts` (3 tests): rail names, current page, tooltip on focus and axe; the recent-workspaces menu (keyboard use, opens beside the rail); the bottom bar at 390 px with no overflow at 390 or 320 px. All pass.
- Visual comparison with `Screenshots 2 Improved Design/` at 1440, 1024 and 390 px: the frame matches. Page bodies keep their previous layout until P1 (global pages) and P2 (workspace editor and live stage).

### Polish pass (2026-11-12, branch `frontend/presentation-first-p5-polish`)

Owner feedback after testing staging: spacing, buttons and opened lists did not match the design style; filters must start closed and open from a filter icon, with React Bits-style motion.

- **Filters start closed.** `PanelSpec.filters` marks a filter panel (Projects, Cast Library, Presentations, Processing). It opens from a filter icon button the page places in its toolbar (`<PanelToggle />`). The button shows the number of applied filters and `aria-expanded`. A filter panel does not use the shared "panel collapsed" preference, so it starts closed on every visit. Other panels (workspace editor, Settings sections, profile facts, sharing) still remember the viewer's choice.
- **Projects search** moved out of the filter panel into a toolbar above the cards, beside the filter button.
- **The Cast Library inside the workspace** (Candidates → Cast Library) opens its facets in place from the same filter button.
- **Panel toggles:** the full-width "Show … panel" text button that sat against the rail is now an icon button. In the workspace, viewer and sharing screens it sits in the stage bar; elsewhere it gets the page gutter.
- **Dropdown lists:** native `<select>` uses `appearance: base-select` where the browser supports it (Chromium 135+). The open list is drawn in the app's surface: rounded, elevated, with a hover row, an accent checkmark and an opening transition. Other browsers get the same closed control with a drawn chevron and the native list.
- **Disclosures** (`<details>`): one chevron that turns, and content that fades in.
- **Menus** (`…`): an entrance animation with staggered items.
- **Icon buttons with tooltips** (`data-tip`; the accessible name stays on `aria-label`, so names are unchanged):
  - audience preset Edit/Archive;
  - supporting-file Download/Archive;
  - frame order Earlier/Later;
  - comment Reply/Edit/Resolve;
  - step-footer "Back to …".
  - Tooltips render only while hovered or focused, so they never widen the page.
- **Fixes:**
  - slide-strip titles overlapped the next thumbnail (they now truncate);
  - the Studio defaults explainer sat outside its card;
  - the feedback "Comments" tile wrapped badly;
  - the frame picker's checkbox had no gap from its label;
  - step footers wrapped onto two rows at 1024 px;
  - Settings model labels were lower case.
- **Motion** (ported from React Bits to CSS, no dependency): AnimatedContent for the panel, picker and menu entrances, and AnimatedList for the staggered sections and menu items. Transform and opacity only; reduced motion zeroes them (base.css). Styles are in `app/styles/polish.css`.
- **Not issues:** the cut-off "1.25s" chip on candidate portraits and frames is printed inside the synthetic placeholder image. The overlapping "N" circle in local screenshots is the Next.js dev badge.
- **Tests updated:**
  - `global-pages-ui`: filters start closed, open from the button or Ctrl+Backslash, show the applied count, and start closed after a reload; the Settings panel still remembers its collapse.
  - `cast-library-ui`, `processing-ui`: open the filters first.
  - The phone sheet check waits for the slide-up to finish.

## Status vocabulary

These four values are used here and in the matrix.

| Status | Meaning |
|---|---|
| **Verified (mock)** | Implemented and verified by specs against mocked central responses or the `local_fixture` server. No connected backend has been checked. |
| **Awaiting connected** | Implemented and verified with mocks. It still needs a run against the connected pilot backend with synthetic data. |
| **Restyled** | Uses the shared design system, but some interaction work in the contract remains. The work is named in the row. |
| **Blocked** | Needs a missing backend contract. See Backend dependencies. |

No journey in this record has been verified against the connected pilot backend from this worktree. Everything marked verified is mock or fixture evidence (see Checks).

## Decisions and assumptions applied

1. **Open design decisions** (approved by the product owner, 2026-10-31).
   - **Role reorder:** keyboard ordering with move up / move down, as well as drag. There is no drag-only path (AT-071). See decision 7 for the form it takes.
   - **Mobile global navigation:** a menu sheet opened from the top bar. It lists all five destinations plus recent workspaces.
   - **Bulk actions in the Candidates table:** out of v1, because there are no bulk endpoints.
2. **Fonts.** General Sans is absent from the repository. The UI uses IBM Plex Sans and IBM Plex Sans Arabic (SIL OFL), the recorded development substitute (X-004). The stack still names General Sans first.
3. **Tokens.** The canonical `tokens.css` names win, and the `ds.css` values map onto them. Adopted sizes:
   - sidebar 232 px
   - top bar 56 px
   - page title 26 px
   - control height 36 px
4. **No invented data.** Counts the API does not serve are omitted rather than estimated:
   - step counts in the workspace header
   - project slot fill
   - library totals
   - feedback summaries
   - batch totals across pages

   Counts that are shown are computed from loaded rows and say so when they are partial: casting coverage per role, batch strip counts, feedback preference counts.
5. **Confirmations.** Every former `window.confirm` is an accessible `alertdialog` (`useConfirm`). The dialog names the consequence, Cancel takes initial focus, and the old behaviour (cancel keeps the unsaved work) is preserved. Guest pages have their own provider.
6. **Output control.** The workspace header has a segmented "Cast Selection / Cast Shortlist" toggle. On Casting, Review and Presentation in central mode, the board's own Selection / Shortlist control is the only one.
7. **Role ordering form (intentional UX decision).** Specs orders roles in a non-modal "Change role order" panel: a keyboard list with Move up / Move down. It is non-modal on purpose, so that "Reload saved requirements" and order retry stay reachable while ordering; a modal would trap focus away from recovery. Casting keeps compact earlier/later buttons and a drag handle on each role chip.
8. **Casting layout.** The board opens on **All roles**, the approved overview: every role's slot lanes, with a coverage line per role. **One role** is kept as a focused view, and on narrow screens it plays the role-selector part of the mobile concept. Repeated controls carry their slot or person in the accessible name, for example "Project candidate for Father 1", "Assign as Option to Father 1" and "Include Karim in Shortlist for Father 1". Specs scope to the intended slot region.
9. **Inline overlays.** The candidate inspector, assignment notes and casting-removal review render their drawer or modal inside the owning row (fixed to the viewport). The DOM scope still contains its controls.
10. **Focus trap.** Overlays answer Escape and Tab at document level, for the top-most overlay only, and pull stray focus back. This fixes a case where a control disabled mid-write left focus on `body`.
11. **English transcripts.** Only `english_transcript` / `english_text` are displayed. The canonical types come from `@eps/domain` (main `35cd663`). The client mirrors the shared group rules:
    - a group is all-or-nothing, and a partial group is invalid
    - English text must be Latin-script
    - an available version capture needs a 64-hex hash
    - a missing legacy group means "not captured"
    - original-language text is never displayed

    There is no language selector.
12. **Sharing.** The "Share for review" drawer, opened from the saved version and the Presentation step, and the `/presentations/series/{id}/sharing` page embed the same `ReviewLinksPanel`. Link create, copy-once, expiry, PDF, extend, revoke and rotate therefore have one implementation. Internal-audience and archived series explain why they cannot be shared.
13. **Guest canvas and preferences.** The guest shell uses the brand light-theme tokens on a warm canvas.
    - **Controls:** Preferred / Maybe / Not preferred is a native radio group. Arrow keys move and save the choice.
    - **Checked state:** follows the confirmed save only.
    - **During a save:** the radios stay focusable and changes are ignored. The group locks only while an outcome is uncertain.
14. **Processing detail.** `?job=` keeps the job list and opens the job detail in a drawer. The URL stays shareable.
15. **No cross-slot move.** See Backend dependencies, item 5.

## Design system

| Area | Location |
|---|---|
| Cascade | `apps/web/app/globals.css`, layers `base, components, features, screens` |
| Element defaults and UI fonts | `styles/base.css` |
| Shared controls, data display, overlays, layouts | `styles/components.css` |
| Shell, workspace header, sign-in | `styles/shell.css` |
| Legacy feature rules still in use | `styles/features.css` |
| Screen layouts | `styles/screens.css` |
| React primitives | `components/ui/Overlay.tsx` (`Drawer`, `Modal`, `ConfirmModal`, `useFocusTrap`), `components/ui/Menu.tsx`, `components/ui/Toast.tsx`, `components/ui/Confirm.tsx` |

## Screen coverage

| Screen | Status | Notes |
|---|---|---|
| Shell, navigation sheet, recent workspaces | Verified (mock) | |
| Development sign-in | Verified (mock) | Fixture server; labels and requests unchanged |
| Central sign-in | Restyled | Logic unchanged. The connected magic-link flow is Codex's verified path and was not re-run here. |
| OAuth consent | Unchanged | Specs pass; no visual change without coordination |
| Projects, project panel | Verified (mock) | Fixture server |
| Workspace header, Project step, logo | Verified (mock) | Fixture server with real logo bytes (`foundation`) |
| Specs | Verified (mock) | Split view, role rows, ordering panel, headcount stepper (buttons, arrow keys), retire-slots dialog, confirm dialogs |
| Candidates | Verified (mock) | Tabs, summary rows, inspector drawer, frames up to 3, files, new introduction |
| Casting | Verified (mock) | All-roles overview and One role view, coverage per role, card menu (Main / Option / Backup, notes, order, inspect, remove), Main Undo toast, keyboard tray assignment, contextual names |
| Review | Verified (mock) | Grouped checks with repair actions (measure fit; open the assignment inspector with focus; go to Candidates, Casting, Specs, branding or the profile), inspector, context rail |
| Presentation step (generation) | Verified (mock) | Draft beside series context, preflight summary (blocking first), stale-draft notice, uncertain-request confirmation, history and viewer |
| Saved version viewer | Verified (mock) | Slide rail, App view / PDF preview, slide keys, Share for review drawer |
| Presentations index | Verified (mock) | Rename (validated), archive (confirmed), restore, stale-write message, permission gating |
| Sharing page and drawer | Verified (mock) | One shared link panel; copy-once, expiry, extend, revoke, rotate specs unchanged |
| Transcripts | Verified (mock) | English-only, including partial, non-English, unavailable and legacy groups |
| Cast Library, candidate profile | Verified (mock) | Facets, chips, missing-values toggle, grid or list, media-first profile, archive confirm. The supporting-file archive confirm is implemented but not yet covered by a spec. |
| Guest review | Verified (mock) | Light canvas, preference radio group (keyboard, save feedback, refused-save recovery), unsent-comment guard |
| Processing | Verified (mock) | Job drawer (state, stage, progress, safe failure, retry and cancel), batch file strip with page-scoped counts |
| Settings | Verified (mock) | Sectioned rows with a "What this changes" column, permission note, preset archive confirm. Defaults validation, uncertain save and conflict are unchanged. |
| Step and summary counts | Blocked | Backend dependencies 1–4 |
| Move assignment to another slot | Blocked | Backend dependency 5 |

## Checks

| Date | Check | Environment | Result |
|---|---|---|---|
| 2026-10-31 | Baseline lint, typecheck, e2e (99) | Worktree at `93981ca`, fixture and mock server | Lint and typecheck pass; e2e 98 passed. `source-intake-ui:196` failed (later explained, see Source-intake retry below). |
| 2026-10-31 | Batches 1–9 | Same | Recorded per commit; 98–99 passed, only `source-intake-ui:196` failing |
| 2026-10-31 | Continuation: per-group focused specs | Port-3110 copy of the test server (`.local/pw`, untracked), because another checkout holds port 3100 | All groups passed before each commit |
| 2026-10-31 | axe-core 4.10.2, WCAG 2.2 A/AA (including colour contrast), injected after each of 42 journey end states across 14 specs | Same server; axe loaded from an isolated install, not a project dependency | 38 of 42 clean on the first pass. Two Studio findings (`aria-prohibited-attr` on a labelled filter-chip container and the frame strip) were fixed and re-audited clean. Two findings were on the external OAuth client callback page (a test stand-in for Claude's localhost receiver), which is out of scope. No contrast violations. |
| 2026-10-31 | Completion gate: `npm run lint`, `npm run typecheck`, `npm run build` (production), full e2e (113 tests) | Worktree at the completion head. E2E ran on the port-3110 copy of the fixture and mock test server. | Lint, typecheck and build pass. E2E: 111 passed and 2 failed on the first run. Both failures were `api-contracts`, which hard-coded the 3100 origin. That origin is now overridable with `EPS_E2E_ORIGIN` (default unchanged), and both re-ran green. Result: 113 of 113 pass. |

**Source-intake retry (previously failing on baseline).** `source-intake-ui:196` failed because its mock answered `POST /jobs/{id}/retry` with the whole Job. `contracts/openapi.yaml` defines `202 JobAccepted {job_id, resource_id, poll_url, status}`, and the UI correctly rejects any other shape. The mock now returns the contracted acknowledgement (commit `80bfb80`); the assertions are unchanged. No frontend or backend defect was involved.

**Port independence.** Two specs assumed port 3100:
- `file-source-intake-ui`: its storage mock now echoes the app's own origin.
- `api-contracts`: its request origin reads `EPS_E2E_ORIGIN`, with the default unchanged.

Intent and assertions are unchanged.

### Test updates since the checkpoint

| Spec | Change |
|---|---|
| `guest-review-ui` | Preference by radio, plus a "Preference saved" status assertion |
| `casting-board-ui` | Repeated controls scoped by slot names; new overview and keyboard tray test |
| `specs-ui` | Stepper buttons and arrow keys |
| `review-ui` | Follows a repair into the inspector and checks focus |
| `processing-ui` | Failure text scoped to the job drawer |
| `version-transcript-ui` | Partial, non-English and unavailable groups |
| New specs | `guest-preference-ui`, `presentations-index-ui`, `share-drawer-ui`, `processing-batch-ui` |

## Motion

> **Cycle 12 owner exception (2026-12-03):** Home's hero may use the sign-in stage's DotGrid and a one-time green sweep across the user's name (CSS, once on load). Reduced motion: still dots, plain green name. No other Home section uses React Bits effects.

Motion follows `Design Elements/DESIGN.md` §7 and `docs/DESIGN_STYLE.md` §8:
- durations of 120, 200 and 320 ms with the standard, enter and exit easings;
- only transform, opacity and colour change;
- no parallax, bounce, confetti, autoplay, WebGL or cursor effects.

Under `prefers-reduced-motion` nothing moves. The CSS kill switch in `base.css` covers CSS, and every scripted animation checks `motionAllowed()` first.

**Source.** [React Bits](https://reactbits.dev) is used as a source catalogue through the shadcn registry. The licence is MIT + Commons Clause, and each ported file names its source component.
- `components.json` at the repository root registers `@react-bits`.
- `.mcp.json` starts the shadcn MCP server (`shadcn@4.22.1`, pinned to a release at least two weeks old) when Claude Code is opened in this checkout.
- Components are only *viewed* and ported by hand to CSS and the Web Animations API. Never run `shadcn add` or the MCP install action: they install `gsap`/`motion` and change `package.json` and the lockfile, which Codex owns.
- No runtime dependency was added.

| Primitive (`components/motion/`) | Ported from | Used in | Accessibility |
|---|---|---|---|
| `useExitMotion` (overlay exits) | — | Drawer, Modal, ConfirmModal, toasts, mobile navigation sheet | The real dialog unmounts at once. An inert, `aria-hidden` copy without role or ids plays the exit for 160–200 ms and removes itself, so focus return and role queries are unchanged. |
| `stagger` (callback ref) | AnimatedList | Projects table, Cast Library results, presentation series, processing jobs and batch strip, Review issues | Rows rise in once with a 30 ms step (capped at 12). Batches over 50 appear at once. |
| `SegmentIndicator` | Glide Select / Segment Pulse (idea only) | Every `.segmented` group, the workspace step underline, the guest preference radio group | Reads `aria-pressed`, `aria-current` or the checked radio. The controls are unchanged. |
| `AnimatedNumber` | Counter | Casting coverage (filled, Main chosen), Review group counts | The DOM text is always the real value. The outgoing value is a pseudo-element. Nothing moves on first render. |
| `TextReveal` | BlurText / SplitText | Development sign-in hero, guest review title | The words stay plain text with their spaces, so the heading name is unchanged. |
| `useRouteFade` | AnimatedContent / FadeContent | `<main>` on a pathname change | Opacity only, so fixed inline drawers keep viewport positioning. |
| CSS (`styles/motion.css`) | — | Slide cross-fade, badge and save-status colour transitions, Shortlist star press, Cast Library portrait hover (1.02) | — |

**Not adopted.**
- **Breaks the design rules:** backgrounds (WebGL or canvas), cursor effects, Ballpit, Magnet, Tilted, Holo and Glare cards, Glitch, Decrypted and Scrambled text, Electric and Star borders, and anything that loops or autoplays.
- **Deferred:**
  - **CountUp from zero.** It would put intermediate values into the DOM text; numbers roll on change instead.
  - **Rolling digits on the headcount stepper.** The value is an `<input>`.
  - **Exit motion on removed casting cards.** In-flow copies would overlap the reflowing list.

**Checks.** `tests/e2e/motion-ui.spec.ts` covers:
- the exit copy is inert and hidden, leaves no dialog behind, and focus returns;
- under reduced motion there are no exit copies and no script animations;
- the segmented fill follows the pressed option;
- the revealed sign-in heading keeps its exact accessible name.
- signed out of the central workspace, the sign-in stage covers the page (no top bar or navigation), offers Google only, keeps the heading name "Sign in to Everyone Presentation Studio", refuses a non-https authorize URL, and shows `?auth=failed` as an alert linked to the button.

### Sign-in stage (owner exception, 2026-12-03)

The owner asked for the central sign-in to match the Everyone Bidding stage exactly (`AUTH_PAGES_DESIGN.md`, source `everyone-bidding--onboarding` @ `4b8a3ff`), Google only, and chose to add `gsap` rather than port AnimatedContent. This screen alone is exempt from the "no WebGL, no runtime dependency" rules above.
- `components/SignInStage.tsx` + `app/styles/sign-in.css`: full-viewport black stage, DotGrid (WebGL2), green halo, frosted box, logo `public/brand/everyone-lockup-ar.png`. `StudioApp` returns the stage instead of the shell when `mode === 'supabase'` and there is no actor.
- `components/BusinessSignIn.tsx`: title with GradientText "Everyone", white Google pill in GlareHover (intro sweep). The email-link form is removed from this page; `/api/auth/sign-in` and the `/oauth/consent` email flow are unchanged.
- `components/ui/{DotGrid,AnimatedContent,GradientText,GlareHover}.tsx/.css`: React Bits copies from the Bidding worktree. Only change: the render-time `settingsRef`/`callbacksRef` writes moved into a no-deps layout effect for `react-hooks/refs`.
- Dependency: `gsap` 3.15.1 (exact) in `apps/web/package.json`.
- Evidence (2026-12-03, local `next dev` test server, mocked session): `npm run typecheck` clean; eslint clean on changed files; `motion-ui.spec.ts` 5/5 and `oauth-consent.spec.ts` 8/8 pass; screenshots at 1440×900 and 390×844 checked for intro ripple, rise-in, glare sweep, pointer tint, error box and reduced motion. Real Google round-trip not exercised.

### Workspace bar: no header band (owner exception, 2026-12-04)

The owner asked for the header band to go so the slide gets bigger (sketch `cleaning UI workspace.pdf`).
- One breadcrumb line remains: Projects › Client › Presentations › Project. The client crumb is a link only when a client is set.
- The slide bar:
  - starts with the dot-only save status;
  - centres Shortlist · Selection · Final, kept centred by container queries;
  - ends with `?`, Slide / All pages and two icon menus. **Project settings** holds People & uploads, Brief & sources and Project & logos. **Share** holds the version, Unpublished changes, Generate, Download, Review link and the Guest feedback switch.
- Motion: the popup grows from its button, its tiles stagger in, GlareHover crosses the tiles, the buttons have a Magnet pull, and Generate fires ClickSpark. All of it is off under reduced motion. The rules are in `components/motion/README.md`.
- Status: Implemented, verified with mocks only (86/86 e2e in the slide-editor group); signed-in check pending.
- Evidence: `tracking/handoffs/2026-12-04-cycle11-workspace-bar.md`.

## Backend dependencies for Codex

1. **`GET /workspaces/{id}/summary`** (requires `workspaces.read`).
   - **Returns:** `{ roles_needing_clarification, project_candidate_count, unreviewed_candidate_count, open_slot_count, assignment_count: { selection, shortlist }, latest_ready_versions: [{ series_id, output_type, version_no }], review_issue_count | null }`.
   - **Used for:** step statuses, Selection / Shortlist counts and Next up counts.
2. **`GET /versions/{id}/feedback/summary`**.
   - **Returns:** `{ per_slide: [{ version_slide_id, preferred, maybe, not_preferred, comment_count, unresolved_count }], totals }`.
   - **Scope:** guests receive external feedback only.
   - **Replaces:** the counts built from loaded responses.
3. **`GET /jobs?batch_id=`** plus an optional `GET /job-batches/{batch_id}` returning `{ total, by_status }`.
   - **Current behaviour:** the batch strip is complete only for batches that fit on the loaded page, and says so otherwise.
4. **Optional `total` on list pages** (`/candidates`, `/projects`). Without it, counts are omitted.
5. **Move an assignment to another slot.** `PUT /workspaces/{id}/order` only reorders the exact assignments already in a slot (`casting_order_ids` compares them with the slot's rows).
   - **Proposed:** `POST /assignments/{id}/move { row_version, target_slot_id, expected_target_slot_row_version, position: 'option' | 'backup' }`, which returns `{ assignment, source_slot, target_slot }`.
   - **Required behaviour:**
     - keep notes, slide wording and the Shortlist flag
     - a Main leaves as Backup, or the move is refused with `MAIN_OPERATION_REQUIRED`
     - refuse a duplicate person in the target slot
     - bump both slot revisions in one transaction
     - be idempotent

   Until it exists the UI offers order-within-slot, remove, and assign elsewhere.
6. **Dev dependency `@axe-core/playwright`** (pinned) for committed accessibility specs. The audit above used axe-core from an isolated install.

## Open frontend work

None in the supported scope. Remaining items are the blocked dependencies above and these acceptance steps:
- **Connected verification:** run the journeys against the connected pilot with dedicated synthetic data. This needs the integrated deployment that Codex owns.
- **AT-072:** manual screen-reader acceptance stays pending until someone performs it.
- **Mobile acceptance:** stays skipped (owner decision, 2026-10-30). Responsive layouts are implemented and checked at 320 and 390 px as layout evidence only.

## Commits

| Commit | Summary |
|---|---|
| 2e102c8 | Design system, shell, Projects, Project step, records |
| 1fbd5f6 | Specs split view, role rows, ordering panel, retirement dialog |
| 166485c | Candidates tabs, rows, inspector drawer |
| 6bb7d6d | Casting lanes, card menu, Main Undo toast, notes drawer, tray |
| c9677aa | Record update |
| 8aed642 | Review rail, version viewer, English-only transcripts |
| 0ada675 | Cast Library facets, media-first profile |
| cb378b2 | Guest light canvas, toned processing status |
| a787fd3 | Record update |
| 91b8e9d | Merge `main` (canonical English types) |
| b0b2f4e | Canonical English types and group rules |
| 80bfb80 | Retry mock answers the contracted JobAccepted |
| cb3ed81 | Guest preference radio group, last native confirms |
| cead05b | Casting all-roles overview, keyboard tray assignment |
| d2604b9 | Specs headcount stepper |
| ec3eaed | Review repair actions |
| 3dc9be2 | Presentations index rename, archive, restore |
| b37aafd | Sharing drawer, generation checks, focus trap |
| 1e1910f | Sectioned Settings, processing job drawer, batch strip |
| a6d8cab | Labelled containers get valid roles (axe) |

## Cycle 8 UI/UX quality pass (2026-11-19)

Owner feedback from staging: "the full flow is now scattered and not clear", and every button, card and text should be audited, including the sidebar. Branch `cycle8/ui` (worktree `D:\Everyone\Presentation\EPS-c8-ui`) from `feature/cycle-intake-scenes-floward` @ `d42b88e9`. Behaviour, data, permissions and API calls are unchanged. Evidence: before/after screenshots of every screen at 1440, 1600, 1024 and 390 px wide, in `.local/cycle8/ui/before` and `.local/cycle8/ui/after` (git-ignored). They were captured with the synthetic in-browser API mock against the fixture server on port 3183. The capture harness is `.local/_capture/c8.capture.ts`, copied from the P4 catalogue harness.

### New shared pieces
- `components/workspace/StepFlow.tsx`:
  - `StepBar` is the numbered workspace step bar. Its navigation is still named "Casting workspace steps", and each link name is still "`<n> <Step> <status>`".
  - `StepFooter` is the one step ending: a note or secondary action, then Back, then "Continue to <next step>".
- The workspace header becomes two rows (`--topbar-height: 104px` on workspace pages). Row one holds the title, output, Share, the shortcut and the session. Row two is the step bar. On phones the header is three rows and does not stick.

### Audit (issue → fix)
| # | Issue | Fix |
|---|---|---|
| 1 | The step sequence was invisible. Seven unlabeled step icons sat in the rail under the five destinations; the labels were only tooltips; and the Presentation step reused the Recent workspaces icon. | A visible step bar under the workspace title: 1 Project → 2 Specs → 3 Candidates → 4 Casting → 5 Review → 6 Presentation → 7 Share & feedback. The current step is filled and underlined, earlier steps are tinted, and the summary hints (to clarify, in project, open slots, vN ready) show inline. On narrow screens the bar scrolls and keeps the current step in view. The rail keeps the five destinations only. |
| 2 | Each step ended differently. Project had no ending. Specs had a note and Continue but no Back. Candidates and Casting had a back icon and Continue. Review had "Open Presentation". Versions had "Share this series for review" plus "Open version page". Share had a lone "Open saved version". | One `StepFooter` on every step: an optional note or secondary action on its own row, then Back and "Continue to <next step>". Project gets "Continue to Specs", Specs gets "Back to Project", Review's "Open Presentation" becomes "Continue to Presentation", and Versions gets "Continue to Share & feedback". Share, the last step, has Back plus "Open saved version". |
| 3 | Two primary buttons per screen. The top bar's "Review & generate" and "Generate version" were primary, as was the footer action, and both pointed to the same place. | The top-bar shortcuts are secondary; the step footer holds the single primary. Below 1280 px the shortcuts hide, because the step bar already offers Review and Presentation and the project name keeps its room. |
| 4 | The Specs section tabs (Brief, General, Roles, Scenes) wrapped "Scenes" onto a second row: four items in a three-column grid. | One row of equal columns. |
| 5 | The Specs "Paste text / Upload PDF, DOCX or text" toggle used quiet buttons with no pressed style, so the chosen input was invisible. | A segmented control. |
| 6 | "View source processing" was a plain text link among buttons. | A small quiet button with the Processing icon; the link name is unchanged. |
| 7 | Section titles mixed shouted uppercase eyebrows (SHARED PROJECT DETAILS, PRESENTATION SERIES, YOUR UPLOADS…, REVIEW LINKS, OTHER PRESENTATION MODULES) with sentence-case headings. | One sentence-case section-title style in step panels (15 px semibold). `.panel-eyebrow` labels become sentence-case 13 px secondary text. |
| 8 | Workspace pages scrolled into empty black space: Casting to about 2,500 px and the Candidates → Cast Library tab to about 5,400 px. Absolutely positioned helpers inside the panel (visually hidden labels, file inputs) escaped the panel's scroller and stretched the document. | `.config-panel-body { position: relative }`. The document is now exactly the viewport height. |
| 9 | The Candidates heading buttons wrapped unevenly ("Upload new candidates" / "Choose from Library" / "Reload saved candidates" / "Open Processing"). | CSS only, because the component is being changed by another agent: the two ways to add people share a row as equal-width actions, and the two utilities sit on their own row. |
| 10 | The Casting toolbar's "Reload saved board" wrapped to its own line, and the role strip cut a role in half with no cue that it scrolls. | Reload is an icon button with a tooltip, pinned to the "Casting choices" heading; its accessible name is unchanged. The switches wrap cleanly in a 360 px panel. The role strip fades at its edge. |
| 11 | Versions duplicated sharing: the share drawer appeared next to a dedicated Share & feedback step. | The drawer button is removed from the Versions footer. Link management stays in the Share & feedback step, the version viewer's "Share for review" and the Presentations index. |
| 12 | Two- to three-line helper text sat under every stage. | Shortened: "Draft preview in <template>, including unsaved edits. Review checks layout fit and makes the saved PDF." / "Checked draft, revision n, in <template>. Unsaved edits show only while previewed." / "The working draft Generate will save, in <template>. Guests never see the draft." |
| 13 | Rail problems: the active state relied on a tint alone; tooltips had no pointer; the focus ring sat outside the tile; and the footer controls ran straight on from the navigation. | The current destination gets an edge marker (on the top edge on the phone tab bar), tooltips get an arrow, the focus ring is inset, and a divider separates the rail footer (Recent workspaces). |
| 14 | The Projects details panel used underlined text links ("Open", "Shared project overview") among buttons. | Small buttons. |
| 15 | Processing job titles were underlined links. | Semibold primary text, underlined on hover. |
| 16 | The Presentations index gave every card a primary green button. | "Open latest ready" is secondary and "Open workspace history" is quiet. |
| 17 | The candidate profile's "Visible appearance" filter used the primary green button for the selected toggle. | A segmented control. |
| 18 | Phone workspace header: the title was truncated by the badge, the header (over 180 px) stuck to the top, and the step footer slid under the fixed bottom tab bar. | The title wraps above the badge, the header no longer sticks on phones, and the step footer sits above the tab bar. |

### Not changed here (markup needed in components another agent is editing)
- `WorkspaceCandidatesView.tsx`:
  - Replace the footer with `<StepFooter back={{ href: …/specs, label: 'Specs' }} next={{ href: …/organize, label: 'Casting' }} />`. It renders the same markup as today.
  - Shorten the heading description, for example "Newest first. Shared facts stay in the Cast Library.".
  - Optionally make "Reload saved candidates" and "Open Processing" icon buttons with `data-tip`; the aria-label keeps the names.
  - The candidate row's "No presentation picture" badge is cramped under the 44 px portrait.
- Uploads tab and search inputs: owned by the other agent's change.

### Checks
- `npm run typecheck` and `npm run lint` pass. `npm test` passes: 1,170 passed and 3 skipped (worker, by design), across 540 + 13 + 19 + 91 + 291 + 219 tests.
- Impeccable detector on the changed styles and `StepFlow.tsx`: no findings.
- Capture run over every screen and all four widths: 68 of 68 captured, with no horizontal overflow and no page errors.
- Playwright (`EPS_E2E_PORT=3183 npx playwright test`): 211 passed, 0 failed (8.6 min, fixture server on port 3183). Two spec changes:
  - `presentation-ui.spec.ts`: the selector "Open Presentation" becomes "Continue to Presentation".
  - `live-stage-ui.spec.ts`: the resize test uses a 1440×1000 viewport instead of 1440×900. The step-bar row takes 48 px of stage height, so at 900 px the slide is limited by height and no longer widens when the panel narrows. The test still checks that the slides follow the panel.
  - A first full run also found that hiding the rail avatar put Recent workspaces under the Next.js dev indicator. The avatar is kept.

## Cycle 9 latest everyone. design (2026-11-19)

The whole app now follows `Latest design elements` (bi layer) and the mockups in `Latest Screen Generation/`. Handoff with evidence: `tracking/handoffs/2026-11-19-cycle9-latest-design.md`.
- **Status:** Restyled + Verified (mock) on every route in the Screen coverage table. Staging preview deployed; a connected check signed in is pending the owner.
- **Design system:**
  - `app/styles/bi/*` is verbatim, imported as `@layer bi`.
  - `app/styles/latest.css` holds the shared primitives.
  - `latest-a..e.css` and `latest-mobile.css` hold the screen work.
  - On paper surfaces the colour tokens are remapped to ink; `--color-accent-text` is for green text.
- **Motion (supersedes the "no new dependency" note above):** the owner approved pinned `motion@14.9.1` plus React Bits (Motion/CSS variants only). Rules are in `components/motion/README.md`.
  - Vendored: `bits/BlurText.tsx` (MIT + Commons Clause), with a scoped ESLint exception.
  - CountUp was replaced by the CSS-counter `KpiNumber`.
- **Shell:** the Studio is mounted from `app/(studio)/layout.tsx`, so it persists across navigations.
- **Accessible names changed:** only Cast Library "Add to project: <name>" (WCAG 2.5.3).

## Settings: centred layout and spacing (2026-12-05)

Owner request: centre the Settings page, check its spacing and padding, and add the creative style. Client-only, with no API, MCP or migration change.
- **Layout:**
  - The Sections panel and the cards form one block, centred at up to `--panel-width + 24 + 920` px.
  - Below 1280 px the panel becomes a drawer and the 920 px column is centred instead.
- **Spacing:**
  - The rhythm is 32 px under the heading, 24 px between cards, 32 px card padding (20 px on phones) and 24 px between the parts of a card.
  - The scope list is now ticked rows between hairlines.
  - The Add preset button is as tall as the inputs, so their bottoms line up.
- **Style and motion:** this stays within `components/motion/README.md`.
  - Cards and preset rows rise in (`RevealList`/`RevealItem`).
  - The Sections pill glides between links (`layoutId`, `glide`).
  - Section icon discs turn green on hover or focus.
  - The External scope badge is tinted green.
- **Files:**
  - `app/styles/settings-page.css`, imported last;
  - `SettingsView.tsx`;
  - `AudiencePresetRow.tsx` (adds `data-scope`);
  - three rules it replaces were removed from `latest-d.css`.
- **Evidence:**
  - Capture at 2576, 1920, 1440, 1280, 1024, 768 and 390 px: the left and right margins are equal, there is no horizontal overflow, and the button and input bottoms are equal (stacked at 390).
  - `m07-settings`, `global-pages-ui` and `motion-ui`: 14 passed.
  - `review-audience-ui` fails 5 tests. They still expect template 1.4.3, but the branch's current template is 1.4.5, so they were already stale.

## Cast Library page: profile panels, one-line toolbar, playing pictures (2026-12-05)

Owner request: no Open profile button. The card text opens the profile in a side panel, the corner circle becomes an animated + / − that collects profile panels in the minimized dock, the toolbar is one row, and every picture plays its introduction muted. Client-only, with no API, MCP or migration change.
- **Panels:** the Library page now has its own `SheetsProvider` (`workspaceId="library"`, saved as `eps:sheets:v1:library`, profiles only) and `SheetHost`. It reuses the workspace's SideSheet, dock, minimized list and groups.
  - A click anywhere on the card text opens the profile in front. The name is a real button for keyboard and screen-reader users.
  - The corner **+** (`library/ProfileToggle.tsx`) calls the new `sheets.dock(request)`. It adds the panel already minimized (`addMinimized` in `sheet-store.ts`) and pulses the dock.
  - **−** closes the panel. The plus folds into the minus: the upright stroke shrinks away, the glyph turns over, and the circle fills green. The state is also in `aria-pressed` and the label.
  - The list view's detail card button opens the panel. The panel footer links to the full profile page.
  - `ProfileLabel` moved to `slide-editor/sheets/ProfileLabel.tsx` and is shared with the workspace.
- **Toolbar:** search (fills the row) · Filters · **+** (Add manually, icon only; it turns into × while the form is open) · Grid/List. The applied-filter chips sit on their own line under it, only when filters apply. Below 640 px the search takes the first line.
- **Playing pictures (`library/CardVideo.tsx`):**
  - The portrait stays underneath as the poster and fallback.
  - Near the screen, a card reads its media and asks for a playback link: the preview, else the original. At most 4 requests run at once.
  - Only cards on screen play, muted and looping.
  - A picture click pauses or plays. The speaker button (bottom right) unmutes, and only one card is heard at a time.
  - An expired 90 s link is renewed once and resumes at the same time. Otherwise the portrait stays, with no error shown.
  - Accessibility exception: with reduced motion the videos wait for a click.
  - Small list rows have no speaker button.
- **Styles:** `app/styles/cast-library-cards.css`. On phones the dock sits above the floating tab bar on this page.
- **Evidence:**
  - New `tests/e2e/cast-library-panels.spec.ts` (synthetic data and a synthetic 2 s WebM fixture) checks: toolbar geometry, card text → panel, + → dock 1 → 2, list of 2, − → 1, dock kept after a reload, playing muted, pause/play, one card heard, a 403 and no tapes fall back to the portrait.
  - With `cast-library-ui` and `slide-editor-side-panels`: 9 passed.
  - Unit `addMinimized`: sheet-store 11/11 passed.
  - `test:unit` 664 passed, 1 failed. The failure is `auth-sign-in.test.ts`, which cannot import `DotGrid.css` under Node; it fails the same way since 13bb9260 and is unrelated.
  - Screens checked at 1440 px (grid, list, panel, dock) and 390 px.
  - Real videos with real data need the owner's signed-in check.
- **Change, same day (owner): videos are stopped by default.**
  - Every card shows its portrait, with a play mark on hover or focus (always on touch screens).
  - A click on the picture asks for the playback link (only then) and plays the video muted. The next click stops it.
  - Mute/unmute, one card heard at a time, the off-screen pause and the link renewal are unchanged.
  - The reduced-motion exception is no longer needed.
  - A card whose link is refused loses its play button and keeps the portrait.
  - The `cast-library-panels` e2e now checks: no `<video>` and no playback request before a click; play → stop → play; the refused card. `cast-library-panels` + `cast-library-ui`: 4 passed.

## Cast Library page: card size and row height (2026-12-05)

Owner request: a third icon button after Filters and Add manually. In Grid it sets the number of cards across, and the picture grows the most. In List it picks one of five row heights, each showing more and laid out differently. Both should move smoothly. Client-only, with no API, MCP or migration change.
- **Button:** `library/CastSizeMenu.tsx`. The toolbar is now search · Filters · + · Size · Grid/List.
  - It reuses `BarMenu`, which gained `triggerClassName` and `glyph`. The slide bar's menus are unchanged.
  - Its accessible name is "Card size" in Grid and "Row height" in List. The new `columns` / `rows` glyph turns over when the view changes.
  - Choices apply live behind the popup. They are radio groups with arrow keys and a gliding green pill.
- **Grid:** Auto (today's auto-fill) or 2–8 across.
  - A live mini grid in the popup reflows to the choice.
  - The count is a ceiling: `minmax(max(150px, share), 1fr)` fits fewer on narrow screens (2 on phones), so there is never overflow.
  - Cards are size containers. The picture keeps its shape and grows 1:1 with the card, while text, padding and buttons grow through small `cqi` clamps. The e2e checks that from 6 to 3 across the picture grows more than 1.6× and more than 1.3× the growth of the name.
  - Cards under 190 px drop the tapes line and the second facts line.
  - Cards and pictures are `layout`-animated with a spring and a stagger by index (14 ms, up to 16 cards), so resizing ripples across the grid.
- **List:** `library/ListRow.tsx`, with five templates (`data-density`):
  - 1 Compact: one line.
  - 2 Cozy: today's row; the default.
  - 3 Detailed: a 96 px square, two fact lines, language chips, the Reviewed badge and the casting ID.
  - 4 Large: a 4:5 playable picture, a subtitle and a six-fact grid.
  - 5 Showcase: a 272 px picture, a display-size name and every supplied fact.
  - In 4–5 a missing fact reads "Not provided".
  - Blocks move with `layout`, and blocks that appear or go fade and rise.
  - In 4–5 the dark detail card slides out and the list takes the full width (`data-full`).
  - Phones stack the fact grid under the picture.
- **Preferences:** `eps.library.gridColumns` and `eps.library.listDensity` in this browser. `cast-view-prefs.ts` parses them, and anything invalid falls back to the default. `useCastViewPrefs.ts` keeps them in sync across the tab.
- **Shared:** `TALENT_TYPE` moved to `candidate-card.ts`.
- **Evidence:**
  - Unit `cast-view-prefs`: 2/2 passed.
  - E2E `cast-library-panels` (5 tests, 2 of them new): button order and names; 3 across puts 3 in a row; keyboard arrows; picture vs text growth; Escape returns focus; the choice is kept after a reload; at 390 px there is no overflow and 2 across. Row heights grow strictly 1→5; Accents shows only in 4–5 and Skills only in 5; the detail card is hidden in 4–5.
  - With `cast-library-ui`, `slide-editor-side-panels` and `slide-editor-modes`: 23 passed.
  - `test:unit` 666 passed, 1 failed. The failure is the pre-existing `auth-sign-in` DotGrid.css import.
  - Screens checked at 1440 px (grid 2/4/8, list 1–5) and 390 px (Showcase).

## Projects page as folders (2026-12-05)
Owner request: projects shown as folders (React Bits "Folder" motion), papers = saved presentations, a wide live search that dims non-matches in place and raises matching papers, Grid/List with Card size / Row height, and a per-folder action bar.
- **Folder:** `components/projects/ProjectFolder.tsx` + `app/styles/project-folders.css`. It is a CSS-transform port of the flap mode with no new dependency. Hover or focus opens the flap and fans up to 3 papers; the paper under the pointer lifts. The folder tilts slightly toward a mouse.
- **Search:** a matching folder comes forward with one pulse, and its matching papers rise with an up arrow. Other folders dim. Clearing the search restores them. Reduced motion turns off tilt, pulse and bobbing.
- **Toolbar:** the search fills the row up to Filters · Card size/Row height (`ui/ViewSizeMenu.tsx`, shared with the Cast Library) · Grid/List · New project.
  - Preferences: `eps.projects.layout|gridColumns|listDensity`.
  - Grid choices: Auto / 2–6.
  - Rows: Compact, Cozy, Detailed, Large.
- **Action bar** (`projects/FolderActions.tsx`, role=toolbar, arrow keys): Overview, Share latest (ShareDrawer), Colour (8 swatches + default), Pin, and More with Rename or change client (ProjectDetails in a modal), Move to group…, Move earlier/later, and Archive…/Restore (confirm + Undo toast). Drag a folder to reorder it, or onto a group folder to move it there.
- **Groups and Archived:** group folders come first and `?group=` opens one, with a breadcrumb. Filters → Folders: Projects / Archived and the group list.
- **Data:** m42 (`eps.project_folders`, `eps.project_groups`), team-wide, with REST and MCP parity (5 tools). Before m42 is live, the page falls back to the plain list and the actions are off.
- **Evidence:**
  - DB replica 46/46.
  - e2e `projects-folders.spec.ts` 5/5 (mocked).
  - Unit 11/11.
  - Contracts, central, parity: pass.
- **Status:** implemented_unverified (m42 is not live).

### Projects folders, second pass (2026-12-05)
- Standalone folders: the tab is part of the back and shows the name, with no text block or card. Text is sized in container query units of each folder.
- Actions: right-click / Shift+F10 opens the `SlideActionBar`, and Colour opens `FolderColorPop`.
- Choosing: Ctrl/Shift/Ctrl+A/Shift+Arrow/Escape (shared `slide-selection.ts`). A dock shows N chosen. Group into a new group, Remove from group, and Ungroup (archive group).
- Double click opens the casting workspace or the group. Papers open the workspace on their lane.
- Evidence: e2e 6/6 projects-folders, 32 related passed; unit 11/11.

## App-wide side panels and minimized button (2026-12-06)
Owner report: the minimized panels button only showed on some pages. Cause: the Cast Library page and every workspace each had their own panel provider, so the button, the list and the saved arrangement existed only there, and each page had its own separate set.
- **One set for the Studio:** `SheetsProvider` now lives in `StudioApp` (keyed by the signed-in actor). `GlobalSheets` draws the profile panels, the button and the minimized list on every signed-in page. The arrangement is saved per person as `eps:sheets:v2:<actor>`.
- **Profiles are global:** the same person is one panel everywhere (`profile:<id>`). A profile stays open while moving between pages. "Open full page" closes the panel it came from.
- **Project panels** (people, brief, project, role, manual, replace) carry their workspace (`brief@<ws>`, `role:<id>@<ws>`). Owner decision:
  - The workspace editor draws them inside its own providers (`SheetHost workspaceId=…`, `SheetScope`, `useWorkspaceSheets`).
  - Leaving the workspace parks its open panels in the button (`parkWorkspaces`). After a reload on another page they come back parked.
  - In the list, these cards carry a project chip. Off their page they show a described card ("Opens in <project>") instead of a live copy.
  - Opening one goes back to that workspace (after the unsaved-changes check) and opens it there. Panels of further projects stay minimized, with a toast.
- **Migration:** the old `eps:sheets:v1:library` arrangement is folded in once and removed after the first save. Each `eps:sheets:v1:<workspace>` is folded in when that workspace's records are ready (`withWorkspace` + `mergeSheets`, groups renumbered). Pruning of archived roles and removed people now touches only its own workspace (`pruneWorkspace`).
- **Looks:**
  - The button has a light ring and an accent glow, so it reads on the dark pages.
  - On phones the button and its list sit above the bottom tab bar on every page, not only the Library.
  - `MinimizedDock` no longer asserts the registry exists.
- **Evidence:**
  - Unit `slide-editor-sheet-store` 15/15.
  - New e2e `global-side-panels.spec.ts` 2/2: Projects/Home/Settings/Processing/Library, parking, the project chip, back to the workspace, reload, v1 fold-in.
  - Existing `slide-editor-side-panels` + `cast-library-panels` 10/10.
  - Wider e2e run (slide-editor-*, cast-library*, claude-prompts, frame-ui, home-ui, projects-folders, global): 113 passed, 1 failed. The failure was a projects-folders click timeout while files were being rewritten under the dev server; it passed on rerun (23/23 with the panel and frame specs).
  - Typecheck and lint pass.
- **Status:** released 2026-12-06 (owner: "commit and deploy").
  - Feature commit 81680434; merge commit 56dbad5b brings in the live top bar line (cycle13/topbar-profile 04cfab66). Branch `cycle13/global-panels`, not pushed.
  - Stage receipt `tracking/evidence/m07/controlled-pilot/2026-12-06T04-32-50-114Z-5a0ebb53-web-source.json` (672 files, 0 private hits; copied private files deleted).
  - Slides preview `dpl_4b7JrFcwZwFs38xxPQNxycjXDiEx` (pilot-mxrw0z29l), APP_BASE_URL = slides origin. Rollback: `vc alias set everyone-presentation-pilot-ckmbk7p69-muhammed-abdelrahman.vercel.app everyone-presentation-slides.vercel.app --scope muhammed-abdelrahman`.
  - Staging `dpl_HtGW7bGS2d4fmCfwRjbrg8AgBKEq` (pilot-l92igfdsq), APP_BASE_URL = staging origin. Rollback: `vc alias set everyone-presentation-pilot-p6njsgoeb-muhammed-abdelrahman.vercel.app everyone-presentation-staging.vercel.app --scope muhammed-abdelrahman`.
  - Merged e2e: global + side panels + Cast Library panels + frame-ui 18/18; top-bar line specs 23 passed, 2 failed (both `foundation`, known pre-existing).
  - Smoke, signed out, both sites: `/` 307; `/home`, `/library`, `/library/cast`, `/profile`, `/api/session` 200; the new panel CSS is served.
  - Signed-in check pending.

## Staging labels removed (2026-12-06)

- **Owner request:** remove every label that marks the app as staging, and the "Draft preview" line on the presentation cover in the workspace.
- **Removed:**
  - the top bar status pill ("Release verification in progress") and its tooltip;
  - the narrow-screen development banner;
  - the sign-in footer label ("Central workspace");
  - the "· In progress" / "· Not started" suffix on the project overview badge (Planned keeps "· Planned");
  - the "preview build … after release" wording, now "cannot be created here yet".
- **Draft cover:** `stageDeck` passes empty `dateLabel`/`versionLabel`, so the frozen templates' "Draft preview" fallback no longer prints. The template files are unchanged, and saved versions, guest live, PDF and PPTX keep their date/version lines.
- **Kept:** the "not available yet" notes that explain disabled controls, and the development-only (synthetic) labels.
- **Commit:** 124a792f on `cycle13/global-panels`.
- **Tests:** typecheck clean; unit 724 pass, 1 pre-existing failure (auth-sign-in imports DotGrid.css); e2e frame, overview, create, slide-editor modes and lanes 41/42 (the folder-upload spec fails the same without the change).
- **Released 2026-12-06** (owner: "commit and deploy"):
  - Slides `dpl_GdeA9ZEbiRFJp2CaBYu2pWFwySGS` (pilot-e314f2tcb), rollback pilot-mxrw0z29l.
  - Staging `dpl_DTSaKWeUPgCrnMdmMYCMoMqFrn3H` (pilot-myphhnd6u), rollback pilot-l92igfdsq.
  - Signed-in check pending.

## Project team on the folders + view-only profiles (2026-12-06)

- **Owner request:** show the project's team on the Projects page folders. Hovering a photo shows the name; clicking opens that person's profile, view only.
- **Owner decisions:**
  - the folder front keeps everything (status, name, client, count);
  - the faces are a column of at most two circles on the right edge of the flap;
  - two people or fewer: each face; more: the creator and a "+N" circle;
  - the team is the creator plus invited members, leaving out accounts auto-enrolled through @everyone.film;
  - the profile shows everything, contacts (email, phone) included.
- **m53** `20261206170000_m53_project_teams.sql` (additive, owner role `eps_team_view_owner`):
  - `eps_list_project_teams(uuid[])`: 1–100 projects the caller is an active member of; creator first; at most 50 members listed; `total`;
  - `eps_get_person_profile(uuid)` and `eps_get_person_profile_photo(uuid)`: readable when the caller shares an active project with the person or both are org members; otherwise `PERSON_NOT_FOUND`;
  - an isolated, postgres-owned Auth lookup `eps.team_auth_users`.
  - Replica test `tests/db/cycle13/m53-project-teams.sql`: 30/30, with and without m52. A second run is refused.
- **API/MCP:**
  - `GET /project-teams?project_ids=` (`list_project_teams`);
  - `GET /people/{id}/profile` (`get_person_profile`);
  - `GET /people/{id}/profile/photo` (image, not a tool). Before m53 these answer 503 and the folders show no faces.
  - New response shapes only, so no contract gate is needed. Catalog: 153 tools; parity PASS.
- **UI:**
  - `FolderTeam` is a sibling of the flap, with its box and tilt, so the links never sit inside the flap button.
  - One batched read serves every folder on the page (kept 1 minute).
  - "+N" opens a portalled list of the others.
  - The new `/people/{id}` page (`PersonProfileView`) has a link to Edit your profile on your own page.
  - The overview hero folder shows the team too.
  - Client code imports `@eps/domain/project-teams` (the barrel pulls Node modules into the browser bundle).
- **Tests:**
  - typecheck clean;
  - unit 730/731 (the known auth-sign-in failure);
  - contracts 13/13;
  - e2e: project-folder-team 4/4, projects-folders 7/7, project-overview-start 8/8.
- **Not released:** m53 is not applied live; nothing is deployed. Branch `cycle13/folder-team` (worktree EPS-c13-team).
- **Released 2026-12-06** (owner: "Apply the m53 live, with all backup and dry run, and deploy"):
  - **Dry run on live** (`dryrun-m53.mjs`, rolled back):
    - live was at history 95, latest 20261206150000;
    - the worker kept its 12 functions;
    - 6 new policies, all for `eps_team_view_owner`;
    - authenticated can execute the 3 public functions; anon and the internal lookups are closed;
    - an anonymous call is refused with `AUTH_REQUIRED`.
  - **Applied** with owner tool step `c13_m53` (backup `apply-migration.mjs.bak-2026-12-06-m53`, sha 2987a131…). History is **96**, latest **20261206170000**. Post-check: worker 12, anon closed.
  - **m52 (prompt memory) is still not live.** Its timestamp 20261206160000 is now older than the latest, so its step needs `previous: '20261206170000'`.
  - **Deploy:** the cast profile redesign (`cycle13/profile-design` 2c7edd23) went live on both sites during this release, so it was merged in first (merge 50091bb2). Built from 50091bb2 (receipt 2026-12-06T05-46-14-663Z-3394a4fc):
    - slides `dpl_8i6kD2UBt6Ry94gRNj3G1Adg3M7C` (pilot-dxytp4bia), rollback pilot-lc778iwc9;
    - staging `dpl_Gk2kXxsRpDRYserFCYEH2ft4QEMe` (pilot-bfmrtxm5s), rollback pilot-ogd34cr7g.
  - **Smoke, signed out, both sites:**
    - `/` 307;
    - `/projects`, `/people/{id}`, `/profile` and `/api/session` 200;
    - `/api/v1/project-teams` and `/api/v1/people/{id}/profile` 401.
  - **Signed-in check pending.**
  - **Note:** after the merge, `tsc` reports one error in `tests/e2e/cast-profile-inline-video.spec.ts:114` (from the profile-design branch; test only). The e2e specs still pass, 8/8.
- **Forward fix m54 (2026-12-06; owner report "I can't see the profile images"):**
  - **Cause:** only the 7 projects created after m47 carry a `creator` membership. The other 28 hold only domain memberships, so their teams were empty.
  - **Fix:** m54 `20261206180000_m54_project_team_audit_creator.sql` takes the creator of a project without one from its earliest `create_project` audit event, kept only while that person is still a member. It replaces `eps_list_project_teams` only, with the same owner, grants and shape, and adds a `create_project`-only audit read policy for `eps_team_view_owner`.
  - **Checks:** replica 7/7 (m53 still 30/30), second run refused; live dry run clean (worker 12).
  - **Applied** with step `c13_m53`'s follow-up `c13_m54` (backup `apply-migration.mjs.bak-2026-12-06-m54`, sha 324db320…). History is **97**, latest **20261206180000**.
  - **Post-check as a real member (rolled back):** 35 projects visible, 30 with a creator, 30 with a photo. The 5 left are older imports with no creation record. No web redeploy needed.
  - **m52's step now needs `previous: '20261206180000'`.**

## Cycle 13 — Invite people from the Projects folder action bar (2026-12-06)

Owner request: add "add member" to the Projects action bar, opening the invite member/guest popup.

- Right-clicking one folder shows **Invite people** (user-plus icon) after "Share latest presentation". It opens the People popup ("People in {project}") with `ProjectMembers startInviting`. The invite form opens as soon as the list confirms the caller can manage members; others see the list only. No database change.
- Commit 5d3879df on `cycle13/folder-invite` (worktree EPS-c13-invite), based on folder-team 287748b6.
- Checks: `tsc` clean; e2e projects-folders 8/8 (new: right-click Invite people creates a guest link) and project-invitations-ui 5/5.
- **Released 2026-12-06** (owner: "commit and deploy"). Built from 5d3879df (receipt 2026-12-06T06-51-48-110Z-c9cf702f):
  - slides `dpl_9VvDZkpTGvcirV8yjRyGNXftimt9` (pilot-2ilxj7wjp), rollback pilot-dxytp4bia;
  - staging `dpl_3YGb7TzTDhBNGNhgcuPkFCpMZwus` (pilot-lgpje7g0i), rollback pilot-bfmrtxm5s.
  - Smoke, signed out, both sites: `/` 307; `/projects` and `/api/session` 200. Signed-in check pending.

## Cycle 13 — Build with Claude: connected / not connected (2026-12-06)

Owner request: on the start page's Claude step, add a switch: "Claude is connected to the Studio" or "Claude is not connected yet". Connected shows the existing page. Not connected shows a full connect guide with a screen-recorded video. Both point at the Claude prompts panel.

- **Switch:** a radiogroup under the intro. The choice is kept in the URL (`&claude=ready|setup`) and in `localStorage` (`eps.claude-connected`). A first visit opens on the guide.
- **Guide:** `start/ConnectClaudeGuide.tsx`, for an individual account (owner: testing with individual accounts, not the org). It has five steps:
  1. Settings → Connectors;
  2. Add custom connector with Name, URL and client ID, each with a copy button;
  3. Connect and approve;
  4. turn it on in a chat and try "List my Everyone projects.";
  5. "I'm connected, continue".
  It also has two collapsed notes: "Not working?" and the organization path.
- **Values:** `claude-prompts/connector.ts`.
  - The URL is `location.origin + /mcp`, so each deployment shows its own.
  - The client ID comes from `NEXT_PUBLIC_CLAUDE_CONNECTOR_CLIENT_ID`. Without it, it falls back to the public claude.ai PKCE client `b5c75c25-…`.
- **Video:** `CONNECT_VIDEO.available` is **false** until the recording is added to `public/guides/` (connect-claude.mp4 / .vtt / -poster.jpg). With it on, the steps become chapter buttons that seek the video, and the step that is playing is highlighted. The recording comes from a separate Claude desktop app session (computer use), on staging, with the email, name and avatar blurred.
- **Pointer:** the connected view has a line under the cards saying Claude prompts live under **?** in the top bar. "Show me" opens the panel and rings the `.help-button` for about 2.6 s (`data-coach`; no animation with reduced motion). Step 5 of the guide has the same button.
- **Checks:**
  - eslint is clean on the changed files.
  - `tsc` shows only the known error in `cast-profile-inline-video.spec.ts:114`.
  - e2e `project-overview-start-ui` passes 9/9. The new test covers the default, the 5 steps, the URL equal to origin + /mcp, the copy button, no `<video>` while the flag is off, Show me with the panel and `data-coach`, the URL and device memory, 390 px, and light theme.
- Worktree `EPS-c13-connect`, branch `cycle13/claude-connect`, from `cycle13/light-mode` dbaae95f.

