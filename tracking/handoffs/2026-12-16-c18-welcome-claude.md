# c18 — Welcome setup + Claude everywhere (2026-12-16)

Branch `c18/welcome-claude` (worktree `C:\Everyone\EPS-c18-welcome-claude`) off `c17/cast-search-fix` fbf8d81b. Local commits only: nothing pushed, deployed or applied live.

## What the owner asked
1. The welcome guide should first let a new user confirm their profile (name, email, job title, the rest), then connect Claude, and only then show the app tour. Connect Claude on the project start page stays.
2. A Claude-logo icon button with an animation beside the profile picture in the account menu, and the Claude logo wherever Claude is mentioned.

Owner decisions: the profile is required; Claude can be "Later", which leaves a Home checklist item; a real check from the server (migration); core + optional fields; the button goes inside the account menu; the owner drops the logo file at `apps/web/public/brand/claude-mark.svg`. Guests: needs a guest-MCP brainstorm first (below).

## Built
- **m81** `supabase/migrations/20261216100000_m81_my_claude_connection.sql`: `public.eps_get_my_claude_connection()` → `{connected, sessions}`. It counts the caller's own live `auth.sessions` rows whose `oauth_client_id` is an enabled client in `eps.mcp_oauth_resources`. It runs through a no-login owner role `eps_claude_link_owner` (column grants + 2 RLS policies) and has a grant self-check (`M81_OWNER_GRANTS_NOT_EFFECTIVE`). Execute goes to authenticated only, with the worker guard.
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
- DB: `tests/db/c18/m81-claude-connection.sql` on the replica container `eps-c17-clean`: 14/14 checks. Covered:
  - own sessions only;
  - another user's are invisible;
  - expired and disabled-client sessions are not counted;
  - anon is refused;
  - grants and the worker guard.

  On its own (without the grant option on `auth`), the migration refuses with `M81_OWNER_GRANTS_NOT_EFFECTIVE` as designed.
- Unit 1059/1059; contracts 13/13; `check_m07_parity.py` PASS; tsc clean; eslint clean on the touched folders.
- e2e:
  - home-ui 10/10;
  - project-overview-start-ui: the Claude tests were rewritten (connected / ticks itself after connecting / cannot check), 4/4;
  - studio-time-zone, processing-ui and presentation-recovery pass again: they had failed because the account menu read the status on every page, and it now reads only when the menu opens.
  - Full suite (434): 418 passed, 6 failed, 10 skipped. Of the 6:
    - frame-ui account menu and foundation acting-user scope were updated for the new behaviour: the menu row "Connect Claude"; a first sign-in fills the required profile, then Later, then Skip tour. Both now pass.
    - breakdown-process "upload asks before reading" was a load flake: 6/6 alone, and it passes on the base.
    - Pre-existing (they fail on the c17 base too): the 2 external-member-access tests and "roles check: one role at a time…".

## Not done / needs the owner
- **m81 live**: apply it, then check the live grant (does postgres hold the grant option on `auth` in production? The replica's postgres doesn't). A read-only live check was blocked in this session. Each step needs the owner's yes.
- Push and preview deploys: the owner's yes.
- The owner's logo file `apps/web/public/brand/claude-mark.svg` (then update `ClaudeMark.tsx` only).
- A real check on the slides preview after m81 is live: connect claude.ai with a staff account; the guide step and account button should turn connected within about 3 s.
- **Guest MCP brainstorm** (no build until the owner decides):
  - A, recommended: the same `/mcp`, with `tools/list` filtered by actor (`McpAuthority.toolset` already shapes the list) and a hard allowlist for external actors.
  - B: a separate `/mcp/guest` with its own OAuth client.
  - C: no Claude for guests.

  Also verify whether a non-everyone.film Google account can finish the OAuth consent today.
