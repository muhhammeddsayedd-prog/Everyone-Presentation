# Plan: Everyone Presentation MCP as a Claude-first product surface


## Context

Everyone employees (producers, casting, account people) will use their own Claude (claude.ai web, Desktop, mobile) through a custom connector to our MCP server. Today the server copies `/api/v1` one-to-one: 151 tools and about 630 KB of tool list. Claude can't see images and can't move files. Only Claude Code can sign in, and production is 59 tools behind the repo.

The goal is that an employee adds the connector, signs in, and by talking to Claude takes a project from brief to a live client link and an exported PDF, PowerPoint or Keynote. Along the way Claude looks at the real photos and reads client feedback. The default tool list must be small, production must match the repo, and every tool must be called through MCP in CI.

**Decisions taken in this session:**
- Everyone uses a Claude **Team/Enterprise org**. An org owner adds the connector once with a pre-registered client, so there is no dynamic registration.
- Uploads: **links plus a one-time upload page**.
- Full toolset: **escape-hatch tools**.
- Permissions: **keep the user's own grants and fix the gates**.

The work happens on a new branch `cycle13/mcp-journey` off `cycle13/global-panels` (2cba6cc3), in a new worktree `D:/Everyone/Presentation/EPS-c13-mcp` with its own `npm ci` and no junctioned node_modules.

---

## 1. Audit re-check

**Confirmed in code:**
- `package_presentation` is not routed in `apps/web/lib/mcp.ts`. HTTP routes it at `apps/web/app/api/v1/[...segments]/route.ts:100` through `isPackageRoute` in `lib/package-http.ts:13`.
- The MCP body cap is `maxRequestBodySize: 96*1024` (`lib/mcp-http.ts:112`).
- All 19 services are built eagerly in `app/mcp/route.ts:36-43`.
- The handler is rebuilt per request (`route.ts:45`), so `createRemoteJWKSet` and its cache are rebuilt each time (`mcp-auth.ts:178`).
- 151 tools in the catalog, 92 live.
- `tools/check_m07_parity.py` compares contracts only.
- 167 local MCP, auth and parity tests pass.

**Corrections and additions:**
1. **The parity check is stronger than the audit said.** It imports the runtime `implementedMcpTools` and checks schema hashes. It still can't see dispatch, so the routing gap stands.
2. **The audit undersold the 96 KB cap.** Request bodies over 64 KB are already refused by `readJson` (`lib/http.ts:51`), and `submit_specs` text is capped at 64 KB in SQL (`m02_specs_assets.sql:878`). The profile photo goes through its own 3 MB reader and still dies at 96 KB.
3. **New bug: the lane regression.** Since m39, `output_type=selection` returns only *picked* people, but three components still read it expecting every assignment:
   - `components/casting-retirement.ts:43` (the "what will be removed" preview misses unpicked people)
   - `components/CastingBoard.tsx:94`
   - `components/workspace/scenes/SceneBreakdown.tsx:34`

   They should read `shortlist`. The descriptions of `list_assignments` and `get_workspace_summary` still state the pre-m39 lane rule.
4. **Stale descriptions:**
   - `create_review_link` says links follow the "latest ready version" (they are live since m44/m45).
   - `download_version_pptx` lists templates up to 1.4.3 (current is 1.4.5).
   - `generate_version` points Claude at the broken `package_presentation`.
   - `WF-02-CANDIDATE-SCAN.md` says "no automatic merge" (m30 added auto-merge).
5. **Pagination audit corrected:** `list_project_groups` caps at 200 in SQL with `next_cursor` always null (m42), so results past 200 are silently cut. `list_copies` and `list_project_members` look unbounded.
6. **The single-client sign-in is enforced in about eight places**, not one: the `MCP_AUTH_CLIENT_IDS` env list (at most 32), the hard-coded `LIFECYCLE_CLIENT_ID` in `mcp-auth.ts:47`, the issuer hook, session validation, consent binding, and `eps.mcp_oauth_resources`. A second pre-registered client fits all of these with no redesign.
7. **Zero-grant edge case:** a user with no capability grants gets a token whose session always reads inactive (`eps_validate_own_oauth_session` needs 1–32 capabilities). They need a clear error, not a silent 401 loop.
8. **Specs already accept plain text.** `submit_specs {source_text}` works, so "Claude extracts text from the attached PDF" needs no new backend.

### Where I'd differ from your prompt
- **Base64 or chunked upload doesn't help claude.ai users.** Claude can see an attached file but cannot output its bytes. So base64 is not the upload path; it is only used where *Claude* produces the bytes. The upload paths are: import from link, extracted breakdown text, and a one-time upload page.
- **I would not fix `package_presentation` itself.** The new `export` operation replaces it and the Download dialog moves to `export`. `package_presentation` is dropped from MCP in the same phase, so nothing broken stays listed. The HTTP route stays until the UI no longer calls it.
- **Permissions without new atomic capabilities.**
  - A new `members.manage` capability would touch the issuer hook, the session parser, the 13-value lists in SQL and m47's external set.
  - Instead, member writes are gated by `projects.read AND workspaces.write`. External managers keep working, because they hold `workspaces.write` but never `projects.write`.
  - Own-data writes (profile, prompt memory, onboarding) stay on `projects.read`, but their annotations are made honest.
  - No token migration is needed. New atomic capabilities can come later if you want finer control.
- **Output checking in production: I agree, with a guard.** CI and tests stay strict. In production a mismatch is logged and the data returned, with a `contract_warning` in `_meta`. The exception is when the mismatch is a missing or invalid ID or `row_version`: that still fails, so Claude never writes against a wrong row.

---

## 2. Verified client constraints (Claude docs, MCP spec)

Sources: claude.com/docs/connectors/building (index, authentication, files, mcp-apps), support article 11175166, and the MCP spec 2026-07-28 (authorization, client-registration, server/tools).

**Connection and sign-in:**
- One callback for every hosted surface: `https://claude.ai/api/mcp/auth_callback`. Claude Code uses a loopback address.
- Registration choices are Claude's own client (CIMD), automatic registration (DCR), or *your own OAuth client* (client ID entered in the connector's advanced settings).
- **Supabase Auth has DCR but no CIMD** (supabase/auth#2850). We use "your own OAuth client", added once by the org owner.
- Claude needs a 401 with `WWW-Authenticate: Bearer resource_metadata=…`. The RFC 9728 `resource` must equal the URL as entered, and Claude uses only the first authorization server.
- Claude requires PKCE S256. It adds `offline_access` only if the server's metadata lists it. It refreshes when it gets a 401, or up to 5 minutes before expiry.
- Public clients must rotate refresh tokens and return `invalid_grant` for dead ones. The token endpoint has a 10 s budget, refresh 30 s.
- Claude follows auth specs 2025-03-26, 2025-06-18 and 2025-11-25.

**Tool results and limits:**
- Text and image results are supported, as are text and binary resources. `resource_link` and `structuredContent` are not named.
- Limits are **~150,000 characters per tool result** and **240 s per tool call** on claude.ai and Desktop.
- No tool-search or deferred loading is documented for connectors, so the full tool list costs context on every turn.
- Resource subscriptions and sampling are not supported. MCP Apps (UI) is web-only and org-dependent; not used.

**Files:**
- File transfer (`io.modelcontextprotocol/files`) is **directory connectors only**. Custom connectors added by URL can't send or receive files.
- **Downloads must therefore be plain short-lived links in text.**
- Traffic comes from Anthropic's range `160.79.104.0/21`, on Streamable HTTP over port 443.

**To check by experiment, not assume:**
- Whether image bytes count toward the 150k-character limit. I design for ≤ 90 KB per image result, about 120k base64 characters.
- Whether claude.ai reads `structuredContent`. Every result also carries a compact text summary that Claude can act on alone.

---

## 3. The journey layer

### 3.1 Principles (apply to every journey tool)
- **No MCP-only logic.** Every journey tool is a new service operation in `packages/central` or `apps/web/lib/*` with its own `/api/v1` route, its OpenAPI entry and a catalog entry. The catalog gains `toolset: "journey" | "atomic"`.
- **Logic moves out of components.** Where the logic lives in components today, it moves into the service layer and the UI is switched to call it. This covers:
  - casting moves (`slide-editor/casting-ops.ts`)
  - lane-series pick and find-or-create (`workspace/lanes.ts`, `ProjectMode.tsx:37`, `ShareWorkspace.tsx:63-107`)
  - manual add (`ManualCandidateSheet.tsx:53-83`)
  - frame-to-pin (`ReplacePicture.tsx:142-156`)
  - retirement preview (`casting-retirement.ts`)
  - the download loop (`DownloadDialog.tsx:67-87`)
- **Every tool has:**
  - `title` and a description (purpose, when to use, what to call next), ≤ 500 characters;
  - compact schemas: shared `$defs` and no duplicated nested role or profile schemas. Large objects are referenced by ID and fetched by a separate read;
  - correct `readOnlyHint`, `destructiveHint`, `idempotentHint` and `openWorldHint`;
  - a required `idempotency_key` on writes.
- **Every result has:**
  - a short human text block (what happened, the key IDs);
  - `structuredContent`;
  - `next_actions: [{tool, arguments, why}]`.
- **Long-running work** returns `{job_id, status}` with `next_actions: wait_for_job`. Journey tools may wait up to 30 s themselves before returning; this stays well inside the 240 s limit.

### 3.2 Proposed default toolset (22 tools)

| # | Tool | Purpose / composes | Writes |
|---|---|---|---|
| 1 | `find_project` | Search projects and clients by text or recent activity; returns IDs plus status lines. Composes `listProjects`, `listClients`, home recents. | no |
| 2 | `project_status` | **One read for "where are we"**: project, workspace, roles with open slots and unresolved clarifications, lane counts, live links with unread-feedback counts, active jobs, last export with a fresh/stale flag, and suggested next steps. New service op `getProjectState` (`GET /projects/{id}/state`) composes `getProject`, `getWorkspace`, `workspaceSummary`, lane series, review links, `list_jobs` (active) and the fingerprint comparison from `WorkspaceEditor.tsx:240-252`. | no |
| 3 | `start_presentation` | Takes name, client (existing ID or new name), type (default casting), optional logo, and `brief_text` \| `breakdown_link` \| `upload_id`, plus a starting lane. Creates the project and workspace (create-or-return), submits the specs and returns the `specs_extract` job. New op `startPresentation` (`POST /presentations`) is idempotent across all steps. | yes |
| 4 | `adjust_roles` | One batch of role changes: resolve a clarification, edit facts or requirements or cast filters, change headcount, add or archive a role. `archive`/`reduce` first returns a **retirement preview** (server-side port of `casting-retirement.ts`) and needs `confirm_token` to apply. Composes `create_role`, `update_role`, `resize_role_slots`, `archive_role`. | yes, destructive with confirm |
| 5 | `find_people` | Library search for a role: text, facets, `fits_role` / `fits_any_role`, a per-person fit summary and the reasons someone failed. Composes `search_candidates`, `get_candidate_role_fits`, `get_candidate_facets`, `suggest_candidate_filters`. | no |
| 6 | `view_person` | Profile, facts, appearance suggestions, tapes, the current portrait **as an image** (≤ 768 px), and a list of frame and photo IDs. | no |
| 7 | `contact_sheet` | **One labelled grid image** (numbered tiles, legend in text) of: the people in a role or lane, a list of `candidate_ids`, or one person's frames and photos. At most 16 tiles, 1200 px wide, JPEG ≤ 90 KB. Made with sharp in the web runtime (see 4.1). | no |
| 8 | `add_person` | Facts, profile fields, optional `photo_links[]`, `video_link` or `upload_id`, `role_id`, slot and lane. Creates the person, sets the profile and adds them to the workspace, with the requirements-override confirmation built in. It starts media import and scan jobs, creates the assignment when a role is given, and returns `duplicates[]` from auto-merge or name match. New op `addPerson` (port of ManualCandidateSheet). | yes |
| 9 | `bring_in_file` | Attach a file from a link or a one-time upload: a breakdown, logo, tape for an existing person, photo or supporting file. With no link it returns a **one-time upload page URL** for the user. New ops `importFromLink` and `createUploadLink`. | yes |
| 10 | `cast_people` | A list of moves, each `{person, role/slot, lane: shortlist\|selection\|final, position: main\|backup\|option, remove?}`. Server-side port of `casting-ops.ts` (place, move, bring into lane, clear main), done as one set of moves with row-version fencing. Returns the new lane state and an undo token. | yes (remove is destructive) |
| 11 | `set_picture` | Pick a portrait from a photo, a frame, or **a video timestamp** (extracts the frame server-side, then pins it), plus crop or automatic framing. New op `setPortrait`: the frame-extraction job returns the new frame `asset_id`, so the ±40 ms matching moves server-side. | yes |
| 12 | `organise_slides` | Hide or show, reorder, group into copies or ungroup. Composes `set_slides_hidden`, `reorder_workspace`, copies ops (port of `copy-ops.ts`). | yes |
| 13 | `share_with_client` | Takes a lane, plus expiry (default 30 days, at most 180, or never with confirmation), label, downloads on/off and feedback visibility. Gets or creates the lane's series server-side (port of `laneSeries` / `ensureLaneSeries`), then creates, holds, rotates or revokes the live link. Returns the link. | yes (revoke destructive) |
| 14 | `invite_people` | `emails[]`, role (viewer, editor, manager), access expiry or never, message. Calls `invite_to_project` for each email; returns results per email, with internal/external decided by email domain. | yes |
| 15 | `review_digest` | **One read of client feedback for a lane or link:** per person likes, dislikes, comments, availability answers and staff picks, newest first, with `since` filtering. New op `reviewDigest`, aggregating `list_person_feedback` across the lane's series and snapshots. | no |
| 16 | `reply_to_client` | Reply to a comment, set a staff pick, answer availability. Composes `create_person_comment`, `set_staff_pick`, `answer_availability` (the last two gain row versions and idempotency keys). | yes |
| 17 | `export` | Takes a lane (or copy) and `format: pdf\|pptx\|keynote`. New op `exportPresentation` (`POST /workspaces/{id}/exports`) runs the package flow server-side: it gets or creates the series, checks blockers, waits for the fit job and starts the render. Fingerprint reuse comes from m46. It returns a ready **signed download link**, or a job ID. The Download dialog is switched to this op. | yes, idempotent |
| 18 | `check_export` | What the client will see in an export: slide outline (people, fields, pictures), issues and overflows from `get_workspace_review` and `get_version`, and optionally a contact sheet of the slides' portraits. Slide images (first N pages rasterized by the worker) come later in phase 5b. | no |
| 19 | `wait_for_job` | **The one polling path.** Takes `job_id` and `wait_seconds` (≤ 45). It long-polls `get_job` and then turns the finished job into a journey result: specs → roles created and clarifications; scan → person and duplicates; frame extract → frame IDs; render → download link. Each comes with `next_actions`. | no |
| 20 | `find_operations` | Searches the full atomic catalog (name, title, description, area) and returns name, description and input schema for the matches. | no |
| 21 | `read_operation` | Calls any **read-only** atomic tool by name. Same AJV input check, capability gate and dispatch (`invokeMcpTool`). | no |
| 22 | `run_operation` | Calls any atomic **write** tool by name. Marked destructive so Claude asks for confirmation. Same gates. | yes |

**How the toolset is chosen:**
- The default `tools/list` is the 22 tools above.
- A client sending the header `X-EPS-Toolset: full` gets journey plus all atomic tools. This header can be set in Claude Code's MCP config.
- No change to OAuth: the resource stays `/mcp`, and capability filtering applies to both sets.

**Size target:** measured by a new script (`tools/measure_mcp_toolsets.mjs`, JSON bytes of `tools/list`, tokens ≈ bytes / 3.6 for JSON).

| | Size | Estimated tokens |
|---|---|---|
| Before | ≈ 630 KB | ≈ 175k |
| Target, default list | ≤ 40 KB | ≤ 11k |

The script fails CI if the default list grows past 48 KB.

### 3.3 The full (atomic) set also gets cleaned up
- Titles on every tool.
- Fixed annotations:
  - `get_candidate_facets` becomes not read-only (it is a POST);
  - `update_project` becomes not destructive;
  - `hold_review_link` and `set_slides_hidden` become destructive.
- Stale descriptions fixed (lanes, live links, templates, Generate).
- Optional `idempotency_key` on `update_workspace`, `update_specs`, `update_role`, `update_slot` and `update_audience_preset`; the services already accept it.
- Row version and idempotency key on `set_staff_pick`, `answer_availability` and `hold_review_link`.
- Schemas shrunk with shared `$defs`; the role tools are 10–18 KB today.
- `generate_version` and `package_presentation` removed from MCP once `export` ships.

---

## 4. Files: seeing and moving content

### 4.1 Seeing images
- **New module `apps/web/lib/mcp-images.ts`** uses `sharp` (already a web dependency, 0.35.5): `.rotate().resize()`, then JPEG at quality 72, stepping quality down until the image is ≤ 90 KB.
- **Image sources:**
  - archive photos: the existing `thumb_asset_id`, for cheap reads;
  - video frames: the full-size JPEGs (≤ 2 MiB) the worker produces, downloaded through the existing integrity-checked readers (`studio.getMediaContent`, `candidate-photos.ts`);
  - version media.
- **Contact sheets:**
  - tiles are fetched with concurrency 4 into a 16-tile cap and composited onto a grid;
  - **tile numbers are drawn as built-in SVG path glyphs, not font text.** Vercel images may lack fonts, and librsvg font fallback is unreliable;
  - names go in the text legend.
- **Caching and cost:** per-instance LRU of 64 tiles. A later improvement is storing 384 px frame derivatives through the worker (`candidate_media.preview_asset_id` exists but nothing fills it).
- **MCP result shape:** `content: [{type:'image', data, mimeType:'image/jpeg'}, {type:'text', …}]`. The output schema validates only `structuredContent`, so `invokeMcpTool` gains a pass-through for extra content blocks.

### 4.2 Reading our outputs
- `check_export` returns the slide outline as structured text from `get_version` (`slides[]`, `render_context`) plus review issues and fit overflows.
- Phase 5b adds `preview_pages`: the worker already has Poppler (`Dockerfile.pdf-raster`). It rasterizes the first 6 pages to small JPEGs, which come back as one contact sheet.

### 4.3 Giving the user a download
- New route `GET /d/{token}`. The token is HMAC-signed, scoped to one file (version and format), lasts 60 minutes, and carries the requester's principal ID for audit. It uses the same approach as the existing review-media grants (`mint_review_media_grant`).
- **PDF** streams from storage.
- **PPTX and Keynote** are built on demand by the existing `presentation-pptx.ts` when the link is hit, then streamed. Keynote stays the PPTX variant with Keynote metadata, which Keynote opens natively. A real `.key` file is out of scope.
- The link is returned in text (`export`, `wait_for_job`) for the user to click. Claude itself never needs it.

### 4.4 Uploading (custom connectors can't receive chat files)
1. **Breakdown as text.** Claude reads the attached PDF in chat and sends `brief_text` (≤ 64 KB, the existing `submit_specs {source_text}`).
2. **Import from link.** New op `importFromLink {url, purpose, target}`:
   - **Allowed sources:** any `https` URL, Google Drive "anyone with the link" files (`/file/d/{id}` rewritten to the download endpoint), and Dropbox `?dl=1`.
   - **SSRF guards:** resolve DNS and refuse private, loopback, link-local and metadata IPs, pinned to the resolved address. No redirects except a small, re-checked hop limit. Content-Type and size are capped by purpose using the existing limits (logo 5 MiB, specs 20 MiB, support 20 MiB, video 256 MiB).
   - **Images and documents** (≤ 20 MiB) are fetched in the web function. They go through the server-side write pattern already in `central-logo-probe.ts:160-181`: create the upload session, PUT to the signed URL, then `complete_upload`, all with the user's own client. The existing integrity checks then run unchanged (sharp decode, `verifySpecsOriginal`, `verifyCandidateSupportOriginal`).
   - **Videos** become a new worker job stage `import_remote` (the worker already runs FFmpeg and streams large files). It writes over TUS, then hands off to the normal `candidate_scan`. No FFmpeg or large files in web handlers.
3. **One-time upload page.**
   - `createUploadLink {purpose, target}` returns `https://…/u/{token}`.
   - The token is single-use, lasts 30 minutes, and is bound to the principal, workspace and person.
   - The page is minimal: drop zone, progress, done. It reuses the existing browser upload clients (`file-source-intake.ts`, `resumable-transfer.ts`) and needs the user's normal Studio sign-in (the same browser where they approved the connector).
   - The page reports done, and `wait_for_job` or `project_status` picks the upload up.
4. **Candidate photos:**
   - New upload purpose `candidate_photo` (JPEG, PNG or WebP ≤ 10 MiB, re-encoded to JPEG ≤ 4096 px plus a 384 px thumbnail in a new bucket path);
   - an RPC to attach it as a person photo;
   - the archive bucket stays service-write-only.
5. **Body limits per route** replace the single 96 KB cap. The MCP transport reads at most the largest per-tool limit (3 MB, for the profile photo, where Claude-produced bytes make sense). The handler then applies each tool's own limit, set in the catalog as `x-max-body-bytes`. Other JSON stays at 64 KB.

---

## 5. Sign-in for claude.ai, Desktop and mobile (finishes M07 for connectors)

1. **New public Supabase OAuth client** "Claude (Everyone org)": PKCE S256, redirect `https://claude.ai/api/mcp/auth_callback`, scopes `openid` (plus `offline_access` if Supabase needs it to issue refresh tokens; confirm in staging). It is created with the existing operator script pattern (`development/m07/controlled-pilot/hosted-oauth-client-final31.py`) as a new script. **This changes production config, so it needs your approval.**
2. **Bind the new client** with a row in `eps.mcp_oauth_resources` for `(…/mcp, new_client_id)`, and add it to `MCP_AUTH_CLIENT_IDS` (production env, **approval**). The issuer hook, session check, consent binding and capability check work unchanged for a second client.
3. **App changes:**
   - generalize the hard-coded `LIFECYCLE_CLIENT_ID` logging to all approved clients;
   - list `offline_access` in our metadata mirror if step 1 needs it (`mcp-auth.ts:139-144`);
   - consent page shows "Claude" and the claude.ai callback;
   - a clear consent error for zero-grant users.
4. **Org owner setup doc** (`docs/CLAUDE_CONNECTOR_SETUP.md`): Claude org settings → Connectors → add custom connector → URL `https://everyone-presentation-pilot.vercel.app/mcp` → advanced settings → client ID. Employees then click Connect and sign in with Google (`@everyone.film`, auto-enrolled by m36).
5. **Strictness kept:** every existing auth check is unchanged (PKCE, `jwtVerify` with issuer, audience and required claims, the delegation claim check, the live session RPC, principal binding, and DB-level `eps.has_capability` → `mcp_token_permits_capability`). Dynamic registration stays off at Supabase.
6. **Acceptance:** connect from claude.ai web, Desktop and mobile. Then an access token expires and is refreshed with rotation; after sign-out the refresh token is refused; a revoked grant drops the matching tools within one call.

---

## 6. Platform fixes (folded into phases)

**Resilience and performance:**
- Create the handler and resource gate once at module scope in `app/mcp/route.ts`; the JWKS cache survives.
- Services become lazy getters. A throwing factory makes only its own tools return `FEATURE_NOT_IMPLEMENTED` (logged), and the optional-service filters in `implementedMcpTools` start working.
- One capability lookup per exchange: `mcp-http.ts` fetches it and passes it to `createStudioMcpServer`, so there are no extra lookups in `tools/list` or `tools/call`.
- Compile AJV validators lazily.

**Deploy parity:**
- `get_capabilities` adds `server: {build_sha, contract, migration_level, required_migration, tool_counts: {journey, atomic}}`. This is an additive schema change.
- `build_sha` comes from an `EPS_BUILD_SHA` env set by `stage-web.mjs`.
- Migration level comes from a new read-only, security-definer RPC `eps_schema_level()` returning the latest `schema_migrations` version (additive migration; local first, live with approval).
- New `tools/check_live_mcp.mjs`, run after each deploy:
  - connects with a real token (operator-run);
  - diffs live `tools/list` names, schema hashes and counts against the repo manifest;
  - fails if `migration_level < required_migration` (e.g. m52).

**Testing:**
- **New `tests/server/mcp-every-tool.test.ts`:** each catalog tool (journey and atomic) is called through the official SDK client over the in-memory transport (pattern: `tests/server/mcp.test.ts:131-142`).
  - Recording stand-in services check that the call reached its service method (the earlier probe approach).
  - A fixture table holds valid example inputs per tool; a new tool without a fixture fails the build.
- `check_m07_parity.py` gains a **routing** section. It runs the real dispatcher in a dry-run and asserts every tool reaches a non-default branch. The hard-coded 151 becomes a manifest count.

**Observability:**
- An MCP tool failure log (fixed fields: tool, code, status, `request_id`, `trace_id`, principal hash). The tool `request_id` is derived from the route's `traceId`.
- In-memory per-principal rate limits (per-instance, like `createGuestRateLimiter` in `guest-http.ts:98`) on `/mcp` and `/api/v1`, returning 429 with `Retry-After`.

**Consistency:**
- Errors: `VALIDATION_FAILED` is the one bad-input code (`VALIDATION_ERROR` and `INVALID_REQUEST` become aliases, with a deprecation note in OpenAPI). Unknown routes return 404 and wrong methods 405.
- Paging: one `page {next_cursor, limit}` shape. Empty cursors are treated as absent. `list_project_groups`, `list_copies` and `list_project_members` get real cursors.
- `NO_STORE` headers on project-folders.

**Low-severity items:**
- OpenAPI: `GET /me/profile/photo` and the PPTX `variant=keynote` option.
- Dead `reorder_workspace` in `specs-http.ts:44` removed.
- The output-check production mode described in section 1.

**Permissions:** member writes gated by `projects.read AND workspaces.write`; own-data writes keep `projects.read` with honest annotations (section 1).

---

## 7. Phases (each ships alone, with tests and a rollback)

Every phase ends with these gates:
- `npm test`, the full suite;
- `check_m07_parity.py` (routing included from phase 0);
- `tools/measure_mcp_toolsets.mjs`;
- the relevant Playwright e2e specs for any UI change.

Then a summary to you. Small commits; no push or PR unless you ask.

**Phase 0: Safety net and quick fixes (no product change)**
- Every-tool MCP transport test, the routing parity check and the toolset size measurement.
- Module-level handler, lazy services, one capability lookup per exchange.
- Body limits per route (fixes the profile photo).
- MCP failure logging and trace link.
- Annotations, stale descriptions, idempotency and row-version fields.
- OpenAPI gaps, dead code.
- **Lane regression fix** in the three components, with an e2e test.
- Production-mode output checking.

*Rollback:* revert the commits; no migrations.

**Phase 1: Production catch-up — your approval needed for each step**
- Apply m52 live with the owner migration tool.
- Additive migration `eps_schema_level()`; `get_capabilities` server info.
- Deploy cycle 13 plus phase 0 to staging, then production (with `APP_BASE_URL` set per alias).
- Run `check_live_mcp.mjs` and confirm 151 tools live.

*Rollback:* `vc alias set` to the previous deployment (recorded first). m52 and `eps_schema_level` are additive and can stay.

**Phase 2: Claude.ai connector sign-in — approval needed for the Supabase client and production env**
- Section 5 items 1–4. Verified on staging first: a staging OAuth resource and client, so production isn't touched until it works.
- Acceptance from claude.ai web, Desktop and mobile with the current 151 tools.

*Rollback:* disable the `mcp_oauth_resources` row and remove the client ID from env; Claude Code access is unaffected.

**Phase 3: Journey reads, images and the toolset switch**
- New service ops and routes: `getProjectState`, `reviewDigest`, `contactSheet` / `viewPerson` images, `wait_for_job` long-poll.
- Tools `find_project`, `project_status`, `find_people`, `view_person`, `contact_sheet`, `review_digest`, `wait_for_job`, plus `find_operations`, `read_operation` and `run_operation`.
- Default toolset switched to journey, with the header opt-in for the full set.
- Size measured before and after.
- Real claude.ai test of the image size limits.

*Rollback:* an env flag `MCP_DEFAULT_TOOLSET=atomic` restores the old list without a redeploy of code paths.

**Phase 4: Journey writes**
- Service-layer ports with matching `/api/v1` routes: `startPresentation`, `addPerson`, casting moves, `setPortrait` (frame extraction returns the asset ID), lane-series get-or-create, retirement preview, copies moves.
- UI switched to the new service ops wherever it composed them client-side, so there is no duplicate logic.
- Tools `start_presentation`, `adjust_roles`, `add_person`, `cast_people`, `set_picture`, `organise_slides`, `share_with_client`, `invite_people`, `reply_to_client`.

*Rollback:* revert the commits; the UI ports are separate commits and revert on their own. No migrations unless a confirm-token table is needed; if so, it is additive.

**Phase 5: Files and export**
- `importFromLink` (web for small files, plus the worker `import_remote` stage for video), the upload page `/u/{token}`, the `candidate_photo` purpose with its migration and bucket path.
- `/d/{token}` download links.
- `exportPresentation`, with the Download dialog switched to it.
- Tools `bring_in_file`, `export`, `check_export`.
- `generate_version` and `package_presentation` dropped from MCP.
- 5b: page previews.
- Worker deploy and the photo migration need **your approval** for live.

*Rollback:* flags `MCP_IMPORT_ENABLED` and `EXPORT_V2` (the Download dialog falls back to the package route, which stays in place); migrations are additive.

**Phase 6: Consistency and hardening**
- Error codes, paging, 404/405, rate limits, member-write gates, the `list_*` bounds.
- Tool-description review against real Claude transcripts.
- Full release proof (the "done" journey below) on production.

*Rollback:* revert the commits; the error-code aliases keep old clients working.

---

## 8. Verification ("done")

1. **CI:** every tool (journey and atomic) is called through the MCP transport. Parity covers contracts and routing. The default toolset is ≤ 48 KB.
2. **After each deploy:** `check_live_mcp.mjs` shows live = repo (tool names and hashes, build SHA, migration level ≥ required).
3. **Manual acceptance from claude.ai** with a real Everyone account (recorded in `tracking/evidence/`):
   - add the connector (org), sign in;
   - "Start a presentation for <client> from this breakdown" (PDF attached → text);
   - Claude shows the roles;
   - add 3 people from Drive links;
   - `contact_sheet` for a role → Claude names who it picked and why;
   - cast into Selection;
   - `share_with_client` (30-day link);
   - a guest Likes and Comments in the fullscreen view;
   - `review_digest` shows it;
   - `export` as PDF and as PowerPoint → the user clicks the links;
   - `check_export` confirms the slides.
   - Then let the token expire, confirm the refresh works, and revoke.
4. **The web UI e2e suite passes**, including the Download, Share, casting and retirement flows switched to the new service ops.

## Critical files
- **MCP core:** `apps/web/app/mcp/route.ts`, `apps/web/lib/mcp.ts`, `mcp-http.ts`, `mcp-auth.ts`, `mcp-auth-config.ts`, `mcp-capabilities.ts`, `mcp-output-validation.ts`; new `mcp-images.ts`, `mcp-journey.ts`.
- **HTTP:** `apps/web/app/api/v1/[...segments]/route.ts`, `lib/http.ts`, `lib/package-http.ts`, `lib/presentation-pptx.ts`; new `journey-http.ts`, `import-http.ts`, `download-link-http.ts`.
- **Services:** `packages/central/src/{studio,casting,presentation,guest-reviews,candidates,members}.ts`, `packages/domain`.
- **Worker:** new `import_remote` stage in `apps/worker/src`.
- **Contracts and tooling:** `contracts/{openapi.yaml,mcp-tool-catalog.json,operation-parity.json}` via a new `tools/update_cycle13_journey_contracts.py`; `tools/check_m07_parity.py`, `tools/generate_runtime_contracts.py`; new `tools/measure_mcp_toolsets.mjs`, `tools/check_live_mcp.mjs`.
- **UI ports:** `slide-editor/{casting-ops,copy-ops,DownloadDialog,ReplacePicture}.tsx|ts`, `ManualCandidateSheet.tsx`, `casting-retirement.ts`, `workspace/lanes.ts`, `share/ShareWorkspace.tsx`, `CastingBoard.tsx`, `workspace/scenes/SceneBreakdown.tsx`.
- **Tests:** `tests/server/mcp-every-tool.test.ts` (new), `tests/fixtures/mcp-capabilities.ts`, the existing `tests/server/mcp*.test.ts`.
- **Tracking and docs:** `PROGRESS.md`, `tracking/progress.json`, `tracking/HANDOFF.md`, `tracking/DECISIONS.md`.
