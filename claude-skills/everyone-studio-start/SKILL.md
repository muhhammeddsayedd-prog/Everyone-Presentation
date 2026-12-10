---
name: everyone-studio-start
description: Start a cast presentation in Everyone Presentation Studio and turn a casting breakdown (brief) into confirmed roles. Use when the person says "start", "new presentation", "set up the project", pastes or attaches a breakdown, asks to read a brief into roles, or wants to add, rename, re-count, filter or remove roles and answer the brief's open questions. Covers start_presentation, wait_for_job, adjust_roles (with its confirm step) and cast filters.
---

# Start a presentation and settle the roles

Follow the core rules of the `everyone-studio` skill:
- act as the person;
- never invent facts;
- ask before removing anything;
- one new `idempotency_key` per intent.

## 1. Find or create the project

1. Use `find_project` with the project or client name.
   - **One clear match:** use `project_status`.
     - If `workspace` is null, the presentation hasn't started: go to step 2 with `body.project_id`.
     - If roles already exist, don't start again: go to step 4.
   - **No match:** confirm the exact project name (and client, if known) with the person before creating anything. A new project goes into the shared central records.
2. Ask which lane to open on if it matters. The default is Cast Selection; the in-app default is Cast Shortlist.

## 2. Get the breakdown text

- **Attached in chat** (PDF, Word, image of text): read it yourself and paste the **full text** as `brief_text`. Keep the original wording; don't summarise, clean up or "improve" it. The limit is 60 KB.
- **Shared by link:** use `bring_in_file { kind: "breakdown", link }` (see `everyone-studio-files`). It starts the reading itself.
- **Only in the person's head:** take down what they tell you, then use `adjust_roles` `add` directly (step 4). Don't invent a breakdown.

## 3. Start and read the brief

```
start_presentation { body: { name: "<project>" | project_id, lane?, brief_text }, idempotency_key: "start-<project>-<time>" }
→ job_id → wait_for_job { job_id } (waits up to 120 s; repeat while running, usually once or twice)
```

When reading succeeds, `outcome` already holds what casting needs:
- `workspace_id`;
- `roles[{role_id, name, headcount, slot_ids, open_questions, cast_filters_set}]`.

So you don't need `project_status` just for the ids. Call it (or `read_operation list_roles`) only when you need the requirements text or the questions themselves.

Present the roles as a short table: role, headcount, the key requirements, and the open questions. Mark missing values as "Not provided". Never fill them from your own assumptions. `cast_filters_set: false` means `find_people` will list everyone for that role; say so.

If the job fails with `EXTRACTION_REFUSED` or similar, say so, and offer to add the roles by hand with the person.

## 4. Confirm and fix roles with adjust_roles

Batch up to 20 changes in one call. The actions are:
- `add { name, headcount?, requirements? }`;
- `update { role_id, name? | requirements? | cast_filters? | presentation_note? | category? }`;
- `resolve_questions { role_id, field_paths? }`: mark open questions answered once the person has answered them;
- `set_headcount { role_id, headcount }`;
- `archive { role_id }`.

Rules:
- **Removals always preview.** Lowering a headcount below the current slots, or archiving a role, returns `needs_confirmation` with the people who would lose their place.
  - Show the preview: role, slots, and each person's name and position.
  - Ask the person, then resend the **same changes** with `confirm_token` and the **same key**.
  - If they say no, stop. If the token was rejected because something changed, show the new preview.
- **Raising a headcount** just adds slots ("Waiter 3").
- An **unknown headcount** gets one provisional slot. Ask the person for the real number.
- **Cast filters** decide who `find_people` shows. They are structured fields such as age range, gender and languages.
  - Values within a field are alternatives; fields must all match.
  - A person with no value for a filtered field is hidden ("unknown hides").
  - Use filters only for real requirements the person or the brief gave.
  - Read the allowed values first with `read_operation get_cast_filter_options`, or ask for suggestions with `read_operation suggest_candidate_filters`.
- **Notes, not filters:** shoot dates, location, availability and scenes. Keep them in requirements or the `presentation_note`.
- **Turning open questions into client questions:** when the person asks, list each open question as a short question they can send. Don't answer the questions yourself.

## 5. Hand over

End with a status line: roles, slots per role, any open questions left, and the next step (usually "find cast", see `everyone-studio-casting`).

When the person wants the whole presentation built, go straight on with the fast path in the `everyone-studio` skill: `wait_for_job`'s `next_actions` already suggests `find_people` with `role_ids` for every role (up to 6 per call).

## Pitfalls

- Sending `brief_text` again on a started project starts a new reading. Use it only for a genuinely new breakdown, and say so first.
- `start_presentation` creates a project only with project-creation permission. Guests must use an existing `project_id`.
- Scenes never add slots. One role is one character, even if it appears in many scenes.
