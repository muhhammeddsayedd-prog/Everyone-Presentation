---
name: everyone-studio-slides
description: Prepare the slides of an Everyone Presentation Studio cast presentation. Use when the person asks to choose or change someone's picture or frame, pull a frame from a tape, crop a portrait, hide or show slides, add a slide above or below another (carrying some of its cast), reorder roles, group slots into copies, shorten or edit slide wording, or check whether the presentation is ready to send (empty slots, no Main, missing pictures, unreviewed facts, text that doesn't fit). Covers set_picture, organise_slides, copies, slide wording and the readiness check.
---

# Pictures, slide order and readiness

Follow the core rules of the `everyone-studio` skill:
- real pictures only;
- never fill facts;
- show wording changes before saving;
- one new `idempotency_key` per intent.

The template prints one slide per slot (in Final: Mains and Backups side by side; in the other lanes everyone as an Option), and only the fields that are provided. Text is never clipped: too-long text blocks the export until it is fixed.

## Choose a person's picture

1. Use `contact_sheet { candidate_id }` to see all of that person's photos and frames as one numbered image. Each legend row has `photo_id` or `asset_id`, and for frames also `candidate_media_id` + `timestamp_ms`.
2. Choose with the person, or propose the clearest front-facing portrait and say why. Judge the photo, not the person.
3. Pin it:
   ```
   set_picture { workspace_id, body: { candidate_id, photo_id | frame_asset_id | (candidate_media_id + timestamp_ms), crop?: "auto" | {focal_x, focal_y, zoom} }, idempotency_key }
   ```
   - **A moment in a tape:** give `candidate_media_id` + `timestamp_ms`. An existing frame within 40 ms is reused; otherwise one is extracted.
     - If the result is `pending`, use `wait_for_job`, then call `set_picture` again with the same arguments and key.
     - If it is `failed`, report it.
   - Framing is automatic (consistent face size and eye line) unless you pass `crop`.
4. Confirm with `view_person { candidate_id, workspace_id }`, which shows the chosen picture.

**Pictures for many people: one call.** Pin them together instead of one `set_picture` per person. For someone's usual library picture send `use: "library"` instead of an id (cover photo, else first photo, else a tape frame):

```
set_picture { workspace_id, body: { pictures: [
  { candidate_id, photo_id },
  { candidate_id, candidate_media_id, timestamp_ms, crop: "auto" },
  ...up to 30
] }, idempotency_key }
```

- Each person is answered on their own row in `results` (`status`, `summary`, `job_id`). The overall `status` is `pinned` (all set), `pending` (some still wait for a frame) or `partial` (some were not set).
- After `pending`, `wait_for_job` the `job_id`, then send the **same `pictures` with the same key**. The people already done replay; only the rest are worked on.
- Report every row that is not `pinned` by name and reason.
- Every person must already be in the presentation. To check pictures afterwards, use `project_status { project_id, view: "slides" }` (`people[].picture_chosen`, `picture_state`, `framed`) or `contact_sheet { workspace_id, lane }`.

**If someone has no usable picture, say so.** Never use another person's picture, a generated image, or a placeholder unless the person explicitly accepts one. "Pull frames for everyone" means: for each person, look at their contact sheet, pick a frame, and list the people with no usable frame.

## Hide, show and order

Use `organise_slides { workspace_id, body: { hide_slot_ids?, show_slot_ids?, role_order? }, idempotency_key }`.

- Take slot IDs from `project_status` (`roles[].slots[].slot_id`).
- Hidden slides stay in the editor but leave **every** download and client link, in all lanes.
- `role_order` lists every role ID in the new order. Afterwards, list the roles in their new order.

## Add a slide above or below

Use `organise_slides { workspace_id, body: { duplicate_slot_id, duplicate_position?, carry_assignment_ids? }, idempotency_key }`, on its own (no other fields).

- The new slide is a new slot of the same role, placed just `before` or `after` (default) the given slide, in its copy if it has one. The role's headcount goes up by one, and the slot takes the next label.
- If that slide has cast, ask which people to carry over (none is fine). Pass their casting choice ids (`assignment_id` on that slide) in `carry_assignment_ids`. Carried people keep their picture and slide wording and start in the Selection: not picked, not in Final.
- The result gives the new `slide.slot_id`. To undo, delete that slide (`delete_slot_ids` with the new slot id, which previews first). Its carried cast go with it, and people stay in the library.

## Delete slides

Deleting is destructive, so always ask first. Use `organise_slides { workspace_id, body: { delete_slot_ids, delete_empty_roles?, confirm_token? }, idempotency_key }`.

- The first call only previews. It answers `needs_confirmation` with how many slides and casting choices go. People stay in the cast library.
- If a role would lose its last slide, there is no `confirm_token` yet. Ask whether to delete the role too (`delete_empty_roles: true`) or keep it with its first slide (`false`), then call again.
- After the person agrees, send the same body with the `confirm_token` and the same `idempotency_key`.
- To delete a copy with its slides, pass all of its `slot_ids`. To keep the slides, ungroup the copy instead.
- To undo, send `restore_role_ids` with the `deleted_role_ids` from the result, using a new `idempotency_key`.

## Copies (title slides that group slots)

There are no default tools for copies; use the operations through the escape hatch (`everyone-studio-operations`):
- `read_operation list_copies { workspace_id }`;
- `run_operation create_copy { workspace_id, body: { row_version: <workspace row_version>, slot_ids, title?, subtitle? } }`. Without a title it is called "Copy N".
- `run_operation update_copy` renames a copy, `set_copy_slots` sets exactly which slots belong to it, and `ungroup_copy` removes it (destructive, so ask).

Copies are shared by all lanes, and each slot belongs to at most one copy. The `row_version` here is the **workspace's**, from `project_status.workspace.row_version`.

## Slide wording (deck-only text)

Slide wording changes what the slide prints for a person, not their library facts.
1. Read the current text with `read_operation list_assignments { workspace_id, output_type }`.
2. Propose shorter, consistent wording for every change and **show it before saving**.
3. Save with `run_operation update_assignment { assignment_id, body: { row_version, slide_wording } }`. Check the shape first with `find_operations name=update_assignment`.

Role and slot notes are set with `adjust_roles` `update` (`presentation_note`), or with `run_operation update_slot`. Editing facts (`update_candidate`) changes the library everywhere, so say so first.

## Readiness check ("is it ready to send?")

1. Use `project_status { project_id, view: "slides" }`: every slide in order with its people, their lane, Main/Backup and picture state, in one read. Use `view: "counts"` for the open slots per role. Check:
   - open slots (`counts.open_slots`, and slides with `people: []`);
   - Final slots with no Main (no person with `lane: "final"` and `position: "main"`);
   - people without a chosen picture (`picture_chosen: false`);
   - unreviewed people (`counts.unreviewed_people`);
   - roles with open questions.
2. Use `contact_sheet { workspace_id, lane }` to see who has no picture (grey tiles).
3. If it was exported before, use `check_export { workspace_id, lane }` for missing pictures, `up_to_date`, and `current_issues` that would block a new export.
4. Give a short list of what to fix, grouped by role. Open slots and missing facts are **warnings**: they print as Pending or are left off. Text overflow and missing media **block** the file.

Never "fix" a gap by filling facts in. Ask the person for the real value, or leave it as Not provided.
