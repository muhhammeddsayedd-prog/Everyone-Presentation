# Studio operations (every atomic operation)

Generated from `contracts/mcp-tool-catalog.json` and `contracts/openapi.yaml` by `tools/build_claude_skills_reference.py`. 186 operations. Do not edit by hand.

How to read a row:

- **Call with:** `read_operation` for reads, `run_operation` for changes. Look up the full input schema first with `find_operations` `{ "name": "<operation>" }`.
- **Needs:** the capability your account must have (`A AND B`, `A OR B`).
- **Flags:** `destructive` means the change removes or replaces something, so ask the person first. `async` means it starts a job: follow it with `wait_for_job`.
- **Required:** the arguments that must be present. Most changes also need the `row_version` you read and an `idempotency_key`.

## Projects, home and your profile

| Operation | Call with | Needs | Flags | Required | What it does |
|---|---|---|---|---|---|
| `create_project_group` | run_operation | projects.write | — | `idempotency_key`, `body.name` | Create a group folder. |
| `get_capabilities` | read_operation | workspaces.read | — | — | Read acting-user capabilities and configured input limits |
| `get_home_overview` | read_operation | projects.read | — | — | Read the Home dashboard. |
| `get_my_claude_connection` | read_operation | projects.read | — | — | Read whether the user's Claude is connected. |
| `get_my_preferences` | read_operation | projects.read | — | — | Read the user's own display preferences. |
| `get_my_profile` | read_operation | projects.read | — | — | Read the user's own profile. |
| `get_onboarding` | read_operation | projects.read | — | — | Read the user's guide progress. |
| `get_person_profile` | read_operation | projects.read | — | `principal_id` | Read another person's profile. |
| `get_project` | read_operation | projects.read | — | `project_id` | Read canonical project/client data through integration adapter |
| `get_prompt_memory` | read_operation | projects.read | — | — | Read the user's recent prompt values. |
| `list_clients` | read_operation | projects.read AND projects.write | — | — | List active clients authorized for project association |
| `list_presentation_types` | read_operation | projects.read | — | — | List available and planned presentation types |
| `list_project_folders` | read_operation | projects.read | — | — | List project folders. |
| `list_project_groups` | read_operation | projects.read | — | — | List group folders. |
| `list_project_teams` | read_operation | projects.read | — | `project_ids` | List project teams. |
| `list_projects` | read_operation | projects.read | — | — | List authorized existing central projects |
| `set_my_profile_photo` | run_operation | projects.read | — | `idempotency_key`, `body.row_version`, `body.image_base64` | Set the user's own profile photo. |
| `set_project_label` | run_operation | projects.write | — | `project_id`, `idempotency_key`, `body.label`, `body.on` | Set a project label. |
| `update_my_preferences` | run_operation | projects.read | — | `idempotency_key`, `body.row_version`, `body.theme` | Set the user's own display preferences. |
| `update_my_profile` | run_operation | projects.read | — | `idempotency_key`, `body.row_version` | Update the user's own profile. |
| `update_onboarding` | run_operation | projects.read | — | `idempotency_key`, `body.row_version` | Record the user's guide progress. |
| `update_project` | run_operation | projects.write | destructive | `project_id`, `idempotency_key`, `body.row_version` | Update authorized shared project/client fields |
| `update_project_folder` | run_operation | projects.write | — | `project_id`, `idempotency_key`, `body.row_version` | Change a project folder. |
| `update_project_group` | run_operation | projects.write | — | `group_id`, `idempotency_key`, `body.row_version` | Change a group folder. |
| `update_prompt_memory` | run_operation | projects.read | — | `idempotency_key` | Remember or clear the user's prompt values. |

## Workspace, brief and settings

| Operation | Call with | Needs | Flags | Required | What it does |
|---|---|---|---|---|---|
| `add_workspace_candidate` | run_operation | workspaces.write AND cast.read | — | `workspace_id`, `idempotency_key`, `body.candidate_id` | Reuse a library person in the project (idempotent per person; already_member when already added) and pin default media Role requirements (m38): the person must fit at least one open role (or the role of slot_id); otherwise ROLE_REQUIREMENTS_NOT_MET (409) unle… |
| `apply_media_repairs` | run_operation | workspaces.write AND cast.read | — | `workspace_id`, `idempotency_key`, `body.items` | Apply suggested presentation media to listed legacy rows |
| `archive_audience_preset` | run_operation | settings.manage | destructive | `preset_id`, `idempotency_key`, `body.row_version` | Archive preset for future selection while preserving series snapshots |
| `cast_slot_bulk` | run_operation | workspaces.write AND cast.read | destructive | `workspace_id`, `idempotency_key` | A whole slot in one transaction: up to 50 people with position, lane, order and notes. |
| `cast_slots_bulk` | run_operation | workspaces.write AND cast.read | destructive | `workspace_id`, `idempotency_key`, `body.groups` | Up to 30 slots in one call. |
| `create_assignment` | run_operation | workspaces.write | — | `workspace_id`, `idempotency_key`, `body.slot_id`, `body.workspace_candidate_id`, `body.expected_slot_row_version` | Assign candidate to slot as Option (Selection lane), optionally picked for the Shortlist. |
| `create_audience_preset` | run_operation | settings.manage | — | `idempotency_key`, `body.label`, `body.scope`, `body.settings` | Create audience preset |
| `create_project` | run_operation | projects.read AND projects.write | — | `idempotency_key`, `body.name`, `body.presentation_type` | Create a real central project and initial presentation intent |
| `create_role` | run_operation | workspaces.write | — | `workspace_id`, `idempotency_key`, `body.name`, `body.headcount`, `body.requirements` | Create role and individual slots |
| `create_workspace` | run_operation | workspaces.write | — | `idempotency_key`, `body.project_id`, `body.initial_output` | Create or return casting workspace for existing authorized project |
| `get_settings` | read_operation | settings.manage | — | — | Read nonsecret runtime settings and active template |
| `get_specs` | read_operation | workspaces.read | — | `workspace_id` | Read source and initial extracted specs |
| `get_workspace` | read_operation | workspaces.read | — | `workspace_id` | Read working casting workspace |
| `get_workspace_job_counts` | read_operation | operations.read OR owning workspace read OR own frame read | — | `workspace_id` | The workspace's active jobs counted in one grouped read: queued, running and waiting jobs this person may read (exactly what list_jobs would page through) per kind and state (queued, retrying after an error, running, stalled past its lease, waiting_for_input)… |
| `get_workspace_review` | read_operation | workspaces.read | — | `workspace_id`, `series_id` | Get missing facts, Pending slots, text overflow and generation readiness |
| `get_workspace_role_counts` | read_operation | workspaces.read | — | `workspace_id` | Per active role, in casting order, its slot and people counts from one grouped read: headcount, open questions from the brief, active, open and hidden slots, people per lane (pool = every active assignment, picked = the Shortlist, final = Final) and Final Mai… |
| `get_workspace_slide_roster` | read_operation | workspaces.read | — | `workspace_id` | Every slide with the people on it, from one read: each active slide (slot) in casting order with its role, label and hidden flag, and its people in slide order: assignment_id, candidate_id, workspace_candidate_id, name (cast.read only; names_readable says whi… |
| `get_workspace_summary` | read_operation | workspaces.read | — | `workspace_id` | Read one consistent current workspace snapshot. |
| `list_assignments` | read_operation | workspaces.read | — | `workspace_id` | List active assignments for one lane. |
| `list_audience_presets` | read_operation | workspaces.read | — | — | List saved audience presets |
| `list_roles` | read_operation | workspaces.read | — | `workspace_id` | List roles with requirements and all scene references |
| `list_workspace_candidates` | read_operation | workspaces.read | — | `workspace_id` | List project pool including unassigned candidates |
| `list_workspaces` | read_operation | workspaces.read | — | — | List accessible casting workspaces |
| `reorder_workspace` | run_operation | workspaces.write | — | `workspace_id`, `idempotency_key`, `body.row_version` | Apply role, slot and assignment ordering transactionally |
| `set_assignment_notes_bulk` | run_operation | workspaces.write | — | `workspace_id`, `idempotency_key`, `body.notes` | Presentation and internal notes for up to 200 casting choices of one presentation, in one transaction: all are saved or none is. |
| `submit_specs` | run_operation | workspaces.write | — | `workspace_id`, `idempotency_key` | Submit initial specs source for extraction |
| `suggest_media_repairs` | read_operation | workspaces.read AND cast.read | — | `workspace_id` | Suggest presentation media for legacy project rows |
| `tool_call_report` | read_operation | workspaces.read | — | `workspace_id` | Report MCP call timing per tool and per agent. |
| `update_audience_preset` | run_operation | settings.manage | — | `preset_id`, `body.row_version` | Update preset for future series; old series scope frozen |
| `update_settings` | run_operation | settings.manage | — | `idempotency_key`, `body.row_version` | Update allowed app settings (timezone, template for new series, default review audience) without exposing credentials |
| `update_specs` | run_operation | workspaces.write | — | `workspace_id`, `body.row_version` | Correct instructions and clarification state |
| `update_workspace` | run_operation | workspaces.write | — | `workspace_id`, `body.row_version` | Update workspace branding and UI-independent preferences |

## Roles, slots and scenes

| Operation | Call with | Needs | Flags | Required | What it does |
|---|---|---|---|---|---|
| `archive_role` | run_operation | workspaces.write | destructive | `role_id`, `idempotency_key`, `body.row_version` | Archive role and active slot assignments with recoverable history |
| `archive_scene` | run_operation | workspaces.write | destructive | `scene_id`, `idempotency_key`, `body.row_version` | Archives the scene and its occurrences only. |
| `confirm_scene_proposals` | run_operation | workspaces.write | — | `workspace_id`, `idempotency_key`, `body.row_version` | Scenes and occurrences proposed by specs extraction stay proposed until confirmed or rejected. |
| `create_scene` | run_operation | workspaces.write | — | `workspace_id`, `idempotency_key`, `body.title` | Creates a confirmed scene appended last. |
| `link_scene_occurrence` | run_operation | workspaces.write | — | `scene_id`, `idempotency_key`, `body.role_id` | Links a role to the scene explicitly by role_id (never by name); returns the parent scene. |
| `list_role_occurrences` | read_operation | workspaces.read | — | `role_id` | Every active occurrence of the role in active scene order (at most 500, one page). |
| `list_scenes` | read_operation | workspaces.read | — | `workspace_id` | Active scenes ordered by sort_order; each includes its role occurrences. |
| `list_slots` | read_operation | workspaces.read | — | `role_id` | List individual slots in role |
| `reject_scene_proposals` | run_operation | workspaces.write | — | `workspace_id`, `idempotency_key`, `body.row_version` | Rejects proposals (confirmed rows are not affected; use archive_scene or unlink_scene_occurrence for those). |
| `reorder_scenes` | run_operation | workspaces.write | — | `workspace_id`, `idempotency_key`, `body.row_version`, `body.scene_ids` | Supply exactly the full active scene set in its new order with the workspace row_version; returns the new workspace row_version. |
| `resize_role_slots` | run_operation | workspaces.write | — | `role_id`, `idempotency_key`, `body.row_version`, `body.desired_count` | Resize slot count with explicit retirement choices |
| `set_slot_main` | run_operation | workspaces.write | — | `slot_id`, `idempotency_key`, `body.assignment_id`, `body.expected_slot_row_version`, `body.replacement_behavior` | Make a person in Final a Main (other Mains stay), or turn every Main of the slot into a Backup |
| `suggest_candidate_filters` | read_operation | workspaces.read AND cast.read | — | `role_id` | Suggest editable source-backed library filters for a role |
| `undo_slot_main` | run_operation | workspaces.write | — | `slot_id`, `idempotency_key`, `body.undo_event_id`, `body.slot_id`, `body.expected_slot_row_version`, `body.restore_assignment_positions` | Undo prior Main change if affected slot is unchanged |
| `unlink_scene_occurrence` | run_operation | workspaces.write | destructive | `occurrence_id`, `idempotency_key`, `body.row_version` | Removes the occurrence and returns the parent scene; the role, its slots and assignments are unchanged. |
| `update_role` | run_operation | workspaces.write | — | `role_id`, `body.row_version` | Correct role name or requirements, or set its presentation note (printed on the role's slides) Cast filters (m38): cast_filters holds the structured requirements (closed options, stored values, ranges, yes-only flags; see contracts/role-cast-filters.json and… |
| `update_scene` | run_operation | workspaces.write | — | `scene_id`, `idempotency_key`, `body.row_version` | Revision-fenced partial update of the scene record; source_refs and status are read-only here. |
| `update_scene_occurrence` | run_operation | workspaces.write | — | `occurrence_id`, `idempotency_key`, `body.row_version` | Revision-fenced update of one occurrence; returns the parent scene. |
| `update_slot` | run_operation | workspaces.write | — | `slot_id`, `body.row_version` | Rename an individual slot or set its presentation note (printed on its slide) |

## Cast library, media and uploads

| Operation | Call with | Needs | Flags | Required | What it does |
|---|---|---|---|---|---|
| `add_name_alias` | run_operation | cast.write | — | `candidate_id`, `idempotency_key`, `body.alias`, `body.source` | c19: add another spelling of a person's name (as a client deck, a colleague or an import writes it), so both searches find the person by it (match.reason "alias"). |
| `archive_candidate` | run_operation | cast.write | destructive | `candidate_id`, `idempotency_key`, `body.row_version` | Archive library candidate without erasing snapshots |
| `archive_candidate_support` | run_operation | cast.write | destructive | `candidate_support_id`, `idempotency_key`, `body.row_version` | Archive a supporting-file association without deleting retained bytes |
| `cancel_upload` | run_operation | purpose-specific: cast.upload OR workspaces.write OR projects.write | — | `upload_id`, `idempotency_key` | Cancel incomplete upload without affecting other batch files |
| `complete_upload` | run_operation | purpose-specific: cast.upload OR workspaces.write OR projects.write | async | `upload_id`, `idempotency_key`, `body.actual_size_bytes`, `body.start_processing` | Verify stored bytes and enqueue appropriate processing job |
| `confirm_candidate_reviewed` | run_operation | cast.review | — | `candidate_id`, `idempotency_key`, `body.row_version` | Confirm current candidate information and mark Reviewed |
| `create_candidate` | run_operation | cast.write | — | `idempotency_key`, `body.facts` | Create manually entered Unreviewed candidate |
| `create_upload_session` | run_operation | purpose-specific: cast.upload OR workspaces.write OR projects.write | — | `idempotency_key`, `body.purpose`, `body.filename`, `body.mime_type`, `body.size_bytes` | Create scoped direct-to-storage upload session |
| `extract_candidate_frames` | run_operation | cast.upload | — | `candidate_media_id`, `idempotency_key`, `body.source_asset_id`, `body.timestamps_ms` | Extract real frames at chosen video timestamps |
| `get_candidate` | read_operation | cast.read | — | `candidate_id` | Read reusable candidate profile |
| `get_candidate_facets` | read_operation | cast.read | — | — | Counts distinct active people per facet value (OR within a facet, AND across facets; each facet counted with the other filters applied) plus an explicit unknown count. |
| `get_candidate_media` | read_operation | cast.read | — | `candidate_id` | Read candidate source recordings, transcript and frames |
| `get_candidate_profile` | read_operation | cast.read | — | `candidate_id` | Every structured profile field (identity, body measurements in cm/kg, clothing sizes with their system, appearance, languages and dialects, skills, experience, internal willingness) with the effective value and every source behind it: staff entry, said on vid… |
| `get_candidate_role_fits` | read_operation | cast.read | — | `workspace_id`, `candidate_ids` | For up to 100 library people, how each fits every open role of the project: fits, the filters they fail and the filters their profile does not provide. |
| `get_cast_filter_options` | read_operation | cast.read | — | — | The stored library values (most common first, up to 300 each) that the nationality, lookalike, languages and accents role filters can use, with how many people have each. |
| `get_enrichment_batch` | read_operation | cast.read | — | `batch_id` | Progress, per-item status and recorded token usage/spend of a batch you started (or any batch with operations.read). |
| `get_media` | read_operation | workspaces.read OR cast.read | — | `asset_id` | Read permitted asset metadata |
| `get_upload_session` | read_operation | purpose-specific: cast.upload OR workspaces.write OR projects.write | — | `upload_id` | Resume/check upload session |
| `list_candidate_observations` | read_operation | cast.read | — | `candidate_id` | Per authorised photo or video frame: neutral visible-appearance suggestions (model), confirmed values and human overrides, each with source media, frame time, confidence and evidence. |
| `list_candidate_photos` | read_operation | cast.read | — | `candidate_id` | List the photos imported with a person from the cast archive (at most 50), the cover photo first. |
| `list_candidate_profile_fields` | read_operation | cast.read | — | — | The profile field registry: groups, each field with its type, unit (cm, kg or years) or size systems, bounds, allowed values, visibility (only height is client-visible), allowed sources and filter kind, plus the rules (no estimation from appearance; staff ent… |
| `list_candidate_support` | read_operation | cast.read | — | `candidate_id` | List private supporting files attached to a candidate |
| `list_duplicate_matches` | read_operation | cast.read | — | `candidate_id` | Read evidence-based possible library matches |
| `list_workspace_uploads` | read_operation | workspaces.read AND cast.read | — | `workspace_id` | List your candidate video uploads in a project with their processing state |
| `play_media` | run_operation | workspaces.read OR cast.read | — | `asset_id` | Get short-lived authorized media access |
| `request_auto_frames` | run_operation | cast.read | async | `candidate_id` | Find good frames in this person's tapes in the background. |
| `resolve_duplicate` | run_operation | cast.write | destructive | `candidate_id`, `idempotency_key`, `body.row_version`, `body.action` | Keep new candidate or explicitly link scanned record to existing profile |
| `review_candidate_observation` | run_operation | cast.review | — | `observation_id`, `idempotency_key`, `body.row_version`, `body.action` | Confirm a visible-appearance suggestion, reject it, override it with a value from the closed vocabulary, or reset it to a suggestion. |
| `search_candidates` | read_operation | cast.read | — | — | Search shared cast library by supplied profile attributes. |
| `start_enrichment_batch` | run_operation | cast.write | async | `idempotency_key`, `body.workspace_id`, `body.limit`, `body.spend_cap_cents` | Queue appearance analysis for listed candidates or for candidates matching facet filters, with an item limit and a spend cap in cents (stops when usage reaches it). |
| `update_candidate` | run_operation | cast.write | — | `candidate_id`, `idempotency_key`, `body.row_version`, `body.facts` | Save confirmed corrections to reusable facts |
| `update_candidate_frames` | run_operation | cast.write | — | `candidate_media_id`, `idempotency_key`, `body.row_version`, `body.selected_frame_asset_ids` | Choose and order up to three library default real frames |
| `update_candidate_profile` | run_operation | cast.write | — | `candidate_id`, `idempotency_key`, `body.row_version`, `body.changes` | Staff entries only, for one or more fields: set a value (in the field unit: cm, kg, years; sizes as {system, value}; with optional original wording in raw and the date it was true in as_of, required for age), mark a field Not provided (hides every other sourc… |

## Casting: people in the project and their places

| Operation | Call with | Needs | Flags | Required | What it does |
|---|---|---|---|---|---|
| `list_project_availability` | read_operation | workspaces.read | — | `workspace_id` | List availability of the project's people. |
| `remove_assignment` | run_operation | workspaces.write | destructive | `assignment_id`, `idempotency_key`, `body.row_version` | Remove active slot assignment while retaining version history |
| `remove_workspace_candidate` | run_operation | workspaces.write | destructive | `workspace_candidate_id`, `idempotency_key`, `body.row_version` | Remove candidate from project pool and active assignments |
| `set_project_availability` | run_operation | workspaces.write | — | `workspace_id`, `idempotency_key`, `body.workspace_candidate_ids`, `body.status` | Set people's availability in this project. |
| `update_assignment` | run_operation | workspaces.write | — | `assignment_id`, `idempotency_key`, `body.row_version` | Edit picked (Shortlist), Final, Main/Backup (only in Final) and slide wording |
| `update_workspace_candidate` | run_operation | workspaces.write | — | `workspace_candidate_id`, `idempotency_key`, `body.row_version` | Edit project availability, selected media and internal notes |

## Slides, copies, checks and wording

| Operation | Call with | Needs | Flags | Required | What it does |
|---|---|---|---|---|---|
| `create_ai_suggestion` | run_operation | workspaces.write | — | `idempotency_key`, `body.workspace_id`, `body.capability`, `body.target_type`, `body.target_id`, `body.target_row_version`, `body.instruction`, `body.field` | Prepare optional contextual or wording assistance |
| `create_copy` | run_operation | workspaces.write | — | `workspace_id`, `idempotency_key`, `body.row_version`, `body.slot_ids` | Group slots into a copy. |
| `get_ai_suggestion` | read_operation | workspaces.read | — | `suggestion_id` | Read suggestion without changing facts or choices |
| `get_casting_retirement` | read_operation | workspaces.write | — | `workspace_id`, `resource_id` | Read the latest typed restoration choice for a retired resource |
| `list_copies` | read_operation | workspaces.read | — | `workspace_id` | List the presentation copies. |
| `request_portrait_framing` | run_operation | workspaces.write | async | `workspace_id` | Find the face in every pinned project portrait so the slides frame them all to one face size and eye line. |
| `request_workspace_review_fit` | run_operation | workspaces.write | — | `workspace_id`, `idempotency_key`, `body.series_id`, `body.expected_input_fingerprint` | Measure the exact selected template against a captured review fingerprint |
| `set_copy_slots` | run_operation | workspaces.write | — | `copy_id`, `idempotency_key`, `body.row_version`, `body.slot_ids` | Replace a copy's slots. |
| `set_slides_hidden` | run_operation | workspaces.write | — | `workspace_id`, `idempotency_key`, `body.row_version`, `body.slot_ids`, `body.hidden` | Hide or show slides. |
| `undo_casting_retirement` | run_operation | workspaces.write | — | `workspace_id`, `event_id`, `idempotency_key`, `body.expected_workspace_row_version` | Restore a retirement with its current workspace revision and recorded inverse |
| `ungroup_copy` | run_operation | workspaces.write | destructive | `copy_id`, `idempotency_key`, `body.row_version` | Ungroup a copy. |
| `update_copy` | run_operation | workspaces.write | — | `copy_id`, `idempotency_key`, `body.row_version` | Rename a copy. |

## Presentation series, versions and files

| Operation | Call with | Needs | Flags | Required | What it does |
|---|---|---|---|---|---|
| `create_comment` | run_operation | workspaces.write | — | `version_id`, `idempotency_key`, `body.version_slide_id`, `body.visibility`, `body.body` | Add named internal actor comment visible in external review |
| `create_presentation_series` | run_operation | presentations.generate | — | `idempotency_key`, `body.workspace_id`, `body.output_type` | Create/reuse series scoped to workspace, output and audience snapshot. |
| `download_pdf_export` | run_operation | review_links.manage | — | `export_id` | Download authorized cached link-scoped PDF when ready and enabled |
| `download_version_pdf` | run_operation | workspaces.read | — | `version_id` | Obtain authorized fixed-version PDF download |
| `download_version_pptx` | run_operation | workspaces.read | — | `version_id` | Build the editable PowerPoint of a Ready version saved with the Everyone Film editorial template (1.2.0 or later), from the same frozen content as its PDF, using only the caller's own version and media access. |
| `generate_version` | run_operation | presentations.generate | — | `series_id`, `idempotency_key`, `body.expected_workspace_row_version`, `body.expected_draft_revision`, `body.expected_input_fingerprint` | Capture immutable input and enqueue validated presentation rendering. |
| `get_feedback_summary` | read_operation | workspaces.read | — | `version_id` | Read full body-free feedback counts on the exact requested Ready version in one snapshot, without cursor/limit truncation. |
| `get_pdf_export` | read_operation | review_links.manage | — | `export_id` | Read external PDF export preparation state |
| `get_presentation_series` | read_operation | workspaces.read | — | `series_id` | Read series and latest ready version pointer |
| `get_version` | read_operation | workspaces.read | — | `version_id` | Read fixed version manifest and ordered slides |
| `list_feedback` | read_operation | workspaces.read | — | `version_id` | Read external comments and preferences attached to viewed version |
| `list_presentation_series` | read_operation | workspaces.read | — | — | List scoped presentation series |
| `list_versions` | read_operation | workspaces.read | — | `series_id` | List fixed generated versions |
| `play_version_media` | run_operation | workspaces.read | — | `version_id`, `asset_id` | Authorize the original video retained by an exact fixed version |
| `prepare_pdf_export` | run_operation | review_links.manage | — | `idempotency_key`, `body.version_id`, `body.review_link_id` | Prepare or reuse fixed-version link-scoped PDF with secure video grants |
| `set_preference` | run_operation | workspaces.write | — | `version_id`, `idempotency_key`, `body.version_slide_id`, `body.value` | Set own role/candidate preference separately from cast position |
| `update_presentation_series` | run_operation | presentations.generate | — | `series_id`, `idempotency_key`, `body.row_version` | Rename/archive a series or set its cover note without changing its audience scope |

## Client links and feedback

| Operation | Call with | Needs | Flags | Required | What it does |
|---|---|---|---|---|---|
| `answer_availability` | run_operation | workspaces.write | — | `series_id`, `body.assignment_id`, `body.status` | Answer an availability question. |
| `create_person_comment` | run_operation | workspaces.write | — | `series_id`, `idempotency_key`, `body.assignment_id`, `body.body` | Comment on a person or reply. |
| `create_review_link` | run_operation | review_links.manage | — | `idempotency_key`, `body.series_id` | Create a live review link for a presentation series (30 days by default, at most 180, or never with confirm_never). |
| `hold_review_link` | run_operation | review_links.manage | — | `review_link_id`, `body.held`, `body.row_version` | Hold or release a review link. |
| `list_person_feedback` | read_operation | workspaces.read | — | `series_id` | List guest feedback on people. |
| `list_review_links` | read_operation | review_links.manage | — | — | List manageable review links; raw tokens omitted |
| `revoke_review_link` | run_operation | review_links.manage | destructive | `review_link_id`, `idempotency_key`, `body.row_version` | Revoke subsequent review/media access |
| `rotate_review_link` | run_operation | review_links.manage | destructive | `review_link_id`, `idempotency_key`, `body.row_version` | Replace bearer secret and invalidate old token/session capability |
| `set_staff_pick` | run_operation | workspaces.write | — | `series_id`, `body.assignment_id`, `body.value` | Set the team's private pick. |
| `update_comment` | run_operation | workspaces.write | — | `comment_id`, `body.row_version` | Edit own comment or resolve external feedback as permitted |
| `update_review_link` | run_operation | review_links.manage | — | `review_link_id`, `body.row_version` | Edit link expiry, label and PDF download permission |

## Project members and invitations

| Operation | Call with | Needs | Flags | Required | What it does |
|---|---|---|---|---|---|
| `accept_project_invitation` | run_operation | signed-in | — | `idempotency_key`, `body.token` | Accept an invitation. |
| `admin_get_person` | read_operation | projects.read | — | `principal_id` | Read one person (admins only). |
| `admin_list_guests` | read_operation | projects.read | — | — | List guests and what they can open (admins only). |
| `admin_list_people` | read_operation | projects.read | — | — | List everyone with a Studio account (admins only). |
| `admin_remove_person` | run_operation | projects.read AND workspaces.write | destructive | `principal_id`, `idempotency_key` | End all of a person's access (admins only). |
| `admin_transfer_projects` | run_operation | projects.read AND workspaces.write | — | `principal_id`, `idempotency_key`, `body.to_principal_id` | Move every project a person owns (admins only). |
| `get_my_access` | read_operation | signed-in | — | — | Read your own access. |
| `get_my_project_access` | read_operation | projects.read | — | `project_id` | Read your own access to a project. |
| `invite_to_folder` | run_operation | projects.read AND workspaces.write | — | `group_id`, `idempotency_key`, `body.email`, `body.role` | Invite someone to a folder. |
| `invite_to_presentation` | run_operation | projects.read AND workspaces.write | async | `series_id`, `idempotency_key`, `body.email`, `body.role` | Share one presentation with someone. |
| `invite_to_project` | run_operation | projects.read AND workspaces.write | — | `project_id`, `idempotency_key`, `body.email`, `body.role` | Invite someone to a project. |
| `list_folder_access` | read_operation | projects.read | — | `group_id` | List who has access to a folder. |
| `list_invite_scopes` | read_operation | projects.read | — | `project_id` | What you can invite someone to. |
| `list_my_notifications` | read_operation | signed-in | — | — | List your notifications. |
| `list_presentation_access` | read_operation | projects.read | — | `series_id` | List who a presentation is shared with. |
| `list_project_members` | read_operation | projects.read | — | `project_id` | List project members. |
| `list_shared_presentations` | read_operation | signed-in | — | — | List presentations shared with you. |
| `mark_notifications_read` | run_operation | signed-in | — | — | Mark notifications read. |
| `note_project_open` | run_operation | signed-in | — | `project_id` | Record that a guest opened a project. |
| `open_shared_presentation` | run_operation | signed-in | — | `series_id` | Open a presentation shared with you. |
| `resend_project_invite` | run_operation | projects.read AND workspaces.write | — | `invitation_id`, `idempotency_key`, `body.row_version` | Get a new invite link. |
| `revoke_access_grant` | run_operation | projects.read AND workspaces.write | destructive | `grant_id`, `idempotency_key`, `body.row_version` | Remove folder or presentation access. |
| `revoke_project_invitation` | run_operation | projects.read AND workspaces.write | destructive | `invitation_id`, `idempotency_key`, `body.row_version` | Withdraw an invitation. |
| `revoke_project_member` | run_operation | projects.read AND workspaces.write | destructive | `project_id`, `principal_id`, `idempotency_key`, `body.row_version` | Remove a member. |
| `revoke_scope_invitation` | run_operation | projects.read AND workspaces.write | destructive | `invitation_id`, `idempotency_key`, `body.row_version` | Withdraw a folder or presentation invitation. |
| `transfer_project_ownership` | run_operation | projects.read AND workspaces.write | — | `project_id`, `idempotency_key`, `body.principal_id`, `body.row_version` | Make another team member the project owner. |
| `update_project_member` | run_operation | projects.read AND workspaces.write | — | `project_id`, `principal_id`, `idempotency_key`, `body.row_version` | Change a member's role or access end. |

## Jobs (long-running work)

| Operation | Call with | Needs | Flags | Required | What it does |
|---|---|---|---|---|---|
| `cancel_job` | run_operation | operations.retry | — | `job_id`, `idempotency_key`, `body.row_version` | Request cancellation and prevent late result application |
| `get_job` | read_operation | operations.read OR owning workspace read OR own frame read | — | `job_id` | Read durable job progress and result identifiers |
| `list_jobs` | read_operation | operations.read OR owning workspace read OR own frame read | — | — | List durable processing jobs in accessible scope |
| `retry_job` | run_operation | operations.retry | — | `job_id`, `idempotency_key`, `body.row_version` | Retry failed stage using preserved successful outputs |
