# 2026-12-05 — Cycle 11: Projects page as folders (cycle11/slide-editor)

Owner request (message + screenshots of `/projects`):
- Projects become folders, using motion modelled on React Bits "Folder". Hovering opens the folder and the files (presentations) come up.
- The search is wide up to the icon buttons. It is live: matching folders come forward and their matching files point up, and clearing the search restores everything.
- Grid/List toggle plus the Card size / Row height button, the same as on the Cast Library.
- Each folder has an action bar: delete, move, colour, rename, and so on.
- The top section (KPIs, Resume last workspace, Jump to) stays.

Plan: `C:\Users\iway\.claude\plans\i-want-to-improve-wiggly-gizmo-of-6fd5587e-6199-4239-af7b-4395804dbab5.md`.

## Owner decisions (asked)
- Papers are the project's saved presentations. Clicking a paper opens that version. An unready paper is shown as "Not generated yet".
- Search dims non-matching folders in place; they are not hidden.
- Hover or focus opens the folder. Clicking the folder opens the details panel.
- Delete means **Archive**: team-wide and restorable. The canonical project is never changed.
- Move means **group folders + drag reorder**.
- Colour, pin, groups and order are **team-wide**.
- Action bar: Overview, Share latest, Colour, Pin, and a More menu with Rename or change client, Move to group…, Move earlier/later and Archive/Restore. Resume casting stays as the card button.

## Choices made without asking
- Card size Auto / 2–6 across. Row heights Compact, Cozy (default), Detailed and Large (a mini folder). Saved in this browser as `eps.projects.layout|gridColumns|listDensity`.
- The last-opened project's folder is green unless the team picked a colour.
- Pinned folders come first.
- Search runs across every place (scope=all). Matches in another group or not yet loaded are appended under "Matches in other places".
- Drag reorder only works with the active view, no search and the All filter. Keyboard users use More → Move earlier/later.
- In the development fixture mode, folders have no papers (the synthetic adapter has no saved presentations).

## Data, API, MCP
- **m42** `supabase/migrations/20261205120000_m42_project_folders.sql` is additive. It adds `eps.project_folders` and `eps.project_groups`, plus 5 RPCs owned by eps_api_owner, and a read policy on `presentation_series` for eps_api_owner. `public.projects`/`clients` are untouched.
  - Replica proof: `tests/db/cycle11/m42-project-folders.sql` **46/46** on container `eps-c11-folders-replica` (image `eps-c11-folders-base:m41b` = m35 base + m38, m39, m40, m37, m37b, m41, m41b; m36 skipped as in m40's proof). A second apply is refused with M42_ALREADY_APPLIED.
  - **Not applied to the cloud.** That needs owner approval. Any next migration goes after 20261205120000.
- REST:
  - `GET /api/v1/project-folders`
  - `PATCH /api/v1/projects/{id}/folder`
  - `GET|POST /api/v1/project-groups`
  - `PATCH /api/v1/project-groups/{id}`
- MCP: `list_project_folders`, `update_project_folder`, `list_project_groups`, `create_project_group`, `update_project_group`. The catalog has 131 tools. `tools/update_cycle11_project_folders_contracts.py` generates them, and `check_m07_parity.py` PASS.
- Before m42 is live the RPC is missing (PGRST202 → FEATURE_NOT_IMPLEMENTED). The page then falls back to `/api/v1/projects`: folders without papers, the actions disabled, and a note.

## Files
- UI:
  - `components/ProjectList.tsx`
  - `components/projects/*`: ProjectFolder, FolderViews, FolderActions, FolderDialogs, folder-api, project-view-prefs
  - `components/ui/ViewSizeMenu.tsx` and `useStoredChoice.ts`. CastSizeMenu and useCastViewPrefs are now thin wrappers.
  - `app/styles/project-folders.css`
  - motion README exception
- Server: `lib/project-folders*.ts`, `packages/domain/src/project-folders.ts` (+ `@eps/domain/project-folders` subpath), `packages/central/src/project-folders.ts`.

## Tests (this worktree, Windows, local)
- Unit: `tests/domain/project-folders.test.ts` + `tests/server/project-view-prefs.test.ts` + cast-view-prefs pass 11/11.
- The full `test:unit` run: 675/676. The 1 failure is the pre-existing `auth-sign-in.test.ts` DotGrid.css import.
- `test:contracts` 13/13, `test:central` 228/228, `tsc --noEmit` clean, eslint clean on the changed files.
- e2e (local fixture server, mocked API):
  - projects-folders, live-search-ui, global-pages-ui (incl. axe), motion-ui, cast-library-panels, frame-ui, appearance-ui: all pass (30 + 14 in the reruns).
  - Fixed during verification:
    - a render loop: `useLiveResults` now returns a stable empty list;
    - the flap's accessible name (sr-only label, decorative face hidden);
    - the list region keeps the name "Project list".
- Pre-existing failures, proven on HEAD with these changes stashed:
  - `cycle7-a1-intake-ui.spec.ts` (workspace upload rows);
  - `project-create-ui.spec.ts:191`;
  - `foundation.spec.ts` (old step-bar navigation).
  None of these open the Projects page.
- Screenshots are in `test-results/projects-folders-*.png` (not committed).

## Released 2026-12-05 (owner: "commit, and deploy and go ahead for the database")
- **Commit:** f7b8bd98 is pushed to `cycle11/slide-editor`.
- **Live DB:**
  - m42 was applied with the owner tool step `c11_m42` (sha 90ed404c…, pinned to f7b8bd98) in `Mostafa Database/migration/04-import/apply-migration.mjs`. The tool backup is `.bak-2026-12-05-m42`.
  - **History 85**, latest 20261205120000. Any next migration goes after it.
  - Read-only pre-check: at m41b, user postgres, eps_api_owner without CREATE.
  - Post-check:
    - the 5 RPCs are owned by eps_api_owner, with execute for authenticated only (anon has none);
    - both tables have RLS on and forced;
    - eps_api_owner still has no CREATE;
    - no columns were added to `public.projects`;
    - 0 folder rows and 0 groups so far.
- **Slides preview:**
  - https://everyone-presentation-slides.vercel.app → `dpl_8x9VALqz1AeqynyjUYhJFWCE7WTj` (pilot-9uaoufzk4), built from f7b8bd98 with `APP_BASE_URL` = the preview origin.
  - Stage receipt `2026-12-05T18-31-09-968Z-3bdaed1b`: 605 files, 0 private hits. The private copies were deleted.
  - Smoke: `/` 307, `/api/session` 200, `/api/v1/settings` 401, `/api/v1/project-folders` 401, `/api/v1/project-groups` 401 (served). The served CSS contains `pf-paper` and `fa-swatch`.
  - Rollback: `vc alias set everyone-presentation-pilot-f108whvk1-muhammed-abdelrahman.vercel.app everyone-presentation-slides.vercel.app --scope muhammed-abdelrahman` (dpl_FaomXuSx).
  - The staging alias and production are untouched.

## Status: implemented_unverified
- m42 is live and the preview serves the folders.
- Not yet observed: a signed-in check with real projects (papers from real series, folder writes).

## Next
1. The owner signs in on the slides preview → /projects: check the papers and search, then colour, pin, a group, reorder and archive/undo.
2. Remove the replica container `eps-c11-folders-replica` and the image `eps-c11-folders-base:m41b` when no longer needed.

## Second pass (owner feedback, same day): standalone folders, right-click, multi-choice
Changes:
1. **Tab:** the tab is now one shape with the back panel. The slanted side is a skewed block of the same colour, and there is no rounded corner under the tab, so no seam or overlap shows. The tab carries the project name (for groups, "Group · name").
2. **Folder only:** the text block, the grey card, the Resume button and the visible action bar under each folder are gone. Status, name (up to 2 lines), client, presentation count and wordmark sit on the flap. A screen-reader-only h2 keeps each folder's name in the outline.
3. **Right-click actions:** the folder actions moved to a right-click action bar, the same `SlideActionBar` as the slide editor. It also opens with the context-menu key or Shift+F10. Colour opens a swatch popup (`FolderColorPop`).
4. **Choosing several:** click chooses a folder and shows its details. Ctrl/Cmd adds, Shift extends, Ctrl+A chooses all, Shift+Arrow extends, and Escape clears. This reuses `slide-editor/slide-selection.ts`.
   - With two or more chosen, a dock shows "N chosen" and their actions.
   - Right-click actions for a choice: Group into a new group…, Move to group…, Remove from group, Colour, Pin all, Archive all.
   - For groups: Ungroup… (the group is archived and its projects return to the top level).
   - A double click opens the casting workspace (projects) or the group.
5. **Size:** the folder fills its grid cell (min 300px). Every text is sized in container query units of the folder, so it scales with Card size and row height (e2e: the name at 2 across is more than 1.5× the size at 5 across, and never under 14px).
6. **Papers:** each paper now opens the casting workspace on that presentation's lane (`/projects/{id}/casting/{workspace}/{shortlist|selection|final}`) for manual edits.

Tests:
- e2e projects-folders 6/6.
- live-search, global-pages (axe), motion, cast-library-panels, frame, appearance: 32 passed in total.
- Unit 11/11.
- tsc and lint are clean.
- No DB/API/MCP change: bulk actions run the existing per-folder operations in turn.

Second pass released:
- 8f898b8c is pushed.
- The slides preview points to `dpl_DPk9tdtGusTneZ1GfQ634vY3SUMj` (pilot-2gu3pbg3j).
- Stage receipt `2026-12-05T19-24-07-896Z-41964779`: 605 files, 0 private hits.
- Smoke: 307 / 200 / 401 / 401. The served CSS contains `pf-tab-text` and `folder-dock`.
- Rollback to the first folders build: `vc alias set everyone-presentation-pilot-9uaoufzk4-muhammed-abdelrahman.vercel.app everyone-presentation-slides.vercel.app --scope muhammed-abdelrahman`.
- No DB change; m42 stays as released (history 85).

Tab fix (owner: "the top part is still off"): the back and tab are now one SVG outline. The stage is always 16:11, so the curves never stretch. a5458adc is on the slides preview `dpl_5XknuZw6JJ8oRUABaE74Df5Xv4pP` (pilot-arhgggc6w).
- Stage receipt `2026-12-05T19-41-14-022Z-f6f2aba6`: 0 private hits.
- Smoke: 307 / 200 / 401.
- Rollback: pilot-2gu3pbg3j.

Big-size audit (owner: "in big sizes and low numbers grid the animation and folder is completely off"):
- **Cause:** a fixed 900px perspective, applied twice (on the stage and again in the flap's own transform). On folders 1000–2000px wide the flap tilt ballooned over its neighbours. Paper and label text also had fixed maxima, so they looked tiny on big folders.
- **Fix:**
  - Every size inside the folder is `max(floor, N cqw)`, with no ceiling.
  - One perspective, of 500cqw (proportional), and a flap tilt of -18°.
  - The folder height is capped to the window (`max-width: (100svh - 140px) * 16/11`, centred).
- **New e2e audit** at 2560×1300 and 2/3/4/6 across: the open flap stays inside its cell (±3%), the folder fits the window, and the name-to-folder ratio stays constant within 10%. projects-folders passes 7/7, and live-search + global-pages pass 9/9.
- **Release:** 808529d1 is on the slides preview `dpl_FDRJNNL8EuXQ3gvBHEz3d8As2xs9` (pilot-o4p8coykg). Stage receipt `2026-12-05T20-40-27-809Z-22e648e5`: 0 private hits. Rollback: pilot-arhgggc6w.
