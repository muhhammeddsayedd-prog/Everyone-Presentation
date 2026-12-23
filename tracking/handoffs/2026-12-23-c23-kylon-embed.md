# c23 — Studio inside Kylon (2026-12-23, branch c23/kylon-embed)

Owner request: show and use Studio signed in inside Kylon's window. Owner chose Option 2, keeping all security: partitioned cookies + a server-side one-time pop-up sign-in, with "Open in new tab" as the fallback. Release to the slides preview; production unchanged.

## Branch
`c23/kylon-embed` (worktree `D:/Everyone/Presentation/EPS-c23-kylon`). Built from `c22/previews` (13d63f87) with `c22/downloads` (ef40b483) merged in: merge commit 337de103. The one conflict was this folder's c22 handoff, resolved with the c22/downloads copy.

## What changed
- **Framing headers** (`apps/web/lib/embed-config.ts`, `lib/security-headers.ts`, `next.config.ts`):
  - exact `frame-ancestors` from `EPS_EMBED_ENABLED`, `EPS_FRAME_ANCESTORS` and `EPS_KYLON_WINDOW_ORIGINS`;
  - sensitive routes are never framed;
  - `/api/*` sends CORP `same-origin`;
  - hosted builds refuse a bad setting (`lib/hosting-pilot.ts`).
- **Window session** (`packages/central/src/client.ts`, `apps/web/lib/central-client.ts`, `lib/embedded-request.ts`):
  - the `eps-frame-auth-token` cookie set: `SameSite=None; Secure; Partitioned; HttpOnly`;
  - served only to Studio's own page (Sec-Fetch-Site same-origin) or to a navigation of the window.
- **Sign-in hand-over**:
  - logic and helpers: `lib/frame-handoff.ts`, `lib/frame-signin-http.ts`, `lib/frame-signin-deps.ts`;
  - routes: `app/api/auth/frame/{start,redeem,probe}`, the callback hook in `app/api/auth/callback`, and the link-cookie clear in `app/api/auth/google`;
  - pages: `app/auth/frame`, `app/auth/frame/done`;
  - database client: `packages/central/src/frame-signin.ts`;
  - migration `20261223100000_c23_frame_signin_handoffs.sql`.
- **Client** (`components/embedded.ts`, `FrameSignIn.tsx`, `FramePopup.tsx`, `local-draft.tsx`):
  - sign-in box inside Kylon;
  - `studio:location` messages to the window hosts;
  - other sites open in a new tab;
  - "Sign in again" bar on a 401;
  - copy fallback (`copyText`, also used for review links);
  - PDF breakdown card instead of the in-frame preview;
  - unsaved facts / Add manually text kept 24 h inside Kylon, cleared on sign-out.
- **Records:** `docs/data/SECURITY_AND_ACCESS.md` §9; `tracking/DECISIONS.md`.
- **Server info:** `REQUIRED_MIGRATIONS` gains 20261220100000 (m72b, live but missing from the list) and 20261223100000.

## Evidence (local)
- `tests/server/c23-kylon-embed.test.ts`: 11/11. Covers settings, headers, the crypto (AAD, rotation), the code exchange, the window-session rule, and the handlers: full flow, parallel redeem, wrong verifier, cancel, expiry, unreadable boxes, origin/host/fetch-metadata refusals, off / not set up, the probe.
- `packages/central/test/frame-signin.test.ts`: 3/3. Covers the partitioned cookie writes and partitioned deletes on sign-out, plus the RPC mapping.
- Database, on the disposable replica `eps-c23-kylon` (image eps-c18-live:h144 + m72 + m72b + c23):
  - `tests/db/c23/frame-signin-handoffs.sql` 33/33 (grants, RLS, owner role, all states, busy cap, cleanup);
  - `tests/db/c23/frame-signin-parallel.sh`: two connections, first=ready, second=consumed.
- e2e `tests/e2e/kylon-embed.spec.ts`: 3/3. Fake https Kylon top → window (Kylon's exact sandbox) → Studio. Covers pop-up sign-in, `studio:location`, the cookie-less fallback, Try again, and the framing headers. The test server now sets fake `.test` Kylon hosts (`tools/dev-test-server.mjs`).
- Gates:
  - unit 1171 with both guards fixed;
  - central 249/249;
  - typecheck clean;
  - lint: 7 errors remain, all in files this branch does not touch (journey/export.ts, home-ui, project-folder-team, c19-search, cycle14-platform), carried over from the c22 base.

## Release
- Slides preview pilot-r85ac0suh (rollback pilot-2a3y8ylkq); smoke checks and the 3-minute cookie incident (fixed in ce9269c7) in PROGRESS.md.
- Migration 20261223100000 NOT applied live yet: needs the owner's yes (tool step c23_frame_signin added; backup apply-migration.mjs.bak-2026-12-23-c23). Live head 147 / 20261220100000.
- Push refused: git is signed in as an account without write access.

## Not verified / open
- Real browsers inside Kylon: Chrome, Edge, Firefox, Safari, the Kylon desktop app. Safari/WebKit may refuse partitioned cookies in a frame: the probe then shows the "Open in new tab" path.
- The Kylon draft host changes per draft. Update `EPS_FRAME_ANCESTORS` / `EPS_KYLON_WINDOW_ORIGINS` and redeploy.
- Anyone holding the publishable key can fill the 2,000 waiting hand-overs (FRAME_SIGNIN_BUSY for up to 10 min). New-tab sign-in is unaffected.
- Production web unchanged.
