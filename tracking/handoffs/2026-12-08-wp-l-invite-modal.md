# Handoff — work package L, invite modal redesign (2026-12-08)

Branch `wp/l-invite-modal` (worktree `D:/Everyone/Presentation/EPS-wp/l-invite-modal`), based on
`cycle14/breadfast-fixes` 4f5a2f32 (packages G and H merged). Status: **implemented_unverified** — local tests pass,
design sign-off by the owner pending, not committed, not deployed. No migration, no API or permission change.

## What changed
- `apps/web/components/members/InviteModal.tsx` (new): one dialog for every "Invite people", built on package H's
  `ResponsiveModal` (md = 640px).
  - Top: "Invite to" breadcrumb Folder › Workspace › Presentation with type icons. It is also the scope picker; the
    chosen scope and the scopes it covers are lit (access flows down). Scopes come from G's `/invite-scopes`.
  - One row: email chips (typing a separator, Enter or pasting many makes chips; Backspace and × remove), role select
    (presentation scope: fixed "Can view"), Invite button.
  - "Access ends" select and "Add a message" toggle; the message starts collapsed and folds again after an invite.
  - Copy-once invite links panel (as before).
  - People with access: the first 5, then "+N more" → Manage access view (the existing ProjectMembers / ScopeAccess
    panels with `manageOnly`), Back returns. Compact rows change a workspace member's role (same PATCH as before).
  - Never scrolls: max 80% height; only the chip field, links list, people list and Manage list scroll.
  - Under 600px: full-screen sheet with the Invite button in the sticky footer.
- `InviteForm.tsx`: the old inline form removed; keeps `InviteLinkRow`, `InviteTarget`, `inviteEndpoint`, `SCOPE_HINT`.
- `ProjectMembers.tsx` / `ScopeAccess.tsx`: Invite opens the modal; `startInviting` / `inviting` props replaced by `manageOnly`.
- `ProjectList.tsx` (project + folder Invite people) and `WorkspaceEditor.tsx` (Share › Invite to the project) open the modal.
- `member-format.ts`: `takeEmails`, `initialsOf`, `MAX_INVITES` (20, unchanged rule).
- `app/styles/invite-modal.css` (new, unlayered like responsive.css, imported right after it).

## Decision taken
- Phone breakpoint is H's 600px, not the 768px in the package text: H's breakpoint rule forbids new widths and its
  modal becomes a sheet at 600. 600–767px gets the centred 640px dialog.

## Evidence (local, synthetic, mocked API — not live-backend evidence)
- e2e: `invite-modal-ui.spec.ts` (new, 7 tests: paste/chips, scope breadcrumb + presentation invite, 5 then +45 more →
  Manage access, no modal scroll at 360×740, 768×1024, 1280×720, 1920×1080 with 50 members, 12 new links and a
  message), plus `project-invitations-ui.spec.ts` and `projects-folders.spec.ts`: 20/20 pass.
- unit: `tests/server/invite-emails.test.ts` 3/3; `npm run test:unit` 955/956, the one failure is
  `theme-literals` on presentation-start.css, responsive.css and slide-editor.css, identical on the base commit.
- tsc: only the known pre-existing error in `tests/e2e/cast-profile-inline-video.spec.ts`. Lint: changed files clean;
  the 4 repo-wide lint errors are pre-existing on the base.
- Responsive audit `editor-invite` (owner L): its path still clicked "Share the Cast Selection"; since package D the
  `selection` route is "Cast Shortlist", so the screen was unreachable on the base too. Fixed for this screen. 6 widths
  pass; w360/w390 report page overflow because the editor page itself is 533px wide at phone widths (nav rail, already
  reported on the base). `editor-download` and `editor-review-link` have the same stale path (owners export, G).
  Screenshot baselines for `editor-invite` were not updated.

## Next
1. Owner design sign-off (screenshots captured locally in the session scratchpad).
2. Commit, then merge into `cycle14/breadfast-fixes` and stage with the next wave.
3. Update the `editor-invite` screenshot baseline once signed off.
