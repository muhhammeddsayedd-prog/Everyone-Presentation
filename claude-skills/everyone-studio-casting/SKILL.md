---
name: everyone-studio-casting
description: Find, compare, add and place cast in Everyone Presentation Studio. Use when the person asks to suggest or search people for a role, compare faces, look at someone's profile or tapes, add a person by hand, put people on the Selection, Shortlist or Final, make someone Main or Backup, remove a casting choice, check who fits a role, handle possible duplicates, or confirm facts as Reviewed. Covers find_people, contact_sheet, view_person, cast_people, add_person and the related operations.
---

# Find and place cast

Follow the core rules of the `everyone-studio` skill:
- never invent facts or pictures;
- ask before casting someone who doesn't fit, removing anyone or merging;
- one new `idempotency_key` per intent.

**AI never decides the cast.** You suggest and explain; the person chooses.

## Get your bearings

Right after a brief reading, `wait_for_job`'s `outcome` already has `workspace_id` and each role's `role_id` and `slot_ids`. Otherwise run `project_status { project_id }`. You need:
- `workspace.id`;
- each role's `slots` (`slot_id`, `label`, `open`, `main_assignment_ids`);
- who is on each slot (`cast`, with `assignment_id` and `lane`); add `roster: "names"` when you need their names;
- the lane counts.

Use slot IDs whenever a role has more than one slot.

## Suggest people for a role

1. `find_people { workspace_id, role_id, limit }`, or for several roles at once `find_people { workspace_id, role_ids: [...≤6] }`. By default it shows only people who fit each role's cast filters.
   - With `role_ids` the answer is `roles[{role_id, role, people, next_cursor, hidden_count, filters_set}]`, 8 people per role unless you set `limit` (up to 50).
   - `role_fit.missing` means the requirement isn't met.
   - `role_fit.unknown` means the profile lacks the value. Say "unknown", not "fits".
   - `hidden_count` people matched but not the role's filters. `fits_role: false` shows them (say that it widens the search).
   - Narrow with `q` (name or text), `age_or_range`, `exact_age_only`, `gender`, `language`, `skill`, `city` or `review_status: "reviewed" | "unreviewed"`. Use only requirements the person or the brief gave.
   - For more, send `next_cursor` as `cursor` with the same search and one `role_id`.
   - `in_project: true` means the person is already in this presentation; use their `workspace_candidate_id` in moves if you like.
2. Compare faces with one `contact_sheet { candidate_ids: [...≤16] }`. Look at the image, and refer to people by the number and name in the legend.
3. For a shortlist of suggestions, give each person a one-line reason drawn **only from their returned facts** (age, city, languages, skills, tapes, reviewed). Don't add anyone until the person chooses.
4. Open one person in full with `view_person { candidate_id, workspace_id }`: facts with sources, tapes, frames and the current picture.

## Find a list of names (a client deck, a cast sheet)

1. `find_people { workspace_id, names: [...≤100] }`. Each name is a string or `{ name, gender?, age?, casting_id? }`. Add `role_id` to keep only people who pass that role's filters. Send 100 names per call: a 230-name deck takes 3 calls.
2. The answer is `names[{ref, name, confidence, options, excluded, hints_ignored}]`, one block per name, in the order you sent them.
   - `matched`: cast the first option.
   - `check`: show the options to the person, or compare them with `contact_sheet`, before casting. The answer's next action already holds those ids.
   - `not_found`: leave the slot empty. Never pick the nearest name.
   - Hints only rule people out. `excluded` says who was ruled out and why (`excluded_by`). A hint the library can't read is listed in `hints_ignored`.
   - `other_profiles` are probable duplicates of the same person. Cast the option shown, not the duplicates.
   - `match.reason: "alias"` means the name matched another spelling saved on that profile (see below).
3. Then place everyone in one `cast_people` call (≤30 moves per call).

Add `detail: "brief"` for long lists: each option then has only `candidate_id, name, match{confidence, reason}, gender, age, city, tapes, reviewed, has_picture, other_profiles`, which keeps the answer small. Open the one you need with `view_person`. `detail: "brief"` works for `q` and `role_ids` searches too.

### Save a spelling the deck uses

When the person confirms that a deck name is a library person under another spelling (for example a deck's "Mohamed" for the profile's "Muhammad"), ask, then save it so later searches find them:

```
run_operation { name: "add_name_alias", arguments: { candidate_id, idempotency_key: "alias-<person>-<time>",
  body: { alias: "<the spelling as written>", source: "deck" | "staff" | "import", note?: "<where it was seen>" } } }
```

- `outcome`: `added` (saved), `already_listed` (the profile had it), or `same_as_name` (it is already the profile's name; nothing saved).
- A spelling never merges profiles and never changes the profile's name. It needs the cast edit permission (`cast.write`).
- Only save a spelling the person confirmed. Never save a guess, and never save one to make a `check` or `not_found` look like a match.
- A profile that was linked into another one answers `INVALID_TRANSITION`: save the spelling on the profile it was linked into.

## Place people: cast_people

Send one batch of up to 30 moves. One call can cover every role; don't send one call per role or per person:

```
cast_people { workspace_id, body: { moves: [
  { candidate_id, slot_id, lane: "final", position: "main" },
  { candidate_id, slot_id, lane: "picked" },
  { candidate_id, role_id, lane: "pool" },
  { remove: true, assignment_id }
] }, idempotency_key: "cast-<project>-<role>-<time>" }
```

How it behaves:
- **Lanes are nested: Selection ⊇ Shortlist ⊇ Final.** Use the lane ids:
  - `pool` keeps someone in the Selection only (everyone cast), which takes them off the Shortlist and out of Final.
  - `picked` puts them on the Shortlist (and out of Final if they were there).
  - `final` puts them in Final. With no position they become Main if the slot has no Main yet, otherwise Backup. Option is refused.
  - Leaving `lane` out keeps their lanes. The older ids `shortlist` (= pool) and `selection` (= picked) still work with that old meaning; don't use them in new calls.
- **Main and Backup exist only in Final.** Giving `position: "main"` or `"backup"` puts the person in Final.
  - A slide can have several Mains. Making someone Main never moves anyone else to Backup.
  - Outside Final nobody is shown or printed as Main or Backup.
- **Once per slide:** a person is on a slide at most once, but can be on many slides. A move for someone already on that slide updates their lanes.
- **Add only:** when the person asks to add people (not to change lanes), send `body.add_only: true`. Then anyone already on that slide is left exactly as they are (status `already_on_slide`). With only a `role_id`, someone already on any slide of that role is also reported `already_on_slide`; send their `slot_id` to put them on another slide of the same role. A slide that cannot be saved comes back as `failed` on its own moves while the rest are placed. Removals go in a separate call. The Studio's Add to role popup works this way.
- **Retries:** after a timeout, resend the same call with the same key. Slides already saved are not written twice.
- **Slots:** with only `role_id`, the person goes to their existing slot, else a slot without a Main (for main), else an empty slot. Use `slot_id` when it matters, for example "Waiter 2".
- **Doesn't fit:** that move returns `needs_confirmation`; the others still apply. Tell the person which requirement isn't met (the message names it). Only after a yes, resend that move with `override_requirements: true` and a new key.
- **Removing** a casting choice (`remove: true, assignment_id`) takes that person out of the slot. Ask first. Get `assignment_id` from `contact_sheet { workspace_id, lane }` or `review_digest`.
- The result has one entry per move, plus the new lane counts. Confirm what changed in one or two lines.

To check the result visually, use `contact_sheet { workspace_id, lane: "picked" }`, or pass `role_id` for one role.

## A whole slot at once: cast_slot

For many people in one slot or role, or when slide notes go with the casting, use `cast_slot { workspace_id, body: { slot_id | role_id, people: [...≤50], lane? }, idempotency_key }`.

- Each person: `candidate_id` or `workspace_candidate_id`, and any of `position`, `lane`, `sort_order`, `presentation_notes`, `internal_notes`.
- It is one transaction: everything applies or nothing does. If someone doesn't fit, nothing changes and it answers `needs_confirmation` naming them.
- `replace: true` takes out everyone in the slot you did not list. Ask first.

## Notes for many people: set_notes

`set_notes { workspace_id, body: { notes: [{ assignment_id, presentation_notes?, internal_notes? }, ...≤200] }, idempotency_key }` saves slide notes and team notes in one call. `assignment_id` comes from `project_status` (`cast`), `cast_people` or `cast_slot`. `null` clears a note. Show slide wording to the person before saving it; internal notes are never shown to the client.

## Add someone who isn't in the library

Use `add_person { workspace_id, body: { facts: { name, ...only what the person gave you }, role_id | slot_id }, idempotency_key }`.

- Facts you weren't given stay out. They show as "Not provided".
- `needs_confirmation` means they don't fit the role. The library person is already created. Ask; then repeat with `override_requirements: true` and the **same key**. If the answer is no, say the person stays in the library unplaced.
- `possible_duplicate: true`: run `read_operation list_duplicate_matches { candidate_id }`, show the matches with their evidence, and let the person decide. To link or keep, use `run_operation resolve_duplicate` (`action`, `row_version`). Merges are hard to undo, so never decide it yourself.
- A tape comes in through `bring_in_file { kind: "video", link, candidate_id? }` (`everyone-studio-files`).

## Facts and Reviewed

- Library facts are shared across all projects. Correct them (`run_operation update_candidate` with `row_version`) only when the person gives the correction, and say it changes the library.
- For deck-only wording, use slide wording instead (`everyone-studio-slides`).
- **Reviewed** means "someone confirmed these facts are correct". It is not casting approval. Use `run_operation confirm_candidate_reviewed { candidate_id, body: { row_version, confirmation_note? } }` only when the person says they checked. It needs the `cast.review` permission.
- For "who isn't reviewed?", use `project_status.counts.unreviewed_people`, then `view_person` (`person.reviewed`) for the people concerned.

## Fit checks

For "does everyone fit?": for each role, compare the cast people's returned facts with the role requirements and filters. Report mismatches and unknowns per person and role. Use only profile facts; never judge from photos.

## Undo

- A Main change can be undone with `run_operation undo_slot_main` (see `find_operations name=undo_slot_main`).
- Removed or archived casting can be brought back with `read_operation get_casting_retirement` and `run_operation undo_casting_retirement`.
