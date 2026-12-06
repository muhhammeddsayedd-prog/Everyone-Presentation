# 2026-12-06 — Cycle 13: smart blanks in Claude prompts (m52)

Branch `cycle13/project-overview`, commit `68075e73` (pushed).

## Owner decisions (2026-12-06)

- Typed text is always allowed in every blank.
- Copied prompts hold project, role and people **names**, never ids.
- Remembered values sync to the user's account, so they follow the user across devices.
- Suggestions only fill a blank when the user clicks them.
- People come from the project first; "Search the library" sits at the bottom.

## What changed

- **Blank kinds.** Each blank has a kind, and the kind decides where its choices come from:
  - Project: the user's projects.
  - Role: that project's roles, with headcounts.
  - Person and People: people on the role first, then the rest of the project, then the cast library.
  - Number: a stepper.
  - Review link: the project's active links.
  - Role order: a list of roles that can be moved up and down.
  - Text: a plain field.
- **Suggestions.** They are shown as pills under each field:
  - Open now: the project on screen, and the role of the slide on screen.
  - Recent: the user's recent workspaces.
  - Last used: values from the account memory.
  - The role's headcount.
  - The newest active review link.
  - The current role order.
  - The role's current requirements.
- **Project change.** Changing the project clears the dependent blanks, with a short flash.
- **What's open now.** `prompt-focus.ts` tracks it. ProjectOverview, WorkspaceView and SlideEditor each set it with one hook line.
- **m52, `eps.user_prompt_memory`.**
  - Each user reaches only their own row.
  - It keeps up to 5 values per kind. Kinds: project, role, person, number, link.
  - Each value is a label plus an optional reference (project, workspace, role, candidate or link id). References are never copied into a prompt.
  - Clearing also deletes this operation's idempotency replies.
  - Execute is granted to `authenticated` only, never PUBLIC. The migration checks itself that `eps_specs_runtime` reaches none of the new functions.
  - Requires m50. Independent of topbar's m51 (user profiles).
- **API and MCP.**
  - `GET` and `PATCH /api/v1/me/prompt-memory`.
  - MCP tools `get_prompt_memory` and `update_prompt_memory`.
  - Contracts regenerated with `tools/update_cycle13_prompt_memory_contracts.py`: 148 tools, parity PASS.

## Evidence

- **Replica.** `tests/db/cycle13/m52-prompt-memory.sql` passes **27/27** on container `eps-c13-prompts-replica`.
  - The container uses image `eps-c11-hidden-base:m48`, then m49, m50 and m52.
  - A second run is refused.
  - The worker role still reaches exactly 12 functions.
- **Server.** `tests/server/prompt-memory.test.ts` adds 4 tests, all passing.
  - `npm run test:unit` passes 714/715.
  - The one failure, `auth-sign-in.test.ts`, is pre-existing: the test imports `BusinessSignIn`, which imports `DotGrid.css`, and Node cannot load a CSS file.
- **e2e.** `claude-prompts-smart-blanks.spec.ts` passes 3/3.
  - With project-overview-start-ui, slide-editor-modes and slide-editor-people: 27/27.
- Typecheck and lint are clean.

## Deploy

- **Slides preview:** `dpl_7yxuSSQ24VDpBczuiHgrvo8RBzno` (pilot-crtbklnph), `APP_BASE_URL` set to the slides origin.
  - Rollback: `vc alias set everyone-presentation-pilot-koucp7dvf-muhammed-abdelrahman.vercel.app everyone-presentation-slides.vercel.app --scope muhammed-abdelrahman`
- **Staging:** `dpl_Bn7XEYY3ZgALNhmqHFighfvofb7X` (pilot-8cu8lqhl7), `APP_BASE_URL` set to the staging origin.
  - Rollback: `vc alias set everyone-presentation-pilot-fz8y8nftt-muhammed-abdelrahman.vercel.app everyone-presentation-staging.vercel.app --scope muhammed-abdelrahman`
- Receipt: `tracking/evidence/m07/controlled-pilot/2026-12-06T03-29-18-358Z-f4b81be5-web-source.json`.
- Built from a clean checkout of `68075e73`. On top of the live `ef665285` build, that adds only docs commits and this feature.

## Not done: m52 is NOT applied to the live database

- This session's permission policy refused the live dry run.
- Until m52 is live, the deployed app reads `/me/prompt-memory` as unavailable. "Last used" suggestions are then absent and nothing is saved. Everything else works: lists, Open now, Recent, copying.

**Release steps, with owner authorisation:**

1. Dry run, rolled back: `cd "D:/Everyone/Presentation/Mostafa Database/migration/04-import"` then `node --env-file=.env dryrun-m52.mjs`.
   - Expect `workerBefore` = `workerAfter` = 12, and `objects` showing `table_ok`, `role_ok`, `auth_get` and `auth_update` true, with `anon_get` and `public_update` false.
2. Back up `apply-migration.mjs` (for example `.bak-2026-12-06-m52`). Then add this step:

   ```js
   c13_m52: { version: '20261206160000', name: 'm52_prompt_memory', previous: '<live latest>', dir: 'D:/Everyone/Presentation/EPS-c13-overview/supabase/migrations', sha256: '<sha256 of the file at 68075e73>' },
   ```

   `previous` is `20261206130000` if m51 is not live yet, or m51's version if it was applied first.
3. Apply: `node --env-file=.env apply-migration.mjs --step=c13_m52 --production`.
4. Check signed in: copy a prompt, reopen the panel, and confirm a "Used … ago" pill appears.

## Coordination

- Session -6d works in the same worktree. Commit only your own paths.
- On 2026-12-06 a cleanup session deleted node_modules in EPS-c13-overview and EPS-c13-topbar. `npm ci` was rerun in EPS-c13-overview only.
- Never junction a worktree's node_modules to another checkout: `npm ci` empties the target through the link.
