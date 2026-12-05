# Cycle 12 — Share rebuilt: download anytime, live client link, invitations, new guest view

**Branch:** `cycle12/share-live-invite` from `cycle11/slide-editor` bd3d1ddd. Worktree `D:/Everyone/Presentation/EPS-c12-share`.
**Plan:** `C:\Users\iway\.claude\plans\pasted-content-id-9e12-task-proud-cat-of-220d92b3-e7a2-4aa0-a4d7-7d232c2bb096.md`.
**Decisions:** `tracking/DECISIONS.md` § "2026-12-05 Cycle 12".

**Environment:**
- Everything is local only.
- Replica: `bash development/cycle12/replica-reset.sh eps-c12-share-replica` builds a container from image `eps-c11-filters-base:m35`, adds the current GoTrue `auth.users` columns, then applies every migration after m35 in timestamp order.
- e2e runs on port 3121.
- Nothing is applied to the cloud, pushed or deployed.

## Phase 1 — guest link reliability (done, local)

### m43 `20261205150000_m43_guest_sliding_sessions.sql`
- The session TTL check is relaxed to 900–14400 s; the value stays 3600.
- `eps.guest_current` now slides the expiry on every session operation: `least(link.expires_at, now()+ttl)`, written at most once every 5 minutes.
- Open uses the configured TTL.
- `guest_cleanup_credentials` deletes sessions expired more than 7 days ago, but only those without feedback or grants, at most 100 per call, together with their idempotency rows.
- Seam:
  - the replaced bodies are pinned by md5;
  - a needle patch with count 1 is applied to `eps_guest_operation`;
  - a second apply is refused with `M43_ALREADY_APPLIED`.
- Revoke and rotate are unchanged: `guest_link_for` still ends sessions, and grants are revoked by the existing m06 code.

### Web
- **Cookie renewal:** `apps/web/lib/guest-http.ts` renews the session cookie on `GET /review/session`.
- **Silent reopen:** on open, `guest-http.ts` also sets an HttpOnly reopen cookie (`eps_review_reopen_<session>`). It is sent only to `POST /api/v1/review/reopen` and lasts until the browser closes. When a session is refused, `GuestReviewView.tsx` reopens through that route, with one shared reopen per ended session. The page never holds the link token. "No longer available" shows only when reopening fails, meaning the link was revoked, rotated or expired.
- **Template portraits:** `presentation/editorial.ts` has a `rolePortraits` flag per template (1.4.0–1.4.5 true).
  - The guest asset list moved to `presentation/guest-assets.ts`. It replaces the hard-coded 1.4.0–1.4.3 list, so 1.4.4/1.4.5 portrait pages load every portrait in the role.
- **Unsent comments:** `ReviewFeedbackPanel.tsx` keeps unsent guest comments per version and slide in `sessionStorage`.

### Evidence
- **DB:** `tests/db/cycle12/m43-guest-sliding-sessions.sql` 17/17 on `eps-c12-share-replica`. Checks: open TTL, slide forward, no hot rewrite, link-expiry cap, expired session refused, reopen, revoke ends session and reopen without sliding, rotation refuses the old token, TTL range, configured TTL, and bounded stale cleanup (7–30 day window, `skip locked`).
- **Server:** `tests/server/guest-http.test.ts` 12/12 (new cookie-renewal and reopen-cookie tests). `tests/server/guest-portrait-assets.test.ts` 3/3; this test fails on the old hard-coded list.
- **e2e:** new `tests/e2e/guest-session-reopen.spec.ts` 3/3 (reload reopens, revoked link ends, unsent comment survives). Together with the existing guest-review-ui, guest-sharing-recovery and guest-preference-ui specs: 10/10.
- **Gates:** typecheck and lint are clean. Unit tests 673/674; the one failure, `tests/server/auth-sign-in.test.ts` (it imports `DotGrid.css`), also fails on cycle11.

### Notes
- **Replica gap:** the m35 replica image has no `USAGE` on schema `extensions` for `eps_guest_owner`, so guest HMAC verification fails there on cycle11 too. The m43 test grants it inside its rolled-back transaction.
  - The live database evidently has the grant, because guest links work on staging.
  - Confirm it read-only before release.
- **Plan deviation:** no new `REVIEW_LINK_ENDED` code was added. A failed reopen of the same link is the authoritative "ended" signal, so 404 stays unchanged.
- **Review fixes (independent review of d2353c5a):**
  - The link token moved from sessionStorage to an HttpOnly reopen cookie.
  - Overlapping update checks share one reopen.
  - The cleanup scan is bounded.
  - A discarded comment clears its stored draft.
  - The guest's name after a reopen is handled in Phase 2: reviewer continuity copies it to the new session.

## Phase 2 — person feedback and the live link (done, local)

### m44 `20261205160000_m44_live_snapshots_person_feedback.sql`
- **Live snapshots** are `presentation_versions` rows of kind `live`:
  - status `live`; no job and no number;
  - not listed by `eps_list_versions`, not readable by `eps_get_version`, and not exportable as guest PDFs.
- **`eps.live_capture(series, actor)`** is owned by `eps_review_owner`:
  - It runs as the link's creator: their JWT claims are set for the call and restored afterwards, so their capabilities, membership and row access apply.
  - It reuses the last snapshot for 15 s, or for 60 s while the draft is unchanged, and also whenever the review fingerprint is unchanged.
  - If a picture is still processing (or on a size or template error), it keeps showing the last good snapshot.
  - Transcripts are not captured for live snapshots: capture is limited to queued versions. Guests still get them on generated versions.
- **Guest DTO:** internal ids are removed from guest slides and from the presentation context. A `person_key` is added: the first 32 characters of HMAC(link, assignment) with the review gateway key.
- **Feedback tables:**
  - Comments and preferences gain `assignment_id`, `review_link_id` and `reviewer_digest` (backfilled). Preferences also accept `like`/`dislike`; old rows are not rewritten.
  - New tables `eps.staff_picks` and `eps.availability_requests` (one status per person per lane), with RLS forced.
  - Links gain `feedback_visibility` (existing links backfilled to `shared`; new links default to `private`) and `held_version_id`.
  - Guests no longer see staff preferences.

### m45 `20261205170000_m45_live_links_person_operations.sql`
- **Guest gateway `public.eps_guest_person_operation`:** `claim_reviewer`, `identify` (reserved names such as "Production", "Everyone…" or staff names are refused with `GUEST_NAME_RESERVED`), `live_presentation` (live or held), `person_feedback` (cursor), `react`, `comment` (reply to any visible comment), `edit_comment`, `request_availability`.
- **Staff operations:** `eps_list_person_feedback`, `eps_create_person_comment` (signed with the name from the JWT), `eps_set_staff_pick`, `eps_answer_availability`, `eps_hold_review_link`.
- **Links:** `eps.review_link_expiry` allows at most 180 days, or Never (stored as `infinity`) with `confirm_never: true`. The DTO returns `expires_at: null` and `never_expires`.
- **Old version-based guest feedback** now respects private links (`feedback_page_for_link`, `feedback_summary_for_link`).

### Web, API and MCP
- **Domain:** `packages/domain/src/person-feedback.ts` holds the strict validators. In `guest.ts`, guest slides have no internal ids, plus `livePresentationDto` and the link settings.
- **Central:** the staff and guest methods in `guest-reviews.ts`.
- **HTTP routes:** `/review/{reviewer,live}`, `/review/snapshots/{id}/people-feedback|people/{key}/{reaction,comments,availability}`, `/review/person-comments/{id}`, `/presentation-series/{id}/{person-feedback,person-comments,staff-picks,availability}` and `/review-links/{id}/hold`.
- **MCP:** five new staff tools, 131 in total. The contracts come from `tools/update_cycle12_share_contracts.py`, and `check_m07_parity.py` passes.
- **Editor:**
  - Person feedback on the cards: Like/Dislike counts, comments and availability.
  - The person thread offers reply to any comment, resolve/reopen, an "earlier version" marker, answering availability and private team picks.
  - Share now works without Generate ("Start sharing"). Internal-audience lanes get an explanation instead of a link form.
  - The links panel offers durations of 7/30/90/180 days, a custom date or Never (confirmed in a dialog), Private/Shared feedback, and Hold/Release.
- **Current guest page:** it reads `/review/live` and updates in place ("Updated just now"), staying on the same person. Phase 5 replaces this page.

### Evidence
- **DB:** `tests/db/cycle12/m44-m45-live-person-feedback.sql` 36/36. A second apply of m44 or m45 is refused. On the same replica: m43 17/17, m41 43/43, m39 18/18.
- **Server:** `person-feedback-http.test.ts` 5/5.
- **Suites:** unit 676/677 (the auth-sign-in failure is pre-existing), central 228/228, contracts 13/13, parity PASS. Typecheck and lint are clean.
- **e2e:**
  - slide-editor, guest and m06 suites plus share-drawer: 103/103.
  - Updated tests: lanes ("Start sharing", Like counts, Guest feedback thread), modes, m06-link expiry/confirmation, share-drawer, guest-sharing-recovery.
  - `summary-contracts-ui` (4 tests) fails on the removed workspace header. It was already failing before this cycle and is not touched by it.
- **Review fixes (independent review of b4eb1e79):**
  - A BEFORE INSERT trigger stamps person, link and reviewer on every feedback row, the older version-based path included.
  - Held links serve only the held snapshot through the older reads too.
  - A failed or processing picture is left out of the live view instead of freezing it.
  - The full review runs at most once a minute per lane (`eps.live_capture_checks`).
  - The older private-link feedback list no longer leaks team replies addressed to another link.
  - Reactions need the reviewer key (`REVIEWER_REQUIRED`), are counted once per reviewer, and replace an older Preferred/Maybe on the same slide.
  - Reserved names are matched by a normalized key.
  - The 180-day check allows one day of clock skew.
  - DB test now 43/43.

## Phase 3 — download anytime (done, local)
- **m46 `20261205180000_m46_package_reuse.sql`:** `eps_generate_version` reuses the newest queued, rendering or ready version that captured exactly this draft (same fingerprint and template). It runs under the same locks, is remembered under the caller's key, and never reuses a failed version.
- **API:**
  - `POST /api/v1/presentation-series/{id}/packages {format: pdf|pptx|keynote}` (`apps/web/lib/package-http.ts`) answers `measuring` (fit job), `rendering` (render job), `ready` (content URL, plus a 90 s Storage link for PDF), `blocked` (reasons) or `failed`.
  - MCP tool `package_presentation`: 132 tools, parity PASS.
- **Files:**
  - PDF downloads as an attachment, PPTX is streamed, and Keynote is `?variant=keynote`.
  - Filenames are `everyone-{project}-{lane}-{yyyy-mm-dd}.{ext}` (`packages/domain/src/download-filename.ts`), with Arabic transliterated.
  - Both send `X-Content-SHA256`, which the browser checks.
- **UI:**
  - The Generate tile, the version chip and the Generate panel (`WorkspacePresentationView.tsx`, deleted) are gone.
  - Share → Download opens `DownloadDialog` with the formats, progress text, the blocking list and in-place errors. "May still be running" appears only for network loss or 408/429/502/504.
  - The Share dot and the popup show "Changed since last download".
  - The tours and glossary are updated.
- **Evidence:**
  - DB m46 5/5; second apply refused.
  - Server `package-download.test.ts` 4/4; `presentation-http` 6/6.
  - Unit 680/681 (auth-sign-in pre-existing), central 228/228, contracts 13/13, parity PASS; typecheck and lint clean.
  - e2e: new `slide-editor-download.spec.ts` 3/3 (a real file for PDF, PowerPoint and Keynote, no tab navigation, blocked and definite errors).
  - Regression run of slide-editor, guest, m06, share-drawer, presentation-ui, presentation-first-p3, workspace-tour and home: 118/121.
    - Two failures need the step bar removed in cycle 11 (`presentation-first-p3` share, `presentation-ui` navigation); they were already failing.
    - `slide-editor-workspace-bar` "Share…" failed once under load and passes alone 10/10.
- **Removed tests:** those covering only the deleted Generate panel (`presentation-generate-ui.spec.ts`, one test each in `presentation-ui` and `presentation-first-p3`).
- **Hosted check pending** (`implemented_unverified`): PowerPoint download of a realistic deck with photos on staging.
  - Steps: deploy web; open a lane with 10+ people with photos; Share → Download → PowerPoint.
  - Expect a file larger than 4.5 MB that opens in PowerPoint and Keynote.

## Phase 4 — project invitations (merged from cycle12/invite)
- Details: `tracking/handoffs/2026-12-05-cycle12-invitations.md`.
- **Migrations** (local only):
  - m47 `20261205190000`: invitations, membership role/expiry/source, the expiry predicate in every membership reader, principal kind, the `org_domain_auto_project_access` setting.
  - m47b `20261205191000`: externals limited to their projects' talent; library operations closed with `LIBRARY_UNAVAILABLE`; the `client_access` fix.
- **Deviation:** externals hold `cast.read` (the workspace review needs it). The library stays closed to them through m47b.
- **Share popup:** a new "Invite to the project" tile opens the Members panel; it is also in Project settings → Project & logos.
- **Merge:** generated contracts were rebuilt by running the share script, then the invitations script, then `generate_runtime_contracts.py`. Parity PASS with 140 tools.
- **Combined replica** (m43 → m47b in order):
  - m43 17, m44/44 43, m46 5, m47 71, m47b 27, m41 43, m39 18.
- **Combined gates:** unit 685/686 (auth-sign-in pre-existing), central 228/228, contracts 13/13; typecheck and lint clean.
- **e2e:** invitations, slide-editor, guest, home and workspace-tour 103/103.

## Phase 5 — new guest view (merged from cycle12/guest-view)
- Details: `tracking/handoffs/2026-12-05-cycle12-guest-view.md`.
- **The view:**
  - Fullscreen 16:9 deck that pages like the PDF.
  - Like, Dislike, Comment and Availability on each person's image, positioned from the deck model; template files and hashes are untouched.
  - Swipe and arrow/F/Esc keys.
  - One 30 s live poll that keeps the guest on the same person.
  - Unsent comments are kept per person.
  - The reviewer key is claimed after every open and reopen.
- **Guests see** their own reaction, comment counts and availability, but not Like/Dislike totals.
- **PDF on a live link** appears only when the lane has a generated version.
- **Visual pass:** `blocked: style reference`.
- **After merge:** unit 693/694 (auth-sign-in pre-existing); e2e for guest, m06, transcript, share-drawer, lanes and download 54/54.

## Summary — where cycle 12 stands (2026-12-05)
- **Branch:** `cycle12/share-live-invite`. All five phases are built and merged locally.
- **Not done:** nothing is pushed, deployed or applied to a cloud database.
- **Migrations** (local replica only), applied in this order after the live history:
  1. m43 `20261205150000`
  2. m44 `20261205160000`
  3. m45 `20261205170000`
  4. m46 `20261205180000`
  5. m47 `20261205190000`
  6. m47b `20261205191000`
  - Replica script: `development/cycle12/replica-reset.sh <container>`.
- **ASSUMED (owner to confirm):**
  - Availability meaning: ask, then the team answers.
  - Externals see only their projects' talent (they hold `cast.read`; m47b closes the library).
  - Keynote is a `.pptx` tuned for Keynote.
  - Likes and Dislikes only; old Maybe is shown to staff.
  - New links default to private feedback.
  - At most 180 days, or a confirmed Never.
  - Overflow and missing media still block downloads.
  - PowerPoint is streamed from the web server (the worker stage is deferred).
  - Home and the project list dropped the old unpublished flag.
- **OPEN (owner to decide):**
  - `@everyone.film` auto-access to every project (setting `org_domain_auto_project_access`, default true).
  - PDF video links in the 1.4.x templates.
  - Guest view style reference (visual pass blocked).
  - Invitation emails (copy-link only this cycle).
  - Moving the PowerPoint build to the worker and n8n.
- **Blocked or unverified:**
  - Hosted PowerPoint size check on staging.
  - Real-service guest flows (reviewer claim, reactions, availability) on a hosted gateway.
  - The live database grant `extensions` USAGE for `eps_guest_owner`: confirm read-only (the replica lacks it).
  - Email sign-in for invitees on staging (Supabase email link).
- **Next exact action:** the owner reviews this branch on a preview URL. On approval:
  1. Apply m43 → m47b to the cloud in order, with release authorization.
  2. Deploy web: staging with `APP_BASE_URL`, then the slides preview.
  3. Run the hosted checks above.
- **Phase 3 review fixes (independent review of 50f4ab04):**
  - A failed layout measurement is measured again instead of blocking downloads for good.
  - Reuse also requires the same renderer, and skips a render whose job stopped moving (no activity for 15 minutes).
  - "Changed since last download" compares content fingerprints (edits to other lanes or the client record no longer count), refreshes after each download, and skips failed versions.
  - A download retries automatically when the slides change mid-package.
  - The browser keeps a single copy of the file for the hash check.
  - Results: DB m46 7/7, package 5/5, e2e workspace-bar, download and lanes 16/16.

## Release prep (2026-12-05) — merged cycle11 folders, migrations renumbered
- **Why renumbered:** `cycle11/slide-editor` released `m42_project_folders` (`20261205120000`) live as history 85. That collided with this branch's numbering and timestamps.
- **Merge:** `cycle11/slide-editor` @ c43b72cb was merged in. Source conflicts were unions (folders + members). Contracts were rebuilt by running the folders, share and invitations scripts in that order. Parity PASS, 145 tools.
- **Renumbered**, labels and DB tests included:

  | Migration | Timestamp |
  |---|---|
  | m43 guest sessions | `20261205150000` |
  | m44 live snapshots/person feedback | `20261205160000` |
  | m45 live links/person operations | `20261205170000` |
  | m46 package reuse | `20261205180000` |
  | m47 invitations | `20261205190000` |
  | m47b library isolation | `20261205191000` |

- **Replica** (m35 + every later migration, including m42 folders):
  - m43 17, m44/45 43, m46 7, m47 71, m47b 27;
  - m42 folders, m41 43, m40 20 and m39 18 still pass.
- **Gates:** typecheck and lint clean; unit 703/704 (auth-sign-in pre-existing); central 228/228; contracts 13/13.
- **e2e:** slide-editor, guest, invitations, home and folders 109/109.
- **Live read-only check:** history 85 at 20261205120000; `eps_guest_owner` has `extensions` USAGE; the guest gateway is enabled with TTL 3600.

## Released 2026-12-05 (owner approved)
- **Database** (owner tool `Mostafa Database/migration/04-import/apply-migration.mjs`, backup `.bak-2026-12-05-c12`; steps `c12_m43` … `c12_m47b`, `c12_m48`; bytes pinned to 05ac1deb and 83f01bec):
  - m43 → m47b applied: **history 91**.
  - m48 applied: **history 92**, latest `20261205200000`.
- **Live read-only post-check:**
  - 8 new functions with the expected owners.
  - Staff operations closed to anon; the guest gateway open to anon.
  - RLS forced on the 4 new tables.
  - TTL range 900–14400.
  - The 19 existing links remain `shared`.
  - 56 memberships backfilled as domain editors.
  - 0 unstamped feedback rows.
  - Generate reuse patch present.
  - `org_domain_auto_project_access` = true.
- **m48 (forward fix):** releasing m44/m45 changed the review-link, guest-version and settings response shapes for every web release. m48 gates the new keys behind contract `2026-12-cycle12`, which this build now declares.
  - Live check: the older MCP client again receives the previous link and settings shapes.
  - Between the m45 and m48 applies (about 30 minutes), older web builds (slides preview, production) could have failed on review links, guest pages and settings.
- **Staging:** https://everyone-presentation-staging.vercel.app → `dpl_2S6pqLGG8n4sxwpqsiy49M1Bba1f` (pilot-oqg2pvn1j).
  - Built from 83f01bec with `APP_BASE_URL` = the staging origin.
  - Stage receipt `2026-12-05T20-47-33-157Z-c45081a8`: 628 files, 0 private hits.
  - Rollback: `vc alias set everyone-presentation-pilot-dtde4nal6-muhammed-abdelrahman.vercel.app everyone-presentation-staging.vercel.app --scope muhammed-abdelrahman` (dpl_2djsfmmr).
  - The slides preview and production are untouched; they run older builds, served the old shapes by m48.
- **Staging smoke (signed out):**
  - `/` 307; `/api/session` 200.
  - 401 for settings, person-feedback, packages, `review/live`, `review/reopen` and project members.
  - `/r/…`, `/invite/…` and `/home` 200.
  - Guest page headers: `no-referrer`, `DENY`, `robots noindex`.
- **Pending (needs a signed-in owner):** checks that write real data were not run by Claude:
  - Download PDF, PowerPoint and Keynote of a real lane, including the PowerPoint size check.
  - Create a live link; as a guest, react, comment and ask availability; answer it and hold the link.
  - Invite a guest by link and accept by email.

### Slides preview and staging redeploy (2026-12-05, owner request)
- Source: branch at 8c84fee4. It merges the cycle 11 big-folder fix (808529d1/532fe93b), so this build also has everything that was on the slides preview.
  - Typecheck and lint are clean.
  - e2e `projects-folders` and `slide-editor-download` passed 10/10.
  - Stage receipt `2026-12-05T21-22-50-348Z-136a0b17`: 628 files, 0 private hits.
- **Slides preview:** https://everyone-presentation-slides.vercel.app → `dpl_6Evc7egYrBVnFgfKjydDGiw1jyPt` (pilot-h5hqzno0b).
  - `APP_BASE_URL` = the slides origin.
  - Rollback: `vc alias set everyone-presentation-pilot-o4p8coykg-muhammed-abdelrahman.vercel.app everyone-presentation-slides.vercel.app --scope muhammed-abdelrahman` (dpl_FDRJNNL8).
- **Staging:** https://everyone-presentation-staging.vercel.app → `dpl_9raR56aoxUWgq65g8fMjxQo6wcMD` (pilot-26bv2zflg).
  - Built from the same commit.
  - Rollback: pilot-oqg2pvn1j (dpl_2S6pqLGG).
- **Smoke (signed out, both domains):** all passed.
  - `/` 307; `/api/session` 200; `/api/v1/projects` 401.
  - `/home`, `/projects`, `/r`, `/invite/x` 200.
  - Guest `Referrer-Policy: no-referrer`.
- Production is untouched; it is still served the old shapes by m48.
