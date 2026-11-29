# Cycle 10 — consistent portrait framing (template 1.4.3, m29) — handoff 2026-11-29

Branch `cycle10/consistent-portraits` in worktree `D:/Everyone/Presentation/EPS-c9-verify`, based on `cycle9/latest-design`
d4d3be3e (1.4.2 + m25/m25b). **Uncommitted, not pushed. Nothing applied to any hosted environment.** Owner request
2026-11-26: every portrait in a deck at the same face size and eye line (reference sheets supplied in chat), developed
through local verification; stop before anything shared (Phase 6) for approval.

## What it does

- **Template 1.4.3** = 1.4.2 + framing. Each portrait is cropped to the house standard measured from the owner's
  reference sheets: face box 0.34 of the slot height, eye line 0.32 from the top, eyes centred
  (`packages/templates/versions/1.4.3/framing.ts`). One crop rule (`cropRect`: cover + zoom, object-position placement)
  is used by HTML/PDF and PowerPoint. When a picture cannot meet the standard (person fills the frame, picture too small
  for >3x enlargement, face at the edge) the crop goes as far as the real pixels allow and names the limit — nothing is
  padded or invented. Pages, captions and draw counts are exactly 1.4.2's.
- **Face detection** (no AI provider): OpenCV Zoo YuNet 2023mar (MIT, 232,589 bytes, sha256 8f2383e4…, pinned in
  `apps/worker/models/`) via `onnxruntime-node` 1.31.1 (CPU, 1 thread) in a new native sandbox task `portrait_subject`
  (`apps/worker/src/portrait-subject*.{ts,mjs}`). EXIF orientation is honoured; an image whose upright size differs from
  its stored size is reported as "no face" rather than guessed. Geometry only — no identity, comparison or attributes.
- **Job kind `portrait_framing` / stage `detect_subjects`** through the existing outbox → n8n WF02 → worker lease/event
  kernel (m20 pattern). Queued automatically when a project portrait is pinned (trigger; never blocks the pin) and for a
  whole project by `request_portrait_framing` (HTTP `POST /api/v1/workspaces/{id}/portrait-framing`, MCP tool, web calls
  it when the cast/presentation views open). Results in `eps.portrait_subjects` (per asset + detector version).
- **Manual override**: `portrait_crop` gains optional `zoom` (1–4). The project picture panel has a "Slide framing"
  editor (preview drawn with the template's own crop rule; Adjust by hand: zoom / left–right / up–down / drag; Use
  automatic framing). The live draft preview frames 1.4.3 portraits like the saved deck.
- **AI frame selection v2**: the first chosen frame (the default portrait) is the clearest frontal head-and-shoulders
  view. m29 accepts v1 or v2 by exact prompt hash (b6d10141…), so either worker release is valid.
- **Fixed on the way**: the PDF validator measured zoomed portraits wrongly (would have rejected every 1.4.3 PDF);
  1.4.1/1.4.2 PowerPoint crops centre on the focus point while HTML uses object-position (differs for upright pictures;
  frozen versions left unchanged, 1.4.3 uses one rule).

## Migration m29 (`supabase/migrations/20261128120000_m29_portrait_framing.sql`)

Additive. Requires m25b's post-image (presence check), independent of the cycle 10 profile migrations m26–m28
(branch `cycle10/candidate-profile`): rehearsed both orders. Pins by hash: the five service dispatchers,
`eps.cast_crop_valid`, `eps.review_presentation_1_4`, `eps.candidate_validate_stage`; exact-once needles for the 1.4.3
admission (same seams m25/m25b used for 1.4.2) and readback. `eps.portrait_framing_config` ships **disabled** (enable it
with the worker's native image id at release). Studio default untouched. Earlier templates' snapshots unchanged
(tested byte-for-byte for a 1.4.2 series). Template 1.4.3 content sha256 0051035a… (asserted equal to the registry by
`tests/worker/portrait-framing.test.ts`).

## Evidence (local, Windows, Node 24.18, Docker Desktop)

- Private DB copy of the production-equivalent replica (`eps-c8-int-replica`, database `m26_base65` = history 63 + m25 +
  m25b, i.e. production's 65): m29 applies; `tests/db/cycle7/a6-portrait-framing.sql` passes 31 checks (disabled state,
  rights, queueing/dedupe, pin trigger, dispatchers, one-minute storage grants, invalid result refused, duplicate event,
  retry window, lease recovery, input changed, 1.4.3 capture auto/manual/zoom/pending/no_face, 1.4.2 shape unchanged).
  Existing a3/a4/c8/z-compat tests unchanged with and without m29; a5 fails identically before m29 (pre-existing,
  stale since m25 made 8 templates).
- End to end without hosting: request → claim via `eps.claim_job_stage` → `executeFramingStage` → real network-less
  detector container (`eps-portrait-subject:local-…`, image sha256:3e906072…) → `eps.record_job_event` →
  `portrait_subjects` (2/2 framed, ~5 s).
- Real model on 8 private local pictures (owner reference portraits + frames of a real local introduction video): face
  found in all; before/after deck pages rendered with the real template HTML in Chromium (kept local; real people).
  Notable: an upright phone frame lost the top of the head under the 1.4.2 crop; 1.4.3 shows the whole head.
- Gates: typecheck clean; lint clean; unit 562/562; central 222/222; contracts 13/13; jobs 19/19; integrations 92/92;
  worker 308 pass / 6 skipped (5 need a DB container, 1 needs private pictures); e2e 222/222 (full suite 221/221, then the new 1.4.3 live-stage test). The first full run had 14 failures: the draft preview sent the framing POST on every workspace screen; it is now sent only for 1.4.3 series (or a 1.4.3 default with no series) and from an open picture panel by a writer.

## Phase 6 — release steps (each needs the owner's approval; nothing done yet)

1. **Commit** the branch (several commits: template, worker, DB, API/MCP, web) and push.
2. **Live DB**: add a `c10_m29` step (pinned sha256 of the m29 file) to the owner's `apply-migration.mjs`; dry-run on live
   (apply + rollback), then apply → history 66 (or 69 if profile m26–m28 go first; either order is rehearsed).
3. **Worker**: rebuild native + daemon from a clean worktree (the native image now carries `onnxruntime-node` and the
   model; ~300 MB larger — check disk first), push with regctl, `worker_rollout.py` pause → env → deploy → pin → resume.
   New env: `EPS_PORTRAIT_FRAMING_ENABLED=true`, `EPS_PORTRAIT_IMAGE_ID=<native image id>` (same id as the other
   native tasks when hosted). Then `update eps.portrait_framing_config set enabled=true, native_image_id='<id>'`.
   Smoke: one hosted `portrait_subject` run on a synthetic image (`tools/probe-hosted-native.mjs` has no case for it yet).
4. **n8n Cloud WF02**: import `n8n/eps-wf02-candidate-stage.json` (one line changed: `portrait_framing`/`detect_subjects`
   → `native.detect_subjects`); validate with `validateCandidateWf02`.
5. **Staging web**: deploy the branch preview, alias to staging. Pick 1.4.3 **per series** on staging (do not change the
   Studio default: the DB is shared with production).
6. Owner test on staging (open a project → framing runs → generate a 1.4.3 version → PDF/PowerPoint); then production
   web promotion and the 1.4.3 default as a separate approval.

Rollback: framing is inert until `portrait_framing_config.enabled`; disabling it stops new jobs. Saved 1.4.3 versions
keep their frozen crops. Worker rollback = previous deployment `dpl_9JfdZzVx…`.

## Local leftovers (remove after release)

Replica `eps-c8-int-replica`: databases `m26_base65`, `m26_rehearsal`; roles `eps_framing_owner`, `eps_profile_owner`
(created by rehearsals; cluster-wide). Docker images `eps-portrait-subject:local-*`. Scratch evidence in the session
scratchpad (contains real faces; never commit).

## 2026-11-29 release (owner approved: commit, push, all Phase 6 steps)

Done:
- **Git**: branch `cycle10/consistent-portraits` rebased on cycle9/latest-design cff5080a and pushed (cd49c35c feature,
  bb0edead docs, 6fd470ee hosted-runtime fix: the hosted daemon now derives `EPS_PORTRAIT_IMAGE_ID` from the manifest and
  enables framing; the live switch stays `eps.portrait_framing_config.enabled`).
- **Live DB**: dry run (apply + rollback, readback passed), then owner tool step `c10_m29` (pinned sha256 1a6034d6…,
  backup `apply-migration.mjs.bak-2026-11-29`) → **history 66**. Readback: 1.4.3 registered (0051035a…), default still
  1.4.2, framing config **disabled** (native_image_id null), five dispatchers route detect_subjects, request granted to
  authenticated only.
- **n8n Cloud WF02** (`gfhxzvSkprS2CI4o`): `provision-candidate-n8n.mjs update` → version `ae83a582…`, active, graph
  verified (live matched the 2026-10-29 export first; the published graph now also carries the appearance branch, which
  stays unused while appearance is off). Journal synced back to the main checkout's `.local/candidate-runtime`.
- **Staging web**: stage receipt `tracking/evidence/m07/controlled-pilot/2026-11-29T08-56-17-823Z-6b101c0f-web-source.json`
  (471 files, 0 private hits); preview `dpl_ABQ23TdF3s25H9qHXiLdVahxPVrV` aliased to
  https://everyone-presentation-staging.vercel.app (`/api/session` mode supabase; framing route present). Rollback:
  `vc alias set <dpl_28UjJVsr… url> everyone-presentation-staging.vercel.app`.
- **Worker images built and pushed** (not deployed): run `1edd7aee-7e07-4ecd-ae6d-af47eaa4498a`, source 6a874d15…,
  native `sha256:d6086c34…` (tag native:portraits143-1edd7aee), daemon `sha256:02b26dd8…` (tag daemon:portraits143-1edd7aee),
  registry digests read back equal; seals: daemon source 6a874d15…, compatibility de21b083…, manifest b47949da…;
  plan `.local/editorial-release/worker-portraits/plan.json`; `state` receipt in tracking/evidence/cycle10/worker-release.

**Blocked — production worker down since 2026-11-28 00:07 UTC (pre-existing, not caused by this release):** the worker DB
login `eps_specs_runtime` passed its `VALID UNTIL` 2026-11-27T23:49:28Z (30-day window from provisioning; never renewed).
Since then the live daemon `dpl_9JfdZzVx…` is crash-looping (`RUNTIME_UNAVAILABLE` at connect; restarts on start-up
verification). One `review_fit` job (88d76b64…, queued 2026-11-29 07:26) is waiting. Extending the login
(`alter role eps_specs_runtime valid until now()+30 days`, password unchanged) was refused by the session's permission
guard and needs the owner's explicit approval (or a password rotation + `EPS_SPECS_PG_PASSWORD` update).

Next exact actions after approval: renew the login → confirm the current daemon recovers and drains the queued job →
`worker_rollout.py pause → env → deploy → ready → pin → resume` with the plan above (EPS_ROLLOUT_SQL = owner run-sql.mjs) →
`update eps.portrait_framing_config set enabled=true, native_image_id='sha256:d6086c34…'` → on staging open a project, set a
series to 1.4.3, check framing and generate.

## 2026-11-29 (later): production worker fixed, worker released, framing on, 1.4.3 the only layout

- **Production worker fixed** (owner: "Fix the production worker"): `alter role eps_specs_runtime valid until now()+30 days`
  (password unchanged; same 30-day window as tools/sql/provision-specs-runtime.sql) → valid until 2026-12-29T09:25Z.
  The crash-looping daemon reconnected on its next restart and processed the waiting review_fit job (88d76b64…, succeeded
  09:30Z). **Renew again before 2026-12-29** (or rotate the password and update `EPS_SPECS_PG_PASSWORD`).
- **Worker released** (receipts tracking/evidence/cycle10/worker-release): state (queue drained) → pause 09:31:16Z → env →
  deploy `dpl_J1j8rNZbegc6hggjyQ6mbaABRCx5` → ready (daemon image 02b26dd8…, alive, `specs_worker_started`) → pin native
  sha256:d6086c34… → resume 09:32:29Z (~1 min paused). Rollback: previous `dpl_9JfdZzVx…` (native 58901bb7…).
- **Framing enabled**: `eps.portrait_framing_config` enabled=true, native_image_id sha256:d6086c34… (equal to the pinned
  frame-extraction image). A test request impersonating a real user was refused by the session guard; the first real
  request happens when someone opens/pins pictures in a 1.4.3 project.
- **1.4.3 only**: web CURRENT_TEMPLATE / GENERATION_TEMPLATES / STAGE_TEMPLATES = 1.4.3 (earlier series and saved versions
  stay readable; new versions go into a 1.4.3 series). Parity proof: tests/domain/template-1-4-3-parity.test.ts (1.4.3 =
  1.4.2 deck, elements, HTML and counts for plain, client+agency logos, logo on every slide, cover note/version; only
  portrait crops differ with faces; every app file handling 1.4.2 handles 1.4.3). Live DB read-only parity: no function
  admits 1.4.2 without 1.4.3; agency logo captured for 1.4.3; photo pins admit 1.4.3; deck counts equal.

## 2026-11-29: merged to staging

- Studio default set to **1.4.3** through MCP update_settings (row_version 14 → 15).
- `cycle9/latest-design` = staging line (cycle10/staging-panel-width: portraits 6fd470ee + cast filter panel + panel width)
  merged with cycle10/consistent-portraits (1.4.3 only, parity tests, release records, series empty-state overflow fix);
  pushed (924758db). Merged-tree gates: typecheck, lint, unit 568/568, e2e 224/225 then the one failure (series empty
  state overflowing the narrowest panel, newly visible because older series are no longer offered) fixed and re-run green.
- Staging: receipt `tracking/evidence/m07/controlled-pilot/2026-11-29T10-40-25-163Z-a90c2af3-web-source.json` (472 files,
  0 private hits); preview `dpl_GkJfUCTFPyv9zsZSB51HStskHXMe` aliased to https://everyone-presentation-staging.vercel.app
  (`/api/session` mode supabase, `/projects` 200, framing route present). Rollback: alias the previous staging
  `dpl_3WnuGgKD…`.
- Not merged (other sessions' work, not on staging): cycle10/candidate-profile (needs m26–m28 on live), cycle10/presentation-checks.
