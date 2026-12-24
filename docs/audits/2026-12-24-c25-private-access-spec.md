# c25 private access — implementation contract

Branch `c25/private-access` (worktree `D:/Everyone/Presentation/EPS-c25-private-access`, from `c23/kylon-embed`).
Owner decisions: `docs/audits/2026-12-24-private-projects-access-plan.md`. This file fixes the database operations and
their JSON so the database, server, Claude tools and screens are built to one shape.

Response contract: **`2026-12-cycle25`** (`CENTRAL_CONTRACT` in `packages/central/src/client.ts`). Keys marked *(c25)*
are only sent to that contract or later (`eps.c25_client()`); older clients keep their shapes.

Live migration head before this work: `20261220100000` (c23 `20261223100000` pending). Migrations:
`20261225100000_c25a_private_projects.sql`, `20261225110000_c25b_private_folders.sql`,
`20261225120000_c25c_notices_admin.sql`.

## Words
- **Team** = a confirmed account with an active `eps.org_members` row (`@everyone.film`). **Guest** = everyone else.
- **Admin** = an active row in `eps.org_admins` whose address is a confirmed Team account. The four addresses are seeded.
- **Owner** = `eps.project_owners.principal_id`. The creator at creation; transferable. The owner is always a Manager.
- **Manager** = an active, unexpired membership with role `manager`. Admins hold a hidden `source='admin'` manager
  membership on every project (except the library home project), so every existing access check works unchanged.

## Rules
1. A new project is visible to its creator only (domain auto-join is off; `org_domain_auto_project_access` is false
   and pinned false by a check constraint).
2. Only Managers (owner, managers, admins) invite, change roles or remove people. Nobody changes the owner's access;
   transfer ownership first (`OWNER_LOCKED`).
3. Inviting a Team account that already exists adds them at once (no link): `delivery='added'`. A Team address with no
   account yet gets a pending invitation that is accepted automatically at their first confirmed sign-in. Team access
   never ends (`access_expires_at` is stored null).
4. Guests: a link as before (14 days, single use, email must match). `access_expires_at` is required
   (`GUEST_END_REQUIRED`, 400). Role viewer or editor (`GUEST_ROLE_LIMIT`, 400 for manager). Clients default the end
   to 30 days.
5. Group folders: visible to admins and to people with a grant on the group. Creating a group gives the creator a
   manager grant (`origin='owner'`). Putting a project into a group needs Manager on the project and Manager on the
   group; every direct member of that project then gets a grant on the group with their role (`origin='merge'`,
   `merged_from_project`), so the group's people are the union and everyone sees every project in it. Taking the
   project out ends its merge grants. Archiving (ungrouping) a group ends all its merge grants; its projects go to the
   top level.
6. Colour, pin, order and "hide for me" are personal (`eps.project_layout_prefs`, `eps.group_layout_prefs`). Archive
   is shared and only the owner or an admin may archive or restore (`OWNER_REQUIRED`, 403). Group name and archive need
   Manager on the group.
7. Notifications (bell) and emails: access added, access removed, ownership moved to you, guest access ends in 3 days.
8. Admins see and manage everything, never appear in People lists or team faces, and have the People page.

## Operations (all `public.*`, SECURITY DEFINER, execute to `authenticated` only)

### Changed
| RPC | Change |
|---|---|
| `eps_invite_to_project(project, input, key)` | Rules 2–4. *(c25)* response adds `delivery: 'added'\|'link'` and, when added, `member` (a members-list row). |
| `eps_invite_to_scope(type, id, input, key)` | Folder: rules 2–4 (Team account → grant at once). Presentation: guests need an end. *(c25)* adds `delivery`. |
| `eps_update_project_member` | `OWNER_LOCKED`; guests: no manager, no "never". |
| `eps_revoke_project_member` | `OWNER_LOCKED`; notifies the person. Only Managers (the "person who invited them" exception is removed). |
| `eps_list_project_members` / members DTO | Admin rows hidden. *(c25)* `owner: {principal_id, name, row_version}`, per member `is_owner`, `can_transfer` (to this person). |
| `eps_list_project_folders(options)` | New options `filter`: `all` (default; not hidden) \| `mine` (I own) \| `shared` (not mine, not admin-only) \| `hidden`; `sort`: `manual` (default) \| `last_edited` \| `created` \| `name` \| `client`. Pinned first in every sort. |
| project folder DTO | `folder.color_key/pinned/pinned_at/sort_key` are mine. *(c25)* `folder.hidden`, `folder.shared_row_version`, and `access: {role, source, is_owner, owner: {principal_id,name}\|null, can_manage, can_archive}`. |
| `eps_update_project_folder(project, input, key)` | `color_key`, `pinned`, `hidden` *(c25)*, `before_id/after_id` are personal (no version check, project read access is enough). `archived` needs owner/admin; `group_id` needs rule 5. `row_version` is checked only when `archived` or `group_id` is sent (against the shared folder row). |
| `eps_list_project_groups(options)` | Only visible groups. Group DTO colour/sort are mine. *(c25)* `can_manage`. |
| `eps_create_project_group` | Creator gets a manager grant. |
| `eps_update_project_group` | `name`, `archived` need Manager on the group; `color_key`, `before_id/after_id` are personal. |

### New
| RPC | Input → answer |
|---|---|
| `eps_get_my_access()` | → `{principal_id, kind:'internal'\|'external', is_admin}` |
| `eps_transfer_project_ownership(project, {principal_id, row_version}, key)` | owner or admin; target an active Team member of the project (not admin-only) → members DTO. Old owner stays Manager. `OWNER_TARGET_INVALID` 400, `OWNER_REQUIRED` 403, `STALE_RESOURCE_VERSION` 409. |
| `eps_list_my_notifications({cursor?, limit?, unread_only?})` | → `{data:[{id, kind, created_at, read_at, project:{id,name}\|null, actor:{name}\|null, detail}], unread_count, page:{next_cursor}}`. Kinds: `access_added`, `access_removed`, `ownership_transferred`, `access_ending`. `detail`: `{role?, expires_at?, scope?:{type,id,name}}`. |
| `eps_mark_notifications_read({ids?: uuid[], all?: true})` | → `{unread_count}` |
| `eps_note_project_open(project)` | records a Guest opening a project (deduped 10 min) → `{recorded}` |
| `eps_admin_list_people({q?, kind?:'all'\|'team'\|'guest', cursor?, limit?})` | admin → `{data:[{principal_id, name, email, kind, is_admin, last_active_at, project_count, owned_count, guest_ends_at}], page}` |
| `eps_admin_get_person(principal)` | admin → `{person, access:[{type:'project'\|'folder'\|'presentation', id, name, role, source, expires_at, invited_by:{id,name}\|null, is_owner}], activity:[{kind, at, project:{id,name}\|null, presentation:{id,title}\|null}]}` |
| `eps_admin_remove_person(principal, {transfer_to?}, key)` | admin; ends every membership, grant and pending invitation of that person; their owned projects move to `transfer_to` (required when they own any: `TRANSFER_TARGET_REQUIRED` 409). Not for yourself or another admin (`ADMIN_TARGET_FORBIDDEN`). |
| `eps_admin_transfer_projects(principal, {to_principal_id}, key)` | admin; every project the person owns moves to the target (added as Manager when not a member). → `{moved}` |
| `eps_admin_list_guests({cursor?, limit?})` | admin → `{data:[{principal_id, name, email, last_active_at, access:[…as above…], last_opened_at}], page}` |

### Mailer (no user context; login role `eps_mailer`, password set by the owner, never in source)
`eps_mailer_claim(limit)` → rows `{id, to_email, kind, payload, attempts}` leased 5 min; `eps_mailer_finish(id, ok, error)`;
`eps_mailer_tick()` → queues guest "ends in 3 days" notices (once per access row and end date) and returns
`{queued}`. Payload keys: `project_name`, `project_id`, `actor_name`, `role`, `expires_at`, `scope_type`, `scope_name`.
Invite-link emails are sent by the web request itself (the raw link exists only there) and are not in the outbox.

## Error codes added
`OWNER_LOCKED` 409, `OWNER_REQUIRED` 403, `OWNER_TARGET_INVALID` 400, `GUEST_END_REQUIRED` 400, `GUEST_ROLE_LIMIT` 400,
`GROUP_MANAGER_REQUIRED` 403, `ADMIN_REQUIRED` 403, `ADMIN_TARGET_FORBIDDEN` 403, `TRANSFER_TARGET_REQUIRED` 409.
