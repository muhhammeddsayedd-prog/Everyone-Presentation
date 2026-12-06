# 2026-12-06 — Cycle 13: MCP journey layer, phase 2 (claude.ai connector sign-in)

Owner-approved (all phases). Branch `cycle13/mcp-journey`.

## Findings
- **Claude's hosted surfaces add `offline_access`.** They ask for `openid` (our 401 challenge) and append `offline_access`, because the central issuer advertises it. The consent binding (SQL) and the app's consent parser accepted exactly `openid`, so a claude.ai sign-in would have stopped at consent. Claude Code avoided this only because its config points at our metadata mirror.
- **Supabase's issuer metadata advertises a `registration_endpoint`.** Live Supabase has two confidential "kylon" OAuth clients (callback `https://app.kylon.io/api/auth/callback/remote-mcp`), created outside this repo. They have no `eps.mcp_oauth_resources` binding, so they get no Studio delegation and cannot use the Studio MCP. **Owner:** confirm whether dynamic registration should stay enabled at Supabase.
- **Zero-grant accounts.** Such an account would get a delegated session that can never validate, which shows up as a silent 401 loop in Claude. Consent now refuses it with STUDIO_ACCESS_REQUIRED.

## Changes
- **m56** `20261206200000_m56_consent_offline_access` (5e19acac, sha256 d2b6663a…): the consent binding accepts `openid`, `openid offline_access` or `offline_access openid`; nothing else.
  - Dry run, rolled back: the patch is present and exact-openid is gone; owner, ACL and the security-definer flag are unchanged; worker 12→12; a second run is refused.
  - Applied with step `c13_m56` (backup `.bak-2026-12-06-m56`). **History 100, latest 20261206200000.**
- **App:**
  - The consent parser and contract accept the two scope sets, and the consent page explains "Stay connected".
  - STUDIO_ACCESS_REQUIRED for accounts without capabilities.
  - Verified-token logging covers every approved client.
- **OAuth client:** `create-claude-ai-client.mjs` (Admin API; the service key is held in memory only) created the public PKCE client **`b5c75c25-bda1-41a4-a0bd-d4d139e26931`**, redirect `https://claude.ai/api/mcp/auth_callback`, grants authorization_code and refresh_token.
- **Binding:** `bind-claude-ai-client.mjs` checked the client, the hook isolation and the registry's forced RLS, then inserted one enabled row for `(…/mcp, b5c75c25…)`.
- **Vercel:** `MCP_AUTH_CLIENT_IDS` is now `f2acafd5…,b5c75c25…` for Production and Preview. It was one shared record before; it is now one record per environment.
- **Docs:** `docs/CLAUDE_CONNECTOR_SETUP.md` covers the org-owner and employee steps.

## Deploys (from 25e06755)
Receipt `tracking/evidence/m07/controlled-pilot/2026-12-06T07-45-23-356Z-a48f2edc-web-source.json` (683 files, 0 private hits).

**Production:** `dpl_4PvwYk7Up3wJX7WPE6dWEz5EsnLR` (pilot-pydoeo38t).
- Rollbacks: pilot-o2e84ll32 (phase 1 build) or pilot-5s9r8lrqz (2026-11-04).
- `/mcp` answers 401, so the two-client allow-list parsed.
- The owner's Claude Code connection still works (`list_projects`).

**Staging:** `dpl_89EfchW8PsmzhzCsxdCYGHH6Ggx6` (pilot-8c1tp7fys); rollback pilot-9h7ff5p1y.

## Tests
- consent: 43/43, including offline_access accepted, other scope sets refused, and the no-access case;
- verified-token trace: 7/7;
- server-info: 4/4.

## Not verified yet (owner action)
- **claude.ai acceptance:**
  - the org owner adds the connector with client ID `b5c75c25…`;
  - an employee connects on web, Desktop and mobile;
  - then a token refresh after expiry, a refusal after sign-out, and a revoked grant.
- **Live tools/list diff:** `tools/check_live_mcp.mts` needs a token.
