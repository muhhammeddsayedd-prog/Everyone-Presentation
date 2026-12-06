# Handoff — Cycle 13: project overview, "Open project", start steps, Claude prompts (2026-12-06)

Branch `cycle13/project-overview`, worktree `D:/Everyone/Presentation/EPS-c13-overview`, from `cycle12/share-live-invite` 8cce8a95.
Approved plan: `C:\Users\iway\.claude\plans\i-want-to-audit-validated-starlight-of-cde1b4d2-d23f-4700-aec2-3b381d192bb0.md`.
Client-only: **no migration, no new domain operation, no API/MCP change.** Every step uses existing operations that Claude already has through MCP.

## Owner decisions (2026-12-06)
- The project details panel on /projects says **Open project** and goes to `/projects/:id`. A **double-click** on a folder opens the overview too; it no longer opens, or creates, the workspace. Papers still open their lane. The right-click bar keeps "Resume casting" for started projects.
- **Overview redesign:**
  - The left Project details panel is gone. The title is edited in place (click → input, Enter or blur saves, Esc cancels), and so is the client when one is linked. The project reference is in the ⋯ menu.
  - A hero has the project's **folder**, which opens on arrival with the saved presentations as papers, beside a 2×2 of module tiles: Cast Presentation on, Art Direction, Wardrobe and Storyboard Planned.
  - The presentations show as grid cards. A ready version shows a contact sheet of its saved frames.
  - The members card follows.
- **Members fix:** "End date" was white on white, because `.members-panel` did not remap the dark tokens. The panel now carries `paper-surface`. The select chevron is restored (`background-color` instead of the shorthand). Row tools show on hover or focus, and always on touch.
- **Start steps** at `/projects/:id/start`, a full page (owner answer), with three methods and a "Start with" lane (Selection / Shortlist / Final):
  - **Fully manual:** creates the workspace and opens it with `?open=brief`; the Brief & sources panel opens once.
  - **Partial automated:** creates the workspace, then the breakdown (paste or upload) is read by the existing specs job. Reading progress is shown, and a failure is reported honestly with "Continue by hand". The roles step lists the roles read (RoleEditor, Add role, General requirements), then "Confirm and open the workspace".
    - If the user leaves half way, the workspace and the roles read are kept (owner answer).
  - **Claude:** a card for the Kylon channel, a copyable opening prompt filled with the project, and a "Cheat code prompts" button.
    - The channel link comes from `NEXT_PUBLIC_CLAUDE_CHANNEL_URL` (https only). The owner gives the link later; until then the page says "Channel link not set up yet".
- **Claude prompts panel:** 30 prompts in 7 categories (`components/claude-prompts/prompts.ts`), with search, category chips, tag chips and a copy button per card. `{project}`, `{projectId}` and `{client}` are filled from context.
  - It opens from **? → Claude prompts** on any page and from the Claude step, filtered to "Start a presentation".
  - It is an unmanaged SideSheet at shell level, so it has no minimize.

## Files
- **Changed:**
  - `components/ProjectOverview.tsx` (rewritten)
  - `ProjectList.tsx`
  - `projects/ProjectFolder.tsx` (`size="hero"` and `open`)
  - `members/ProjectMembers.tsx`
  - `SpecsView.tsx` (`part="intake" | "review"`, `onProcessed`, `onJobStatus`)
  - `SpecsProcessing.tsx` (`onStatus`, `loadLabel`)
  - `slide-editor/WorkspaceEditor.tsx` (`?open=brief|people`)
  - `StudioApp.tsx` (route)
  - `onboarding/useOnboarding.tsx` (prompts state), `onboarding/HelpMenu.tsx`, `onboarding/WelcomeGuide.tsx`
- **New:** `overview/EditableText.tsx`, `overview/OverviewPresentationCard.tsx`, `start/PresentationStart.tsx`, `claude-prompts/*`, `ui/CopyButton.tsx`.
- **CSS:**
  - New: `project-overview.css`, `presentation-start.css`, `claude-prompts.css`.
  - Changed: `project-folders.css` (`.pf[data-open]` selectors) and `members.css`.
  - Stale `.overview-*` and `.module-card*` rules were removed from `latest-a.css` and `pages-global.css`.
- **Brand full stops** are `<span class="brand-stop" aria-hidden="true">.</span>`, not CSS `::after`. Generated content leaks into heading names, so for example "Members." would fail exact-name queries.
- **Tests:**
  - New: `tests/e2e/project-overview-start-ui.spec.ts`.
  - Updated: `projects-folders.spec.ts` (Open project; double-click opens the overview), `global-pages-ui.spec.ts` and `project-create-ui.spec.ts`.
- **Deviation from the plan:**
  - The three planned e2e files are one spec file with six tests.
  - `PresentationIndex` keeps its own series card. The overview card is a separate component, `OverviewPresentationCard`.

## Evidence (local, synthetic fixture, Windows)
- `npm run typecheck`: pass. ESLint (`apps/web/components` plus the touched specs): pass.
- `npm run test:unit`: 703/704. The failure is `auth-sign-in.test.ts`, which imports CSS; it failed before this cycle.
- e2e `project-overview-start-ui` 6/6, `projects-folders` all pass, `global-pages-ui` all pass, `project-invitations-ui` all pass.
- `project-create-ui` 8/9. The failing test is `:192 folder selection… refused upload`, an old workspace upload flow that this cycle does not touch and that failed before it. On one run the axe check of the New project dialog caught a colour transition mid-animation; it passed on the rerun.
- Wider run, also covering home-ui, source-intake-ui, file-source-intake-ui and casting-retirement-ui: the only failures are 13 tests in `casting-retirement-ui` (4) and `file-source-intake-ui` (9). The same 13 fail on the unmodified base 8cce8a95 (rerun with the changes stashed), so they were failing before this cycle.
- Screenshots: `test-results/c13-*.png` (overview at 1280/1600/2560/390, start choose/reading/roles/claude, prompts panel). The test also checks that nothing scrolls sideways at those widths.
- **Not verified:**
  - Real breakdown reading through OpenAI. The fixture job is controlled, and the live extraction issue noted 2026-11-29 may still apply.
  - The `?open=brief` sheet opening against a real workspace, which the e2e does not drive.
  - Signed-in checks on a preview.

## Deploy (2026-12-06, owner: "commit and deploy")
- Commits:
  - 2b68b930: feature.
  - d08e229f: merge of `cycle12/logo-swap` bd9c9513, which was already on the slides preview: folder client logo, click-again closes details, hide/show slides, download dialog and background downloads. Conflicts resolved by keeping both sides.
  - Rerun on the merged code: typecheck and lint pass; e2e 30/30 for project-overview-start, projects-folders, global-pages, project-invitations and home.
- Stage receipt `tracking/evidence/m07/controlled-pilot/2026-12-06T00-44-04-758Z-548bcee3-web-source.json`: 648 files, 0 private hits. The private inputs were copied in and deleted afterwards.
- **Slides preview** https://everyone-presentation-slides.vercel.app → `dpl_AZoszXxcxx81Hj6vBPo3uPqkikSZ` (pilot-a9j9v14h7), with `APP_BASE_URL` = the slides origin. `NEXT_PUBLIC_CLAUDE_CHANNEL_URL` is not set (no link yet).
  - Rollback: `vc alias set everyone-presentation-pilot-j5tge79ba-muhammed-abdelrahman.vercel.app everyone-presentation-slides.vercel.app --scope muhammed-abdelrahman` (dpl_HX5khAeZ, logo-swap 732be3fc).
- Signed-out smoke: /sign-in, /projects and /api/session answer 200, and the served CSS contains the new overview, start and prompts rules.
- **Staging** https://everyone-presentation-staging.vercel.app → `dpl_FjEG5daWJ3mu9iaAL4M5siBVEGGy` (pilot-h848xy0kz), the same staged source, with `APP_BASE_URL` = the staging origin.
  - Rollback: `vc alias set everyone-presentation-pilot-nqkhleac2-muhammed-abdelrahman.vercel.app everyone-presentation-staging.vercel.app --scope muhammed-abdelrahman` (dpl_4oaPT8kR).
  - Signed-out smoke: /sign-in, /projects and /api/session answer 200; Google sign-in starts (200); the new CSS is served.
- Production is untouched. Branch `cycle13/project-overview` is pushed to origin.

## Next
1. Owner review on the slides preview (deployed, see above).
2. When the owner gives the Kylon link, set `NEXT_PUBLIC_CLAUDE_CHANNEL_URL` as an env and build-env on the preview and staging.
3. Signed-in check: folder click → Open project; double-click; inline rename; a new project through each start method; real breakdown reading.

## Top bar pill centred (2026-12-06, owner: fix on slides and staging)
- fca42a17: the top bar is a three-column grid (`minmax(0,1fr) auto minmax(0,1fr)`), with the brand and status wrapped in `.frame-top-start`. The pill used to centre between the uneven side groups and sat about 19px left at 1920px. A new e2e check (frame-ui) asserts the pill is within 1px of the page centre at 1920/1440/1280/1024. frame-ui, motion-ui and slide-editor-frame pass (15/15). Typecheck passes.
- Stage receipt `tracking/evidence/m07/controlled-pilot/2026-12-06T01-14-25-266Z-21423812-web-source.json`: 648 files, 0 private hits. Private inputs were copied in and deleted afterwards.
- Slides preview → `dpl_4QhWAQZNBAmRiGekENmKxDwpS6bA` (pilot-6h6kj697e). Rollback: pilot-a9j9v14h7.
- Staging → `dpl_GET5SZQeL8mwmT9f9gB7RMNtQREV` (pilot-ebocfh1rf), with APP_BASE_URL = the staging origin. Rollback: pilot-h848xy0kz.
- Signed-out smoke on both: /sign-in, /projects and /api/session answer 200, and the served CSS has the new rule.

## Second pass (2026-12-06, owner): breakdown upload, reading speed, title edit — commit 91046df7
- **Breakdown step (start steps, partial):**
  - Upload only: the paste box is gone. `start/BreakdownUpload.tsx` uploads on drop (new `uploadFileSource` in `file-source-intake.ts`, with the same checkpoints), then a small note says "Uploaded. Now press Process to read it." Process submits.
  - One progress bar follows the real job stage (starting, opening, reading, setting up roles) and goes to the roles step at 100%.
  - No processing text or "Processing details" is shown. A failure shows a plain message, "Read it again" and "Skip, add roles by hand".
- **Title edit:** the input's line box now holds the whole title; the e2e checks that `scrollHeight` is at most `clientHeight`.
- **"Stuck processing" diagnosis (live, read-only queries):**
  - The breakdown job 153ea948 from 21:59 sat queued through the worker outage (m50, fixed by another session; the worker recovered 01:32 UTC). It then read in about 2 min and waited for apply behind another job's reading, because the worker was **serial**. It ended INPUT_CHANGED because the newer upload 6690689c superseded it; that one succeeded at 01:38.
  - The reading itself is slow because extract_specs v2 writes about 7k output tokens (a 23 KB answer) for a 532-byte brief: evidence is required per field.
  - Owner choice: **leave the reading format as is** (no v3 schema, no priority tier).
- **Worker concurrency** (committed, **NOT released**): `runSpecsWorker({ concurrency })`, with the hosted entry using 2 loops. Recovery runs in loop 0 only. Runtime pool max is 2 → 4. Native sandbox cap of 2 still holds.
  - Tests: worker 320 pass / 0 fail (8 skipped); gateway 21/21; new runtime tests 2/2.
  - The owner approved the release, but it is **blocked: C: has 0 MB free**, and the image build/push needs GBs.
  - When space is freed, use the release recipe from the cycle 11 copies handoff: `vc vcr login`, buildx OCI, regctl copy, then pause → env → deploy → ready → pin → resume.
- **Web deploy** from a clean worktree of 91046df7 (stage receipt `2026-12-06T02-07-36-244Z-f179b9dd`, 649 files, 0 private hits):
  - Slides `dpl_39bFz9RVkVUw6WXfQqxmicFmqkZb` (pilot-kn9s6u0e8). Rollback: pilot-wmsfv2hrc.
  - Staging `dpl_Bnr6rrDVP3SWNP8YwMCR7APhDSdr` (pilot-m8kyenxdu). Rollback: pilot-iaqe1cm6u.
  - Smoke: /sign-in and /projects return 200, and the new CSS is served.
  - Session -eb plans to deploy 1c0b0109 (which contains 91046df7) after this, once disk space is freed.
- **Shared worktree:** sessions -8c (Share modal) and -eb (Claude prompts) have uncommitted work here. This session committed only its own paths.

## Share modal review links redesign (2026-12-06, session -8c, owner: commit and deploy to slides and staging)
- ef665285: `ReviewLinksPanel.tsx`, new `styles/share-links.css` (imported last in globals.css), Share Modal description removed in `WorkspaceEditor.tsx`.
  - Explanations moved into ⓘ InfoTips; create card (label + access, Private | Shared segmented control, PDF switch, white Create button); compact link rows with status dot, one meta line, icon actions (same accessible names), access-time bar; "Link ready" card.
  - Fixed: radios stretched full width by `.review-link-create input:not([type=checkbox])`; ink Create button invisible on the dark modal.
  - Revoked rows show no actions; expired rows hide Hold only (Rotate stays: m06 fixtures use links that expired 2026-11-29).
- Tests: m06-link-confirmation, m06-link-expiry-dst, share-drawer-ui 7/7; slide-editor-lanes + slide-editor-workspace-bar + guest-sharing-recovery passed; tsc clean for touched files.
- Web deploy from ef665285 (clean tree; stage receipt `2026-12-06T02-26-09-832Z-ef040e76`, 651 files, 0 private hits); contains 1c0b0109 (Claude prompts dock):
  - Slides `dpl_2zuwdehjqC5Z5pWpDS39jz9xesvN` (pilot-koucp7dvf). Rollback: pilot-kn9s6u0e8.
  - Staging `dpl_AzUs1UuCQYcWivDYXswroZsZ7oYu` (pilot-fz8y8nftt), APP_BASE_URL = staging origin. Rollback: pilot-m8kyenxdu.
  - Smoke: /sign-in and /projects 200 on both; share-links CSS served on both. Signed-in check of the Share modal pending.

## Worker release (2026-12-06, owner approved): 2 claim loops live
- **Build run `fab84224-382a-4387-bbc6-e2ff660e6056`**, source `cfc47d3e…` (from 91046df7 worker files; the worktree's worker paths were clean).
  - The native image could NOT be reused from cd5962fa: its sealed graph includes the `packages/domain` barrel, which changed in cycle 12. Both images were rebuilt.
  - Native `sha256:70d37181…` (tag native:c13-fab84224) and daemon `sha256:c7f1df8e…` (tag daemon:c13-fab84224). Registry digests read back equal. Built with buildx to an OCI dir and copied with regctl 0.11.7, as in the cycle 11 recipe.
  - Seal env: daemon `cfc47d3e…`, compatibility `fb4a3b2e…`, manifest `42989b8c…`.
- **Rollout:** receipts are in `tracking/evidence/cycle13/worker-release`. The steps were state → pause 02:47:20Z → env → deploy → ready → pin → resume 02:50:46Z.
  - Paused for about 3.5 min. Pins moved from `f4301b25` to `70d37181` for `frame_extraction_config` (tool) and `portrait_framing_config` (same SQL pattern, guarded by the old value).
  - The worker deployment is **`dpl_66GNhnHVB5iEDi2BKjXL4HW1QwJk`**, READY. Logs show `specs_worker_started`, a matching `hosted_worker_source_identity`, and `recovery_completed` every 30 s from one loop.
  - The tool ran from the main checkout (the only Supabase-linked one), with `EPS_ROLLOUT_PLAN`/`EPS_ROLLOUT_EVIDENCE` pointing here.
  - The drain check excluded one extra terminal job, 8890a013 (presentation_export, SNAPSHOT_INVALID, retryable=false, never retried), via a scratchpad wrapper; every other counter was 0.
- **Rollback:** deploy or promote `dpl_9WMANHpL` (daemon 86ca4c3d), set the three seal env values back from the `-env.json` receipt `before`, and pin both configs back to `sha256:f4301b25…`. Run all of it inside a pause.
- **Not yet observed:** a real job on the new worker. The next upload, render or download is the first; watch `vc logs --deployment dpl_66GNhnHV…`.

## Roles check redesign (2026-12-06, owner approved plan)
- **Start step 3** (`/projects/:id/start?step=roles`): a list of roles on the left, one role at a time on the right (`components/role-review/RoleReview.tsx`).
  - "For every role" holds the general requirements.
  - "N of M need you" comes from open clarifications. "Next role" moves on.
  - On narrow screens the list becomes a horizontal strip.
  - Every editor stays mounted (hidden), so a pending autosave survives switching roles.
  - The workspace opens at any time. When questions remain, the footer says "N roles still have questions…".
- **`RoleEditor` redesigned.** It is used here, in the workspace role panel and in the Brief & sources roles chapter.
  - The name and classification are edited in place as the heading. The count chip opens Individual slots. Remove role is in the ⋯ menu.
  - "Needs you": headcount gets 1–4 one-tap answers (the existing `/slots/resize`; the server marks the clarification answered). Other questions get "Mark answered". Answered ones stay as "Clarified: …" checkboxes.
  - Who fits (`RoleCastFilters`): only Gender, Age and the requirements in use are shown, and "Add a requirement" searches the other 24.
  - Brief suggestions are one tap, never applied on their own (owner): an explicit age range or "N+", a single stated gender, and languages/accents the Cast Library holds (`role-review/brief-suggestions.ts`). Vague wording is shown as "The brief also says: …".
  - Notes show only what is given, plus "Add a note". The presentation note saves on blur (`PresentationNoteField compact`). There are no Save buttons, and one save state.
- Client-only, with the same API calls; no migration.
- **Tests**
  - Unit: `tests/domain/role-brief-suggestions.test.ts` 4/4. `test:unit` 714/715; the one failure is the known `auth-sign-in` CSS import.
  - e2e: `project-overview-start-ui` 8/8 (2 new roles-check tests) and `slide-editor-requirements` 4/4.
  - The older `specs-ui`, `role-order-ui`, `source-intake-ui` and `casting-retirement-ui` open the retired `/casting/:ws/specs` and `/cast` pages and fail before reaching the editor. That is pre-existing (they were in the earlier failure list) and is unrelated to this change.
- **Incident (fixed):** `EPS-c13-overview/node_modules` was linked to the main checkout's for a moment. A peer's `npm ci` emptied the main checkout's `node_modules` through the link. It was restored with `npm ci` from the main checkout's own lock file (exit 0). Never junction `node_modules` while other sessions may install.
- **Not deployed.** The sites serve 68075e73. A deploy must be built from this commit or later.
- **Deployed 2026-12-06 from 8453b5ad** (includes the smart blanks, 68075e73). Stage receipt `tracking/evidence/m07/controlled-pilot/2026-12-06T03-37-32-082Z-5c16be4b-web-source.json` (661 entries, 0 private hits; the copied private files were deleted afterwards).
  - Slides `dpl_JBodSx1GEJdpvUvrGd8KmLM5ngMH` (pilot-nws4b16yn), APP_BASE_URL = slides origin. Rollback: `vc alias set everyone-presentation-pilot-crtbklnph-muhammed-abdelrahman.vercel.app everyone-presentation-slides.vercel.app --scope muhammed-abdelrahman`.
  - Staging `dpl_2cwBBBh1zrPdjZRkGXXEYtzLYqyz` (pilot-rhnqvwxya), APP_BASE_URL = staging origin. Rollback: pilot-8cu8lqhl7.
  - Smoke: /sign-in and /projects 200 on both, and the new role-editor CSS is served on both. An extra unaliased slides build was created by a repeated command; it is unused.
  - Signed-in check of the roles check and the workspace role panel is still pending.
