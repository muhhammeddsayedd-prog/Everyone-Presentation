# Package D — Casting model (items 6, 7, 8, 9, 11) — 2026-12-07

Branch `wp/d-casting-model` from 9e689d82 (cycle14/breadfast-fixes). Worktree `D:/Everyone/Presentation/EPS-wp/d-casting-model`.
Merge first in wave 1 (packages E, G, I, K, M, N read these rules). Not pushed, nothing applied live.

## Owner decisions
- Lanes read **Selection → Shortlist → Final**. Selection = everyone cast, Shortlist = picked, Final = pushed on.
- **Several Mains: no limit either way** (not per slide, not per role). Main is a label on a person in Final.
- The star moves a person one lane up; Main/Backup only in Final; a person is on a slide once, on many slides.

## What changed
- **m69d** `supabase/migrations/20261207160000_m69d_casting_model.sql` (built by `tools/build-m69d-casting-model.py`
  from the live m68 function bodies; every edit an exact-count anchor):
  - `eps.assignments.final_included` (implies `shortlist_included`, check constraint), filled where today's computed
    Final shows the person (picked and Main/Backup), archived rows included.
  - `assignments_one_main` dropped; no automatic demotion; no "at most one Main" checks (bulk, set Main, retirement
    undo, duplicate merge). Main/Backup are set only in Final (`FINAL_REQUIRED`). Entering Final keeps a remembered
    Main/Backup, else Main when the slot has none, else Backup. Unpicking leaves Final.
  - `set_slot_main` makes a Final person Main (others stay); null turns every Main into Backup; undo up to 500 rows.
  - `create_assignment` refuses a person already on the slide (`ALREADY_ON_SLIDE`, 409); replays still return the first answer.
  - Snapshots: Final membership = `final_included`; Selection/Shortlist print everyone as Option; NO_MAIN only in Final.
  - Bulk casting accepts lane ids `pool`/`picked`/`final` (old `shortlist`/`selection` keep their old meaning).
  - Live series still titled with the old default ("Cast Shortlist" on the everyone lane, "Cast Selection" on the
    picked lane) are retitled; custom titles untouched; saved versions keep what they captured.
- **Stored lane ids are unchanged** (`shortlist` = everyone, `selection` = picked, `final`): URLs, series, guest links
  and old scripts keep pointing at the same people. Labels come from one map (`apps/web/components/workspace/lanes.ts`).
  Claude's tools use the neutral ids `pool`/`picked`/`final` (`laneOutput`, `LANE_TO_OUTPUT`, `OUTPUT_TO_LANE` in
  `packages/domain/src/casting-types.ts`) and report counts keyed that way.
- App: star = one lane up from the lane shown (Selection lane: add to/remove from Shortlist; Shortlist lane: push
  to/remove from Final; `starMany` for several people). Main/Backup buttons and labels only in Final. Add-person picker
  and Cast Library search show "In this presentation · slides 3, 7" and "On this slide" (Add disabled)
  (`apps/web/components/slide-editor/presence.ts`). Saved versions are labelled with the title they printed.
- Contracts: `tools/update_wp_d_casting_contracts.py` (idempotent) → openapi, MCP catalog, runtime contracts; parity PASS.
- Claude skills updated; operations reference regenerated; `node tools/check-claude-skills.mjs` ok.
- Wording: app, tutorials, glossary, home, guest page titles, Claude prompts. There are no Arabic lane strings or i18n
  files in the app (all UI text is inline English), so nothing to swap there.

## Evidence
- Live `begin … rollback` dry run (owner approved, rolled back, test project 78bebc20…): 19/19 checks pass —
  **both live Final snapshots byte-identical before/after**, 42 other live series same people and order, titles
  swapped (15 + 16), several Mains, no demotion, set/clear Main + undo, FINAL_REQUIRED, ALREADY_ON_SLIDE, lane counts.
  Script: `tests/db/cycle14/m69d-casting-model-dryrun.sql`. Backfill readback: 81 active Final rows.
- e2e `slide-editor-lanes.spec.ts` 8/8 (EPS_E2E_PORT=3143). Other e2e specs that name lanes were not rerun.
- `npm run test:unit` 885/886 (the failure is the existing `presentation-start.css` colour baseline; file untouched),
  `test:central` 232/232, `test:contracts` pass, `tsc` clean except the existing `cast-profile-inline-video.spec.ts(114)`.

## Not done / open
- **Printed headings need a template version (package E).** Pinned templates 1.4.4/1.4.5 print the caption/cover
  heading from the stored lane id ("Cast Shortlist." on the everyone lane). Released templates are hash-pinned, so
  the new names reach PDFs only in the next version. TODO(wp-E): in 1.4.6 `compose-casting.ts`, heading for
  `shortlist` = "Cast Selection.", `selection` = "Cast Shortlist.", `final` = "Final Cast." — and lay out several
  Mains. Until then the series title (cover title) is already new, the caption heading is old.
- Rendered PDF before/after of 5 real presentations not run (needs worker); the snapshot-level comparison above
  covers every live series.
- URL segments keep the stored ids (`…/casting/<w>/shortlist` opens the Selection lane). Neutral URL aliases were
  not added.
- `CastingBoard.tsx` is unused legacy code and was left as is.
- Release: apply m69d (owner approval), then web deploy; m69d must go live before the web that sends `final_included`.

## Release 2026-12-07 (owner: staging and slides only)
- Merged: `cycle14/breadfast-fixes` fast-forwarded to 73e869d7; pushed with `wp/d-casting-model`.
- Live database: owner tool `Mostafa Database/migration/04-import/apply-migration.mjs` (backup `.bak-2026-12-07-wpd`),
  step `wpd_m69d` (sha256 367e05d4…, previous 20261207150000) → **history 112, latest 20261207160000**. Before applying,
  all 23 touched live function bodies matched the ones the migration was built from. After: 81 active Final rows
  (unchanged), `assignments_one_main` dropped, default titles swapped; `notify pgrst, 'reload schema'` sent.
- Web (stage receipt `tracking/evidence/m07/controlled-pilot/2026-12-07T18-37-24-809Z-17e75e29-web-source.json`,
  721 files, 0 private hits; private copies deleted), each with per-host APP_BASE_URL, MCP env and EPS_BUILD_SHA=73e869d7:

| Site | Deployment | Rollback |
|---|---|---|
| staging | dpl_C2QkHrM4 (pilot-n8xsw3o7t) | pilot-3t5obqqd0 (dpl_Hchys1rG) |
| slides | dpl_FXQfAo6D (pilot-cgp1qd9hl) | pilot-1voxg1g41 (dpl_An6cnakv) |

- Smoke: `/` 307, `/mcp` 401 with each host's own protected-resource URL.
- **Production web is NOT deployed and its casting is broken since m69d** (its central adapter rejects the new
  `final_included` field). Fix = deploy this code to production (after merging into cycle13/mcp-journey). Rolling the
  previews back does not help production; only a production deploy (or a reverse migration) does.
- Worker not released (not needed for m69d; the pinned templates still print the pre-m69d heading).
