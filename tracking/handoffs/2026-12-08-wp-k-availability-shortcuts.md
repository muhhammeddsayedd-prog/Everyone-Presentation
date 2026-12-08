# Package K — Availability and group shortcut (items 19, 14) — 2026-12-08

Branch `wp/k-availability-shortcuts` from `cycle14/breadfast-fixes` 4f5a2f32 (packages A–H merged, D and E included).
Worktree `D:/Everyone/Presentation/EPS-wp/k-availability-shortcuts`. Nothing applied live; not pushed at the time of writing.

## 1. Availability (item 19)

Per project, never in the shared library: Available / Not available / Checking, an optional internal note and an
optional date range, with who changed it and when. One person or several at once.

- **Migration** `supabase/migrations/20261209100000_wp_k_project_availability.sql` (additive, guarded, second run refused):
  - `eps.project_availability` — one row per project person (`workspace_candidates`); no row = not set. FORCE RLS.
  - `public.eps_list_project_availability(workspace)` (workspaces.read) and
    `public.eps_set_project_availability(workspace, {workspace_candidate_ids 1–200, status|null, note?, available_from?, available_until?}, key)`
    (workspaces.write + project write scope, Idempotency-Key, `review.project_availability` idempotency + audit).
    Absent note/date keeps the saved value; null clears it; status null clears the person.
  - **Client links**: the status is written onto every client link of the project (`eps.availability_requests`, the
    m44/m45 answer the guest page already shows). Clients see the status and the dates ("12 Jan 2027 – 20 Jan 2027");
    the internal note never leaves the team. Clearing takes back answers no client asked for; asked ones go back to
    "requested". A client who asks later is answered at once (before-insert fill). A team answer to a client request
    (`eps_answer_availability`) sets the project status too and the other links follow (its typed client note stays on
    that one answer).
  - Owners: `eps_review_owner` (functions, reverse-sync trigger); `eps_guest_owner` (before-insert fill only; it reads
    `project_availability` and `assignments(id, workspace_candidate_id)`). PUBLIC execute revoked on every new function.
- Domain `packages/domain/src/project-availability.ts` (parser, strict answer check, shared wording); central
  `packages/central/src/project-availability.ts`; HTTP `apps/web/lib/project-availability-http.ts`
  (`GET|POST /api/v1/workspaces/{id}/availability`); MCP tools `list_project_availability`, `set_project_availability`
  (contracts by `tools/update_wp_k_availability_contracts.py`; parity PASS, 191 tools; Claude skills reference regenerated).
- UI:
  - Coloured dot on each slide cast card (editor only, never printed) and on people-tray cards; the card's accessible
    name and the dot's tooltip carry the status, dates, note and "Changed by …, date".
  - **Availability** tool on the slide card toolbar (one person; a sheet on phones).
  - **Availability** action in the side-panel action bar for a cast profile, a group and a multi-selection (only
    profiles of the open project count; the label says "2 of 3 people" when some are elsewhere; not shown for panels
    without a profile).
  - Client links: a coloured dot in the person badge; the tooltip adds "Updated <date>".
  - Existing action-bar buttons of D, E and I are unchanged; the new action is added beside them.

## 2. Group shortcut (item 14)

`apps/web/components/shortcuts/` — one app-wide layer (mounted in StudioApp):
- Cmd/Ctrl+G groups, Cmd/Ctrl+Shift+G ungroups the current selection of project folders, side panels (minimized
  list) or slides. It runs the same action the selection's action bar offers (`group`/`group-new`,
  `ungroup-groups`/`ungroup`/`leave`), so confirmations and "why not" reasons are the same (a disabled one shows as a
  toast). The surface holding keyboard focus wins, otherwise the most recent selection.
- Ignored while typing (inputs, text areas, selects, editable regions, text widgets). The browser's own Ctrl+G is
  overridden only when a selection in the app takes it. Physical G key also counts (Arabic layout).
- Tooltips: group/ungroup buttons in every action bar show the key (⌘G / Ctrl+G) and carry `aria-keyshortcuts`.
- "?" opens the shortcuts list everywhere; the slide editor keeps its own list (now with the group keys).
- Side panels: the multi-selection bar gained **Ungroup** when groups are among the chosen panels.

## Evidence (2026-12-08, local; synthetic data only)

| Check | Result |
|---|---|
| Replica `eps-wp-k-replica` (m48 base + every migration through wp_k) | all apply in order |
| `tests/db/cycle14/wp-k-project-availability.sql` | 22/22 |
| `tests/db/cycle12/m44-m45-live-person-feedback.sql` with and without wp_k | same result |
| `test:central` / `test:contracts` | 236/236 / 13/13 |
| `test:unit` | 959/960; the failure is the colour-literal baseline, also failing on the base |
| `check_m07_parity.py` / `check-claude-skills.mjs` | PASS (191 tools) / ok |
| typecheck / eslint (changed files) | only the known `cast-profile-inline-video.spec.ts` error / clean |
| e2e `availability-shortcuts.spec.ts` | 4/4, incl. 360/768/1440 |
| e2e projects-folders (with new shortcut test), global-side-panels, copies, people, cast-library-panels | pass |
| e2e `slide-editor-cast.spec.ts` (11) + `guest-live-view.spec.ts` (1) | fail identically on the base without K (stale since package D) |

Screenshots: `test-results/wp-k-card-editor-{360,768,1440}.png`, `wp-k-panels-editor-1440.png`, `wp-k-slides-tooltip-1440.png`.

Note: git stash is shared by every worktree. A baseline stash here crossed with package J's; both were recovered
(K from c6db9004, safety branch `wpk-rescue-stash`). Use a separate worktree, not stash, for baseline runs.

## Not done / follow-ups

- TODO(wp-H): the shared 420px slide card popover is wider than a phone for every card tool; availability opens as a
  sheet on phones instead.
- Live release needs the owner's approval (migration + web deploy). The m50 rule check (PUBLIC execute) passes on the
  replica.
