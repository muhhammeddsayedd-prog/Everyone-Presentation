# 2026-12-06 — Cycle 13: MCP journey layer, phase 3 (journey reads, images, small default toolset), released

Branch `cycle13/mcp-journey`, commit a429fa5b. Owner-approved (all phases).

## What changed

**Journey reads.** Seven tools in `apps/web/lib/journey/*`. They are served by `lib/journey-http.ts` over `/api/v1` and MCP:

| Tool | HTTP |
|---|---|
| find_project | `GET /journey/projects` |
| project_status | `GET /projects/{id}/status` |
| find_people | `GET /workspaces/{id}/people` |
| view_person | `GET /cast-people/{id}` |
| contact_sheet | `GET /contact-sheets` |
| review_digest | `GET /workspaces/{id}/review-digest` |
| wait_for_job | `GET /jobs/{id}/wait` |

- They compose existing operations through the shared dispatcher (`journeyContext` in `lib/mcp.ts`). Every inner call has its own input check, capability gate and output validation, so there is no second business path.
- `/api/v1` uses the same composition (`lib/compose-services.ts`, shared with the MCP route).

**Images.** `lib/journey/images.ts` uses sharp to produce JPEGs of at most 90 KB.
- Contact sheets hold up to 16 numbered 4:5 tiles. The digits are drawn as seven-segment shapes, so the server needs no fonts. Missing pictures become grey tiles.
- MCP sends an image content block, and the JSON keeps only the metadata. HTTP returns base64.
- A person's picture comes from the pinned project portrait, then the archive cover photo, then the first frame.

**Toolsets.**
- The default is 10 tools: `find_operations`, `read_operation` and `run_operation`, plus the 7 journey tools.
- `X-EPS-Toolset: full` lists all 159. `MCP_DEFAULT_TOOLSET=full` (env) restores the old default without a code change.
- Every tool stays callable by name either way.
- `run_operation` derives a stable idempotency key (operation, arguments, person, 10-minute window) when none is sent. `read_operation` refuses operations that change data.

**Sizes.** Measured with `tools/measure_mcp_toolsets.mts`:

| Toolset | Tools | Size | Tokens |
|---|---|---|---|
| default | 10 | 18.1 KB | ~5.2k |
| full | 159 | 598 KB | ~170k |

The default is 97% smaller and within the 48 KB budget.

## Tests
- journey 8/8;
- MCP journey 5/5 (toolsets, HTTP header, escape hatch, capability gate, image block);
- images 2/2;
- unit 772 total, all passing after the mcp-http test was updated to request the full toolset;
- probe: 159 tools, 157 reach a service and 2 are answered by the handler;
- parity PASS;
- tsc and lint clean.

## Deploys
Receipt `2026-12-06T08-16-21-845Z-2dd628fd` (692 files, 0 private hits).

**Staging:** pilot-gy58xlh5q; rollback pilot-8c1tp7fys.

**Production:** `dpl_3ygkvxo5Tp5cMV8Zix9HRRXowzPz` (pilot-5rlj76qhf); rollback pilot-pydoeo38t.
- Smoke, signed out:
  - `/api/v1/journey/projects`, `/api/v1/capabilities` and `/mcp`: 401;
  - pages: 200 or 307.
- The owner's Claude Code connection still calls atomic tools.

## Owner notes
- Claude Code also gets the 10-tool default after its next reconnect. For the full list, add `"headers": { "X-EPS-Toolset": "full" }` to the `everyone-studio` entry in `~/.claude.json`.
- Not verified yet:
  - journey tools against real data (needs a signed-in client: claude.ai or Claude Code after reconnect);
  - whether claude.ai counts image bytes toward its result limit (sheets are kept under 90 KB).

## Next
Phase 4: journey writes (start_presentation, adjust_roles, add_person, cast_people, set_picture, organise_slides, share_with_client, invite_people, reply_to_client), with the UI's client-side logic moved to the service layer.
