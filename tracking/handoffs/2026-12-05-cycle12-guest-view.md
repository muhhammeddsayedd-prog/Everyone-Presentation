# Cycle 12 Phase 5 — new guest presentation view

**Branch:** `cycle12/guest-view` from `b4eb1e79` (cycle12/share-live-invite, Phases 1–2). Worktree `D:/Everyone/Presentation/EPS-c12-guest`.
**Plan:** Phase 5 of `C:\Users\iway\.claude\plans\pasted-content-id-9e12-task-proud-cat-of-220d92b3-e7a2-4aa0-a4d7-7d232c2bb096.md`. Decisions: `tracking/DECISIONS.md` § "2026-12-05 Cycle 12".
Local only: no cloud, no deploy, no push, no database or migration change.

## What shipped
- **Fullscreen presentation** (`apps/web/components/guest/GuestPresentation.tsx`, styles in `apps/web/app/guest.css` `.gv-*`):
  - The slide is letterboxed 16:9 on the black stage, with no side panels.
  - Top bar: project, lane title ("Cast Shortlist"), Live or "Paused by the producer", Check for updates, PDF (see below) and Full screen. It fades after 3.5 s idle and comes back on pointer, touch or key, or on hover/focus inside it. It stays visible while a sheet, an active person or a locked write is open.
  - Edge Previous/Next arrows and a "Slide N of M" counter (`role=status`) inside `<nav aria-label="Shared presentation slides">`.
  - Keys: ←/→ (and PageUp/PageDown) move; F toggles full screen; Esc leaves it and clears the active person. Keys are ignored while typing or while a sheet is open.
  - Full screen uses the Fullscreen API on the view root, falling back to a CSS fixed overlay. Sheets render inside the root, not in a portal, so they still show in native full screen.
  - Swipe: pointer events (touch or pen only) on the stage. The rule is `swipeDirection`: at least 60 px, or a ≥24 px flick at ≥0.45 px/ms, and mostly horizontal. The stage has `touch-action: pan-y`, which also disables pinch-zoom on the stage, plus safe-area insets throughout.
- **Pages:** editorial templates (1.2.0+) navigate the composed deck, page by page exactly as the PDF prints it (cover, dividers, slot grids, closing). Legacy 1.0–1.1 navigates one page per captured slide.
- **Person overlay:**
  - `personHotspots()` (`apps/web/components/guest/live-model.ts`) reads the composed deck's image elements.
  - The person comes from `owner` (the captured slide index the 1.3.0+ templates set on every portrait and placeholder; it is also what `data-fit-source` prints). If there is no owner, the asset id is mapped via each candidate slide's `frame_asset_ids` plus `presentation.slides[n-1].portrait.asset_id`.
  - Owner-less single-person pages (1.2.0 style) fall back to their one source.
  - Covers, logos, the wordmark, scene/reference `media` images and empty-slot silhouettes get no actions.
  - Hotspots are positioned as percentages of the 1920×1080 canvas, so they scale with the transformed page without needing a ResizeObserver. **Judgement call:** the plan said either inject `data-person-key` into the shadow DOM or compute from the deck boxes. I computed from the deck model, which is the same model the shadow DOM markup is rendered from. Template HTML and hashes are untouched. `data-person-key` is on the overlay `<li>`.
  - Legacy (1.0–1.1) slides get an action bar per person under the slide.
- **Four actions** (`PersonActions.tsx`):
  - Like / Dislike are exclusive toggles with `aria-pressed`.
  - Comment opens the person's thread (`aria-haspopup=dialog`, shows the count).
  - Availability: asks first; after that the icon shows requested / available / not available / checking, the label and tooltip carry the team's note, and clicking opens the thread, which shows the answer.
  - Every action has a CSS tooltip, a 44 px target and a visible focus ring.
  - Desktop shows the cluster on image hover/focus and keeps a badge when the person has your reaction, comments or an availability answer.
  - Phones: tapping the image (a button, "X: show feedback actions") shows a bottom action bar for that person, and a tap elsewhere hides it. Only one set of buttons exists at a time (matchMedia), so names are never duplicated.
- **Thread** (`GuestSheets.tsx` `PersonThread`):
  - It is a popover panel on the right on desktop and a bottom sheet on phones, with a focus trap, Esc and return of focus.
  - Comments come from `people-feedback` with the cursor followed (up to 10 × 200) and are filtered by person.
  - Replies nest under any comment (`personThread`). You can reply to any comment and edit your own (PATCH with `row_version`).
  - The composer uses `useReviewMutation`, so an unconfirmed post shows "Confirm feedback request" and locks navigation.
  - When the live snapshot id changes, the thread stays open and reloads; comments are never cleared.
  - The original video ("Watch original introduction" / "Refresh video access") goes through the existing playback route, together with `SourceTranscript`.
- **Identity:** the guest gives a name once, at their first action, in a small sheet: "Your name" and "Company (optional)", with the private/shared copy. A label saved in `eps-review-label` is sent quietly first. 422 `GUEST_NAME_RESERVED` shows the server's own message.
- **Reviewer key:** 32 random bytes as base64url in `localStorage["eps-reviewer:<series_id>"]`. `POST /review/reviewer` runs right after open and after every reopen, with one claim per session even under the StrictMode double mount. A reaction refused with 422 `REVIEWER_REQUIRED` claims again and retries once (coordinator contract change).
- **Live state** (`GuestReviewView.tsx`):
  - One 30 s poll for the whole visit, independent of the current slide, plus a check on the `online` event and on the Check for updates button.
  - A new `snapshot_id` replaces the presentation, shows the "Updated just now" toast and keeps the guest on the same person (`pageForPerson`).
  - The same snapshot only refreshes people, `held` and visibility, never the frozen slides.
  - A changed snapshot waits while a write is unconfirmed, then applies.
  - The sequence guard drops stale responses.
  - Reopen via `reopenReview` keeps the shared in-flight promise. "This review link is no longer available." shows only when the reopen itself fails.
- **States:**
  - Loading: a dark 16:9 skeleton plus "Opening shared presentation…".
  - Null presentation: "Your presentation is being prepared".
  - Connection problems: a toast with "Try again", and the presentation stays visible.
  - Held: the "Paused by the producer" pill.
  - Images: a failed image shows "Some images on this slide could not be opened." with "Try again".
- **Drafts:** `sessionStorage["eps-guest-draft:<series>:<person_key>"]`. They survive slide changes, live updates and reloads that reopen the session. There is no discard prompt any more; a draft is never lost in the tab.
- **Copy:**
  - Private: "Your reactions and comments are visible only to the Everyone team and to reviewers using this link."
  - Shared: "…to the Everyone team and to everyone reviewing this presentation."
- **Accessibility and RTL:**
  - Names are `dir="auto"`; tests include an Arabic name.
  - Reduced motion turns off the transitions, toast and shimmer.
  - The people on a slide form a labelled list ("People on this slide"), one item per person with the same four buttons; the skip link "Skip to the people on this slide" leads there.
  - noindex / no-referrer are unchanged (set globally).
- **PDF:** a live link shows the existing `GuestPdfDownload` only when `access.version_id` (the link's latest generated version) exists. Its prop type was narrowed to `{ id }`. A link with no generated version shows no PDF control. Phase 3 (download anytime) should replace this.
- **Assets:** `useGuestAssets` caches images by asset id for the visit. Bytes are immutable, so a live update reuses them. It loads the current page and prefetches the next and previous pages.

## Removed / changed
- The three-column guest layout (slide list | stage | feedback panel) and its CSS (`guest.css` and the guest-frame/hero/banner/panel rules in `styles/latest-e.css`).
- The "Open version N" banner. Live links have no numbered versions.
- `discardGuestDraft` (unused).
- **Kept:**
  - `GuestShell` and the state cards (used by `GrantMediaView`).
  - `ReviewFeedbackPanel` (still used by the staff `PresentationVersionView` and `share/ShareWorkspace`). Its guest-mode branch (`access` prop) now has no caller and can be deleted when those staff screens are retired.

## Tests
- **Unit:**
  - New `tests/server/guest-live-model.test.ts`, 8/8. It covers the asset/owner → person mapping on a real composed 1.4.5 deck: three portraits on one slot grid, a person without a portrait matched through their frame, cover and closing excluded, shared assets, the owner-less fallback, the swipe decision, draft storage, thread nesting and merge, and the reviewer key.
  - `npm run test:unit`: 684/685. The one failure is `tests/server/auth-sign-in.test.ts` (imports `DotGrid.css`); it is pre-existing and also fails on cycle11 per the Phase 1 handoff.
- **e2e (port 3131):** see the results section below.
  - New `tests/e2e/guest-live-view.spec.ts` (3 tests) on a mocked 1.4.5 LivePresentation, built by `tests/fixtures/guest-live.ts` and the `tests/e2e/guest-live-mock.ts` gateway. Covered:
    - like/dislike exclusivity and clearing;
    - identity, including the reserved-name refusal;
    - comment, reply (nested, with `parent_comment_id`) and edit;
    - an availability request, then the team's answer with its note;
    - a live update (new snapshot) that keeps the open thread, the unsent draft and the person;
    - the held badge;
    - keyboard navigation and F/Esc full screen;
    - mobile 390×844: swipe to next and previous, tap to reveal actions (≥44 px), tap outside hides, comments as a bottom sheet, no horizontal scroll.
  - **Updated specs (intent kept unless noted):**
    - `guest-review-ui`: no sign-in, identity at the first action, feedback goes to the snapshot shown after a live update, draft kept. Preparing and invalid link are unchanged.
    - `guest-preference-ui`: now reactions. Keyboard, exclusive, clearable. A refused save leaves the state unchanged. **Dropped intent:** the "discard unsent comment?" confirm. Drafts are now kept per person instead, which the test asserts.
    - `guest-session-reopen`: also asserts both sessions claimed the same reviewer key.
    - `guest-sharing-recovery`: frame retry, PDF acknowledgement and download disable.
    - `m06-guest-rate-limit`: 429 entry retry, and a 429 person comment keeps the draft and locks navigation until confirmed.
    - `m06-pdf-download-guard`: **dropped** the "Open version 2 disabled" assertions; navigation and unload locks are kept.
    - `m06-review-findings`:
      - PDF lock now also holds back a live update until acknowledged.
      - A delayed older response cannot replace a newer snapshot (the write goes to the newer snapshot).
      - The same snapshot never swaps frozen content.
      - A cancelled export stays terminal.
      - **Dropped:** the "lower version number is not offered" test (no version numbers on live links).
    - `version-transcript-ui`: the guest video and transcript now open from the person's thread.
    - `summary-contracts-ui`: **removed** the guest version-summary counts test. Guests on live links no longer see version preference counts.
- `npm run lint` and `npm run typecheck`: clean.

## Blocked / open
- **`blocked: style reference`**: the visual pass. There is no owner style reference for the guest view in `Design Elements/` or in the repo. It is built from the existing tokens (`tokens.css`), the black stage and the guest pills. Re-skin when the owner provides one.
- **Real-service evidence:** none. All of this is a fixture: mocked `/api/**`. Real guest-gateway checks (reviewer claim, reactions, availability on the replica or staging) are still to do.
- **PDF on live links:** only when the link has a generated version (`access.version_id`). Phase 3 packaging should give live links a download.
- **Guest counts:** guests see only their own reaction, comment counts and availability. Like/Dislike totals (`likes` / `dislikes` in `GuestPerson`) are not shown. This is a deliberate default; the owner can confirm.

## Screenshots
`test-results/guest-live-desktop.png`, `test-results/guest-live-desktop-thread.png`, `test-results/guest-live-mobile.png` (local, ignored by git).

## e2e results (port 3131, local fixture server, mocked `/api/**`)
- Suite run: `guest-*.spec.ts`, `m06-*.spec.ts`, `version-transcript-ui`, `share-drawer-ui` and `summary-contracts-ui` gave 43 passed and 5 failed.
  - 4 failures are in `summary-contracts-ui` (the workspace summary tests, removed workspace header). These are the pre-existing failures named in the Phase 2 handoff and are untouched here.
  - 1 failure was the keyboard test of `guest-live-view`: a key was pressed before the listener attached after first paint. The test now retries the key until the page turns. After the fix, `guest-live-view` passed 3/3 in two further runs.
- Individually after the edits: guest-review-ui 2/2, guest-preference-ui 3/3, guest-session-reopen 3/3, guest-sharing-recovery 2/2, m06-guest-rate-limit 2/2, m06-pdf-download-guard 3/3, m06-review-findings 4/4, version-transcript-ui 14/14.
