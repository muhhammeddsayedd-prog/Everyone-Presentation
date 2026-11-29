# Handoff 2026-11-29 — cycle 10 automatic duplicate merging (phase 1)

Branch `cycle10/auto-merge` (worktree `D:/Everyone/Presentation/EPS-c10-merge`), based on `cycle9/latest-design` aa8fcb95. Not pushed, not deployed, m30 NOT applied to the live database.

## Owner request and decisions (2026-11-29)
Duplicates must not be shown side by side with a "Duplicate" label; they must be merged into one profile with one copy of each fact, video and photo, and an upload of an existing person must land on the original. Decisions are in `tracking/DECISIONS.md` (2026-11-29).

## What changed
- `supabase/migrations/20261130120000_m30_auto_merge_duplicates.sql`
  - `candidate_media.duplicate_of_media_id` (hidden repeat copy); observation FK now `on update cascade`.
  - Role `eps_merge_owner` (nologin, no bypassrls) with column grants and per-role policies.
  - `eps.cast_merge_facts`, `eps.candidate_take_facts`, `eps.candidate_dedupe_media`, `eps.merge_map_frame`, `eps.candidate_absorb`, backfill `eps.merge_hide_existing_repeats()`, read-only `eps.merge_backfill_preview()`. None granted to PUBLIC/anon/authenticated/service_role.
  - Exact-once seams: `eps.apply_candidate_scan` (match by same sha256, else stated casting ID; facts merge; one copy; outcome `tape_added`), `eps.cast_link_duplicate` (calls absorb), `public.eps_get_candidate_media`, `eps.cast_default_media`, `eps.cast_library_dto_cycle7` (hide repeats).
- Web: `CandidateUploadStatus.tsx` + new `upload-outcome.ts` ("Already in Library: merged into X" + Open profile); `CastLibraryView.tsx` (badge removed); `CandidateDetailView.tsx` ("Same person?" / "Merge into this profile" / "Different person").
- Tests: `tests/db/cycle10-merge/m30-auto-merge.sql` (24 checks), `tests/server/m30-upload-outcome.test.ts`, e2e `cycle7-a1-intake-ui.spec.ts` (merged upload), `cast-library-ui.spec.ts` (no badge).
- Replica: `development/cycle10/auto-merge/replica.py live|apply|tests` (container `eps-c10-merge-replica`; needs `.local/editorial-release/staging` schema cache, copied from EPS-c10-profile).

## Evidence (local, synthetic data only)
- Replica (live state m25b + m30): m30 applies; `m30-auto-merge` 24/24 passed.
- Cycle 7 SQL suite on the m30 replica: all pass except `a5-template-1-4-1` registration (already failing on the base branch since m25).
- typecheck clean; lint clean on changed files; unit 558/558; central 220/220; related e2e 30/30 + new merged-upload e2e. Full e2e 219/219 passed (port 3317).
- Not proven: real uploads through the hosted worker/n8n; live data counts.

## Live read-only findings (2026-11-29, Supabase CLI, aggregates only)
- Live history ends at `20261128120000 m29_portrait_framing` (cycle10/consistent-portraits); m29 copied byte-identical (sha256 1a6034d6…) into this branch; replica now m25b+m29+m30.
- 25 people carry repeat copies of one file (26 copies to hide). 124 files sit on more than one profile (94 on two, up to 14): group/family tapes, 114 from the archive import. Only 9 files have every holder with the same name (8 pairs + one 9-profile cluster).
- Rule tightened: a file identifies a person only when exactly one active profile has it. Cleanup merges only `eps.merge_backfill_pairs()` (same file on exactly two profiles, same name): 8 pairs, none Reviewed, none in a project. Same casting ID pairs: 0. Name-only pairs: 148.

## Release order (needs owner approval)
1. Read-only on live: `select eps.merge_backfill_preview();` is only available after m30; before m30, run its body as a plain query to report counts (people with repeat videos, copies to hide, pairs by same video / casting ID / name only).
2. Deploy web first (it tolerates old and new DB), then apply m30 with the usual `apply-migration.mjs` step.
3. Backfill with owner OK: `select eps.merge_hide_existing_repeats();` (hides repeat copies on one person — fixes the screenshot case). Cross-profile pairs by same video / casting ID: merge via `eps_resolve_candidate_duplicate` as the owner's principal (not built as a script yet).

## Integration notes
- `cycle10/candidate-profile` (m26–m29) adds profile tables: absorb must also move/merge those (and `eps.candidate_attributes` edits) when both land. `m29` is used twice on other branches; this branch uses m30.
- Phase 2: face check for name-only matches (new job kind + worker OpenAI vision stage + n8n), then backfill name pairs through it.

## Next exact action
Owner review of the UI wording; then commit on `cycle10/auto-merge`, run the live read-only counts, and release per the order above.

## 2026-11-29 release (owner approved: apply m30, cleanup, commit, merge, push, staging)
- **Live DB**: dry run of m30 inside begin/rollback via `supabase db query --linked` (readback passed; nothing left behind), then owner tool step `c10_m30` (sha256 53981489…, backup `apply-migration.mjs.bak-2026-11-29-m30`) → history 67.
- **Cleanup dry run found a real bug**: all 8 safe pairs failed on `candidate_media_source_position_unique` (archive profiles both number videos from 1; the old Link had the same bug). Fixed in **m30b** (1825b8af; moved videos continue after the kept person's own), replica-tested, dry-run on live together with the cleanup (8/8 merged, 0 skipped), then step `c10_m30b` (sha256 be4f68fa…) → **history 68**.
- **Cleanup committed on live** (`development/cycle10/auto-merge/cleanup.sql.tmpl`, actor = owner principal): 26 repeat copies hidden on 25 people; 8 pairs merged. Readback: repeats 0, safe pairs 0, hidden copies 34 (26 + 8 identical videos collapsed by the merges), merged profiles 4 → 12. Name-only pairs (148) and the 9-profile same-name cluster are left for a person / phase 2.
- **Git**: merged `origin/cycle10/consistent-portraits` (staging's source, m29 live) into this branch (8e53b381; DECISIONS.md conflict kept both sections); pushed `origin/cycle10/auto-merge`. Gates on the merge: typecheck, lint, unit 565, central 222, contracts 13, e2e 223/223.
- **Staging web**: receipt `tracking/evidence/m07/controlled-pilot/2026-11-29T09-31-58-312Z-4c779c3e-web-source.json` (472 files, 0 private hits; private scan inputs copied in and deleted after); preview `dpl_2Y1TEbcvvkPShu24Zb8GXS2y5RKc` aliased to https://everyone-presentation-staging.vercel.app (`/api/session` mode supabase; /projects and /library/cast 200 via `vercel curl`, the site is behind Vercel SSO). Rollback: `vercel alias set everyone-presentation-pilot-qiszzso1i-muhammed-abdelrahman.vercel.app everyone-presentation-staging.vercel.app`.
- **Correction (same day):** that first staging deploy replaced another session's `dpl_3WnuGgKD…` (integration branch `cycle10/staging-panel-width` = portraits + filters UI + panel width) and so dropped filters and the panel fix for ~15 min. Staging was pointed back at `dpl_3WnuGgKD…`, `origin/cycle10/staging-panel-width` (3597c823) was merged into this branch (6f5f9b01, clean; badge removal intact), gates re-run (typecheck, lint, unit 565, central 222, e2e 226/226), and the combined line was staged: receipt `2026-11-29T09-49-38-790Z-c73f12a6` (473 files, 0 private hits) → preview `dpl_6Aefqp1DQX8ubm5BNRFe8Pw14Hgd` aliased to staging (session mode supabase; /projects, /library/cast 200). **Staging now = portraits + filters + panel width + auto-merge.** Rollback: alias to `everyone-presentation-pilot-qiszzso1i-…` (dpl_3WnuGgKD, without auto-merge). Any later staging deploy must contain `cycle10/auto-merge` too.
- **Not done / blocked elsewhere**: the production worker is down since 2026-11-28 (expired `eps_specs_runtime` login, see the consistent-portraits handoff), so no new upload is processed — automatic merge on upload is untested end to end until it returns. Production web unchanged.
- **Next**: owner check on staging (Library has no badge; a merged profile shows each video once; "Same person?" on name matches); then phase 2 (face check) and production web promotion with its own approval.
