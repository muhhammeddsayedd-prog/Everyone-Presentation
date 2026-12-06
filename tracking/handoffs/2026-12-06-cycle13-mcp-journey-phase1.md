# 2026-12-06 — Cycle 13: MCP journey layer, phase 1 (production catch-up), released

Owner approved phase 1 and all later phases on 2026-12-06 ("I approve on phase 1 and all other phases. all of it.").

## Merge
- `cycle13/folder-invite` 7f94bf7b merged into `cycle13/mcp-journey` (fff0d52f). It brings the cast profile redesign, folder teams (m53/m54) and folder invites.
- The phase 0 MCP route structure was kept, with the project-teams service added. Contracts were regenerated; 152 tools.

## Live database (owner tool `Mostafa Database/migration/04-import/apply-migration.mjs`)

| Migration | Dry run | Step | Backup | Result |
|---|---|---|---|---|
| **m52** `20261206160000_m52_prompt_memory` (sha256 8e9a7035…) | worker 12→12; table and role created; authenticated get/update; no anon or PUBLIC; rolled back | `c13_m52`, previous `20261206180000` (out of version order: m53/m54 were already live) | `apply-migration.mjs.bak-2026-12-06-m52` | history 98 |
| **m55** `20261206190000_m55_schema_level` (sha256 9f2df8b3…, commit a0efd8c8) | worker 12→12; authenticated only; a simulated signed-in call reported m52 present and m55 missing; anonymous refused (42501); rolled back. Script: `dryrun-m55.mjs` | `c13_m55` | `apply-migration.mjs.bak-2026-12-06-m55` | **history 99, latest 20261206190000** |

## Web
- **Snapshot:** `.local/m07-pilot/web-source-2026-12-06T07-27-41-868Z-74379825` from a0efd8c8. 683 files, 0 private hits. Receipt `tracking/evidence/m07/controlled-pilot/2026-12-06T07-27-41-868Z-74379825-web-source.json`.
- **Vercel environment:** every variable exists for both Production and Preview (names checked; no values read).

**Staging:** `dpl_2usdHUtx93S255ncFNFwLRwjWwRX` (pilot-9h7ff5p1y), with `APP_BASE_URL` set to the staging origin and `EPS_BUILD_SHA` set.
- Rollback: `vc alias set everyone-presentation-pilot-lgpje7g0i-muhammed-abdelrahman.vercel.app everyone-presentation-staging.vercel.app --scope muhammed-abdelrahman` (previous `dpl_3YGb7TzT…`).
- Smoke, signed out:
  - `/` 307;
  - `/library`, `/profile` and `/api/session` 200;
  - `/api/v1/capabilities` 401.
- `/mcp` answers `MCP_AUTH_CONFIGURATION_REQUIRED` on staging. That is unchanged from the previous staging build: the shared `MCP_RESOURCE_URL` names production.

**Production** `everyone-presentation-pilot.vercel.app`: `dpl_5oJTgiRFvW1JDQEQSzmaM3iHnfUh` (pilot-o2e84ll32), built with `--prod`. It replaces the **2026-11-04** build `dpl_Et3KieHUi9jLZ1iU1cmdSqpAauDY`.
- Rollback: `vc alias set everyone-presentation-pilot-5s9r8lrqz-muhammed-abdelrahman.vercel.app everyone-presentation-pilot.vercel.app --scope muhammed-abdelrahman`.
- Smoke, signed out:
  - `/`: 307;
  - `/library`, `/profile`, `/projects` and `/api/session`: 200;
  - `/api/v1/capabilities`: 401;
  - both `.well-known` documents: 200;
  - `/mcp`: 401, with a correct `WWW-Authenticate` resource_metadata challenge.
- Authenticated, through the owner's existing Claude Code connection: `list_projects` returned live projects.
- `get_capabilities` through that same connection was rejected by the **client**. It validates against the schema it cached before the deploy (top-level `additionalProperties: false`), and the new response has an additive `server` block. A reconnect (`/mcp` → reconnect) refreshes the schema. See the decision note on output schemas.

## Live tools/list diff
- `tools/check_live_mcp.mts` compares the live server with this checkout: names and schema hashes after capability filtering, build SHA and missing migrations.
- It needs an MCP access token for an account. This session cannot read the Claude Code token, so **this run is owner-run and still pending**: `EPS_MCP_TOKEN=<token> node --import tsx tools/check_live_mcp.mts --sha=<a0efd8c8 full sha>`.

## Next
Phase 2: the claude.ai connector client (Supabase OAuth client with the claude.ai callback, binding row, env), verified on production with Claude Code unaffected.
