# The 22 default tools

claude.ai sees these 22 tools:
- 19 **journey tools**, each doing one meaningful step of the work;
- 3 **escape-hatch tools** (`find_operations`, `read_operation`, `run_operation`) that reach the 154 underlying operations.

Claude Code may also see the full list when the connection sends `X-EPS-Toolset: full`. Any tool can be called by name in either toolset.

Every journey result has:
- `summary`: one or two sentences you can relay;
- `next_actions`: `[{tool, arguments, why}]`.

Writes also have `status`. Images come as a separate image block, with their caption and size in the JSON.

Conventions:
- `key` means `idempotency_key`: a string of 16–200 characters. Use a new one per intent, and the same one only to retry or confirm.
- `body` holds the change for write tools. Path IDs (`workspace_id`, `project_id`, `series_id`) sit beside `body`, not inside it.

---

## Reading

### find_project `{ q?, limit? (1–25, default 10) }`
Finds projects by name or client, newest first.
- **Returns:** `projects[{project_id, name, client, workspace_id, started, can_edit}]`.
- `started: false` means there is no presentation yet. `can_edit: false` means you can only read.
- There is no paging beyond 25, so narrow `q` if the project isn't there.

### project_status `{ project_id }`
Where a project stands, in one read. Use it first.
- `project` and `workspace` (`id`, `active_lane`, `row_version`, `draft_revision`).
- `roles[{id, name, headcount, open_questions, slots[{slot_id, label, people, main_assignment_id, open}]}]`. `slots` is null if they couldn't be read.
- `counts{people_in_project, unreviewed_people, open_slots, roles_with_open_questions}`.
- `lanes[{lane, people, series_id, live_links[{id, series_id, label, expires_at, never_expires, held}], feedback}]`. Expired and revoked links are left out.
- `live_links_readable`. `false` means this person may not manage links, **not** that there are none.
- `active_jobs[{job_id, kind, status, stage, progress}]`.
- With no workspace yet, `next_actions` suggests `start_presentation`.

### find_people `{ workspace_id, role_id?, q?, fits_role?, limit? (1–25, default 12) }`
Searches the cast library for this presentation.
- With `role_id`, it shows by default only people who fit the role's cast filters. `fits_role: false` shows everyone.
- Each person: `candidate_id, name, age, gender, city, languages, tapes, reviewed, has_picture, role_fit{fits, missing, unknown}`.
- `unknown` means the person's profile lacks a value the filter needs. Say so; never assume they fit.

### view_person `{ candidate_id, workspace_id? }`
One person in full:
- facts;
- profile values, each with its `source`;
- `in_project{workspace_candidate_id, picture_chosen}`;
- `photos[{photo_id, asset_id, cover}]`;
- `tapes[{candidate_media_id, frames, languages}]`;
- `frames[{asset_id, candidate_media_id, timestamp_ms}]`;
- their **current picture as an image**.

Pass `workspace_id` to see the picture chosen for that presentation.

### contact_sheet — pick exactly one mode
- `{ workspace_id, lane, role_id? }`: the people cast in a lane. Legend rows hold `candidate_id, assignment_id, role, role_id, slot, slot_id, position, in_selection`.
- `{ candidate_ids: [...≤16] }`: several people side by side.
- `{ candidate_id }`: all of one person's photos and frames. Legend rows hold `kind, photo_id | asset_id, candidate_media_id, timestamp_ms`, which is exactly what `set_picture` needs.

Returns one numbered grid image (up to 16 tiles) plus `legend`, `shown` and `total`. A grey tile means no picture.

### review_digest `{ workspace_id, lane?, since? }`
Client feedback from live links:
- per person: `likes`, `dislikes`, `unresolved_comments`, `availability`, `staff_picks`, `comments[{comment_id, author, company, from_team, link, series_id, body, resolved, reply_to, at}]` (10 newest);
- `totals`;
- `lane_series[{lane, series_id}]`.

`since` limits **only the comments**; the counts stay totals (`since_applies_to: "comments"`). Answer with `reply_to_client`, using the comment's `series_id`.

### wait_for_job `{ job_id, wait_seconds? (0–45, default 25) }`
The only way to follow long work. It waits, then returns `job{status, stage, progress}` and an `outcome`. Statuses:
- **still running:** call it again;
- **`succeeded`:** for a brief, `outcome.roles` and `open_questions`; for a tape, `outcome.candidate_id`; for a render, `outcome.version_id`, with `check_export` next;
- **`failed`:** with a retryable error, `next_actions` suggests `run_operation retry_job`. Tell the person before retrying;
- **`waiting_for_input` / `cancelled`:** report it and stop.

### check_export `{ version_id } | { workspace_id, lane? (default selection) }, pictures? (default true)`
What the client sees in a saved export:
- `slides[{order, role, slot, position, person, fields, has_picture, has_video}]`;
- `missing_pictures`;
- `up_to_date`. `false` means the presentation changed since, so suggest a new export;
- `current_issues` that would block a new export;
- a grid image of the slide pictures.

---

## Changing

### start_presentation `{ body: { project_id | name, client_id?, lane?, brief_text? (≤60 KB) }, key }`
- Creates the project, or continues `project_id`, plus its workspace.
- With `brief_text`, it starts reading the brief into roles and returns `job_id`. Then `wait_for_job`, then `project_status`.
- For a project that already has roles, change them with `adjust_roles`. Send `brief_text` again only for a genuinely new breakdown.
- Creating a project needs project-creation permission. Guests can only continue an existing `project_id`.

### adjust_roles `{ workspace_id, body: { changes[≤20], confirm_token? }, key }`
Each change has an `action`:
- `add`: `name`, `headcount` (default 1), `requirements`;
- `update`: `role_id`, plus any of `name`, `category`, `requirements`, `cast_filters`, `presentation_note`;
- `resolve_questions`: `role_id`, `field_paths?` (all open questions if left out);
- `set_headcount`: `role_id`, `headcount`;
- `archive`: `role_id`.

Removing slots (an archive, or any headcount below the role's current slots) first returns `status: "needs_confirmation"` with `preview.removes[{role, slots, people[{name, position, in_selection}]}]` and `confirm_token`. Show the preview and ask. Then resend the **same changes** with `confirm_token` and the **same key**. The token expires as soon as anything in scope changes.

### add_person `{ workspace_id, body: { facts{name, …}, profile?, role_id? | slot_id?, override_requirements? }, key }`
Creates a new library person **from facts the person gave you**, then adds them to the presentation and optionally places them.
- Allowed facts: `name` (required), `casting_id`, `age_or_range`, `stated_gender`, `height_measurements`, `languages`, `accents`, `skills_experience`, `city`, `previous_projects_roles`, `classification`.
- `needs_confirmation` means they don't fit the role. The library person **already exists** at that point. Ask; then repeat with `override_requirements: true` and the same key.
- `possible_duplicate: true`: check with `read_operation list_duplicate_matches` before going on.
- It cannot attach a photo or tape. Use `bring_in_file` for a tape.

### cast_people `{ workspace_id, body: { moves[≤30] }, key }`
Each move names a person with `candidate_id` (from the library) or `workspace_candidate_id`, plus a place, `role_id` or (better) `slot_id`:
- `lane`:
  - `shortlist` keeps them on the Shortlist only, so it **unpicks** them from Selection and Final;
  - `selection` picks them;
  - `final` picks them as Main or Backup. Backup is the default; Option is refused.
- `position`:
  - `main` replaces the slot's Main, and the old Main becomes Backup;
  - `backup` or `option` on the current Main clears the Main first.
- `remove: true, assignment_id`: removes that casting choice. Ask first.
- `override_requirements: true`: only after the person agreed to cast someone who doesn't fit.

Without `slot_id`, it uses the person's existing slot, then a slot with no Main (for main), then an empty slot. Moves run in order and each has its own result (`placed`, `removed`, `needs_confirmation`). The lane counts come back too.

### set_picture `{ workspace_id, body: { candidate_id, photo_id | frame_asset_id | (candidate_media_id + timestamp_ms), crop? }, key }`
Pins the person's picture **for this presentation**.
- **A moment in a tape:** a frame within ±40 ms is reused, otherwise one is extracted (waits up to 40 s). If the result is `pending`, `wait_for_job`, then call again with the same arguments and key.
- **`crop`:** `"auto"` or `{focal_x, focal_y, zoom}`.
- Pick the picture with `contact_sheet { candidate_id }` first.

### organise_slides `{ workspace_id, body: { hide_slot_ids?, show_slot_ids?, role_order? }, key }`
- Hides or shows slides by slot ID. Hidden slides stay in the editor but leave every download and client link.
- `role_order` reorders roles; send every role ID in the new order.
- `duplicate_slot_id` (on its own, with `duplicate_position?` before/after and `carry_assignment_ids?`) adds a slide of the same role next to that slide; carried cast keep their picture and wording and start in the Selection. See `everyone-studio-slides`.
- `delete_slot_ids` deletes slides after a preview (`confirm_token`); see `everyone-studio-slides`.

### share_with_client `{ workspace_id, body: { action, … }, key }`
- **`action: "create"`** with `lane`, `label?`, `expires_in_days` (1–180, default 30) **or** `never_expires: true` (only after the person confirms), `downloads?` (default false), `feedback_visibility?` (`private` default, or `shared`).
  - Returns `url`. It is shown **only now** (and at rotate), so give it to the person straight away.
- **`hold` / `release`:** `link_id`. Hold freezes what the client sees; release goes back to live.
- **`rotate`:** `link_id`. Gives a new address; the old one stops.
- **`revoke`:** `link_id`, `reason?`. Already-downloaded files cannot be recalled.

### invite_people `{ project_id, body: { emails[≤20], role (viewer|editor|manager), access_days | access_never_expires, message? }, key }`
- Each result has `status`, `invite_url` and `invitation_id`.
- **The app sends no email.** Give each person their own `invite_url`. It is single use, valid 14 days, and shown only once.
- @everyone.film addresses join as Team; others join as Guests.

### reply_to_client `{ series_id, body: { assignment_id, comment?, reply_to?, visibility?, staff_pick?, availability?, note? }, key }`
- `comment` plus `reply_to` answers a client comment. Set `visibility` explicitly: `external` is visible to clients, `internal` is a team note.
- `staff_pick` is `like`, `dislike` or `null`.
- `availability` is `available`, `not_available` or `checking`, plus an optional `note`. It shows on every client link of the lane.

### export `{ workspace_id, body: { lane? (default selection), format? (pdf|pptx|keynote) }, key }`
Measures, renders and saves an immutable version, then returns `download_url`.
- `ready`: give the person the link. It opens only for people signed in to Studio.
- `pending`: `wait_for_job`, then call `export` again with the same arguments and key.
- `blocked` / `failed`: report `blocking[{code, message}]`. Text never gets clipped, so an overflow must be fixed.

### bring_in_file `{ workspace_id, body: { kind, link?, candidate_id? }, key }`
`kind` and its limits:

| kind | What | Max size |
|---|---|---|
| `breakdown` | PDF, Word or text; read into roles | 20 MB |
| `logo`, `agency_logo` | PNG, JPEG or WebP | 5 MB |
| `video` | A tape; scanned into a person, or into `candidate_id` | 100 MB |
| `supporting_file` | Needs `candidate_id` | 20 MB |

- `link` must be a Google Drive link set to "anyone with the link", a Dropbox link, or a public https link.
- Without `link`, it returns `upload_page`, a Studio page where the person drops the file.
- A `job_id` in the result means processing has started; follow it with `wait_for_job`.

---

## Escape hatch

### find_operations `{ query? | name?, limit? (≤20) }`
- `query` lists matching operations, each with `call_with` (`read_operation` or `run_operation`), `required`, `destructive` and `read_only`.
- `name` returns one operation's full `input_schema`. Always read the schema before the first call.

### read_operation `{ name, arguments }`
Runs a read-only operation. Refuses changes.

### run_operation `{ name, arguments }`
Runs a change.
- Put `row_version` (from your read) and your own `idempotency_key` inside `arguments`.
- If you leave the key out, one is derived for 10 minutes, so a deliberate identical repeat in that window is skipped.
