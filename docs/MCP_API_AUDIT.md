# MCP and API audit — 2026-12-06

**Scope:** the Claude connector (`/mcp`) and the HTTP API (`/api/v1`) as built on `cycle13/mcp-journey` at `67b5833a`, which is what production runs. Fixes are on branch `cycle13/claude-skills`; they are **not deployed**.

**Outputs:**
- this report;
- the fixes listed in §6;
- the Claude skills in `claude-skills/`.

**How the audit was done:**
- read the code in `apps/web/lib/mcp*.ts`, `apps/web/lib/journey/*`, `apps/web/app/api/v1`, `packages/central/src` and the contracts;
- ran a read-only check of the live connector: `find_project`, `project_status`, `find_operations`.

---

## 1. Architecture

| Part | Where | Notes |
|---|---|---|
| MCP route | `apps/web/app/mcp/route.ts` | Stateless streamable HTTP. `maxDuration` 180 s (client limit about 240 s). Body cap 3 MB + 64 KB. |
| Server | `apps/web/lib/mcp.ts` | One server per exchange. No `instructions`, prompts or resources, so the tool descriptions (and now the skills) are Claude's only guidance. |
| Dispatch | `operationResponse` | Every tool becomes an internal `/api/v1` request to the same handlers as the web app: AJV input check, capability gate, output contract check. |
| Journey tools | `apps/web/lib/journey/*`, `journey-http.ts` | Compose atomic operations through `journeyContext`. Each step is re-checked and gets its own idempotency key derived from the caller's key. |
| HTTP API | `apps/web/app/api/v1/[...segments]/route.ts` | Guest routes, then invitations, then same-origin, then rate limit, then journey and domain handlers. Unknown paths get 404. |
| Auth | `mcp-auth.ts` | Supabase OAuth 2.1, public PKCE clients (claude.ai `b5c75c25…`, Claude Code `f2acafd5…`). Live session check on every request. Effective capabilities = delegated ∩ live grants. The actor always comes from the token. |
| Limits | `rate-limit.ts` | MCP 300 messages/min and API 1200/min, per account and per instance. JSON bodies ≤64 KB. Images ≤90 KB JPEG. |

### Toolsets

- **default** (what claude.ai sees): 22 tools, about 24 KB. That is 19 journey tools plus `find_operations`, `read_operation` and `run_operation`.
  - *Cycle 15 update:* the default toolset is now 26 tools: 23 journey tools (adding `cast_slot`, `set_notes`, `archive_project` and `label_project`) plus the 3 escape-hatch tools. The catalog has 192 tools (169 operations + 23 journey).
- **full** (header `X-EPS-Toolset: full`, or `MCP_DEFAULT_TOOLSET=full`): 173 tools.
- Every tool can be called by name in either toolset.
- Contracts:
  - `contracts/mcp-tool-catalog.json`: 154 atomic operations + 19 journey tools.
  - `contracts/openapi.yaml`: 216 operation IDs, including guest operations, worker callbacks and byte-returning routes, which MCP leaves out.

## 2. The default toolset

| Tool | Reads/changes | Needs | Purpose |
|---|---|---|---|
| `find_project` | read | projects.read | Projects by name or client (≤25, no paging) |
| `project_status` | read | projects.read | Roles + slots, lanes, live links + feedback, jobs, next steps |
| `find_people` | read | cast.read | Library search for a role, with fit, missing and unknown |
| `view_person` | read | cast.read | One person and their current picture as an image |
| `contact_sheet` | read | workspaces.read OR cast.read | Numbered grid image (≤16) with a legend |
| `review_digest` | read | workspaces.read | Client feedback per person |
| `wait_for_job` | read | operations.read OR workspace read | Long-poll ≤45 s with outcome and next step |
| `check_export` | read | workspaces.read | Slides of a saved export, freshness, picture grid |
| `start_presentation` | change | workspaces.write | Project + workspace + brief reading |
| `adjust_roles` | change | workspaces.write | Batch role changes; removals need `confirm_token` |
| `add_person` | change | workspaces.write AND cast.read | New library person from given facts, added and placed |
| `cast_people` | change | workspaces.write AND cast.read | ≤30 placement, lane, position and remove moves |
| `set_picture` | change | workspaces.write AND cast.read | Pin photo, frame or tape moment, with crop |
| `organise_slides` | change | workspaces.write | Hide/show slots, role order |
| `share_with_client` | change | review_links.manage | Create, hold, release, rotate or revoke live client links |
| `invite_people` | change | projects.read AND workspaces.write | ≤20 project invitations |
| `reply_to_client` | change | workspaces.write | Comment/reply, staff pick, availability |
| `export` | change | presentations.generate | PDF/PPTX/Keynote; session-bound `/download/{version}` link |
| `bring_in_file` | change | workspaces.write | Import from Drive, Dropbox or https link, or return the upload page |

Full parameters and pitfalls: `claude-skills/everyone-studio/references/tools.md`.

## 3. The 154 atomic operations

There is a generated, complete list grouped by area: `claude-skills/everyone-studio-operations/references/operations.md`, built by `tools/build_claude_skills_reference.py`. The areas:

| Area | Operations |
|---|---|
| Projects, home, profile | 23 |
| Workspace, brief and settings | 25 |
| Roles, slots and scenes | 19 |
| Cast library, media and uploads | 31 |
| Casting (pool and assignments) | 4 (most casting operations are tagged under workspaces) |
| Slides, copies, checks and wording | 12 |
| Series, versions and files | 17 |
| Client links and feedback | 11 |
| Members and invitations | 8 |
| Jobs | 4 |

Counts follow the OpenAPI tags and total 154.

## 4. Conventions

- **IDs:** opaque strings of 1–200 characters. Path IDs may not contain `/ \ ? # %`, control characters, `.` or `..`.
- **Envelope:**
  - success: `{request_id, data, warnings?}`; lists add `page.next_cursor`;
  - failure: `{request_id, error{code, message, details, retryable}}`.
- **Concurrency:** `row_version` from the last read. Some operations fence on a different record:
  - the workspace `row_version` for copies, hidden slides, reorder and scenes;
  - `expected_slot_row_version` for new casting and Main;
  - workspace + draft + fingerprint for `generate_version`.
  - Stale writes get 409 `STALE_RESOURCE_VERSION` with `current_row_version`.
- **Idempotency:** `idempotency_key` of 16–200 characters.
  - The same key and input replays the first response. The same key with different input gives `IDEMPOTENCY_KEY_REUSED`.
  - Journey tools derive one key per step.
  - `run_operation` derives a key when it is left out, valid for 10 minutes.
  - No key: `set_staff_pick`, `answer_availability`, `hold_review_link`, `request_portrait_framing`, plus playback and download URL reads.
- **Paging:** `cursor` + `limit` (1–100, default 25).
  - No cursor: copies, members, teams, project groups (capped at 200), candidate photos (≤50), role occurrences (≤500).
  - Journey reads page internally, up to 500–2000 rows.
- **Jobs:**
  - Kinds: `specs_extract`, `candidate_scan`, `frame_extract`, `ai_suggestion`, `review_fit`, `presentation_render`, `presentation_export`, `candidate_appearance`, `portrait_framing`.
  - States: queued, running, waiting_for_input, succeeded, failed, cancelled.
- **Error codes:** the full list with Claude's handling is in `claude-skills/everyone-studio/references/errors.md`. The sources are `packages/central/src/errors.ts` plus each module's own table (casting, specs, review, presentation, guest reviews, members, scenes, copies, uploads).

## 5. Domain rules the API enforces

- **Lanes:** Shortlist ⊇ Selection ⊇ Final.
  - Selection = `shortlist_included`, which means picked.
  - Final = picked Main and Backup.
  - D-016's older wording ("Selection ⊃ Shortlist") is superseded by DECISIONS 2026-12-02.
- **Main:** at most one per slot, changed only through `set_slot_main` (the old Main becomes Backup; undo exists). Every new assignment starts as Option.
- **Role cast filters:** they refuse people who don't fit (`ROLE_REQUIREMENTS_NOT_MET`) unless an override is recorded.
- **Facts:**
  - Library facts are shared.
  - Reviewed needs `cast.review` and is a factual confirmation only.
  - Only height reaches clients.
  - No generated pictures.
- **Saved versions:** immutable. Hidden slides and copies apply to all lanes.
- **Client links:**
  - live by default; hold freezes them;
  - 30 days by default, up to 180; "never" needs confirmation;
  - feedback is private per link by default;
  - the URL is shown only at create and rotate.
- **Invitations:** copy-link only, with no email. Single use, valid 14 days. Guests never reach the library, Settings or jobs.

## 6. Findings

Severity: **H** = wrong result or a lost or unsafe outcome; **M** = misleading or fragile; **L** = cosmetic, docs or tooling. Status: **Fixed** (this branch, with a test) or **Deferred** (with the reason).

| # | Sev | Finding | Where | Status |
|---|---|---|---|---|
| 1 | H | `invite_people` dropped each invitation's single-use `invite_url`. The app sends no email, so invitees got nothing and the links were lost. Its description also had garbled wording ("Everyone addresses join the team"). | `journey/writes-sharing.ts` | **Fixed**: results carry `invite_url` and `invitation_id`; the summary and description say no email is sent; `openWorldHint: true`. |
| 2 | H | `cast_people` could not demote a Main (`update_assignment` refuses with `MAIN_OPERATION_REQUIRED`), and the batch aborted part-way. `lane: final` + `position: option` silently left the person out of Final. Without a `slot_id`, new people piled into the first slot. | `journey/writes-casting.ts` | **Fixed**: the Main is cleared through `set_slot_main(null)` first; Option in Final is refused; the slot choice prefers an empty slot, then one without a Main. |
| 3 | H | No default read returned slot IDs, yet `cast_people`, `organise_slides` and multi-slot roles need them. The `contact_sheet` legend had only the slot label. | `journey/projects.ts`, `journey/people.ts` | **Fixed**: `project_status.roles[].slots[{slot_id, label, people, main_assignment_id, open}]`; the legend adds `role_id` and `slot_id`. |
| 4 | H | Permanent database refusals (`IMMUTABLE_VERSION`, `RETAINED_VERSION_ASSET`, `INVALID_RELATIONSHIP`, `SERIES_SCOPE_EXISTS`, `READY_POINTER_*`, `AI_SOURCE_REQUIRED`, `BACKEND_CREDENTIAL_REQUIRED`, `REVIEW_TOO_LARGE`, `ENRICHMENT_UNAVAILABLE`, `REVIEW_PROCESSING_UNAVAILABLE`) came back as a retryable 503 `DEPENDENCY_UNAVAILABLE` with "a mutation may already have been applied". | `packages/central/src/errors.ts` | **Fixed**: each is mapped to its own code and status and is not retryable. `REVIEW_UNAVAILABLE` stays with the guest module, which maps it itself. |
| 5 | H | A schema mismatch returned only "Tool input does not match an implemented operation", with no field. An unknown tool name gave the same message. | `apps/web/lib/mcp.ts` | **Fixed**: `VALIDATION_FAILED` names the first failing field, and `details.fields[{path, keyword, message, property?, allowed?}]` (never values) reaches the client text. Unknown names give `RESOURCE_NOT_FOUND`. `details.capability` and `retry_after_seconds` are passed through too. |
| 6 | H | `adjust_roles` judged a headcount cut against `role.headcount` but retired slots by active slot count. With a null or low headcount, casting was removed with no preview or `confirm_token`. | `journey/writes-setup.ts` | **Fixed**: a cut is destructive when it goes below the active slots (or the headcount, if higher). |
| 7 | M | Reusing an `export` key after the presentation changed replayed the earlier, older file. `export` and `set_picture` kept polling a job that was `waiting_for_input` until the deadline. | `journey/export.ts`, `journey/writes-casting.ts` | **Fixed**: the packaging key includes `draft_revision`; `waiting_for_input` ends the wait with a clear status. |
| 8 | M | `project_status` listed expired links as live, counted feedback from one series only, pointed `find_people` at the first role rather than one with open slots, and suggested `run_operation create_workspace` instead of `start_presentation`. Without link permission, links silently looked absent. | `journey/projects.ts` | **Fixed**: expired links are dropped; feedback is summed over every series in the lane; the role with an open slot is chosen; `start_presentation` is suggested; `live_links_readable` is added. Confirmed live before the fix: "4 roles, 3 open slots" suggested the first role. |
| 9 | M | `next_actions` sent reads through `run_operation` (`list_roles`, `get_version`), which is destructive-flagged, so Claude asks for confirmation on a read. `review_digest` suggested `create_person_comment` instead of `reply_to_client`. `check_export` suggested `export` without the lane. | `journey/jobs.ts`, `feedback.ts`, `export.ts`, `projects.ts` | **Fixed**: reads use `read_operation`; a finished render points to `check_export`; replies use `reply_to_client`; export keeps the lane; "why" texts say new key versus same key. |
| 10 | M | `review_digest` `since` filtered only comments, but the description implied all feedback. | `journey/feedback.ts` | **Fixed (honest output)**: counts carry no timestamps, so the result says `since_applies_to: "comments"` and the description and summary say so; `lane_series` is added. |
| 11 | M | `bring_in_file`'s fetch (90 s) plus PUT (120 s) could exceed the 180 s route limit and be cut off mid-import. | `apps/web/lib/mcp.ts` | **Fixed**: one 150 s budget across fetch and transfer, with a clear `IMPORT_LINK_FAILED` "use the upload page" message. |
| 12 | L | `add_person` stored the untrimmed name (the spread overwrote the trimmed value). | `journey/writes-setup.ts` | **Fixed** |
| 13 | L | `find_operations` didn't enforce `limit ≤ 20`. Its description claimed "every operation" while leaving out the journey tools. `run_operation` didn't warn that its derived key also drops a deliberate identical repeat. | `mcp.ts`, `mcp-meta.ts` | **Fixed** |
| 14 | L | Stale "template 1.4.0 / 1.4.3" wording in four atomic descriptions. | contracts | **Fixed** via `tools/update_cycle13_claude_skills_contracts.py` |
| 15 | L | `tools/check_live_mcp.mts` listed the default toolset and so could never match. `server.tool_counts` had only `full`. | tools, `server-info.ts` | **Fixed**: sends `X-EPS-Toolset: full`; `tool_counts.default` is added. |
| 16 | L | Users were promised "ask Claude for a one-time upload link", but `/u/{token}` was never built; `bring_in_file` returns the normal Studio page. | `docs/CLAUDE_CONNECTOR_SETUP.md`, `ConnectClaudeGuide.tsx` | **Fixed wording**: "ask Claude for the Studio upload page". The real one-time page is deferred (see 20). |
| 17 | L | In-app Claude prompts still said "Generate", "newest ready version", "Final with only the Main", and "rejected" for dislikes. | `components/claude-prompts/prompts.ts` | **Fixed**: export and download wording; Final = Main and Backup; Like/Dislike. |
| 18 | M | Journey tools are gated on one capability, but sub-steps need more: `start_presentation` creating a project needs `projects.write`; `add_person` needs `cast.write`; `share_with_client` may need `presentations.generate`; `export` needs `workspaces.read`. A guest sees the tool, then fails part-way. | catalog `capability` | **Deferred**: needs a product decision on how much to hide versus explain. The skills tell Claude what each case needs. |
| 19 | M | `share_with_client` defaults `downloads` to false, while `create_review_link` (D-028) defaults to true. `never_expires` sets `confirm_never` automatically. | `journey/writes-sharing.ts` | **Deferred (owner decision)**: the skills require asking about downloads and never-expiring links. |
| 20 | M | There is no `candidate_photo` upload purpose and no one-time upload page, so Claude cannot add a still photo of a person, and tapes over 100 MB need the app. | plan phase 5 backlog | **Deferred**: needs a migration and a new route. |
| 21 | M | `set_staff_pick`, `answer_availability` and `hold_review_link` take no idempotency key. | central SQL | **Deferred**: needs a migration. The skills say to read state before repeating these. |
| 22 | L | Three codes mean "bad input" (`VALIDATION_FAILED`, `VALIDATION_ERROR`, `INVALID_REQUEST`). Wrong methods give 404 in the router but 405 in some handlers. | router, handlers | **Deferred**: API-wide change; the skills treat the three the same. |
| 23 | L | No cursor on copies, members or teams; project groups are capped at 200; journey `listAll` caps silently at 500–2000 rows. | handlers | **Deferred**: workspaces are far below the caps. |
| 24 | L | `update_settings.template_version` accepts any string the SQL allows (1.1.0–1.4.5), so the global default could move to an old template. | settings | **Deferred**: the skills forbid Settings changes unless a Studio admin asks. |
| 25 | L | `run_operation` accepts read-only targets, and is always annotated destructive, which hides each operation's own annotation. | `mcp.ts` | **Deferred (harmless)**: the skills route reads through `read_operation`, and the skills check enforces the pairing. |
| 26 | L | Inside a journey, sub-step capability checks use live grants without the token's delegation filter. The database `has_capability` re-applies delegation, so this is defence-in-depth only. | `mcp.ts` `journeyContext` | **Deferred**: verify `eps_get_capabilities` honours delegation when MCP auth is next touched. |
| 27 | L | `laneSeries` scores an external older-template series above the 1.4.5 internal one, so `share_with_client` or `export` could target it. | `components/workspace/lanes.ts` | **Not confirmed**: no live project had both. Watch for `TEMPLATE_UPGRADE_REQUIRED`. |
| — | — | Claimed in an earlier pass: `hold_review_link` marked destructive. | catalog | **Not a finding**: it is already non-destructive. |

## 7. Verification of the fixes

- New tests in `tests/server/journey-audit-fixes.test.ts` (15 tests covering the fixed findings). Three existing journey tests were updated for the new next steps.
- `npm run test:unit`: 813 passed, 1 failed. The failure is `no stylesheet adds literal colours beyond the committed baseline`. It is pre-existing on `cycle13/mcp-journey`, and no CSS changed here.
- `npm run test:contracts`: 13/13. `npm run test:central`: 230/230.
- `tsc --noEmit`: one error, in `tests/e2e/cast-profile-inline-video.spec.ts`. That file is unchanged here, so the error is pre-existing. The changed files are clean.
- ESLint on the changed files passes. `tools/check_m07_parity.py` passes, after `tools/update_cycle13_claude_skills_contracts.py` and `tools/generate_runtime_contracts.py`.
- `node tools/check-claude-skills.mjs`: ok, 8 skills, every named tool and operation exists, and the read/run pairing is correct.
- Live read-only check on production (pre-fix build): `find_project`, `project_status` and `find_operations` behave as described in §2. The `project_status` next-action issue (finding 8) and the missing slot IDs (finding 3) were seen live.

**Release:** these fixes change MCP descriptions, so clients cache new tool lists only after they reconnect. A deploy needs owner approval, like the earlier phases. No migrations are involved.
