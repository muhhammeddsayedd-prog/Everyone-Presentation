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

### m42 `20261205100000_m42_guest_sliding_sessions.sql`
- The session TTL check is relaxed to 900–14400 s; the value stays 3600.
- `eps.guest_current` now slides the expiry on every session operation: `least(link.expires_at, now()+ttl)`, written at most once every 5 minutes.
- Open uses the configured TTL.
- `guest_cleanup_credentials` deletes sessions expired more than 7 days ago, but only those without feedback or grants, at most 100 per call, together with their idempotency rows.
- Seam:
  - the replaced bodies are pinned by md5;
  - a needle patch with count 1 is applied to `eps_guest_operation`;
  - a second apply is refused with `M42_ALREADY_APPLIED`.
- Revoke and rotate are unchanged: `guest_link_for` still ends sessions, and grants are revoked by the existing m06 code.

### Web
- **Cookie renewal:** `apps/web/lib/guest-http.ts` renews the session cookie on `GET /review/session`.
- **Silent reopen:** on open, `guest-http.ts` also sets an HttpOnly reopen cookie (`eps_review_reopen_<session>`). It is sent only to `POST /api/v1/review/reopen` and lasts until the browser closes. When a session is refused, `GuestReviewView.tsx` reopens through that route, with one shared reopen per ended session. The page never holds the link token. "No longer available" shows only when reopening fails, meaning the link was revoked, rotated or expired.
- **Template portraits:** `presentation/editorial.ts` has a `rolePortraits` flag per template (1.4.0–1.4.5 true).
  - The guest asset list moved to `presentation/guest-assets.ts`. It replaces the hard-coded 1.4.0–1.4.3 list, so 1.4.4/1.4.5 portrait pages load every portrait in the role.
- **Unsent comments:** `ReviewFeedbackPanel.tsx` keeps unsent guest comments per version and slide in `sessionStorage`.

### Evidence
- **DB:** `tests/db/cycle12/m42-guest-sliding-sessions.sql` 17/17 on `eps-c12-share-replica`. Checks: open TTL, slide forward, no hot rewrite, link-expiry cap, expired session refused, reopen, revoke ends session and reopen without sliding, rotation refuses the old token, TTL range, configured TTL, and bounded stale cleanup (7–30 day window, `skip locked`).
- **Server:** `tests/server/guest-http.test.ts` 12/12 (new cookie-renewal and reopen-cookie tests). `tests/server/guest-portrait-assets.test.ts` 3/3; this test fails on the old hard-coded list.
- **e2e:** new `tests/e2e/guest-session-reopen.spec.ts` 3/3 (reload reopens, revoked link ends, unsent comment survives). Together with the existing guest-review-ui, guest-sharing-recovery and guest-preference-ui specs: 10/10.
- **Gates:** typecheck and lint are clean. Unit tests 673/674; the one failure, `tests/server/auth-sign-in.test.ts` (it imports `DotGrid.css`), also fails on cycle11.

### Notes
- **Replica gap:** the m35 replica image has no `USAGE` on schema `extensions` for `eps_guest_owner`, so guest HMAC verification fails there on cycle11 too. The m42 test grants it inside its rolled-back transaction.
  - The live database evidently has the grant, because guest links work on staging.
  - Confirm it read-only before release.
- **Plan deviation:** no new `REVIEW_LINK_ENDED` code was added. A failed reopen of the same link is the authoritative "ended" signal, so 404 stays unchanged.
- **Review fixes (independent review of d2353c5a):**
  - The link token moved from sessionStorage to an HttpOnly reopen cookie.
  - Overlapping update checks share one reopen.
  - The cleanup scan is bounded.
  - A discarded comment clears its stored draft.
  - The guest's name after a reopen is handled in Phase 2: reviewer continuity copies it to the new session.
