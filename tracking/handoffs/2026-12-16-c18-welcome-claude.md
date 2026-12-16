# c18 — Welcome setup + Claude everywhere (2026-12-16)

Branch `c18/welcome-claude` (worktree `C:\Everyone\EPS-c18-welcome-claude`) off `c17/cast-search-fix` fbf8d81b. Local commits only: nothing pushed, deployed or applied live.

## What the owner asked
1. The welcome guide should first let a new user confirm their profile (name, email, job title, the rest), then connect Claude, and only then show the app tour. Connect Claude on the project start page stays.
2. A Claude-logo icon button with an animation beside the profile picture in the account menu, and the Claude logo wherever Claude is mentioned.

Owner decisions: the profile is required; Claude can be "Later", which leaves a Home checklist item; a real check from the server (migration); core + optional fields; the button goes inside the account menu; the owner drops the logo file at `apps/web/public/brand/claude-mark.svg`. Guests: needs a guest-MCP brainstorm first (below).

## Built
- **m81** `supabase/migrations/20261216100000_m81_my_claude_connection.sql` — **LIVE 2026-12-16** (apply step `c18_m81`, previous 20261215140000, history 131, sha256 bbfd9901…, commit 946b6258; tool backup `apply-migration.mjs.bak-2026-12-16-c18-m81`). **The next migration needs previous=20261216100000.**
  - v1, which read `auth.sessions` through a new role and policy, could not apply. The read-only live check showed `postgres` can no longer create policies on `auth.sessions` (it is not a member of `supabase_auth_admin`) or pass on `auth` USAGE. Owner decision: **record Claude's use** instead.
  - `public.eps_note_claude_use(resource)`:
    - reruns m07 `eps_validate_own_oauth_session`;
    - only for an active Claude token, upserts `eps.claude_links(user_id, session_id, client_id, not_after, first/last_seen_at)`;
    - writes at most every 5 minutes per session and prunes the caller's notes older than 60 days.
  - `public.eps_get_my_claude_connection()`: the caller's own notes from enabled clients, seen in the last 60 days and not expired → `{connected, sessions}` (cap 99).
  - Both functions are owned by the existing `eps_mcp_session_owner`. The table has RLS (forced), is closed to every client role, and one policy limits it to the caller's own rows. No `auth.*` object is changed.
  - The MCP server (`lib/mcp-central-session.ts`) calls the note after each accepted token. It skips the call if it noted the same session in the last 5 minutes, times out after 2 s, and never blocks Claude.
  - Live dry run (`dryrun-c18-m81.mjs`, rolled back): 153 ms; a browser token is not noted; the table is closed. Readback after the apply:
    - owners are `eps_mcp_session_owner`;
    - authenticated can execute both functions, anon neither;
    - the table is closed to authenticated;
    - `auth.sessions` still has its 2 policies;
    - 0 rows.
  - Notes start only once the c18 web code is deployed (the live MCP doesn't call the note yet). Until then everyone reads as "not connected".
- **API/MCP parity**: `GET /api/v1/me/claude-connection` and MCP `get_my_claude_connection` (domain DTO, central adapter, fixture store). Contracts were regenerated with `tools/update_c18_claude_connection_contracts.py` (194 tools / 210 operations), plus the generated contracts and the skills reference. `REQUIRED_MIGRATIONS` includes `20261216100000`.
- **Status hook** `components/claude/useClaudeConnection.ts`: one shared answer. It polls every 3 s only while a connect screen is open and the tab is visible. When the Studio can't check, it says so and lets the user continue.
- **Welcome guide** (`onboarding/WelcomeGuide.tsx`, `welcome-plan.ts`, `useWelcomeFacts.ts`):
  - Order: You (photo, read-only email, display name, full name, job title and department required; phone, location and bio optional) → Connect Claude → the 4 tour slides.
  - The profile is saved with row_version; a 409 reloads it. Escape/close stay off until the profile is saved.
  - Later visits ask only for what is missing: the profile if it is incomplete, Claude if not connected and not put off with Later.
  - Guests get no Claude step.
  - Help → Welcome guide replays every step.
- **Other entry points**:
  - the Connect Claude dialog (`claude/ConnectClaudeDialog.tsx`);
  - Help → Connect Claude;
  - the Home checklist item "Connect Claude" (staff, 7 items);
  - the Profile "Claude" card;
  - the project start page, which now uses the real status. The radio toggle, `&claude=` URL param and `eps.claude-connected` localStorage are removed, and so is the self-report "I'm connected" button.
- **Account menu** (`shell/ProfileMenu.tsx`, `styles/claude.css`):
  - A Claude button beside the large photo. It reads the status only when the menu opens.
  - States: not connected = orange ring pulsing every 4 s; connected = green dot with a one-time sparkle. The rays turn 30° on hover.
  - Reduced motion turns all of this off.
  - A matching menu row "Connect Claude" / "Claude · connected" serves the keyboard.
- **Claude mark** `claude/ClaudeMark.tsx`: a placeholder spark until the owner's svg lands; swapping it changes only this file. Used in:
  - Help (Claude prompts, Connect Claude);
  - the Claude prompts sheet + dock;
  - PromptComposer;
  - the start page method card, badge and cheat button;
  - the connect guide/status;
  - the welcome Claude node;
  - the OAuth consent kickers;
  - the checklist;
  - the profile card;
  - the account menu.

  `sparkle` stays where it means non-Claude automation: the guest toast, LogoPanel, ProcessingView suggestions, RoleCastFilters, the tray Generate, BreakdownUpload, SceneBreakdown and the profile prefilled notes.
- Theme tokens `--color-claude*` and `--color-on-success` were added to both theme blocks.

## Evidence (local)
- DB: `tests/db/c18/m81-claude-connection.sql` (v2) on the replica container `eps-c17-clean`: 24/24 checks. The live grants and the m07 policy are mirrored in the test, because the replica lacks them. Earlier v1: 14/14. Covered:
  - own sessions only;
  - another user's are invisible;
  - expired and disabled-client sessions are not counted;
  - anon is refused;
  - grants and the worker guard.

  On its own (without the grant option on `auth`), the migration refuses with `M81_OWNER_GRANTS_NOT_EFFECTIVE` as designed.
- Unit 1060/1060 (with the note throttle test); contracts 13/13; `check_m07_parity.py` PASS; tsc clean; eslint clean on the touched folders.
- e2e:
  - home-ui 10/10;
  - project-overview-start-ui: the Claude tests were rewritten (connected / ticks itself after connecting / cannot check), 4/4;
  - studio-time-zone, processing-ui and presentation-recovery pass again: they had failed because the account menu read the status on every page, and it now reads only when the menu opens.
  - Full suite (434): 418 passed, 6 failed, 10 skipped. Of the 6:
    - frame-ui account menu and foundation acting-user scope were updated for the new behaviour: the menu row "Connect Claude"; a first sign-in fills the required profile, then Later, then Skip tour. Both now pass.
    - breakdown-process "upload asks before reading" was a load flake: 6/6 alone, and it passes on the base.
    - Pre-existing (they fail on the c17 base too): the 2 external-member-access tests and "roles check: one role at a time…".

## Not done / needs the owner
- m81 is live (see above). What's left is a real check on a preview once the c18 web code is deployed: connect claude.ai with a staff account and ask it to list projects. Within about 3 s the welcome step and the account button should show connected.
- Push and preview deploys: the owner's yes.
- The owner's logo file `apps/web/public/brand/claude-mark.svg` (then update `ClaudeMark.tsx` only).
- A real check on the slides preview after m81 is live: connect claude.ai with a staff account; the guide step and account button should turn connected within about 3 s.
- **Guest MCP brainstorm** (no build until the owner decides):
  - A, recommended: the same `/mcp`, with `tools/list` filtered by actor (`McpAuthority.toolset` already shapes the list) and a hard allowlist for external actors.
  - B: a separate `/mcp/guest` with its own OAuth client.
  - C: no Claude for guests.

  Also verify whether a non-everyone.film Google account can finish the OAuth consent today.

## 2026-12-16 Pushed and deployed to previews (owner: "push and deploy")
- Merged c17/cast-search-fix 85ebbc7e (DB files and records only; production = f514b3b5, clean) as 03812a33. Unit 1060/1060. Pushed `origin/c18/welcome-claude`.
- Stage receipt `2026-12-16T13-43-33-088Z-5b1c9ef3` (812 files, 0 private hits; private copies deleted).
- Slides: dpl_8C8fTueTm8EXaq8Tkzbv1GdsVE4z (pilot-7q9zqu6dl). Rollback: `vercel alias set everyone-presentation-pilot-86bamp08x-muhammed-abdelrahman.vercel.app everyone-presentation-slides.vercel.app`.
- Staging: dpl_AYcpcPyqwLyx42sDR1M5DkHNJo7j (pilot-26ff1x9gb). Rollback: `vercel alias set everyone-presentation-pilot-5xh9k3yiy-muhammed-abdelrahman.vercel.app everyone-presentation-staging.vercel.app`.
- Both were deployed with the per-host APP_BASE_URL and MCP overrides.
- Smoke, both: `/` 307, `/sign-in` 200, `/mcp` 401 with its own protected-resource URL, `/api/v1/me/claude-connection` 401 when signed out.
- Production web is unchanged (dpl_G2c1EJA9). Claude's use is noted only through the slides/staging MCP until production gets this code.
- Still to do: a signed-in check on slides (welcome steps; connect claude.ai with the slides client; the account button turns connected).

## 2026-12-16 later: previews now run c19 + c18 (done by the c19 agent-speed session)
- c19 merged c18 0be5a825 into `c19/previews-with-c18` 428ef4f5 (worktree C:\Everyone\EPS-c19-agent-speed), because the c19 migrations change list search and the c17/c18 parser would reject the new fields.
- Slides dpl_7nEaWFra (pilot-rcx7woxol); staging dpl_D5qUtJok (pilot-obl7hb987). The c18-only builds pilot-7q9zqu6dl / pilot-26ff1x9gb are now rollback targets, but only usable before c19's migrations go live.
- Checked: both aliases point to these builds; 428ef4f5 contains 0be5a825; `mcp-central-session.ts` still notes Claude use after the session check (now c19 retry + 60 s cache).
- Production web is c19 only (dpl_nqCAX7Zu), **without c18**. Release c18 to production from `c19/previews-with-c18` (or c18 merged with c19/agent-speed), never from c18 alone.
- c19 migrations follow m81 (previous=20261216100000).
