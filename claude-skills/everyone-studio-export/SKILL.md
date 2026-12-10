---
name: everyone-studio-export
description: Download an Everyone Presentation Studio cast presentation as PDF, PowerPoint or Keynote, and check what the client will see in it. Use when the person asks to export, download, generate, render or "get the PDF/deck" of the Selection, Shortlist or Final, to compare saved versions, or to check an exported file slide by slide. Covers export, check_export, wait_for_job and versions.
---

# Export and check a presentation

Follow the core rules of the `everyone-studio` skill. Exporting is internal: it doesn't send anything to the client. Use `share_with_client` for that (`everyone-studio-sharing`).

## Export a lane

```
export { workspace_id, body: { lane: "pool" | "picked" | "final", format: "pdf" | "pptx" | "keynote" }, idempotency_key: "export-<project>-<lane>-<format>-<time>" }
```

- With no `lane`, it exports the most advanced lane that has people: Final, then the Shortlist (`picked`), then the Selection (`pool`). The format defaults to PDF. Name the lane when the person asked for one; ask if it isn't obvious.
- It measures the slides, renders them, and saves an **immutable version**. Exporting again with no changes reuses the saved file.
- One call waits up to about 140 s, so most exports come back `ready` in this one call. Don't follow it with `wait_for_job` unless it says `pending`.

Statuses:
- **`ready`:** give the person `download_url` (and the version number). The link opens only for people **signed in to Studio** who can see the project; it is not a client link.
- **`pending`** (rare now): call `wait_for_job { job_id }` (repeat while running), then call `export` again with the **same arguments and key**.
- **`blocked` / `failed`:** report each `blocking` item in plain words: which text doesn't fit, or which picture or video is missing. Help fix it (`everyone-studio-slides`), then export again with a **new key**.

For both PDF and PowerPoint, call `export` twice, one format each, with different keys.

**Final Cast** holds the people pushed to Final, each as Main or Backup; a slide can have several Mains. Before exporting it, tell the person which slots have no Main (from `project_status`, `main_assignment_ids: []`); don't fill them.

## Check what the client will see

`check_export { version_id }`, or `{ workspace_id, lane }` for that lane's latest export, returns:
- `slides`: order, role, slot, position, person and printed fields;
- `missing_pictures`;
- `up_to_date: false`: the presentation changed after this export, so suggest exporting again;
- `current_issues`: problems that would block a new export;
- an image of the slide pictures. Look at it to confirm the right faces are on the right roles.

Summarise per role: who is on it, as what, and anything missing. Don't read out every field.

## Versions

- Every export is a saved version that never changes. Old versions stay available; feedback stays on the version it was given on.
- To compare two sends:
  1. find the lane's `series_id` in `project_status.lanes`;
  2. list the versions with `read_operation list_versions { series_id }`;
  3. open two with `read_operation get_version { version_id }`;
  4. report who was added, removed or moved by comparing the slides.
- Saved versions cannot be edited (`IMMUTABLE_VERSION`). Change the presentation and export again.

## Pitfalls

- Hidden slides are left out of every export.
- A template upgrade or audience change is a Studio-admin decision. Report `TEMPLATE_UPGRADE_REQUIRED`; don't change Settings.
