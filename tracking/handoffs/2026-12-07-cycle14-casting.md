# Cycle 14 — Agent 4, bulk casting (branch `cycle14/fix-casting`)

## Cause (with evidence)
- `cast_people` (`apps/web/lib/journey/writes-casting.ts`) looped over moves and, per move, re-listed every assignment
  and every project person (paged, up to 2,000 rows each), then called `add_workspace_candidate`, `create_assignment`,
  `update_assignment` and `set_slot_main` one at a time, each followed by another full re-listing: 6–12 operations per
  person. Placing 130 people took ~470 single writes, and nothing was atomic across a slot.
- `add_person` bug (confirmed): it passed `slot_id` to `add_workspace_candidate`, but m38 `eps_add_workspace_candidate`
  uses `slot_id` only for the requirements check and strips it (`p_input-'slot_id'-'override_requirements'`) before
  `cast_mutate`. No assignment was created, yet the summary said "placed in the role".

## What changed
- **m66** `supabase/migrations/20261207130000_m66_bulk_casting.sql` (file md5 `620db9516368965be7f07208639cb511`), additive:
  - `public.eps_cast_slot_bulk(jsonb,text)`: a slot (or a role, slot chosen as `cast_people` chose it), up to 50 people
    `{candidate_id | workspace_candidate_id, position, lane, sort_order, presentation_notes, internal_notes,
    override_requirements, row_version}`, `replace`, `remove_assignment_ids`, optional `expected_slot_row_version`.
    One transaction: adds missing project people (through the unchanged `eps_add_workspace_candidate`), checks role
    requirements for every new assignment first (all non-fitting people named at once, `details.people`), single-row
    lock order, removals, unlisted Main → Backup when a new Main is listed, non-Main writes before the Main, one slot
    bump, one `casting_changed`, one `cast_slot` change event per 100 rows. Two Mains / duplicate person / listed and
    removed are refused before any read. `casting_replay`/`casting_remember` (`casting.cast_slot`).
  - `public.eps_set_notes_bulk(jsonb,text)`: up to 200 `{assignment_id, row_version?, presentation_notes?, internal_notes?}`,
    atomic, idempotent (`casting.set_notes`).
  - Helpers `eps.casting_bulk_fail/uuid/note/dto`, `eps.casting_record_bulk` (owner `eps_casting_owner`, no
    authenticated EXECUTE). Policies `casting_bulk_idempotency` (idempotency_records) and `casting_bulk_audit`
    (audit_events) added for the two new operation names, like m04's `casting_retirement_*`.
  - **No function body replaced.** Target check pins (md5 of `prosrc` without CR, owner `eps_casting_owner`):
    `casting_lock_workspaces` 11de36cc334259cb768a8e1401d55a50, `casting_lock_slot` d458c63d803e1c6f82c9a2b03cde1c52,
    `casting_replay` 057be489505357ae2f046aba3bac9b34, `casting_remember` 335a0f8fb9e625de20a945f42a11ab70,
    `casting_changed` 0f54b2d0872335823584ddebaa2a6556, `casting_assignment_dto` f6828936ec3d123a46d25b819bec17a3,
    `casting_pool_active` 09912c10dbd78c314db5dd0c643e4c4b, `casting_record_change` 2767952d4e71b17ca27fa9c1a1382df3.
    Requires m62 (and m38). Final check: owner + exact ACL `{eps_casting_owner=X/eps_casting_owner,authenticated=X/eps_casting_owner}`,
    both policies, and `casting_bulk_dto` = `casting_assignment_dto` on up to 200 live rows. Second run refused.
- Domain/central/HTTP: `packages/domain/src/casting-bulk.ts` (types, parsers), optional `castSlotBulk` /
  `setAssignmentNotesBulk` on `CastingOperations` (`casting-types.ts`), central methods + `castingBulkError` (passes the
  plain SQL refusal message and `people` indexes) in `packages/central/src/casting.ts`, routes
  `POST /workspaces/{id}/assignment-batches` and `/assignment-notes` in `apps/web/lib/casting-http.ts`.
- Operations `cast_slot_bulk`, `set_assignment_notes_bulk` (CASTING_TOOLS) and journey tools `cast_slot`
  (`POST /workspaces/{id}/slot-casting`), `set_notes` (`POST /workspaces/{id}/notes`) in `apps/web/lib/journey/cast-bulk.ts`,
  `journey-http.ts`, `mcp.ts` (JOURNEY_TOOLS). Tool count 173 → 177.
- `cast_people` rewritten: checks every move first, reads assignments + project people once (+ one `list_slots` per
  role used), chooses slots on a local picture (same rule as before), groups by slot, one `cast_slot_bulk` per slot.
  People who do not fit are reported `needs_confirmation` and the rest of that slot is applied (second call with its own
  derived key). Behaviour change: `lane: final` without a position keeps a Main as Main (it used to demote it).
- `add_person` with `slot_id`/`role_id` now adds AND places through `cast_slot_bulk` (returns `assignment_id`).
- Contracts: `tools/update_cycle14_casting_contracts.py` (idempotent; second run leaves the files byte-identical), then
  `generate_runtime_contracts.py`. `cast_people`/`add_person` descriptions updated. Probe overrides for the 4 new tools
  and `cast_people` in `tools/mcp-route-probe.ts`. `REQUIRED_MIGRATIONS` gains `20261206231000` (m62, was missing:
  that test failed on the base) and `20261207130000`. `docs/data/TRANSACTION_FUNCTIONS.md` section added.
- `setPicture` and `organiseSlides` untouched (agent 2 moves `setPicture`); only the import line and the top of
  `writes-casting.ts` (`castPeople`) changed.

## Tests (worktree root, Node 24)
- `node tools/run-tests.mjs tests/server/journey-cast-bulk.test.ts` — 9/9 pass; ESLint clean on the changed files (new: one bulk call per slot for a
  10-person role with notes; 15 moves over 3 slots = 7 calls total; unfit handling; set_notes; add_person places;
  parsers; error mapping; routes).
- Updated `journey-writes.test.ts`, `journey-audit-fixes.test.ts` to the new call shape — pass.
- `mcp-every-tool`, `mcp-journey`, `server-info` — pass.
- `npm run test:unit`: 833 tests, 832 pass, 1 fail — `theme-literals` (`styles/presentation-start.css`), which fails
  on the base too and is not touched here. (Before the probe/server-info fixes: 3 failures; `server-info` had already
  failed on the base because m62 was missing from `REQUIRED_MIGRATIONS`.) `npm run test:contracts` 13/13, `npm run test:central` 230/230.
- `python tools/check_m07_parity.py` PASS (177 tools, 220 operations). `npx tsc --noEmit -p .`: only the existing
  `tests/e2e/cast-profile-inline-video.spec.ts(114)` error (base).

## Live dry runs (rolled back, `begin … rollback`, lock 3 s, statement 60 s; acting user via `request.jwt.claims`)
Workspace `78bebc20-…` (empty test project), actor `0a79a703-…`; library ids only.
- T1 10 people with notes, 3 lanes, one Main: 10 created + added to the presentation, 1 change event — **641 ms**.
- T2 replay same key/body: identical JSON, no new rows/events — 9 ms. T3 same key, other body: `IDEMPOTENCY_KEY_REUSED`.
- T4 failure at people[4] after 4 adds: project people and assignments unchanged. T4b late failure (bad remove id): unchanged.
- T5 stale `expected_slot_row_version`: `STALE_RESOURCE_VERSION` (current 2). T6 two Mains: `VALIDATION_FAILED`
  "people[0] and people[1] are both main".
- T7 new Main + replace: old Main → Backup, 8 removed, 3 left — 318 ms. T8 set_notes 3 + replay identical — 355 ms.
- T9 filtered role: `ROLE_REQUIREMENTS_NOT_MET`, `people [0,1]`, nothing added; T10 override places them, role picks
  the slot, override recorded in the event. T11 grants: authenticated yes, anon no, helpers not executable.
- U1 50 people (max) — **2.66 s**; U2 listed Main → option leaves no Main; U3 `final` default keeps Main, Option → Backup;
  U4 per-person stale `row_version` refused; U5/U6 notes stale/unknown refuse the whole batch; U7 no capability:
  `CAPABILITY_REQUIRED`; U8 replace with no people empties 50 — 1.41 s.
- Profile: 50 new 2.60 s, 50 unchanged 0.99 s, 50 notes update 1.49 s (PostgREST `authenticated` statement_timeout is
  8 s). Cost is row security (two `casting_scope` checks per row read); DTOs are built from rows already read.
- One attempt hit `lock_timeout` on `CREATE POLICY` (eps.audit_events / idempotency_records are busy); the retry passed.

## Still unverified
- Needs m66 live (not applied). Then web deploy for the new routes/tools.
- Concurrent bulk vs single `set_slot_main` was not run as two live sessions; both take `casting_lock_workspaces`
  (workspace row FOR UPDATE) first, and `assignments_one_main` is the final backstop.
- HTTP bodies are still capped at 64 KB by the shared `readJson` (SQL accepts 1 MB): 50 people with long notes may need
  two calls.

## Orchestrator: apply and verify
1. Apply m66 with the owner tool after m62 (and after m63–m65; m66 replaces nothing they own). If it stops on
   `lock_timeout` at `CREATE POLICY`, retry at a quiet moment. It refuses a second run (`M66_ALREADY_APPLIED`).
2. After merging, rerun `tools/update_cycle14_casting_contracts.py` in order, then `generate_runtime_contracts.py` and
   `check_m07_parity.py`.
3. Staging (as a producer via Claude): `cast_slot` with `role_id` and 10 people with notes and lanes → one call,
   summary "10 placed", `project_status` shows them; repeat with the same key → same answer, no change; same key with
   another body → key reused refusal; two `position: main` → refused with nothing changed; `set_notes` on 20
   assignment ids → one call; `add_person` with `slot_id` → `assignment_id` set and the person visible in that slot;
   `cast_people` with 30 moves over 3 slots → 3 `cast_slot_bulk` calls in the server log.

## Review fixes (branch `cycle14/review-casting` from 2c75c40f)
1. `cast_people`: a move with both `slot_id` and `role_id` now sends `role_id` with the slot; `eps_cast_slot_bulk`
   refuses a slot of another role ("That slot belongs to another role.", dry run V1). One slot given with two different
   role ids in the same batch is refused in TypeScript before any write.
2. `eps.casting_record_bulk` (m66, new function, so no pin changes) now splits change records at 100 rows OR about
   3.5 MB of before+after rows, computing the boundaries first so each record still carries part/parts. m66 file md5
   is now `99a4d3f9e64390787d741b83de7af4dc`; the target pins and self-checks are unchanged.
- Dry runs (rolled back): V3 set_notes clearing 50 people with 2 x 64 KB notes each (6.5 MB before rows): 2 records,
  3.40 MB + 3.14 MB, 4.45 s. V4 replace=true over the same 50: 4 records of 3.39/3.39/3.39/2.87 MB, 1.55 s. No 23514.
  The earlier T1–T11 and U1–U8 all pass again (T1 661 ms, U1 2.76 s).
- Tests: journey-cast-bulk (10/10 with the new slot+role test), journey-audit-fixes, journey-writes, mcp-every-tool: 36 pass, 0 fail.
