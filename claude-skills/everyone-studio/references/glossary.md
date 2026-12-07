# Studio words

## Structure

- **Project:** a production from the central Everyone records (name, client). One project has **one casting workspace**.
- **Workspace / presentation:** where roles, cast and slides live. It has a `row_version` (any change) and a `draft_revision` (a change to presentation content).
- **Brief / breakdown:** the client's casting brief. Reading it creates roles, headcounts and requirements. Anything missing or unclear becomes an **open question** ("Needs clarification"). Open questions never block work.
- **Role:** a character, such as "Mother".
  - Its **requirements** are age, gender, look, languages, accents, skills and notes.
  - Its **cast filters** are structured requirements. Values within one field are alternatives (OR); fields combine (AND). A person with no value for a filtered field does **not** match ("unknown hides").
  - Shoot dates, location, availability and scenes are notes that print on slides but never filter.
- **Slot:** one place in a role, such as "Waiter 2". The headcount creates the slots. An **open slot** has nobody yet and prints as **Pending**.
- **Scene:** a scene reference. Scenes link to roles but never add slots.

## People

- **Cast library:** one shared library of people across all projects. Facts there are shared, so editing them changes every project. Guests never see the library.
- **Candidate / person:** someone in the library (`candidate_id`).
  - Facts are filled from their tape (speech in Arabic, English or both) or typed by staff.
  - Staff entries always win.
  - Only **height** among the measurements reaches slides and clients.
- **In the project / pool:** a person added to this presentation (`workspace_candidate_id`). Their project **picture** is pinned here.
- **Tape:** a person's video. A tape gives one person, and up to three frames are picked from it. Pictures are always real photos or frames, never generated.
- **Unreviewed / Reviewed:** whether someone confirmed the person's facts. **Reviewed is factual confirmation, not a casting decision.** Filling a gap on a Reviewed profile means it needs confirming again.
- **Possible duplicate / Same person?:** a name match that a person must decide. Merging happens automatically only for the same video file or the same stated casting ID.

## Casting

- **Casting choice / assignment:** a person in a slot (`assignment_id`). It starts as **Option**.
- **Main / Backup:** only in Final. Any number of Mains and Backups per slot; a new Main moves nobody, and Undo exists. Outside Final everyone is an Option.
- **Lanes:** Selection ⊇ Shortlist ⊇ Final (lane ids `pool`, `picked`, `final`).
  - **Selection** is every choice.
  - **Shortlist** is the picked ones (`shortlist_included = true`).
  - **Final** is the ones pushed on from the Shortlist (`final_included = true`), each Main or Backup.
  - Titles: "Cast Selection", "Cast Shortlist", "Final Cast". Saved versions keep what they printed; before 2026-12-07 the first two names were the other way round.
- **Once per slide:** a person is on a slide at most once (`ALREADY_ON_SLIDE`), and can be on many slides.
- **Doesn't fit:** the person fails the role's cast filters. Casting them needs an explicit override.

## Slides and files

- **Template:** the slide design. New presentations use the Studio default (currently 1.4.5). Older saved versions keep their own template.
  - One slide per slot, with Main, Backups and Options side by side.
  - Only provided fields are printed.
  - Long text is never clipped; it blocks the export until fixed.
- **Hidden slide:** still in the editor, but left out of every download and client link. It applies to all lanes.
- **Copy:** a group of slots with its own title slide ("Copy N" until renamed). Copies are shared by all lanes.
- **Slide wording:** the deck-only wording for a person on a slide (`slide_wording`). It doesn't change library facts.
- **Series:** one lane's run of versions for one audience (default "Client").
- **Version:** an immutable saved export. "Changed since last download" means the draft moved on.

## Sharing

- **Live client link / review link:** a no-sign-in link showing a lane **live**.
  - It lasts 30 days by default (1–180, or never with confirmation).
  - **Hold** freezes it; **release** makes it live again.
  - **Rotate** gives a new address. **Revoke** stops it.
- **Guest reviewer:** a client giving a name on the link. They can Like, Dislike, Comment and answer availability. Feedback never changes the casting.
- **Feedback visibility:**
  - Link feedback is **private** by default; each link sees only its own feedback.
  - Staff comments are **internal** by default, or **external** so clients see them. A reply keeps its parent's visibility.
- **Staff pick:** the team's own like or dislike, next to the client's.
- **Availability:** Available, Not available or Checking, plus a note. It is shown on the lane's links.

## Permissions (capabilities)

| Capability | Lets the person… |
|---|---|
| `projects.read` / `projects.write` | see projects / create and edit them |
| `workspaces.read` / `workspaces.write` | see / build presentations |
| `cast.read` | search and view the library |
| `cast.upload` | add tapes and extract frames |
| `cast.write` | edit library facts |
| `cast.review` | mark people Reviewed |
| `presentations.generate` | export |
| `review_links.manage` | create and manage client links |
| `settings.manage` | change Studio settings |
| `operations.read` / `operations.retry` | see and retry jobs |

Who gets what:
- Everyone staff (@everyone.film) get everything except `settings.manage` and `operations.read`. They can still follow their own jobs through `wait_for_job`.
- Project roles: **viewer** (see), **editor** (build, share), **manager** (also invites people).
- **Guests** (invited outsiders) can build inside their projects but never see the library, Settings or jobs.
