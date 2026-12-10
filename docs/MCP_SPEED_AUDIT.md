# MCP speed and quality audit (verified)

Date: 2026-12-10 · Branch audited: `cycle14/breadfast-fixes` @ b94dc86d (MCP layer identical to production 404818fa) · Status: planning only, no code changed.

Companion plan: [MCP_SPEED_PLAN.md](MCP_SPEED_PLAN.md).

## Context

Goal: Claude, through the claude.ai connector, builds a full casting presentation as fast as possible without losing quality. The flow is brief → roles → cast → pictures → export → client link.

**Today:** about 55–65 tool calls and 10–20 min. Brief reading alone takes 2:45–4:21.
**Targets:** ≤15 calls, export in one call, search under 150 ms.

**Production:** runs 404818fa. `git diff 404818fa b94dc86d` over `apps/web/lib/journey`, `apps/web/lib/mcp*.ts`, `apps/web/app/mcp`, `apps/web/lib/http.ts`, `contracts/mcp-tool-catalog.json`, `apps/worker`, `packages` and `supabase/migrations` is **empty**. The MCP layer audited here is what production runs.

**Rules followed:**
- `AGENTS.md` invariants:
  - n8n Cloud does the orchestration.
  - Saved presentation snapshots are kept unchanged.
  - Guest PDF variants change only the access URLs.
  - Every UI action has an API/MCP equivalent.
  - Database changes are additive migrations.
- The project has no `CLAUDE.md`. `PROJECT_INSTRUCTIONS` lives at `claude-skills/PROJECT_INSTRUCTIONS.md`. Architecture docs: `docs/architecture/TECHNICAL_ARCHITECTURE.md`.

Short paths: `j/` = `apps/web/lib/journey/`, `W/` = `apps/worker/src/`.

## 1. Verification table

Status values: C = confirmed, P = partly true, W = wrong, M = moved. **K** = fixing it changes a public tool contract.

| ID | Status | Evidence | Note |
|---|---|---|---|
| A1 | C | j/picture.ts:74,78,100-103,133 | One person per call. Each call reads the pool again (`listAll` up to 2000 rows, 100 per page, in sequence). The 40 s poll happens only for a timestamp with no frame within ±40 ms. **K** |
| A2 | C | j/jobs.ts:72-77 | `roles: active.map(role => role.name)`. `next_actions` points to `read_operation list_roles`. **K** (output) |
| A3 | C | j/projects.ts:81-89 | Each slot has `{slot_id,label,people:<count>,main_assignment_ids,open}` and no names or ids. **K** (output) |
| A4 | C | j/people.ts:41,57; apps/web/lib/candidates-http.ts:24-34 | Limit capped at 25. `.then(r=>r.data)` drops `next_cursor` and `hidden_count`. `membership` is computed but never returned. 14 search filters are not exposed. Availability isn't in `search_candidates` either. **K** (input) |
| A5 | P | claude-skills/everyone-studio/references/tool-table.generated.md:10,22 | Only the generated table lists `cast_slot` / `set_notes`. No hand-written skill or PROJECT_INSTRUCTIONS mentions them. |
| A6 | P | j/export.ts:90,93,118; j/jobs.ts:40-47; app/mcp/route.ts:13-14 | The 45 s limit covers only the `get_job` waits; up to 6 `packageLane` rounds run outside it. `maxDuration=180`; the route comment says the connector cuts off at 240 s. Raising wait_for_job's max changes its schema. |
| A7 | P | j/people.ts:25-26,108,117,164,183 | view_person **always** calls `request_auto_frames`. `request_portrait_framing` runs only when a pinned portrait has no crop. contact_sheet never calls auto frames. |
| A8 | W (count) | apps/web/lib/mcp.ts:109-117,541-543 | The real count is **26** (23 journey + 3 meta). "22" appears in docs/MCP_API_AUDIT.md:30, claude-skills/everyone-studio/references/tools.md:1-3 and phase6 handoff:26. |
| A9 | **C — real bug** | j/writes-casting.ts:75,78-79,107,149; m69d:280; m04:43 | With `add_only`, a role-only move, a role with ≥2 slots, and a retry after a committed slot: the slot the person is already on is filtered out, so another slot is chosen and `stepKey(key,'slot',slot_id)` makes a new key. Result: a **duplicate placement**. Nothing in the database forbids one person on two slots of a role. Happens on the normal "failed (retry them)" path. |
| A10 | C, worse | j/writes-setup.ts:48; apps/web/lib/http.ts:51-53; journey-http.ts:73; specs-http.ts:36 | The 64 KB `readBoundedBody` cap applies **twice**: when the journey parses its body and again on the internal `submit_specs`. JSON escaping means a 60 KB brief with >~5.5k newlines or quotes fails. The catalog says `maxLength 60000` (characters); the code counts bytes. |
| A11 | C | j/writes-sharing.ts:72-81; j/writes-setup.ts:84,121,137 | Invites go out one at a time. `list_roles` is read again before every non-add change. `set_headcount` reads `list_slots` again after :84 already read it. |
| B1 | C | apps/web/lib/mcp-http.ts:110; mcp.ts:349 | Capabilities are read twice per journey call. |
| B2 | C | mcp.ts:203-233,351-375 | Each internal step is a fake `Request` to 127.0.0.1 with AJV input and output checks, and retries once on 57014 after 300–800 ms. The call path is in §2. |
| B3 | P | people.ts:180 (sequential); projects.ts:81 (`mapLimit 4`); writes-casting.ts:172 (`mapLimit 2`, delete only); people.ts:114, picture.ts:78; context.ts:46-55; writes-casting.ts:104-111 | Sequential `list_slots` happens only in contact_sheet's lane/role mode. project_status is **about 18 calls for 6 roles, not 20–45**. The pool is read whole to find one row. `listAll` pages in sequence. cast_people writes one slot at a time. |
| C1 | C, worse | 20261208100000_wp_f…:206-245, 296-300 | Cross join plus a per-row CASE tier; the GIN tests sit in the select list, so they're never used. **Tier 5 runs `jsonb_each(facts)`+`string_agg` for almost every row** when a name query misses. There's also a per-row anti-join fallback. Archived and merged people are filtered only after the materialized CTE (:300). pg_trgm is absent. |
| C2 | C (moved) | m59 (20261206221000):72-84, 96-120; m38:178-181 | `role_cast_fit` rebuilds `role_filters_registry()` on every call, once per `candidate_fit_values` row. That table has only its pkey. |
| C3 | C | wp_f:313-317; m67:32 | `hidden_count` reruns `cast_library_ranked` through `cast_library_matches`. The `exact_age_only` subquery runs twice. `cost 1000` is deliberate. |
| C4 | P / mostly W | m16:204-221, 34 | The sort is a top-N over one project's pool (tens to hundreds of rows) after `workspace_candidates_active_unique`. Low priority. |
| C5 | P (moved) | 20261205191000_m47b…:67-81 (rewritten dynamically) | `cast_media_read` / `cast_photos_read` call `eps.has_capability('cast.read')` without `(select …)`. `casting_assignments_read` uses per-row `casting_scope(workspace_id,…)`, which wrapping can't fix. RLS **does apply** inside the definer functions: they are owned by `eps_cast_owner` / `eps_appearance_owner`, the tables use FORCE RLS, and `rolbypassrls` still needs checking. The cost is bounded to the 25-row page, except `appearance_candidates_read` inside the 7k scan. |
| D1 | C | W/runtime-main.ts:162; W/runtime.ts:144; tools/worker-hosting-build.mjs:28; W/native-sandbox.ts:129; m62:28 | 1 instance, 2 loops, VM cap 2 per process. m62 only reorders. **Auto frames are `frame_extract` with `configuration.implementation_version='frame-auto.v1'`** (wpj:7), so a lane split has to read the job input, not just `kind`. Native timeout 190 s. Claiming goes `claimOutbox(1)` → `eps.claim_job_outbox(p_limit int)` (packages/central/src/specs-runtime-gateway.ts:311). The body is md5-pinned with an ACL check. |
| D2 | P | W/native-sandbox.ts:118-187; W/presentation-pdf.ts:75-80,184,215 | A fresh VM for each task is correct, but a render uses **2 VMs** (render + validate), not 4. Prepare and publish run in-process. A guest export also uses 2. |
| D3 | C | W/presentation-stage-executor.ts:93,97,99,106; W/presentation-pdf.ts:69,215; W/presentation-assets.ts:84-86 | Images are read in sequence 3×. Images go in as full-size base64. Validate lays out again in a second VM. The PDF is uploaded, downloaded to verify, then downloaded again in validate. All stages run in the same single process today, so an in-process cache would hit. |
| D4 | C | W/presentation-export-executor.ts:63-68; W/presentation-pdf.ts:39-52 | The guest PDF embeds `/m/{grant_token}/…` links, so the bytes **can't be reused**. Images and layout are the same, so the cache from D3 is the fix. |
| D5 | C | apps/web/lib/presentation-pptx.ts:98-100; presentation-http.ts:63,83 | The deck is built in full once to report its size, then built again for the download. |
| D6 | P | packages/integrations/src/openai-specs.ts:45-51,132,168-171,247; m02_specs_pipeline:853-859; W/pdf-vision.ts:16-34 | Timeout 300 s, 32k output tokens, effort `low`, 0 SDK retries, 3 stage attempts. Unknown stream codes become `OPENAI_UNAVAILABLE` (retryable). The scanned-PDF path is **3 VMs + 1 local process**, not 4. OCR runs page by page at `detail:'high'`. **Progress already exists** (`jobs.progress_completed/total`, shown by wait_for_job at j/jobs.ts:54), but only the frame jobs emit it. |
| D7 | C / M | W/candidate-assets.ts:94-108 (not 42-48); openai-media.ts:86-90; W/candidate-stage-executor.ts:232-240 | 5 round trips per write. Transcription chunks run in sequence. The 3 OpenAI calls read only `original` and run in sequence, though they could run together. |
| D8 | C | W/video-native.ts:56,101-104; W/video-auto-native.ts:39-85; W/video-auto-process.mjs:44-51 | No `-ss` before `-i` for frames. Auto frames start about 124+ processes. |
| D9 | C / M | n8n/eps-wf0*.json; W/n8n-orchestrator.ts:34 (+ packages/integrations/src/n8n-dispatch.ts:41) | The n8n step only routes, with a 10 s limit. AGENTS.md:29 says to use the "existing n8n Cloud for orchestration". |
| D10 | P | j/people.ts:86-97; j/jobs.ts:46 | No caching and 2 s polling are correct. **Photos already have `thumb_asset_id`** (m09:42) and `pictureOf` uses it. Pinned portraits and frames still use originals, and there's no frame thumbnail. |
| E#18 | P open | mcp.ts:560 | No upfront check: set_picture, adjust_roles, organise_slides, export (fails after creating the series), invite_people, reply_to_client. |
| E#19 | open | j/writes-sharing.ts:40-41 | Downloads are off by default. `confirm_never` is set automatically. |
| E#20 | open | j/files.ts:12 | Video limit 100 MB. No `candidate_photo` purpose. **K** |
| E#21 | open | writes-sharing.ts:51,99,104 | `set_staff_pick`, `answer_availability` and `hold_review_link` take no idempotency key. **K** |
| E#22 | open | http.ts:49,53-54; mcp.ts:221 | Three different codes for bad input. |
| E#23 | open | context.ts:52-54 | Silent `slice(maxRows)`. **K** if cursors are added. |
| E#25 | open | mcp-meta.ts:27 | `run_operation` is always marked `destructiveHint:true`. |

**New findings the earlier audit missed:**
- **N1.** `share_with_client` requires `lane`, but the schema doesn't mark it required (writes-sharing.ts:32). Leaving it out costs a failed round-trip. **K**
- **N2. Suspected:** a `share_with_client` retry may fail with IDEMPOTENCY_KEY_REUSED, because `expires_at = Date.now()+…` sits inside a step-keyed body (:39-40). Needs a test.
- **N3.** The `export` default lane is the stored id `'selection'` (export.ts:62), which displays as the Shortlist. `cast_people` adds people to the pool only, so a default export after casting is empty or blocked.
- **N4.** view_person reads photos and media twice (people.ts:91,94 after :112-113).
- **N5.** project_status reads up to 500 failed jobs page by page on every call (projects.ts:75).
- **N6.** The docs say `main_assignment_id`; the code returns `main_assignment_ids`. The docs also say "154 operations".
- **N7.** `share_with_client` / `export` / `set_picture` wait 40–45 s although the route allows 180 s. Each long job costs an extra round-trip.

## 2. Call path for one journey tool (cast_slot), basis for B1/B2

1. `app/mcp/route.ts:47`
2. `mcp-http.ts:97` OAuth → `:110` capabilities #1 → `createStudioMcpServer`
3. `mcp.ts:544` tools/call → `:560` capability → `invokeMcpTool` → `operationRequest` (`:203`, AJV, fake `POST /api/v1/workspaces/{id}/slot-casting`)
4. `:244` `handleJourneyRequest` → `journey-http.ts:73` `readJson` (64 KB) → `j/cast-bulk.ts:39` `ctx.require`: capabilities #2 (`mcp.ts:349`)
5. `ctx.call('cast_slot_bulk')`: AJV → fake `POST …/assignment-batches` → `casting-http.ts:45` `readJson`
6. `packages/central/src/casting.ts:201` → SQL `public.eps_cast_slot_bulk` (m69d:209; replay check :280)
7. `checkMcpSuccess`, then a second `ctx.call('get_workspace_summary')` through the same hops
8. Catalog output check at `mcp.ts:461` → `journeyContent`

## 3. Baselines

**Internal calls for the 6-role × 5-person scenario** (from the code; "rounds" = sequential waits):

| Tool | ctx.calls | rounds |
|---|---|---|
| start_presentation | 4 | 4 |
| wait_for_job | 2–14 | same |
| project_status | ~18 | ~6 |
| find_people (role) | 2 | 1 |
| contact_sheet (16 ids) | 17–50 + 16 image reads | 6–14 |
| view_person | 6–9 | 2–4 |
| cast_people (30 moves / 6 slots) | 15 | 8 |
| cast_slot | 2 | 2 |
| set_picture | 3 (≈26 on the extract path) | 3 |
| export (pdf) | 3–27 | 4–25 |
| share_with_client | 2–4 | 2–4 |

**Claude-level calls today**, following the skills: find_project 1, start 1, wait 3–6, project_status 1–2, find_people 6, contact_sheet ≥6, view_person several, cast_people 1, set_picture 30, export 1–3, check_export 1, share 1. That comes to about 55–65.

**SQL baseline (measured 2026-12-10):**
- **Setup:** a throwaway container from a snapshot of `eps-wp-k-replica` (schema through wp_k; the wp_f function md5s match the repo pins).
- **Data:** 7,000 synthetic people: mixed English and Arabic names, 1 in 61 archived, ages, genders, languages, cities, 3,500 attribute rows. The insert triggers built all 7,000 projection, name-key and fit rows.
- **Timings:** warm runs, laptop Docker. The container has been deleted. The seed and bench scripts are in the appendix of [MCP_SPEED_PLAN.md](MCP_SPEED_PLAN.md) and become WP0's `tests/db/cycle15/search-bench-7k.sql`.

| Query | Time | Plan |
|---|---|---|
| `cast_library_ranked` q="ahmed" (643 hits) | **325–612 ms** | Seq Scan `candidates` (7000) + Seq Scan projection (7000) + `candidate_name_keys_pkey` lookups ×7000 ×2; the tier CASE in a Filter; **GIN never used** |
| ranked q="Mohamed Hassan" | 316–399 ms | same |
| ranked q="zzqq" (nonsense) | 285–426 ms | same; **returns 333 "sounds-like" hits (all "Zaki")** |
| ranked, no q | 71–104 ms | full scan, 7000 rows materialized |
| role fit scan (female, 25–35) | **365–654 ms** | Seq Scan `candidate_fit_values` with per-row plpgsql |
| role fit + languages | 640 ms | same |
| `hidden_count` second pass (`cast_library_matches`) | 100 ms | full scan again |
| `exact_age_only` subquery | 307 ms | Seq Scan fit_values (runs twice when used) |
| **full `eps_search_candidates`** q="ahmed", 25 rows | **750–840 ms** (1356 ms cold) | — |
| full, no q, 25 rows | 392–728 ms | — |
| full, city + gender, no q | 830 ms | — |

- **Estimate for find_people with a role:** search plus fit scan plus hidden_count ≈ **1.2–1.6 s** inside an 8 s `statement_timeout`.
- **Target <150 ms:** needs the WP3 rewrite.
- **Note:** laptop Docker numbers are directional only. m59 recorded about 0.6 s per pass on production.

**New quality finding (N8):**
- Tiers 3 (sounds like) and 4 (one typo) are broad: "ahmed" gets 343 typo-only hits, and "zzqq" gets 333.
- `find_people` drops the match tier (`cast_search_match` is computed but not returned), so Claude can't tell an exact hit from a loose one.
- Fix: return `match:'exact'|'starts'|'contains'|'sounds_like'|'typo'|'text'` (WP2), and optionally `strict:true` to stop at tier 2.

**New concurrency finding (N9):**
- `eps_cast_slot_bulk` locks the **workspace row** (`casting_lock_workspaces` → `select … from eps.workspaces … for update`; m69d:131 within the function).
- So every slot write in a project is serialized, and **parallel `cast_people` slot calls would just wait on each other**, with lock-timeout risk.
- That changes the cast_people fix: a multi-slot SQL call (one transaction, one lock), described in WP3.

**Existing timing data a harness can read:**
- `eps.export_attempts.stage_ms` / `total_ms` (m65)
- `eps.job_stage_attempts.claimed_at` (m07)
- `eps.job_events.created_at`
- `eps.outbox_events.delivered_at`
