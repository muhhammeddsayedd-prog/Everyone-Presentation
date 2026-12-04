# 2026-12-04 — Cycle 11: slide selection, slide action bars and Copies (cycle11/slide-editor)

Owner request (sketch `slides action bar.pdf`): choose slides in the slide strip and in All pages (click, Ctrl/Cmd click,
Shift range), right click for an icon action bar, a multi-selection bar with "group into a copy", a Copy title slide
(title + subtitle, editable on the slide) inserted before the group, hover to open a copy in the strip and click to keep
it open, ungroup, automatic renumbering. Plan: `C:\Users\iway\.claude\plans\i-want-to-develop-foamy-valley-of-556f9a58-0cdc-4e34-8cac-e9138f54da2d.md`.

## Owner decisions
- UI name **Copy**; default titles "Copy 1", "Copy 2"… renumber until renamed (title null = automatic).
- Copies are workspace-wide, shared by Shortlist, Selection and Final.
- App + PDF: migration m41 + template 1.4.5 (1.4.4 is hash-locked). Preview first; live migration, worker and default template only with owner approval.

## Status: released (owner approved 2026-12-04); implemented_unverified until a signed-in check
Worktree `D:/Everyone/Presentation/EPS-c11-slides`, branch `cycle11/slide-editor`: feature 738f83b2, switch cd213866, pushed.

### Database (not applied anywhere but local replicas)
- `supabase/migrations/20261204120000_m41_presentation_copies.sql`: `eps.presentation_copies`, `eps.presentation_copy_slots`
  (unique slot_id = one copy per slot), RPCs `eps_list_copies`, `eps_create_copy`, `eps_update_copy`, `eps_set_copy_slots`,
  `eps_ungroup_copy` (workspace row_version, idempotency, audit `copies.*`, `eps.specs_changed`). `eps.review_presentation_1_4`
  adds `presentation.copies` for template 1.4.5 only (1.4.4 snapshots/fingerprints unchanged). Pinned body hash 470f087d….
- `supabase/migrations/20261204121000_m41b_template_1_4_5.sql`: registers 1.4.5 (sha `c503ecc9…69b7d0`), page-count mirror
  `eps.editorial_deck_counts_1_4_5`, admits 1.4.5 where m37 admits 1.4.4. Skips patch points m41 already covered.
- Replica proof: `tests/db/cycle11/m41-presentation-copies.sql` 43/43 (container `eps-c11-copies-replica`); m41b applied cleanly on
  top of m41 (rolled back); 1.4.5 SQL mirror 504 decks pass (container `eps-c11-tpl145-replica`). Remove the containers when done.

### API / MCP parity
HTTP `GET|POST /api/v1/workspaces/{id}/copies`, `PATCH /api/v1/copies/{id}`, `PUT /api/v1/copies/{id}/slots`,
`POST /api/v1/copies/{id}/ungroup`; MCP `list_copies`, `create_copy`, `update_copy`, `set_copy_slots`, `ungroup_copy`.
Domain `packages/domain/src/copies*.ts`, central `packages/central/src/copies.ts`, web `apps/web/lib/copies*.ts`,
contracts via `tools/update_cycle11_copies_contracts.py`. `check_m07_parity.py` now runs and passes (stale WorkspaceReviewView
reference fixed; PowerPoint `template_version` enum drift fixed and 1.4.5 added).

### Template 1.4.5
`packages/templates/versions/1.4.5/` = 1.4.4 + `copy_divider` page (title + optional subtitle, fits `copy.title`/`copy.subtitle`).
A copy prints its title page at its first slide and pulls its slides together there; without copies the deck equals 1.4.4.
Registered in the registry tool, `registered.ts`, worker `editorial-template.ts`, presentation context parser, web renderers and
PowerPoint. Local Chromium PDF proof in the session scratchpad (`template-1.4.5-proof/`), not the hosted worker.

### UI (slide editor)
- `slide-selection.ts` (selection model), `slide-plans.ts` (strip blocks, move/delete plans), `copy-ops.ts` (commands with Undo),
  `SlideActionBar.tsx` (icon bar: floating at the pointer or docked), `useSlideOrganizer.tsx`, `CopyLayer.tsx` (name card on the
  copy title slide), `SlideEditor.tsx` strip + All pages rewritten for selection, copy groups and bars. Styles at the end of
  `apps/web/app/styles/slide-editor.css`; icons group/ungroup/pin/arrow-up/arrow-down/select.
- The editor draws the draft in **1.4.5** (`EDITOR_TEMPLATE`), so copies show now. Generation and new series stay on
  `CURRENT_TEMPLATE` 1.4.4 until release; the copy card says saved PDFs print copies after the 1.4.5 release.
- Move = within the role's slots, else the whole role (existing order endpoint). Delete = slot retirement or role archive through
  the existing retirement review (no undo; the review dialog confirms). Slides of several roles are deleted one role at a time.
- Fixed while here: the gallery cards' accessible name now matches their text (Axe label-content-name-mismatch); the slide bar no
  longer shrinks under a tall gallery.

## Evidence (2026-12-04, local Windows, fixture/mocked e2e)
- `npx tsc --noEmit` clean; eslint clean on changed files.
- `npm run test:unit` 653/654 (pre-existing `auth-sign-in` DotGrid.css failure); `test:contracts` 13/13; `test:central` 228/228;
  `test:worker` 325 pass / 1 skip (with `EPS_EDITORIAL_SQL_CONTAINER`); template 1.4.5 tests 11/11; selection tests 5/5.
- e2e `slide-editor-copies` 5/5 (new); `slide-editor-*` 60/63 in the full run, then cast + modes + copies 32/32 after fixes.
  Remaining known failure: `slide-editor-people:89` (pre-existing).
- Screenshots of the states in the session scratchpad `copies-shots/`.

## Live release (2026-12-04, owner approved: full release)
- **Database:** owner tool steps `c11_m41` (sha 3e484133…) and `c11_m41b` (sha 58b50e62…) added to
  `Mostafa Database/migration/04-import/apply-migration.mjs` (backup `.bak-2026-12-04-m41`) and applied → **history 84**
  (latest 20261204121000). Readback: 1.4.4 fa226dee + 1.4.5 c503ecc9 registered; copies table RLS forced; 5 public RPCs;
  `authenticated` can execute `eps_list_copies` but cannot read the table; no function admits 1.4.4 without 1.4.5.
- **Worker:** run `cd5962fa-48ce-45ce-beb5-f1ae7549f6b8`, source 6a076e2e…; native `sha256:f4301b25…` (tag native:copies145-cd5962fa),
  daemon `sha256:86ca4c3d…` (tag daemon:copies145-cd5962fa), registry digests read back equal (regctl 0.11.7, VCR login via
  `vc vcr login docker` with DOCKER_CONFIG = main checkout `.local/m07-pilot/docker-config`). Plan
  `.local/editorial-release/worker-copies/plan.json`. Rollout receipts `tracking/evidence/cycle11/worker-release-copies`:
  state → pause 16:07:39Z → env → deploy `dpl_9WMANHpLd1VTphYGMRdZT21FbAuD` → ready (1 instance alive on daemon 86ca4c3d) →
  pin native f4301b25 → resume 16:08:54Z (~75 s paused). `eps.portrait_framing_config.native_image_id` moved a79fc0fb → f4301b25
  (still enabled). Logs: `specs_worker_started`, `recovery_completed`.
  Rollback: previous deployment `dpl_nSBQnzvP…` (native a79fc0fb) with `frame_extraction_config` and `portrait_framing_config`
  native ids back to `sha256:a79fc0fb…`.
- **Settings:** Studio default `template_version` 1.4.4 → **1.4.5** via MCP `update_settings` (row 16 → 17; shared by staging and production).
  Code: `CURRENT_TEMPLATE` and `GENERATION_TEMPLATES` = 1.4.5 (cd213866). New versions are made in 1.4.5 series; existing 1.4.4
  series and saved versions stay readable.
- **Slides preview:** `dpl_FuPWjy2VbMz5Bh3kRwnq6hKgrHmC` (pilot-1k36f2b0x) → https://everyone-presentation-slides.vercel.app, built
  from cd213866 with `APP_BASE_URL` = preview origin, Generate on. Stage receipt `2026-12-04T16-15-04-784Z-4777fb28` (574 files, 0 private hits).
  Smoke: `/` 307, `/api/session` 200, `/api/v1/settings` 401, copies route 401 (served). An intermediate preview
  dpl_2VrfnZeD (738f83b2) preceded it. Rollback: `vc alias set everyone-presentation-pilot-8b0p371tg-muhammed-abdelrahman.vercel.app everyone-presentation-slides.vercel.app --scope muhammed-abdelrahman`.
- e2e `slide-editor-*` 63/63 after the switch; unit 653/654 (auth-sign-in pre-existing).

## Not done / next exact action
1. Owner signs in on the slides preview: group slides into a copy, rename it, then Generate a lane (a 1.4.5 series is started)
   and check the PDF/PowerPoint show the Copy title page.
2. If a render fails: `vc logs -p everyone-presentation-worker-pilot --since 30m --json`.
3. Renew the worker DB login `eps_specs_runtime` before 2026-12-29.
4. Local leftovers: docker containers `eps-c11-copies-replica`, `eps-c11-tpl145-replica` (remove when no longer needed).
