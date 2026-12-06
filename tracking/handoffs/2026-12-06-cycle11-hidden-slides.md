# 2026-12-06 — Cycle 11: Hide / Show slides (cycle11/slide-editor)

Owner request (message + screenshot of the slide strip's action bar): add Hide/Show to the slide action bar and the docked bar for chosen slides. Hidden slides are left out of the downloaded PDF. They stay greyed out and marked Hidden in the slide strip and All pages. The existing eye button (it used to open the slide) becomes the toggle: the open eye hides a slide, and the closed eye marks it hidden and shows it again.

Plan: `C:\Users\iway\.claude\plans\in-the-presentation-workspace-nested-cherny-of-092ca92e-c77c-4f63-9f3e-4cb7a243a497.md`.

## Owner decisions (asked)
- **Open is dropped from the bar.** Clicking a slide still opens it, and the eye button is now Hide/Show.
- **Hidden applies to all lanes** (Shortlist, Selection and Final), the same way Copies do. The owner first chose per lane, then changed to all lanes.

## Choices made without asking
- **The icon shows the state.** The open eye (`eye`) means the slide is shown, and the button says "Hide slide". The closed eye (`eye-closed`, lid and lashes, new) means it is hidden, and the button says "Show slide". With several slides: "Hide N slides" / "Show N slides". A mixed choice offers Hide.
- **Placement.** The eye is the first button on every bar.
  - On a Copy title page it hides or shows every slide of the copy.
  - On the cover, closing and divider pages it stays in place, disabled, with the reason ("The cover always prints first" and so on).
  - Shortcut: Ctrl/Cmd+Shift+H, listed in the shortcuts dialog.
- **Look.** A hidden page is greyed (grayscale, about 38% opacity) and its name uses the muted text colour.
  - The strip and All pages show a "Hidden" pill with the closed eye.
  - The collapsed mini rail shows a dashed tile, and its accessible name says "hidden".
  - The canvas shows a chip, "Hidden · left out of the PDF", with a Show slide button.
  - Hidden slides keep their editor page numbers. The editor still composes them, so the PDF's page numbers can differ.
- **Undo** flips back exactly the slots the change flipped. The toast says "…left out of the PDF" or "…back in the PDF".

## Data, API, MCP
- **m49** `supabase/migrations/20261206120000_m49_hidden_slides.sql` is additive. It requires m48, because the live history 92 already uses m43–m48 from cycle12/share-live-invite.
  - Adds `eps.slots.hidden boolean not null default false`, with an UPDATE grant to eps_specs_owner.
  - Adds the RPC `public.eps_set_slots_hidden(workspace, {row_version, slot_ids, hidden}, key)`. It is fenced by the workspace row_version, requires an Idempotency-Key and records audit/idempotency under `slides.set_hidden`. It answers with the new row_version and the requested slot DTOs. Only slots whose flag changes get a new row_version.
  - Needle patches, with the post-m48 bodies pinned:
    - `specs_slot_dto_cycle7` gains `hidden`; previous clients have it stripped, like `presentation_note`.
    - `review_snapshot_data` skips hidden slots in its slot loop and in the fallback slot list of the fingerprint.
    - `presentation_copies_context` leaves hidden slots out of copies.
  - **No template change.** 1.4.5 composes from the snapshot, so the worker, PPTX, guest views and `editorial_deck_counts_1_4_5` follow automatically. Saved versions keep what they captured.
  - Replica proof: `tests/db/cycle11/m49-hidden-slides.sql` passes **29/29** on container `eps-c11-hidden-replica` (image `eps-c11-hidden-base:m48`, a commit of `eps-c12-share-replica`). The proof covers:
    - hide/show answer shape, stored flags, draft revision, idempotent replay and key reuse refused;
    - validation, foreign slot, retired slot, stale workspace, outsider and reader denied;
    - review skips hidden slots in the Shortlist and Final lanes, a role with every slot hidden prints nothing, and the fingerprint changes;
    - the copy capture skips hidden slots, and showing restores everything;
    - a previous client sees no `hidden` key.

    A second apply is refused with M49_ALREADY_APPLIED.
  - **Applied live 2026-12-06** (owner approved). Any next migration goes after 20261206120000.
- **REST:** `POST /api/v1/workspaces/{workspace_id}/slides/hidden`, served by the copies service and handler (`apps/web/lib/copies-http.ts`).
- **MCP:** `set_slides_hidden`. The catalog now has 132 tools, the Slot schema gains read-only `hidden`, and the parity group is `slides-hidden`.
  - `tools/update_cycle11_hidden_slides_contracts.py`, then `generate_runtime_contracts.py`; `check_m07_parity.py` PASS.
- **Before m49 is live** the RPC is missing (PGRST202), so the API returns FEATURE_NOT_IMPLEMENTED with "Hiding slides is not available yet". Slot reads are unchanged: `hidden` is optional in the central slot DTO.

## Files
- **Domain and central:** `packages/domain/src/{copies-types,copies,specs-types}.ts`, `packages/central/src/{copies,specs}.ts`.
- **Web:** `apps/web/lib/{copies-http,mcp}.ts`, `apps/web/components/Icon.tsx`.
- **Slide editor:** `apps/web/components/slide-editor/{copy-ops.ts,useSlideOrganizer.tsx,SlideEditor.tsx}` and `apps/web/app/styles/slide-editor.css`.
- **Tests:** `tests/e2e/slide-editor-hide.spec.ts` (new), `tests/e2e/slide-editor-model.ts`, `tests/server/copies-http.test.ts`, `packages/central/test/copies.test.ts`.

## Verification (2026-12-06, local)
- `tsc --noEmit` is clean, and eslint is clean on the changed files.
- Unit tests: 676/677. The one failure, `auth-sign-in.test.ts`, was already failing before this work.
- Contracts 13/13 and central 230/230.
- E2E `slide-editor-hide.spec.ts`: 4/4, with axe showing no serious or critical issues on `.slide-editor`.
- E2E for all `slide-editor-*.spec.ts`: 77/80 in the full run. The 3 failures were in `slide-editor-people` (uploads popup), `slide-editor-picker-layout` and `slide-editor-requirements` (a canvas `arc` negative-radius page error). All 3 passed on rerun, and none of them touches hiding.
- Screenshots of the strip, canvas chip, action bar and All pages were checked locally. They are not committed.
- Committed as f12b07a0 on cycle11/slide-editor (pushed).
- Not verified:
  - a real generated PDF with a hidden slide;
  - a signed-in check on a hosted preview.

  Both need m49 live (owner approval) plus a slides preview deploy.

## Next exact action
Owner approval to:
1. apply m49 live (after history 92);
2. deploy the slides preview. That means merging cycle11 into cycle12/logo-swap as before, then running the stage-web recipe with APP_BASE_URL.

Then sign in, hide a slide, generate, and confirm the PDF leaves it out.

## Live release (2026-12-06, owner approved: apply m49, commit, deploy)
- **Database:**
  - Added owner tool step `c11_m49` (sha 8a7247a7…c936, previous 20261205200000) to `Mostafa Database/migration/04-import/apply-migration.mjs`. The tool is backed up as `.bak-2026-12-06-m49`.
  - Applied: **history 93**, latest 20261206120000.
  - Read-only readback on live: the `hidden` column exists and 0 slots are hidden; RPC owner is eps_specs_owner; `authenticated` can execute it and `anon` cannot; the snapshot and copies patches are present.
- **Commits:**
  - cycle11/slide-editor f12b07a0, pushed.
  - Merged into cycle12/logo-swap as d2415a98, pushed. Conflicts in the contracts were resolved by regenerating with `update_cycle11_hidden_slides_contracts.py`. The catalog there has 146 tools and parity PASS.
- **Deploys:** stage receipt `2026-12-05T23-42-45-452Z-5bc7464a`, 632 files, 0 private hits. The private inputs were deleted afterwards.
  - Slides preview → `dpl_7kKSFMjiZmSb2Te1v62dg5gNVRdB` (pilot-3ecc0hytg). Rollback: `vc alias set everyone-presentation-pilot-hvfodtf9a-muhammed-abdelrahman.vercel.app everyone-presentation-slides.vercel.app --scope muhammed-abdelrahman`.
  - Staging → `dpl_FpXdcGjjw2kJj2cKVaRDtyNQMuzL` (pilot-cbkwfr3gt), APP_BASE_URL = staging origin. Rollback: `vc alias set everyone-presentation-pilot-o58omt1rq-muhammed-abdelrahman.vercel.app everyone-presentation-staging.vercel.app --scope muhammed-abdelrahman`.
- **Signed-out smoke test** on both: /sign-in, /projects and /api/session return 200, and `POST …/slides/hidden` returns 401.
- **Still pending:** a signed-in check. Hide a slide, generate, and confirm the PDF leaves it out.
