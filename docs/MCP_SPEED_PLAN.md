# MCP speed and quality: implementation plan

Date: 2026-12-10 · Branch audited: `cycle14/breadfast-fixes` @ b94dc86d (MCP layer identical to production 404818fa) · Status: planning only, no code changed.

Evidence and verification table: [MCP_SPEED_AUDIT.md](MCP_SPEED_AUDIT.md).

## Summary

| | Today | Target / after plan |
|---|---|---|
| Claude tool calls (6 roles × 5 people, pictures, PDF, link) | ~55–65 | ≤15 (fast path ~10–12) |
| Wall-clock | ~10–20 min (brief reading 2:45–4:21) | dominated by brief reading + render only |
| Export | 1–3 calls (45 s in-call wait) | 1 call (150 s deadline) |
| Search (`eps_search_candidates`, 7k people) | ~0.4–0.85 s; ~1.2–1.6 s with a role | <150 ms |

Top 5 wins:

1. Batch `set_picture`: −29 calls.
2. `wait_for_job` ids plus the `project_status` roster: −2 to −8 calls.
3. Multi-role `find_people` with `match` and filters: −5 calls, less noise.
4. Export within one call (150 s deadline): −1 to −2 calls, about 45 s less idle.
5. Search rewrite plus multi-slot casting: search from about 0.8–1.6 s down to under 150 ms, and 6–30 sequential slot writes down to 1.

Recommended order: WP0 → WP1 → WP2 → WP8 → WP3 → WP4 → WP5 → WP6 → WP7 (see open question 1). Anything that applies a migration, releases the worker, deploys, changes n8n or republishes skills waits for the owner's OK.

## 4. Timing harness design (`tools/mcp-timing-harness.mts`, written in WP0)

- **Mode `calls`** (deterministic, runs in CI):
  - Reuse the in-memory MCP transport and recording stand-ins from `tools/mcp-route-probe.ts`.
  - Script the 6×5 fast path; the stand-ins return realistic fixtures.
  - Record per tool: Claude-level calls, internal `ctx.call` count, sequential rounds and payload bytes.
  - Output JSON plus a markdown table; exit 1 if the call budget is exceeded (≤15 Claude calls).
- **Mode `live`:**
  - Runs against a local or staging origin with a bearer token, on a synthetic project, through the real MCP endpoint.
  - Records the wall-clock per tool call, then reads `export_attempts.stage_ms`, `job_stage_attempts` and `job_events` to split job time into queue wait, claim and stage durations.
  - Staging runs need owner OK (they create a synthetic project there).
- **Baselines** go in `tracking/perf/` as dated JSON, so before and after can be diffed.

## 5. Work packages (ordered; each is one PR on `cycle15/mcp-speed` or a sub-branch)

### WP0: Harness and baselines (S) · no owner OK
- **Scope:** the harness from §4, plus the SQL bench generator `tests/db/cycle15/search-bench-7k.sql`. The generator is synthetic and rolled back, and runs on the replica only.
- **Tests:** the harness itself runs in `npm run test:unit` through a small wrapper test.
- **Verify:** `node --import tsx tools/mcp-timing-harness.mts --mode calls`.

### WP1: Correctness and free speed (M) · web only, no contract break · no owner OK to merge (deploy needs OK)
1. **A9 fix** (writes-casting.ts:72-81,107):
   - With `add_only` and a role-only move, a person already on **any** slot of that role returns `already_on_slide`.
   - The step key is derived from `(key, person, role)`, not the chosen slot.
   - Test in `tests/server/journey-cast-bulk.test.ts`: two slots, run twice with the same key, assert one assignment. Plus a variant where the second slot throws on the first run.
2. **A10:**
   - Journey and internal re-posts use a 256 KB `readBoundedBody` cap (journey-http.ts:73, specs-http.ts:36). The public API stays at 64 KB.
   - Align the catalog `maxLength` with the byte rule; the code check stays 60 000 bytes.
   - Test: a 60 KB brief made of newlines.
3. **B1:** `journeyContext` reuses `authority.currentCapabilities` (mcp.ts:349).
4. **B3 and N4 small fixes:**
   - contact_sheet `list_slots` through `mapLimit(4)` (people.ts:180).
   - view_person passes the photos and media it already read into `pictureOf` (people.ts:91,94).
   - view_person and set_picture look up the pool row by candidate_id instead of `listAll`. This needs a filter on `list_workspace_candidates`; check the operation accepts `candidate_id`, otherwise defer to WP3.
   - project_status counts failed jobs instead of paging 500 rows (projects.ts:75) where a count op exists.
5. **A11:**
   - `invite_people` through `mapLimit(4)` (each email keeps its own step key).
   - `adjust_roles` reuses one `list_roles` read when no earlier change touched that role, and reuses `list_slots` from :84.
6. **A7:** `request_auto_frames` only when the person is in this project's pool **and** has no frames yet. Tests in `tests/server/journey.test.ts`.
7. **D5:** store the built PPTX per version once (an in-memory LRU keyed by version + template). Fall back to the storage asset only if the owner agrees (Q7).
8. **N2:** add a share retry test first. If it fails, take the expiry from the stored series or link on replay.

**Expected effect:** −5–15 internal rounds per flow and no duplicate placements; Claude-level calls unchanged.
**Risk:** low. **Rollback:** revert the web deploy.

### WP2: Fewer Claude round-trips (L) · additive contract changes · owner OK to deploy and republish skills
Clients cache tool input schemas until they reconnect. Journey tools omit `outputSchema`, so new **output** fields are safe; new **inputs** appear only after a reconnect.
1. **A2:** wait_for_job, on a finished brief reading, returns `roles:[{role_id,name,slots:[slot_id…],cast_filters_set}]` and drops the `list_roles` next_action. Saves 1–2 calls.
2. **A3:** project_status gets a per-slot roster `[{assignment_id,candidate_id,name,lane,position,has_picture}]` from the `list_assignments` it already fetches, plus `include?: ('roster'|'jobs'|'feedback'|'exports')[]` (default all except a heavy feedback part). Saves the contact_sheet calls used only to rebuild the roster.
3. **A1:** set_picture accepts `pictures:[{candidate_id, source…}]` (1–30); the old single form is kept.
   - Read the pool once.
   - Step key per item: `stepKey(key,'picture',candidate_id)`.
   - Extractions start for all timestamp items, then are polled together under one budget (≤120 s), returning `pending` items with job ids.
   - A per-item `ctx.require` runs before any write (#18 rule: check everything first, then write).
   - Saves up to 29 calls.
4. **A4:** find_people additions:
   - inputs `cursor`, `limit ≤50`, `gender`, `language`, `skill`, `city`, `playing_age`, `review_status`, `height` (passed through to `search_candidates`);
   - outputs `next_cursor`, `hidden_count`, and `membership:{in_project, cast_in:[role names]}`.
   - **A4b:** a `role_ids:[…]` (≤10) multi-role mode returning the top N per role in one call, with parallel `search_candidates` limited to 3 to respect the 8 s timeout and the m59 parallel-search note. Saves 5 calls.
5. **A6 / N7 longer waits:**
   - An internal deadline of `request start + 150 s` (30 s margin under maxDuration 180, connector 240).
   - export waits until that deadline; wait_for_job max goes 45 → 120 (schema change); set_picture extraction uses the same deadline.
   - Export usually finishes in one call.
6. **cast_people stays sequential** in WP2: parallel calls would only queue on the workspace row lock (N9). It moves to the multi-slot SQL call in WP3 (item 6).
   - Also in WP2: `find_people` returns `match` (N8).
7. **N1:** make `lane` required in the `share_with_client` schema, or default it to the export lane (Q3).
8. **N3:** decide the export default lane (Q3).

**Expected effect:** about −30 to −45 Claude calls.
**Tests:**
- `tests/server/journey-picture.test.ts` (batch, partial, pending)
- `journey.test.ts` (roster, wait ids)
- find_people query mapping
- `journey-files-export.test.ts` (deadline)
- `mcp-every-tool.test.ts` / route probe
- `tools/measure_mcp_toolsets.mts --budget-kb` (tools/list size)
- the harness budget

**Rollback:** web revert. The old single-person set_picture form stays, so old skills keep working.

### WP3: Search SQL (L) · new migration `2026121x…_c15_search_speed.sql`, after `20261209110000` · owner OK for live apply
1. **`cast_library_ranked` rewrite (same signature and tier semantics):**
   - Start from the active-ids set (archived and merged dropped first).
   - With `q`: bitmap-OR candidate pool through GIN `prefixes` / `skel_prefixes` / `typo`, `name_norm`/`name_ar_norm` `text_pattern_ops`, `tags` GIN and `lower(casting_id)`. Compute the tier only for pool rows.
   - Tiers 2 and 5 use a new stored `search_text` column on `candidate_search_projection` (normalised facts string, kept up to date by the existing trigger, then backfilled). This turns per-row `jsonb_each` into a single `strpos` over one narrow column. pg_trgm is an optional later step (Q5).
   - Without `q`: walk `candidates_newest_idx` with a keyset and `LIMIT n+1`; no materialization.
   - Drop the "no keys row" fallback from the hot path; add a guard and backfill so every candidate has a keys row.
2. **Role fit:**
   - Add typed columns to `candidate_fit_values` (`gender`, birth-year or as-of age bounds, `playing_age text[]`), kept by `role_fit_values_trigger`, with btree and GIN indexes.
   - The quick filter becomes indexable SQL; `role_cast_fit` runs only on the rows that survive.
   - Read `role_filters_registry()` once per call.
   - Ages stay relative to date: store the dob or the as-of date, never "current age".
3. **hidden_count:** `count(*) filter (where not fits)` in the same pass. `exact_age` becomes a stored boolean with a partial index.
4. **C5:** `alter policy cast_media_read|cast_photos_read` to `(select eps.has_capability('cast.read')) AND …`. Leave `casting_assignments_read` as it is. First confirm `rolbypassrls` for the owner roles.
5. **Readiness sort** (optional input `sort:'ready'`): picture, then tapes, then reviewed, then newest. Exposed in find_people (WP2 follow-up).
6. **Multi-slot casting** (`public.eps_cast_slots_bulk(p_input jsonb)`, new and additive):
   - One transaction and one workspace lock for up to 30 slot groups.
   - Each group runs the existing `eps_cast_slot_bulk` body under a **savepoint** (a plpgsql `begin … exception` block per group). That keeps cast_people's `add_only` "failed slots reported, others applied" behaviour, and without `add_only` the first error ends the call.
   - Idempotency: one `casting_replay('cast_slots', key, input)` for the whole request, plus the per-slot keys recorded so old single-slot replays still match.
   - `cast_people` then makes **one** internal write instead of 6–30.
   - Tests:
     - `tests/db/cycle15/cast-slots-bulk.sql`: atomic vs partial modes, replay, a stale row_version in one group, one-Main rules per slot, the lane CHECK;
     - `tests/server/journey-cast-bulk.test.ts`: cast_people uses the new op when available.
   - Keeps the A9 fix semantics.

**Tests:**
- `tests/db/wp-f/smart-search.sql` must still pass unchanged (tier order, ties newest first, cursor across tiers, superset of the old matcher).
- New `tests/db/cycle15/search-speed.sql` asserts plan shape (no Seq Scan on candidates when `q` is set) and time under 150 ms at about 7k rows.
- `tests/domain/name-search.test.ts` and its fixtures; `tests/server/live-search.test.ts`; `tests/e2e/live-search-ui.spec.ts`.
- Post-apply md5 pins in the same style as wp_f:354-356.

**Risk:** ranking regressions, and backfill time on live (wp_f took 12.6 s).
**Rollback:** a forward-fix migration restoring the wp_f function bodies, which are kept in the migration as `_v_wpf` copies.

### WP4: Worker interactive lane (M) · migration + worker release · owner OK
- New overload `eps.claim_job_outbox(p_limit int, p_lane text)`:
  - `'interactive'` = specs, presentation render and export, portrait framing **for a single pinned person**, and frame_extract **without** `implementation_version='frame-auto.v1'`;
  - `'any'` = the m62 order.
  - Keep the m62 body and its md5 pin; grant the new signature (follow the M62_ACL_CHANGED pattern).
- Worker: loop 0 claims `interactive` only; loop 1 claims `any`. Add an optional loop 2 (`concurrency 3`) only if the native VM cap goes 2 → 3 (Q6: cost).
- Interface: `W/runtime-types.ts:22` `claimOutbox(limit, signal, lane?)`, `packages/central/src/specs-runtime-gateway.ts:311`, and the second implementation in `packages/jobs/src/index.ts:254`.
- **Tests:** extend `tests/server/claim-interactive-first.test.ts`; SQL test `tests/db/cycle15/claim-lanes.sql`; worker test in `tests/worker/`.
- **Rollback:** run the worker with lane `any` (env flag); the old signature still works.

### WP5: Render and export speed (M) · worker release · owner OK
1. An in-process LRU keyed by asset sha256 (≤256 MB, under the 2 Gi container) shared by prepare, render, validate and guest export. Reads run in parallel (limit 4).
2. Downscale images to the template's print box at 2× before base64 (W/presentation-pdf.ts:69). **Quality gate:** visual diff of a reference deck through the existing PDF validation proof plus an owner eyeball (Q8).
3. Validate reuses the bytes it just uploaded when the sha256 matches, avoiding a second download within the same process. The integrity check on upload (presentation-assets.ts:84-86) **stays**, per the honesty invariant, unless the owner chooses otherwise (Q9).
4. Guest export: same cache. It still renders and validates (the links are embedded), with no image re-download.
5. **Not proposed:** merging render and validate into one VM. It weakens the independent validation proof.

**Tests:** existing `tests/worker/presentation-*.test.ts`, plus cache hit/miss and parallel-read tests.
**Measure:** `export_attempts.stage_ms` before and after.

### WP6: Brief reading (M) · worker + integrations release · owner OK
1. Progress: the specs executor publishes `progress` events at stage boundaries and per OCR page (the job_events `progress` type exists). wait_for_job already shows it.
2. Map stream error codes for quota, billing and account (`insufficient_quota`, `invalid_api_key`, …) to non-retryable classified errors, which removes the 3× 300 s worst case. The list comes from OpenAI's documented error codes, checked when implementing.
3. OCR pages in parallel (limit 4) at W/pdf-vision.ts:32-34. Keep `detail:'high'` (quality).
4. Measure the `maxOutputTokens` and timeout effect on real briefs before changing them (Q4); no blind cuts.

**Tests:** `tests/integrations/*specs*` stream error mapping; `tests/worker/pdf-vision*`.

### WP7: Candidate scan and frames (M) · worker release · owner OK
1. `-ss <t>` before `-i` for manual frames (W/video-native.ts:101-104). Input seeking is frame-accurate when re-encoding; check against fixture tapes for the same frame times.
2. Run `extractCandidate` / `candidateEnglishTranscript` / `candidateProfileExtraction` together through `Promise.all` (W/candidate-stage-executor.ts:232-240). Transcribe chunks with a limit of 3 (openai-media.ts:86).
3. File writes in parallel (limit 4); the verify step stays.
4. Auto frames: one FFmpeg filter graph for grey raster and scale instead of 40 processes (video-auto-native.ts:68-71).
5. Frame thumbnails (`candidate_frame` thumb, 256 px) for contact_sheet; this depends on an asset-purpose migration (Q10).

### WP8: Guidance and skills (S) · skills republish = owner uploads zips
- Fix the counts (26 tools) and `main_assignment_ids` in `docs/MCP_API_AUDIT.md`, `claude-skills/everyone-studio/references/tools.md` and the phase-6 handoff.
- Document `cast_slot` / `set_notes` / batch `set_picture` / multi-role find_people; write the fast path (§6) into `claude-skills/everyone-studio/SKILL.md`, the casting, export and sharing skills, and `PROJECT_INSTRUCTIONS.md`.
- Rebuild: `python tools/build_claude_skills_reference.py` → `node tools/check-claude-skills.mjs` → `python tools/package_claude_skills.py`.

### WP9: Skip the routing-only n8n hop (S–M) · worker release · approved by the owner 2026-12-10
- The worker routes stages straight from the outbox when `N8N_ROUTING=direct`; `n8n_required` stays the default until the switch is flipped.
- The routing result has the same shape as the n8n Set node output (`n8n/eps-wf0*.json`), so the stage contracts don't change.
- Keep the dispatch claim and finish calls, so the outbox stays recoverable.
- **Measure first:** per-stage n8n time from `job_stage_attempts` against the stage duration. This is only worth doing if it saves time.
- **Tests:** a router unit test (direct vs n8n give the same envelope) in `tests/worker/`.

## 6. Fast-path flow after WP1–WP2 (6 roles × 5 people)

1. `find_project`
2. `start_presentation` (with brief_text)
3. `wait_for_job` ×1–2 (120 s each; returns role and slot ids)
4. `find_people` with `role_ids` (all 6 roles, readiness sort)
5. `contact_sheet` ×1–2 (optional, for faces)
6. `cast_people` (30 moves; one SQL transaction after WP3)
7. `set_picture` batch
8. `export` (single call, ≤150 s)
9. `share_with_client` (lane required)

**About 10–12 calls.** Wall-clock is dominated by the brief reading (WP6) and the render (WP5).

## 7. Test and verification plan

- **Per WP:**
  - `node tools/run-tests.mjs` (unit + server); `npx tsc -p . --noEmit`
  - `node --import tsx tools/mcp-route-probe-cli.mts`
  - `node --import tsx tools/measure_mcp_toolsets.mts --budget-kb=…`
  - `npm run test:worker` (WP4–7); `npm run test:db` + the cycle15 SQL tests (WP3, WP4)
  - e2e casting specs `cast-library-*`, `project-cast-panel`, `slide-editor-cast`, `live-search-ui`
- **Before and after:** the harness in `calls` mode (CI budget ≤15); EXPLAIN ANALYZE before and after on the 7k bench.
- **Live:**
  - staging harness run (owner OK);
  - then a final claude.ai run after **reconnecting the connector** (it caches the tool list);
  - compare `export_attempts.stage_ms` and job stage durations.

## 8. Risks and rollback

- **Contract caching:** new inputs are invisible until the connector reconnects. All changes are additive; old forms are kept.
- **Multi-slot SQL call:** a larger transaction holds the workspace lock longer (30 groups, about 1 s). The UI's casting writes wait behind it, which is acceptable and still under `lock_timeout` 8 s. Fallback: cast_people keeps the sequential path behind an env flag.
- **Multi-role `find_people` (A4b):** about 0.8–1.6 s per role search today. Limited to 3 at a time and capped at 6 roles per call until WP3 lands, to stay well under the 8 s statement timeout and the m59 parallel-search note.
- **Longer in-call waits:** Vercel function time and cost go up; capped at 150 s.
- **Search rewrite:** ranking regressions. Guarded by the existing tier/cursor tests and kept `_v_wpf` bodies for a forward-fix.
- **Image downscale:** print quality. Owner check on a reference deck; env flag to turn it off.
- **Worker lane split:** a misclassified kind could starve. The `any` loop still takes everything.
- Each release follows the existing recipes (web deploy recipe; worker: wave1 handoff §Worker release).

## 9. Open questions: answered by the owner 2026-12-10

Every recommendation below was accepted. Q2 was answered **yes**: the n8n bypass is approved where it saves time at full quality (WP9 below). Recorded in `tracking/DECISIONS.md`.

1. **Order of work:** WP0 → WP1 → WP2 → WP8 (fast path visible sooner) → WP3 → WP4 → WP5 → WP6 → WP7? *Recommend yes.*
2. **n8n bypass** for routing-only stages? *Recommend no* (invariant). Revisit only if the stage overhead measured after WP4–5 is still above 10% of job time.
3. **Export default lane and share `lane`:** default export to the most-advanced non-empty lane (Final > Shortlist > Selection), or keep "Shortlist" and say so in the error? *Recommend most-advanced non-empty lane, and make `lane` required for share.*
4. **Brief reading:** measure `maxOutputTokens` / timeout / model on 5 real briefs before tuning? *Recommend yes.* Which model is set in `OPENAI_EXTRACTION_MODEL` today? (env only; not in the repo).
5. **pg_trgm:** allowed on the central DB, or stay with the stored `search_text` + `strpos`? *Recommend stored text first.*
6. **Worker concurrency:** 3 loops and 3 VMs (cost up), or 2 loops with a reserved interactive lane? *Recommend 2 + reserved lane first.*
7. **PPTX cache:** in memory per instance, or stored as an asset per version? *Recommend in memory first.*
8. **Image downscale in PDFs:** acceptable at 2× print size? *Recommend yes, after an owner side-by-side check.*
9. **Keep the post-upload re-download verify?** *Recommend keep* (integrity invariant); only skip the second in-process download.
10. **Frame thumbnails:** new asset purpose (migration) in WP7? *Recommend yes, low priority.*
11. **Staging harness runs:** may it create a synthetic project on staging? *Recommend yes, with a "zz-perf" label and an archive afterwards.*
12. **A7:** should view_person start auto frames at all, or only from set_picture / an explicit request? *Recommend only for people in the project with no frames.*

## Appendix: search baseline scripts (2026-12-10)

Run on a throwaway Postgres container snapshotted from `eps-wp-k-replica` (schema through wp_k), as `supabase_admin`. Synthetic data only; the container was deleted afterwards. The insert triggers build the projection, name keys and fit values, so the explicit refresh line can be skipped. WP0 turns these into `tests/db/cycle15/search-bench-7k.sql` (rolled back, replica only).

### seed-7k.sql

```sql
-- Synthetic library of 7000 people for the throwaway container eps-speed-baseline only. No real data.
\set ON_ERROR_STOP on
alter table auth.users add column if not exists is_anonymous boolean not null default false,add column if not exists deleted_at timestamptz,add column if not exists banned_until timestamptz;
insert into auth.users(id,instance_id,aud,role,email)values
 ('5eed0000-0000-4000-8000-000000000001','00000000-0000-0000-0000-000000000000','authenticated','authenticated','seed-reader@example.invalid')
on conflict do nothing;
insert into public.app_capability_grants(principal_id,capability,active)values('5eed0000-0000-4000-8000-000000000001','cast.read',true) on conflict do nothing;
with firsts as (select array['Ahmed','Mohamed','Omar','Youssef','Karim','Mahmoud','Ali','Hassan','Mostafa','Tarek','Sara','Nour','Mariam','Yasmin','Salma','Hana','Laila','Farida','Dina','Rana','John','Emily','Daniel','Sophie','Lucas','Maya','Adam','Lina','Zain','Jana'] a),
 lasts as (select array['Abdelrahman','Hassan','Mansour','Saleh','Fathy','Nabil','Kamal','Shawky','ElSayed','Gamal','Smith','Brown','Haddad','Khoury','Nasser','Farouk','Zaki','Lotfy','Ramadan','Osman'] a),
 ar as (select array['أحمد','محمد','عمر','يوسف','كريم','سارة','نور','مريم','ياسمين','سلمى'] a)
insert into eps.candidates(id,casting_id,facts,source_kind,created_by,created_at,archived_at)
select ('5eed0000-0000-4000-9000-'||lpad(n::text,12,'0'))::uuid,'SYN-'||n,
 jsonb_build_object(
  'name',case when n%7=0 then (select a[1+n%10] from ar)||' '||(select a[1+(n/10)%20] from lasts)
              else (select a[1+n%30] from firsts)||' '||(select a[1+(n/30)%20] from lasts) end,
  'casting_id','SYN-'||n,
  'age_or_range',case n%5 when 0 then (18+n%50)::text when 1 then (18+n%40)||'-'||(23+n%40) when 2 then null when 3 then (20+n%45)::text else 'young adult' end,
  'stated_gender',(array['Female','Male',null])[1+n%3],
  'height_measurements',case when n%4=0 then (155+n%40)||' cm' end,
  'languages',(array['["Arabic"]','["English"]','["Arabic","English"]','[]','["Arabic","French"]'])[1+n%5]::jsonb,
  'accents','[]'::jsonb,
  'skills_experience',case n%6 when 0 then 'Dance, stunts' when 1 then 'Swimming' when 2 then 'Singing, guitar' end,
  'city',(array['Cairo','Dubai','Riyadh','Alexandria','Jeddah',null])[1+n%6],
  'previous_projects_roles',case when n%9=0 then 'TV commercial lead' end,
  'classification',null),
 'archive','5eed0000-0000-4000-8000-000000000001',now()-make_interval(mins=>n),case when n%61=0 then now() end
from generate_series(1,7000) n;
insert into eps.candidate_attributes(candidate_id,talent_type,tags)
select ('5eed0000-0000-4000-9000-'||lpad(n::text,12,'0'))::uuid,(array['talent','real_family'])[1+n%2],case when n%5=0 then '{Dancer}'::text[] else '{}'::text[] end
from generate_series(1,7000,2) n;
select count(*) from (select eps.refresh_candidate_projection(id) from eps.candidates where casting_id like 'SYN-%') x;
analyze;
select (select count(*) from eps.candidates) candidates,(select count(*) from eps.candidate_name_keys) name_keys,(select count(*) from eps.candidate_fit_values) fit_values,(select count(*) from eps.candidate_search_projection) projection;
```

### bench.sql

```sql
-- Read-only timings on the throwaway container (7000 synthetic people). Warm runs: each query runs 3 times, last kept.
\pset pager off
\o /dev/null
select count(*) from eps.cast_library_ranked('{"q":"ahmed"}');
select count(*) from eps.cast_library_ranked('{}');
\o
\echo '=== 1 ranked q=ahmed (full plan)'
explain (analyze, buffers, verbose off) select * from eps.cast_library_ranked('{"q":"ahmed"}');
\echo '=== 2 ranked q=Mohamed Hassan'
explain (analyze, buffers, summary on, costs off, timing off) select count(*) from eps.cast_library_ranked('{"q":"Mohamed Hassan"}');
explain (analyze, buffers, summary on, costs off, timing off) select count(*) from eps.cast_library_ranked('{"q":"Mohamed Hassan"}');
\echo '=== 3 ranked q=zzqq (no match: tier-5 path for everyone)'
explain (analyze, summary on, costs off, timing off) select count(*) from eps.cast_library_ranked('{"q":"zzqq"}');
explain (analyze, summary on, costs off, timing off) select count(*) from eps.cast_library_ranked('{"q":"zzqq"}');
\echo '=== 4 ranked no q'
explain (analyze, summary on, costs off, timing off) select count(*) from eps.cast_library_ranked('{}');
explain (analyze, summary on, costs off, timing off) select count(*) from eps.cast_library_ranked('{}');
\echo '=== 5 role fit scan (gender female, age 25-35)'
explain (analyze, buffers, summary on) select count(*) from eps.candidate_fit_values v
 where eps.role_fit_quick(v.vals,'{"gender":["female"],"age":{"min":25,"max":35}}'::jsonb)
  and (eps.role_cast_fit(v.vals,'{"gender":["female"],"age":{"min":25,"max":35}}'::jsonb)->>'fits')::boolean;
explain (analyze, summary on, costs off, timing off) select count(*) from eps.candidate_fit_values v
 where eps.role_fit_quick(v.vals,'{"gender":["female"],"age":{"min":25,"max":35}}'::jsonb)
  and (eps.role_cast_fit(v.vals,'{"gender":["female"],"age":{"min":25,"max":35}}'::jsonb)->>'fits')::boolean;
\echo '=== 5b role fit scan with languages (value field)'
explain (analyze, summary on, costs off, timing off) select count(*) from eps.candidate_fit_values v
 where eps.role_fit_quick(v.vals,'{"gender":["female"],"age":{"min":25,"max":35},"languages":["Arabic"]}'::jsonb)
  and (eps.role_cast_fit(v.vals,'{"gender":["female"],"age":{"min":25,"max":35},"languages":["Arabic"]}'::jsonb)->>'fits')::boolean;
\echo '=== 6 hidden_count second pass: cast_library_matches(no q)'
explain (analyze, summary on, costs off, timing off) select count(*) from eps.cast_library_matches('{}');
\echo '=== 7 exact_age_only subquery'
explain (analyze, summary on, costs off, timing off) select count(*) from eps.candidate_fit_values v where eps.search_age_exact(v.vals) and eps.search_age_reliability(v.vals)->>'age_kind'='exact';
\echo '=== 8 full public.eps_search_candidates as an internal user'
begin;
select set_config('request.jwt.claims',json_build_object('sub','5eed0000-0000-4000-8000-000000000001','role','authenticated')::text,true);
select set_config('request.jwt.claim.sub','5eed0000-0000-4000-8000-000000000001',true);
\timing on
\o /dev/null
select public.eps_search_candidates('{"q":"ahmed","limit":25,"age_reliability":true}');
select public.eps_search_candidates('{"q":"ahmed","limit":25,"age_reliability":true}');
\o
\echo '--- q=ahmed limit 25 (warm)'
select jsonb_array_length(public.eps_search_candidates('{"q":"ahmed","limit":25,"age_reliability":true}')->'data');
\echo '--- no q limit 25 (warm)'
select jsonb_array_length(public.eps_search_candidates('{"limit":25,"age_reliability":true}')->'data');
select jsonb_array_length(public.eps_search_candidates('{"limit":25,"age_reliability":true}')->'data');
\echo '--- q=zzqq'
select jsonb_array_length(public.eps_search_candidates('{"q":"zzqq","limit":25}')->'data');
\echo '--- q=Mohamed Hassan limit 50'
select jsonb_array_length(public.eps_search_candidates('{"q":"Mohamed Hassan","limit":50}')->'data');
\echo '--- city+gender filters, no q'
select jsonb_array_length(public.eps_search_candidates('{"city":"cairo","stated_gender":"female","limit":25}')->'data');
\timing off
rollback;
```
