# 2026-12-06 — Cycle 13: MCP journey layer, phase 6 (hardening), released; remaining work

Commit 8eb89c25 on `cycle13/mcp-journey`. Owner-approved.

## What changed
- **Per-account rate limits** (`lib/rate-limit.ts`):
  - `/api/v1`: 1200 requests per minute;
  - `/mcp`: 300 messages per minute, applied after authentication and before any business call;
  - 429 `RATE_LIMITED` with `Retry-After: 60`;
  - per instance, fixed windows, hashed keys, a bounded table.
- **Unknown routes.** Unknown `/api/v1` routes answer 404 `RESOURCE_NOT_FOUND` (was 503 "pending its implementation milestone"). Signed out, the auth check answers 401 first.
- **Empty query values.** MCP no longer sends them; `cursor=` had been rejected by some handlers and ignored by others.
- **Headers.** Project folder lists use the full `NO_STORE` headers.

## Tests (whole suite, 2026-12-06, Windows)

| Suite | Result |
|---|---|
| unit | 786/786 |
| contracts | 13/13 |
| jobs | 19/19 |
| integrations | 95/96 — the failure is pre-existing (OpenAI SDK timeout classification) |
| worker | 320 pass, 8 skipped |
| central | 230/230 |
| parity | PASS, routing included: 171 tools |
| toolset size | default 22 tools, 24.1 KB, within the 48 KB budget |

## Deploys
Receipt `2026-12-06T10-47-29-934Z-26f958c0`.
- **Production:** `dpl_7YnNpYifQJs1oRwP99erXCYdLukv` (pilot-hkwbj4827); rollback pilot-op1tc2ykt.
- **Staging:** pilot-xx2brz1e7; rollback pilot-9rwxweva9.

## Not done (with reasons) — the remaining backlog
1. **The UI still composes the journey steps itself.** This covers manual add, casting moves, picture pinning, lane series and the retirement preview.
   - Business rules are the same, because they live in the atomic operations and SQL that both paths call.
   - The UI's step-by-step recovery holds the created person and locks the basics, so it never creates a person twice. The journey operations do not yet return per-step progress for a browser that changed its inputs between attempts.
   - Port after the stale slide-editor e2e fixtures are refreshed (`casting-retirement-ui`, `role-order-ui`, which fail on the base too).
2. **Error codes.** `VALIDATION_ERROR`, `VALIDATION_FAILED` and `INVALID_REQUEST` all still mean bad input. The UI branches on codes, so merging them needs a coordinated UI change.
3. **Bounded lists.** Project groups cap at 200 in SQL without a cursor; copies and members have no cursor. Real paging needs a migration. These lists are small in practice.
4. **Phase 5 leftovers.** Worker-based import for tapes over 100 MB, a `candidate_photo` upload purpose, and PDF page previews.
5. **Owner acceptance.**
   - Add the claude.ai org connector (`docs/CLAUDE_CONNECTOR_SETUP.md`).
   - The end-to-end journey from claude.ai: start → brief → people → contact sheet → cast → share → client feedback → export.
   - Token refresh after expiry and revocation.
   - The live tools/list diff: `EPS_MCP_TOKEN=… node --import tsx tools/check_live_mcp.mts`.
6. **Housekeeping.**
   - `cycle13/mcp-journey` is local only: not pushed, no PR.
   - It already contains `cycle13/folder-invite`; it is the line production now runs.
   - Other cycle 13 branches should merge from it before their next production deploy, or they will roll production back.
