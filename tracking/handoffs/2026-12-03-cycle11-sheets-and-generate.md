# 2026-12-03 Cycle 11: Brief & Project sheets, template 1.4.4 live, layout-check fix

Branch `cycle11/slide-editor` (worktree `D:/Everyone/Presentation/EPS-c11-slides`), pushed at acaad363 plus this docs
commit. The owner approved a full live release so Generate could be tested on the slides preview
(plan `C:\Users\iway\.claude\plans\i-have-3-side-idempotent-token-of-eaab9856-3f1f-4387-b414-40bb6b68f20b.md`).
m37b was approved separately in session.

## What changed

**Brief & sources sheet (182ec1c4)**
- Source brief, General requirements, Roles and Scenes are collapsible chapters (`components/slide-editor/SheetAccordion.tsx`, `SpecsView inSheet`).
- Opening one chapter closes the others.
- Collapsed chapters stay mounted, so unsaved edits survive.
- The old step bar ("Continue to Candidates") no longer covers the role list. Its hide rule now out-ranks `workspace.css`/`latest-b.css`.
- The brief upload is a full drop card (`FileSourceIntake`). The input still has the label "Document source".

**Project & logos sheet (182ec1c4)**
- Medium sheet with one centred 700 px column.
- Two numbered cards: the project record, and Cover logos with Agency and Client side by side.
- Styles are scoped to `.se-sheet .project-sheet`; the cover popover cards are unchanged.

**Generate sheet**
- A preview build no longer blames permissions. The default (non-preview) path is unchanged.

**m37 `20261203190000_m37_template_1_4_4.sql` (699cdb01, d7087bf7)**
- Registers 1.4.4 (content fa226dee…, the 1.4.3 fonts).
- Adds `eps.editorial_deck_counts_1_4_4` and `eps.editorial144_role`, an independent mirror of the 1.4.4 composer.
- Admits 1.4.4 wherever 1.4.3 is admitted, including framing and the photo pin policy.
- Ordered after the live m40.
- Proof: `tests/worker/editorial-1-4-4-sql-mirror.test.ts` agrees on 409 decks (grid boundaries 1/6/7/12/13/18/19/36/37 included). The replica applies it and refuses a second run.
- OpenAPI: 1.4.4 added to the PowerPoint enum; runtime contracts regenerated.

**m37b `20261203191000_m37b_review_stage_profile_facts.sql` (9f1d83ac)**
- One grant: EXECUTE on `eps.profile_slide_facts(uuid,jsonb)` to `eps_review_stage_owner`.
- Since m28 (2026-11-29 ~17:00), every worker layout check (review_fit) and review recovery failed with 42501. Jobs showed `DISPATCH_UNAVAILABLE`; the worker logged `RUNTIME_UNAVAILABLE`, gateway_phase operation.
- This blocked Generate, which runs the layout check first.

## Live release (2026-12-03, owner approved)

**Database**
- m37 applied with owner tool step `c11_m37` → history 81.
- m37b applied with `c11_m37b` → history 82.
- Tool backup: `apply-migration.mjs.bak-2026-12-03-m37`.
- Readback:
  - 1.4.4 registered; no function admits 1.4.3 without 1.4.4.
  - The pin policy admits 1.4.4.
  - The worker review role can execute `profile_slide_facts`.

**Stuck layout jobs**
- The three review_fit jobs from 11-29 were retried after m37b.
- bc9d9a3c succeeded. 12f9d2fb and f56b1b5a went to waiting_for_input INPUT_CHANGED: their workspaces changed since, which is correct.

**Worker**
- Built from a clean stage of d7087bf7: run b0cb4f64-2098-447c-bbcd-185fb3f5c010, source 149c3272….
- Images:
  - native `sha256:a79fc0fb…` (tag native:grid144-b0cb4f64)
  - daemon `sha256:db7a2edb…` (tag daemon:grid144-b0cb4f64)
  - Registry digests read back equal.
- Plan: `.local/editorial-release/worker-grid/plan.json`.
- Rollout receipts in `tracking/evidence/cycle11/worker-release`:
  - pause 11:33:24Z
  - env
  - deploy `dpl_nSBQnzvPQbNEdzAJKqqyS7ehwcjS`
  - ready (one instance alive on daemon db7a2edb, `specs_worker_started`)
  - pin native a79fc0fb
  - resume 11:39:04Z (about 6 minutes paused)
- All counters were 0 afterwards.
- `eps.portrait_framing_config.native_image_id` was moved from d6086c34 to a79fc0fb (still enabled).
- Rollback: previous deployment `dpl_J1j8rNZb…` (native d6086c34) plus `frame_extraction_config` and `portrait_framing_config` native ids back to d6086c34.

**Settings**
- Studio default `template_version` changed from 1.4.3 to 1.4.4 through MCP `update_settings` (row 16).
- New series on every app (staging and production share this DB) now use 1.4.4.

**Slides preview**
- dpl_6amr3H5hbd7r4GAjK9MZrbUZZBEn (pilot-exn5x6eq4), aliased to https://everyone-presentation-slides.vercel.app.
- Built from acaad363 (includes the c12 Home merge) with `APP_BASE_URL` = preview origin and **without** `NEXT_PUBLIC_EPS_PREVIEW_GENERATION`.
- Stage receipt 2026-12-03T11-40-06-342Z-3b41e548: 552 files, 0 private hits. Private inputs were copied in and deleted.
- Smoke: `/` 307, `/api/session` 200, `/api/v1/settings` 401 unauthenticated.
- Rollback: `vc alias set everyone-presentation-pilot-jf2bcnai9-muhammed-abdelrahman.vercel.app everyone-presentation-slides.vercel.app --scope muhammed-abdelrahman` (the c12 preview dpl_H7sCqDmn).

## Tests

- e2e `slide-editor-*`: 56/56, before and after the c12 merge. New checks:
  - one chapter open at a time
  - no step bar in the sheet
  - a dropped brief
  - centred Project column at 1920 and 1280
- unit: 635/636. The failure is `tests/server/auth-sign-in.test.ts`, pre-existing from 13bb9260: Node imports `DotGrid.css`. Not touched.
- worker: 317 pass / 7 skipped. The SQL mirror passes with `EPS_EDITORIAL_SQL_CONTAINER=eps-c11-filters-replica`.
- contracts: 13/13.
- The old step-route e2e specs still fail by design; they target the removed panels.

## Not verified yet

- A signed-in Generate on the preview: Start the series → layout check → Generate → PDF/PowerPoint for the three lanes → guest link.
- No 1.4.4 version has been rendered on the hosted worker yet.

## Next exact actions

1. The owner tests Generate on the preview.
2. If a render fails, read the worker logs: `vc logs -p everyone-presentation-worker-pilot --since 30m --json`.
3. Renew `eps_specs_runtime` before 2026-12-29.
