# Cycle 12 Phase 4: project invitations (handoff, 2026-12-05)

Branch `cycle12/invite` (worktree `D:/Everyone/Presentation/EPS-c12-invite`), from `561ed869` (cycle12/share-live-invite + decisions).
Local docker replica only (`eps-c12-invite-replica`, left running). Nothing applied to any cloud database; nothing deployed or pushed.

## What shipped

**m47 `20261205190000_m47_project_invitations.sql`**
- `public.project_memberships` + `role` (viewer|editor|manager, default editor, not null), `expires_at` (null = never), `invited_by`, `source`
  (domain|invitation|legacy|creator), `row_version`, `updated_at`. Backfill: role = editor if can_write else viewer; source = domain for an
  active `eps.org_members` row else legacy. Trigger `project_memberships_role_sync`: inserts take the role from can_write unless they name
  `manager`; a role change sets can_write = (role <> viewer); a legacy update of can_write alone sets the matching role.
- Expiry everywhere: needle patches (exact counts) add `(expires_at is null or expires_at > now())` to `eps.project_scope`,
  `appearance_can_write`, `framing_can_write`, `export_stage_can_write`, `export_job_actions`, `presentation_job_actions`,
  `candidate_stage_can_write`, `specs_stage_can_write`, `review_stage_can_write`, `apply_candidate_scan` (the latest definitions, found by
  scanning pg_proc on the replica). Every `using(true)` SELECT policy on project_memberships (8 owner roles) and the self-read policy now
  filter expired rows. Column grants for `role, expires_at` to the roles that read memberships by column.
- `eps.project_invitations` (digest-only, unique digest, one pending per project+email, 14-day links, status, row_version), RLS forced,
  revoked from public/anon/authenticated. `eps.external_principals` (who joined as a Guest).
- `eps.principal_kind(uid)`, `eps.viewer_is_internal()`, `eps.external_capabilities()`, `eps.member_can_manage(project)`.
- `eps.app_settings.org_domain_auto_project_access boolean not null default true`; settings DTO + `eps_update_settings` patched;
  `org_sync_member` / `org_members_join_project` honour it (and record source = domain). `eps_create_project` makes the creator a manager
  (source creator).
- RPCs (owner `eps_member_owner`, nologin; execute to authenticated): `eps_invite_to_project`, `eps_get_invitation` (also anon),
  `eps_accept_invitation`, `eps_list_project_members`, `eps_update_project_member`, `eps_revoke_project_member`, `eps_revoke_invitation`,
  `eps_resend_invitation`, `eps_get_my_project_access`, `eps_get_principal_kind`. Writes need an Idempotency-Key and audit
  `project_invitation.create|accept|revoke|resend`, `project_member.update|revoke` through `eps.finish_mutation`. Postgres-owned
  `eps.member_auth_users / member_confirmed_email / member_principal_by_email` (execute: member owner only) read auth.users narrowly,
  like `eps.job_requester_active`.

**m47b `20261205191000_m47b_external_library_isolation.sql`**
- `eps.external_candidate_linked(candidate)`: in the pool (`workspace_candidates`, which every assignment uses) of a workspace in a project
  where the caller holds an active, unexpired membership, or created by the caller and not in any pool yet.
- Every SELECT/ALL policy on candidate tables (candidates, every eps table with candidate_id except workspace_candidates, and
  candidate_media_frames via its media) — 59 policies across all owner roles — wrapped with
  `((select eps.viewer_is_internal()) or eps.external_candidate_linked(...))`. Internal callers and no-user (system/guest-gateway)
  contexts pass the first, once-per-statement branch.
- `LIBRARY_UNAVAILABLE` (403) for externals in `eps_search_candidates`, `eps_candidate_facets`, `eps_candidate_role_fits`,
  `eps_cast_filter_options`, `eps_suggest_candidate_filters`, `eps.cast_library_row_ok`, and `eps_add_workspace_candidate` for a candidate
  the external cannot already see.
- `eps.client_access` (pinned by sha): read = client membership or an active, unexpired membership in one of the client's live projects.

**Web / API / MCP**
- Domain: `packages/domain/src/members-types.ts`, `members.ts` (parsers, strict DTOs, `MemberOperations`); settings DTO accepts the new
  optional field. Central: `packages/central/src/members.ts` (token = 32 random bytes base64url generated server-side, only the sha256 digest
  reaches SQL; `readPrincipalKind`); `LIBRARY_UNAVAILABLE` added to central error mapping.
- HTTP `apps/web/lib/members-http.ts` (routes below), `apps/web/lib/members.ts`; wired in `app/api/v1/[...segments]/route.ts` (lookup before
  `currentActor()`, members after copies) and `app/mcp/route.ts`.
  `POST /projects/{id}/invitations`, `GET /projects/{id}/members`, `PATCH|DELETE /projects/{id}/members/{principal_id}`,
  `GET /projects/{id}/access`, `POST /invitations/{id}/revoke|resend`, `POST /invitations/accept` (token in body or X-Invite-Token),
  `GET /invitations/lookup` (X-Invite-Token only; any query string is refused).
- MCP tools (8): invite_to_project, list_project_members, update_project_member, revoke_project_member, revoke_project_invitation,
  resend_project_invite, accept_project_invitation, get_my_project_access. `lookup_project_invitation` is a documented non-tool exclusion.
- Sign-in return: `apps/web/lib/auth-next.ts` — `/api/auth/google` and `/api/auth/sign-in` accept `next: '/invite'` (fixed allowlist),
  remembered in an HttpOnly cookie (path /api/auth, 1 h); `/api/auth/callback` returns there. The Auth redirect URL is unchanged.
- UI: `/invite/[token]` and `/invite` pages (`components/members/InviteAccept.tsx`; token moved to session/local storage and out of the URL
  via `history.replaceState`, cleared after accept; `referrer: no-referrer`). `components/members/ProjectMembers.tsx`, `InviteForm.tsx`
  (emails list, role, 7/30/90 days / date / never, message, copy-once links), `AccessEnded.tsx` (+ `ProjectAccessGate`), `members.css`.
  Mounted in `ProjectSheet` (Project settings → Project & logos) and on the project page (`ProjectOverview`). Guests: nav hides Cast Library
  and Settings (`Frame.tsx` `GUEST_HIDDEN_DESTINATIONS`), `StudioApp` routes `/library*` and `/settings` show "Not available for guests";
  project routes show "Your access has ended … Ask {inviter} to extend it" when `/access` says expired/revoked. The session actor carries
  `kind` (from `eps_get_principal_kind`; before m47 → internal).

## External capability set (deviation recorded)
Externals receive on accept: `projects.read, workspaces.read, workspaces.write, cast.read, cast.upload, cast.write, presentations.generate,
review_links.manage`. Never `projects.write` (create projects/clients; also renaming the central project), `cast.review` (factual
confirmation stays with the team), `settings.manage`, `operations.read`, `operations.retry`.
**Deviation from "no cast.read for externals" (coordinator design constraint, 2026-12-05):** `cast.read` gates 59 functions and 47 policies,
including the workspace review RPCs, workspace candidate reads, uploads and generation, so without it a Guest cannot build at all. The
owner's intent (no library browsing) is kept by principal kind, not capability: m47b hides every candidate outside their invited projects
and the library operations fail closed with LIBRARY_UNAVAILABLE; the UI hides the library by kind.

## Replica proof (eps-c12-invite-replica, base image eps-c11-filters-base:m35 + every later migration)
- m47 and m47b apply after m41b; a second apply of each is refused (`M47_ALREADY_APPLIED`, `M47B_ALREADY_APPLIED`).
- `tests/db/cycle12/m47-project-invitations.sql`: **71 checks pass** (backfill/trigger, invite validation + idempotency, Team/Guest, anon
  lookup, digest-only storage, email mismatch + unconfirmed refused, single use, external capability set, expiry in project rows,
  own-membership read and all six patched stage readers, the fail-closed pg_proc/pg_policies scan, member list privacy, inviter-vs-manager
  expiry/role rules, can_write sync, stale version, self-change refused, revoke, resend rotation + dead old link, revoke invitation, lapsed
  invite, creator = manager, settings DTO/update + boolean-only, auto-access off/on for enrolment and new projects, audit, table and Auth
  lookup isolation).
- `tests/db/cycle12/m47b-external-isolation.sql`: **27 checks pass** (guest sees linked + own only in 7 owner roles, staff and system unchanged,
  six library operations fail closed, add-from-library refused, get_candidate/profile hidden, expiry, client_access cases, policy scan).
- Regression on the same replica: m38 (37), m39 (18), m40 (20), m41 (43) still pass.
- Scan allowlist (explicit, in the test): functions `eps_create_project`, `org_members_join_project`, `org_sync_member` (insert-only writers)
  and `eps_revoke_project_member` (removing an ended membership is allowed); policies `member_memberships_read/update` (the manager role
  lists and extends ended rows; each decision filters expiry itself).

## Judgement calls
- **Who manages:** a manager membership, or internal staff holding `projects.write` with an active writable membership (no project has
  managers before m47, so the Team keeps inviting). Externals need a manager role.
- **principal_kind:** internal = active domain enrolment; external = joined as a Guest (eps.external_principals); anyone else holding an
  active grant before/without that marker = internal ("legacy staff", so existing non-domain staff keep the library); otherwise external.
- **Role default + no can_write constraint:** raw loads that bypass triggers (`session_replication_role=replica`, used by older DB tests)
  would otherwise fail; access decisions read can_write.
- **Member list privacy:** non-managers see names, Team/Guest and roles but not other people's emails, inviters or last activity.
- **A new invite replaces** an older pending one for the same address. Invite/resend replays with the same Idempotency-Key and a new token
  get 409 IDEMPOTENCY_KEY_REUSED (the digest is in the payload), so a mismatching link can never be returned; "New link" recovers.
- **eps_get_capabilities unchanged**: its TS DTO is exact-key, so adding a field would break every sign-in during a DB-first release. Kind
  comes from a separate `eps_get_principal_kind`.
- **Members are not offered in fixture mode** (central only). Settings UI has no toggle for `org_domain_auto_project_access` yet (API/MCP
  `update_settings` support it).

## ASSUMED / OPEN
- ASSUMED: email-link sign-in opened in another browser lands on /home (the remembered return and the stored token live in the first
  browser); the invite link opened again there works.
- ASSUMED: Guests may edit facts of candidates in their projects (`cast.write`).
- OPEN: accept via MCP needs `projects.read`, so a brand-new Guest accepts in the UI (MCP gate has no "signed-in only" expression).
- OPEN: `eps_get_invitation` is executable by anon (bearer = the 256-bit link token); no rate limit beyond Supabase defaults.
- OPEN (release order): the web Settings DTO accepts the new optional settings field, so web can ship before or after m47; m47 must be
  applied before the members UI is used (otherwise FEATURE_NOT_IMPLEMENTED).

## Gates (local, Windows, this worktree)
- `npm run lint` clean; `npm run typecheck` clean.
- `npm run test:unit`: 672 tests, 671 pass, 1 fail = `tests/server/auth-sign-in.test.ts`, which cannot load under node:test because
  `BusinessSignIn -> SignInStage` imports `DotGrid.css` (cycle 11 13bb9260; untouched here). New `tests/server/members-http.test.ts`: 5/5.
  `tests/server/session-time-zone.test.ts` updated for the new `kind` field.
- `npm run test:contracts`: 13/13. `python tools/check_m07_parity.py`: PASS (134 tools, 167 OpenAPI operations, 20 UI groups).
- e2e (`EPS_E2E_PORT=3146`, mocked API): `tests/e2e/project-invitations-ui.spec.ts` 5/5 (invite -> copy-once links, accept page token
  handling + Google `next`, signed-in accept + mismatch, guest navigation and closed routes, access-ended screen).
- Related regression e2e (project-create, global-pages, slide-editor-workspace-bar, home, foundation, frame, m07-settings, slide-editor-modes):
  one regression caused here (an unmocked members read showed a low-contrast error box; the panel now stays hidden when the members service
  is absent) was fixed and re-verified. Remaining 3 failures are timeouts on selectors of the pre-cycle-11 workspace
  (`Casting workspace steps` nav in foundation.spec.ts x2, `Upload new candidates` on `/casting/.../cast` in project-create-ui.spec.ts:191);
  believed pre-existing (screens replaced by the cycle 11 slide editor), not re-run on the base commit.

## Merge notes
- Conflict-prone: `apps/web/app/api/v1/[...segments]/route.ts`, `apps/web/lib/mcp.ts`, `apps/web/app/mcp/route.ts`, `apps/web/components/StudioApp.tsx`,
  `apps/web/app/globals.css`, generated contracts. Re-run contract scripts after merge in order: other phases' scripts, then
  `tools/update_cycle12_invitations_contracts.py`, then `python tools/generate_runtime_contracts.py && python tools/check_m07_parity.py`
  (the script rewrites the tool counts in check_m07_parity.py from the catalog).
- Share popup: import `ProjectMembers` / `InviteForm` from `apps/web/components/members/`.
- `development/cycle12/replica-reset.sh` is an identical copy of the share worktree's untracked script.

## Next action
Merge into `cycle12/share-live-invite` after Phase 3, rerun the replica chain m43–m47b and all DB tests, then wire the Share-popup entry.
