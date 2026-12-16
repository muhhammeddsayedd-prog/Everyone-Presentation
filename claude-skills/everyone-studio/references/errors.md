# Errors: what they mean and what to do

Every failure has the shape `{ request_id, error: { code, message, details, retryable } }`.

- **`details.fields`:** a list of `{path, keyword, message, property?, allowed?}` describing your input that broke the schema.
- **`details.capability`:** the permission that is missing.
- **`details.current_row_version`:** the version to re-read.

Tell the person the `message` in plain words. Mention `request_id` only if they need support.

## Your input

| Code | Do this |
|---|---|
| `VALIDATION_FAILED`, `VALIDATION_ERROR`, `INVALID_REQUEST` | Fix the call. Read `details.fields`; for an atomic operation, also fetch its schema with `find_operations {name}`. Don't retry unchanged. |
| `INVALID_CURSOR` | Read the list again from the start. |
| `RESOURCE_NOT_FOUND` | The ID is wrong, archived, or outside this person's access. Look it up again (`find_project`, `project_status`); never guess IDs. |
| `IDEMPOTENCY_KEY_REUSED` | You reused a key for different input. Use a new key for the new intent. |
| `IDEMPOTENCY_KEY_REQUIRED` | Add `idempotency_key` (16–200 characters). |
| `IDEMPOTENCY_WINDOW_EXPIRED` | Read the current state, then make the change with a new key if it is still needed. |

## State changed or not allowed

| Code | Do this |
|---|---|
| `STALE_RESOURCE_VERSION` | Someone changed it. Read again, check the change still makes sense, and resend with the new `row_version` (from `details`) and the **same key** only if the intent is identical. |
| `ROLE_REQUIREMENTS_NOT_MET` | The person doesn't fit the role's cast filters. The message names the requirements. Ask; cast anyway only with `override_requirements: true` after a yes. |
| `FINAL_REQUIRED` | Main and Backup are set only in Final. Push the person to Final first (`cast_people` with `lane: "final"`, or `update_assignment` with `final_included: true`). |
| `ALREADY_ON_SLIDE` | That person is already on this slide. A person is on a slide once; place them on another slide, or change their lane with `cast_people`. |
| `INVALID_TRANSITION`, `ASSIGNMENT_STATE_INVALID`, `PRESENTATION_STATE_INVALID`, `REVIEW_STATE_INVALID` | The thing is in a state that doesn't allow this. Re-read it and explain. |
| `IMMUTABLE_VERSION`, `RETAINED_VERSION_ASSET` | Saved versions never change. Change the presentation and export again. |
| `SERIES_SCOPE_EXISTS` | Use the existing series for that lane and audience. |
| `LAYOUT_OVERFLOW`, `MEDIA_REFERENCE_INVALID`, `LAYOUT_NOT_READY` | Export is blocked. Report which slide or person, and fix the wording or picture (see `everyone-studio-slides`). |
| `TEMPLATE_UPGRADE_REQUIRED` | The lane's series uses an older template. Tell the person; a Studio admin decides. |
| `ALREADY_MEMBER`, `INVITATION_USED`, `INVITATION_EXPIRED`, `INVITATION_REVOKED` | Report it. To send a fresh invite link, use `run_operation resend_project_invite` (the old link stops working). |
| `PROJECT_MANAGER_REQUIRED`, `MEMBER_*_FORBIDDEN` | Only a project manager or the inviter may do this. |

## Permissions and access

| Code | Do this |
|---|---|
| `CAPABILITY_REQUIRED` | The person lacks `details.capability`. Say so, and suggest a Studio admin. Don't look for another route. |
| `ACCESS_DENIED`, `LIBRARY_UNAVAILABLE` | No access to that project or to the library (guests never see the library). |
| `AUTH_REQUIRED` | The connection expired. Ask the person to reconnect the connector in Claude settings. |

## Service and timing

| Code | Do this |
|---|---|
| `RATE_LIMITED` | Too many calls. Wait `details.retry_after_seconds`, then continue. Over 300 calls a minute waits 60 s. With `reason_code: "SEARCH_CONCURRENCY"`, 6 library searches were already running for this person: wait 2–5 s, then search again, and send fewer searches at once (a list of names goes in one `find_people names` call). |
| `DATABASE_BUSY` | The database was busy and the call timed out. Nothing was applied. Wait `details.retry_after_seconds` (2–5 s) and send the same call again, with the same key for a change. Run fewer calls in parallel. If it fails again, report it. |
| `DEPENDENCY_UNAVAILABLE`, `OPERATION_RESPONSE_INVALID`, `CENTRAL_RESPONSE_INVALID` | Temporary or unexpected. **If it was a change, it may already have been applied.** Read the state first. If the change isn't there, retry once with the **same key**. If it fails again, report it. |
| `FEATURE_NOT_IMPLEMENTED`, `ENRICHMENT_UNAVAILABLE`, `REVIEW_PROCESSING_UNAVAILABLE` | Not available on this Studio. Tell the person; don't retry. |
| `IMPORT_LINK_FAILED` | The message says why: not shared publicly, a web page rather than a file, too large, or too slow. Ask for a fixed link, or give the upload page (`bring_in_file` without `link`). |
| `UPLOAD_TOO_LARGE`, `UPLOAD_EXPIRED`, `UPLOAD_TRANSFER_FAILED` | Report it. For files over the size limit, the person uploads in the Studio app. |

## Job failures (from `wait_for_job`)

`outcome.error.code` can be:
- `PROCESSING_FAILED`, `RETRY_EXHAUSTED`, `PROVIDER_RATE_LIMITED`;
- `EXTRACTION_REFUSED` (the brief could not be read safely);
- `NO_AUDIO`, `ENGLISH_TRANSCRIPT_UNAVAILABLE`, `INSUFFICIENT_FRAMES`, `FRAME_TIMESTAMP_UNAVAILABLE`.

Report it in plain words. If `next_actions` offers `retry_job`, ask before retrying once. Never invent the missing result, such as facts from a tape that had no audio.
