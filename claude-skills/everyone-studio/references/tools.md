# The 26 default tools

claude.ai sees these 26 tools:
- 23 **journey tools**, each doing one meaningful step of the work;
- 3 **escape-hatch tools** (`find_operations`, `read_operation`, `run_operation`) that reach the other operations.

Claude Code may also see the full list when the connection sends `X-EPS-Toolset: full`. Any tool can be called by name in either toolset.

An agent can label its calls with the header `X-EPS-Agent: <label>` (1 to 32 of `a-z 0-9 _ -`, e.g. `matcher`, `builder`, `qa`, `lead`). The label only groups timing in `tool_call_report`; it never changes what a call may do.

Every journey result has:
- `summary`: one or two sentences you can relay;
- `next_actions`: `[{tool, arguments, why}]`.

Writes also have `status`. Images come as a separate image block, with their caption and size in the JSON.

Conventions:
- `key` means `idempotency_key`: a string of 16–200 characters. Use a new one per intent, and the same one only to retry or confirm.
- `body` holds the change for write tools. Path IDs (`workspace_id`, `project_id`, `series_id`) sit beside `body`, not inside it.

---

## Reading

### find_project `{ q?, limit? (1–25, default 10), archived?, label? }`
Finds projects by name or client, newest first.
- **Returns:** `projects[{project_id, name, client, workspace_id, started, can_edit, studio_url}]`. `studio_url` is the project's link in the Studio: give it to the person when they should look there.
- `started: false` means there is no presentation yet. `can_edit: false` means you can only read.
- There is no paging beyond 25, so narrow `q` if the project isn't there.
- `archived: true` lists archived projects instead; `label: "test"` lists only test runs.

### project_status `{ project_id, view? (counts | slides | full), roster? (ids | names | none, default ids) }`
Where a project stands, in one read. Use it first.

Every view has `view` (which answer this is) and `studio_url` (the presentation's link in the Studio, in the lane it was last left on; null if the server doesn't know its address). The default is `full` up to 60 people in the project and `counts` above; the counts summary then says how to ask for more.
- `view: "counts"`: a few reads at any size. `roles[{id, name, headcount, open_questions, slots, open_slots, hidden_slots, people{pool, picked, final}, mains}]`, plus `counts`, `lanes[{lane, people}]`, `jobs{total, complete, by_state, by_kind[{kind, state, count}]}` (queued, retrying, running, stalled and waiting jobs, counted) and `active_jobs` (at most 5 of them, running first). No slot ids, links, feedback or failed jobs. The slides view answers jobs the same way. Use it for "where are we?" on a big project.
- `view: "slides"`: one read of every slide in order, for a final check. `slides[{slide, role_id, role, slot_id, label, hidden, people[{candidate_id, name, lane, position, picture_chosen, picture_state, portrait_source, framed, assignment_id, workspace_candidate_id}]}]` and `roles[{id, name, slot_ids}]`. `name` is null when you cannot read the cast library. `picture_state` is `pinned` (chosen), `unset` (the default picture) or `intentionally_empty`; `framed` means the picture has a saved framing.
- `view: "full"`: everything below. On a big project it is slow (one read per role and per page of people); ask for it only when you need links, feedback or failed jobs.

The full view:
- `project` and `workspace` (`id`, `active_lane`, `row_version`, `draft_revision`).
- `roles[{id, name, headcount, open_questions, slots[{slot_id, label, people, main_assignment_ids, open, cast}]}]`. `slots` is null if they couldn't be read. `main_assignment_ids` is a list: a Final slot can have several Mains, and `[]` means none.
- `cast[{assignment_id, candidate_id, workspace_candidate_id, lane, position, picture_chosen}]`: who is on the slot. `lane` is `pool`, `picked` or `final`; `position` is set only in Final.
  - `roster: "ids"` (default) costs nothing extra.
  - `roster: "names"` adds each person's `name` (up to 60 people are read).
  - `roster: "none"` leaves `cast` out.
- `counts{people_in_project, unreviewed_people, open_slots, roles_with_open_questions}`.
- `lanes[{lane, people, series_id, live_links[{id, series_id, label, expires_at, never_expires, held}], feedback}]`. Expired and revoked links are left out.
- `live_links_readable`. `false` means this person may not manage links, **not** that there are none.
- `active_jobs[{job_id, kind, status, state, stage, progress, note}]` (every job in progress) and `jobs` (the same jobs by state, plus `failed_last_24h`).
- With no workspace yet, `next_actions` suggests `start_presentation`.

### find_people `{ workspace_id, role_id? | role_ids?, q?, fits_role?, limit? (1–50), cursor?, filters… }`
Searches the cast library for this presentation.
- With `role_id`, it shows by default only people who fit the role's cast filters. `fits_role: false` shows everyone.
- **Several roles in one call:** `role_ids` (up to 6). Each role is its own search with its own fit. The answer is `roles[{role_id, role, people, next_cursor, hidden_count, filters_set}]` instead of `people`. `limit` is per role (default 8). Not with `role_id` or `cursor`.
- **Filters:** `age_or_range` (`"30"` or `"25-35"`), `exact_age_only`, `gender` (`female` | `male`), `language`, `skill`, `city`, `review_status: "reviewed" | "unreviewed"`.
- **Paging:** `limit` is 1–50 (default 12 for one role or the library). When `next_cursor` is set, send it as `cursor` with the same search (one `role_id`, or none) for the next page.
- Each person: `candidate_id, name, age, age_kind, gender, city, languages, tapes, reviewed, has_picture, in_project, role_fit{fits, missing, unknown}`. `possible_minor: true` means they may be under 18.
  - `in_project: true` means they are already in this presentation, and `workspace_candidate_id` is given.
  - `unknown` means the person's profile lacks a value the filter needs. Say so; never assume they fit.
  - `role_fit: "no filters set"` (or `filters_set: false` per role) means the role has no cast filters, so nobody was filtered out.
- `hidden_count`: how many matched the search but not the role's filters. `fits_role: false` shows them.
- **A list of names:** `names` (up to 100) instead of `q`; see `everyone-studio-casting`.
- **Smaller answers:** `detail: "brief"` returns each person as `candidate_id, name, match{confidence, reason}, gender, age, city, tapes, reviewed, has_picture, other_profiles` only (no languages, role fit or project details). Use it for long lists and name checks, then `view_person` for detail. `detail: "full"` (default) is the full answer.
- **Search limits:** one person can run 6 library searches at once. More wait briefly; if they still can't start, the answer is `RATE_LIMITED` with `retry_after_seconds` (2–5). Send a list of names in one call instead of many single searches.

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
- `{ workspace_id, lane, role_id? }`: the people cast in a lane. Legend rows hold `candidate_id, assignment_id, role, role_id, slot, slot_id, position, in_shortlist, in_final`.
- `{ candidate_ids: [...≤16] }`: several people side by side.
- `{ candidate_id }`: all of one person's photos and frames. Legend rows hold `kind, photo_id | asset_id, candidate_media_id, timestamp_ms`, which is exactly what `set_picture` needs.

Returns one numbered grid image (up to 16 tiles) plus `legend`, `shown` and `total`. A grey tile means no picture.

### review_digest `{ workspace_id, lane?, since? }`
Client feedback from live links:
- per person: `likes`, `dislikes`, `unresolved_comments`, `availability`, `staff_picks`, `comments[{comment_id, author, company, from_team, link, series_id, body, resolved, reply_to, at}]` (10 newest);
- `totals`;
- `lane_series[{lane, series_id}]`.

`since` limits **only the comments**; the counts stay totals (`since_applies_to: "comments"`). Answer with `reply_to_client`, using the comment's `series_id`.

### wait_for_job `{ job_id, wait_seconds? (0–120, default 90) }`
The only way to follow long work. It waits, then returns `job{status, stage, progress}` and an `outcome`. Statuses:
- **still running:** call it again;
- **`succeeded`:**
  - for a brief: `outcome.workspace_id`, `outcome.open_questions` and `outcome.roles[{role_id, name, headcount, slot_ids, open_questions, cast_filters_set}]`, and `studio_url` (the presentation's link in the Studio). `next_actions` suggests `find_people` with `role_ids`, so you can cast without calling `project_status` first;
  - for a tape: `outcome.candidate_id`;
  - for a render: `outcome.version_id`, with `check_export` next;
- **`failed`:** with a retryable error, `next_actions` suggests `run_operation retry_job`. Tell the person before retrying;
- **`waiting_for_input` / `cancelled`:** report it and stop.

### check_export `{ version_id } | { workspace_id, lane? (default picked) }, pictures? (default true)`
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
- With `brief_text`, it starts reading the brief into roles and returns `job_id`. Then `wait_for_job`: its outcome already holds the role and slot ids.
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
Each move names a person with `candidate_id` (from the library) or `workspace_candidate_id`, plus a place, `role_id` or (better) `slot_id`. One call can cover every role.
- `lane`:
  - `pool` keeps them in the Selection only, so it takes them off the Shortlist and out of Final;
  - `picked` puts them on the Shortlist;
  - `final` puts them in Final as Main or Backup. With no position they become Main when the slot has none, else Backup; Option is refused.
  - The older ids `shortlist` (= pool) and `selection` (= picked) still work; don't use them in new calls.
- `position`: `main` or `backup` (Final only). A slot may have several Mains; nobody is moved to Backup.
- `remove: true, assignment_id`: removes that casting choice. Ask first.
- `override_requirements: true`: only after the person agreed to cast someone who doesn't fit.
- `body.add_only: true`: nobody already on a slide is changed (`already_on_slide`). With only a `role_id`, someone already on any slide of that role is reported `already_on_slide`; send `slot_id` to put them on another slide of it. Removals are refused in the same call.

Without `slot_id`, it uses the person's existing slot, then a slot with no Main (for main), then an empty slot. Moves are written slot by slot, one transaction per slot, and each has its own result (`placed`, `removed`, `already_on_slide`, `needs_confirmation`, `failed`). The lane counts come back too. A retry with the same key does not place anyone twice.

### cast_slot `{ workspace_id, body: { slot_id | role_id, people[≤50], lane?, replace?, remove_assignment_ids? }, key }`
Fills or updates one slot (or a role, whose slot is chosen for you) in **one transaction**: it all applies or nothing does.
- Each person: `candidate_id` or `workspace_candidate_id`, plus any of `position` (`option`, `main`, `backup`; main and backup put them in Final), `lane`, `sort_order`, `presentation_notes`, `internal_notes`, `override_requirements`.
- People not yet in the presentation are added. `body.lane` applies to everyone listed without their own lane.
- If someone doesn't fit the role, nothing changes and it answers `needs_confirmation` naming them.
- `replace: true` takes out everyone in the slot you did not list; `remove_assignment_ids` takes out the ones named. Ask first.
- Prefer it over `cast_people` for more than a few people in one role, or when notes go with the casting.

### set_notes `{ workspace_id, body: { notes[≤200] }, key }`
Slide notes and team notes for many casting choices at once.
- Each note: `assignment_id` (from `cast_people`, `cast_slot` or `project_status` `cast`), plus `presentation_notes` (on the slide) and/or `internal_notes` (team only, never shown to the client).
- `null` or blank clears a note; a field left out is kept.
- All are saved, or none is. Show slide wording to the person before saving it.

### set_picture `{ workspace_id, body: { candidate_id, photo_id | frame_asset_id | (candidate_media_id + timestamp_ms), crop? } | { pictures[≤30] }, key }`
Pins the person's picture **for this presentation**.
- **Library picture without ids:** `use: "library"` takes the person's cover photo, else their first photo, else the first frame of a tape. A person with none is answered `refused` with the reason.
- **Many people in one call:** `body.pictures: [{candidate_id, photo_id | frame_asset_id | candidate_media_id + timestamp_ms | use: "library", crop?}]`, up to 30, each person once. Don't mix it with the single form.
  - The answer has `results[{candidate_id, status, summary, picture, job_id}]`, one row per person, and an overall `status`: `pinned` (all set), `pending` (some wait for a frame) or `partial` (some were not set; see their rows).
  - A retry with the **same key** replays the people already done and does the rest. After `pending`, `wait_for_job` the job, then send the same `pictures` with the same key.
- **A moment in a tape:** a frame within ±40 ms is reused, otherwise one is extracted (waits up to 40 s). If the result is `pending`, `wait_for_job`, then call again with the same arguments and key.
- **`crop`:** `"auto"`, `"head_to_chest"` or `{focal_x, focal_y, zoom}`. `candidate_id` + `crop` alone reframes the picture already chosen.
- Every person must already be in the presentation. Pick the picture with `contact_sheet { candidate_id }` or `view_person` first: they give the `photo_id`, `asset_id` and tape moments.

### organise_slides `{ workspace_id, body: { hide_slot_ids?, show_slot_ids?, role_order? }, key }`
- Hides or shows slides by slot ID. Hidden slides stay in the editor but leave every download and client link.
- `role_order` reorders roles; send every role ID in the new order.
- `duplicate_slot_id` (on its own, with `duplicate_position?` before/after and `carry_assignment_ids?`) adds a slide of the same role next to that slide; carried cast keep their picture and wording and start in the Selection. See `everyone-studio-slides`.
- `delete_slot_ids` deletes slides after a preview (`confirm_token`); see `everyone-studio-slides`.

### share_with_client `{ workspace_id, body: { action, … }, key }`
- **`action: "create"`** needs `lane`. Also `label?`, `expires_in_days` (1–180, default 30) **or** `never_expires: true` (only after the person confirms), `downloads?` (default false), `feedback_visibility?` (`private` default, or `shared`).
  - Returns `url`. It is shown **only now** (and at rotate), so give it to the person straight away.
- **`hold` / `release`:** `link_id`. Hold freezes what the client sees; release goes back to live.
- **`rotate`:** `link_id`. Gives a new address; the old one stops.
- **`revoke`:** `link_id`, `reason?`. Already-downloaded files cannot be recalled.
- A retry of the same request with the same key is safe: the expiry no longer shifts between tries, so it replays instead of failing with `IDEMPOTENCY_KEY_REUSED`, and no second link is made.

### invite_people `{ project_id, body: { emails[≤20], role (viewer|editor|manager), access_days | access_never_expires, message? }, key }`
- Each result has `status`, `invite_url` and `invitation_id`.
- **The app sends no email.** Give each person their own `invite_url`. It is single use, valid 14 days, and shown only once.
- @everyone.film addresses join as Team; others join as Guests.

### reply_to_client `{ series_id, body: { assignment_id, comment?, reply_to?, visibility?, staff_pick?, availability?, note? }, key }`
- `comment` plus `reply_to` answers a client comment. Set `visibility` explicitly: `external` is visible to clients, `internal` is a team note.
- `staff_pick` is `like`, `dislike` or `null`.
- `availability` is `available`, `not_available` or `checking`, plus an optional `note`. It shows on every client link of the lane.

### export `{ workspace_id, body: { lane?, format? (pdf|pptx|keynote, default pdf) }, key }`
Measures, renders and saves an immutable version, then returns `download_url`.
- With no `lane`, it exports the most advanced lane that has people: Final, then the Shortlist (`picked`), then the Selection (`pool`). Name the lane when the person asked for one.
- One call waits up to about 140 s, so most exports come back `ready`.
- `ready`: give the person the link. It opens only for people signed in to Studio.
- `pending` (rare now): `wait_for_job`, then call `export` again with the same arguments and key.
- `blocked` / `failed`: report `blocking[{code, message}]`. Text never gets clipped, so an overflow must be fixed.

### archive_project `{ project_id, body: { restore? }, key }`
Archives a project: it leaves the Projects page and `find_project` for everyone. Its casting and presentations are kept. `restore: true` brings it back. Needs edit access; ask first.

### label_project `{ project_id, body: { label: "test", on? }, key }`
Marks a project as a test run, or takes the label off with `on: false`.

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
