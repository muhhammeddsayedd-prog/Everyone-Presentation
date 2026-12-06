# 2026-12-06 — Cycle 13: MCP journey layer, phase 0 (safety net)

Branch `cycle13/mcp-journey` (worktree `D:/Everyone/Presentation/EPS-c13-mcp`), off `cycle13/global-panels` 2cba6cc3. Local only: not pushed, not deployed. Plan: [docs/mcp-journey-layer-plan.md](../../docs/mcp-journey-layer-plan.md).

## What changed

**MCP platform** (`apps/web/app/mcp/route.ts`, `lib/mcp.ts`, `lib/mcp-http.ts`, `lib/mcp-auth.ts`, `lib/mcp-output-validation.ts`):
- The handler and resource gate are built once per process, so the JWKS cache survives between requests. The authorization trace is passed per request.
- Services are composed with `Promise.allSettled`. A factory that throws disables only its own tools, which answer `FEATURE_NOT_IMPLEMENTED`; the failure is logged as `eps.mcp.service_unavailable`.
- One capability read per exchange: the transport's snapshot is passed to the server.
- The transport body cap is now 3 MB + 64 KB (was 96 KB). Each operation keeps its own limit; JSON stays at 64 KB, the profile photo at 3 MB.
- Successful results also carry their data as JSON text, because some clients read only `content`.
- Output checking is lenient in production builds and strict elsewhere; identity and row-version drift always fails.
- Failed tools are logged as `eps.mcp.tool_failed` with fixed fields, including `request_id` and `trace_id`.
- Input validators are compiled on first use.

**Routing safety net:**
- `tools/mcp-route-probe.ts` calls every listed tool through the official SDK client with recording services.
- `tests/server/mcp-every-tool.test.ts` runs it in CI.
- `tools/check_m07_parity.py` runs it too, in a new routing section.
- It found one gap: `package_presentation` was listed but never routed. It leaves MCP (still the Download dialog's HTTP route).

**Contracts** (via `tools/update_cycle13_mcp_phase0_contracts.py`):
- Titles on all 150 tools.
- Descriptions updated: m39 lanes, live links, template range, no Generate step.
- Optional idempotency keys on five update tools.
- OpenAPI: `GET /me/profile/photo` and the PPTX `variant=keynote` query.
- The parity checker counts tools from the catalog.

**Lane regression (web):**
- The removal preview, casting board and scenes asked for `output_type=selection`. Since m39 that returns only people picked for the Selection, so the preview left out unpicked people. They now read `shortlist`.
- The preview and undo copy say "in the Selection" instead of "shortlisted".
- `tests/server/casting-retirement-lanes.test.ts` fails without the fix and passes with it.

**Test runner:**
- `tools/test-css-hooks.mjs` loads `.css` imports as empty modules under Node.
- This fixes `auth-sign-in.test.ts`, which had failed since 13bb9260 and stopped `npm test` before any later suite ran.

**Measurement:** `node --import tsx tools/measure_mcp_toolsets.mts` reports 150 tools, 575.1 KB, ~164k tokens. Largest tools: `update_role` 17.0 KB, `create_role` 10.2 KB, `resize_role_slots` 9.5 KB.

## Tests (2026-12-06, Windows, local)

| Suite | Result |
|---|---|
| unit | 741/741 |
| contracts | 13/13 |
| jobs | 19/19 |
| integrations | 95/96 — the failure is pre-existing (see below) |
| worker | 320 pass, 8 skipped |
| central | 230/230 |
| `tsc --noEmit` | clean |
| `check_m07_parity.py` | PASS, including routing: 150 tools, 148 reach a service, 2 answered by the handler |

**Pre-existing failures, unchanged by this work:**
- `tests/integrations/specs-sdk-errors.test.ts`, "real installed SDK connection timeout class…". It fails identically on untouched `cycle13/global-panels`; it is the OpenAI SDK timeout classification.
- e2e `casting-retirement-ui.spec.ts` (4) and `role-order-ui.spec.ts` (5) fail identically on untouched `cycle13/global-panels`. Their mock lacks routes the redesigned slide editor needs, so the page shows "Slides paused". Their lane mock was updated, but the specs need a fixture refresh.

## Corrections to the audit

- `reorder_workspace` in `specs-http.ts` is a fallback used when casting is not composed, not dead code.
- The annotation items are unchanged by policy (DECISIONS 2026-12-06).
- The new probe gives the per-tool test count.

## Next

**Phase 1 (needs owner approval for each step):**
1. Apply m52 live.
2. Add `eps_schema_level()` and the server info in `get_capabilities`.
3. Deploy cycle 13 plus phase 0 to staging, then production.
4. Run a live tools/list diff.

Phase 3 can start locally in parallel: journey reads, images and the toolset switch.
