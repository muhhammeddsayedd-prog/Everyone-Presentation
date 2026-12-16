---
name: everyone-studio-operations
description: Use any of the 154 Everyone Presentation Studio operations that the default tools don't cover, through find_operations, read_operation and run_operation (or directly in Claude Code's full toolset). Use when a task needs slots, scenes, copies, slide wording, versions, members, library facts, duplicates, Reviewed confirmation, jobs, audience presets, settings, folders or anything else beyond the journey tools; or when a call needs row_version, an idempotency key or paging. Includes the generated operation catalog and the list of risky operations.
---

# The escape hatch: every Studio operation

Follow the core rules of the `everyone-studio` skill.

The 19 journey tools cover the usual work. When they don't, use one of the **154 atomic operations**, listed by area in [references/operations.md](references/operations.md). **Prefer a journey tool whenever one fits.** It composes the steps, checks state and suggests next actions.

## The method

1. **Find it:** `find_operations { query: "copy slots" }` returns up to 20 matches. Each has `call_with`, `required`, `destructive` and `read_only`. If you know the name from the catalog, skip to step 2.
2. **Read its schema:** `find_operations { name: "create_copy" }` returns the full `input_schema`. Do this before the first call to any operation, every time. Schemas are strict: unknown fields are refused and enums are exact.
3. **Read the current state** with a read operation or a journey read, to get IDs and the `row_version`.
4. **Call it:**
   - reads: `read_operation { name, arguments: {...} }`;
   - changes: `run_operation { name, arguments: { <path ids>, body: { row_version, ... }, idempotency_key } }`.

     Path IDs (`workspace_id`, `role_id`…) sit beside `body`, as the schema shows.
5. **On `VALIDATION_FAILED`:** `error.details.fields` lists each failing `path` and rule (`required` + `property`, `additionalProperties` + `property`, `enum` + `allowed`). Fix exactly those and resend.

## row_version and keys

- Every change sends the `row_version` of the thing you read. Some operations fence on a different record; the schema and description say which:
  - copies, hidden slides, `reorder_workspace` and scene ordering use the **workspace** `row_version`;
  - new casting choices and Main use the **slot** `expected_slot_row_version`.
- `STALE_RESOURCE_VERSION` means it changed after you read it. Read it again, re-check, and resend.
- **Always pass your own `idempotency_key`:** new per intent, the same one to retry that intent. Without one, `run_operation` derives a key that lasts 10 minutes, so a deliberate identical repeat within that time (the same comment twice) is skipped.
- A few changes take no key (`set_staff_pick`, `answer_availability`, `hold_review_link`, `request_portrait_framing`). Don't repeat them blindly after an unclear error; read the state first.

## Lists and paging

- List operations take `cursor` + `limit` (1–100, default 25) and return `page.next_cursor`. Follow the cursor until it is null when you need everything.
- Some lists have no cursor: copies, members, project groups (capped at 200), candidate photos (≤50).
- Async operations return a `job_id`. Follow it with `wait_for_job` and never call again to "speed it up".

## Risky operations

Some operations change shared records, reach real people, cost money, or cannot be undone. [references/risky-operations.md](references/risky-operations.md) lists them. Before any of them:
1. say what will change and for whom;
2. get an explicit yes;
3. do it once;
4. report the result.

**Never change Studio Settings** (`update_settings`, audience presets, template version, domain access) unless a Studio administrator explicitly asks for that exact change.

## Useful recipes

| Task | Operations |
|---|---|
| Slot IDs and labels for a role | `project_status` (roles[].slots), or `read_operation list_slots { role_id }` |
| Rename a slot or add its slide note | `run_operation update_slot` |
| Make a person in Final a Main (others stay Main), or turn every Main of a slot into a Backup | `run_operation set_slot_main { slot_id, body: { assignment_id \| null, expected_slot_row_version, replacement_behavior: "keep_other_mains" } }`; undo with `undo_slot_main` |
| Deck-only wording for a person | `run_operation update_assignment { assignment_id, body: { row_version, slide_wording } }` |
| Copies (title slides) | `list_copies`, `create_copy`, `update_copy`, `set_copy_slots`, `ungroup_copy` |
| Project availability / internal note for a person | `run_operation update_workspace_candidate { workspace_candidate_id, body: { row_version, availability?, internal_notes? } }` |
| What blocks an export, slide by slide | `read_operation get_workspace_review { workspace_id, series_id }` |
| Saved versions | `read_operation list_versions { series_id }`, `get_version { version_id }` |
| Duplicates | `read_operation list_duplicate_matches { candidate_id }`, then, after the person decides, `run_operation resolve_duplicate` |
| Confirm facts | `run_operation confirm_candidate_reviewed { candidate_id, body: { row_version, confirmation_note? } }` (only when the person checked) |
| Jobs | how many, by kind and state: `read_operation get_workspace_job_counts { workspace_id }` (one read, up to 5 examples); each one: `read_operation list_jobs { workspace_id, status }`, `get_job`; retry with `run_operation retry_job { job_id, body: { row_version } }` after asking |
| Scenes | `list_scenes`, `create_scene`, `link_scene_occurrence`… (scenes never add slots or change casting) |
| Who's on the project | `read_operation list_project_members { project_id }` |
| What this person may do | `read_operation get_capabilities` |
| How long the calls on a project took (per tool and per agent: calls, failures by code, p50/p95, total time, first/last call) | `read_operation tool_call_report { workspace_id, from?, to? }` (ISO times; default the last 24 hours, at most 31 days; calls are kept 30 days). Agents are the `X-EPS-Agent` label, or `session-<8 hex>` without one. |
| When roles, slides or placements were made | `list_roles`, `list_slots` and `list_assignments` rows carry `created_at` (UTC) |
