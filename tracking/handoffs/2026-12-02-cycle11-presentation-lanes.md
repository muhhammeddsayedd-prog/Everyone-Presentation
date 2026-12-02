# Handoff 2026-12-02 — Cycle 11 presentation lanes (no step bar)

Branch `cycle11/slide-editor`, worktree `D:/Everyone/Presentation/EPS-c11-slides`.
Plan: `C:\Users\iway\.claude\plans\i-can-see-that-synthetic-pelican-of-d7f3f686-b98f-4f77-81ef-9b97b56a30c4.md`.
Decisions: `tracking/DECISIONS.md` § "2026-12-02 Cycle 11 — presentation lanes".

## What changed
- `bf8564cd`: the data model. Shortlist holds everyone, Selection holds the picked people (`shortlist_included`), and Final holds the picked Main and Backup.
  - Domain helper `inCastingOutput` / `CASTING_OUTPUTS` in `packages/domain/src/casting-types.ts`.
  - Central adapter checks and the workspace summary. The summary translates the pre-m39 two-output shape and returns `final: null` for it.
  - OpenAPI and MCP enums, regenerated runtime contracts.
  - Template 1.4.4 prints "Final Cast."
  - Migration `supabase/migrations/20261203120000_m39_presentation_lanes.sql` and its test `tests/db/cycle11/m39-presentation-lanes.sql`.
  - `development/cycle11/replica-reset.sh` now applies m39 too.
- `4f0894e1`: the unified workspace.
  - New files: `apps/web/components/slide-editor/WorkspaceEditor.tsx` and `apps/web/components/workspace/lanes.ts`.
  - `WorkspaceView.tsx` was rewritten for lane routing and redirects.
  - The mode files are now reusable layers and panels:
    - CastMode: `CastLayer`, `PeopleTray`, `useCastFit`, `useCastDrop`
    - PresentationMode: `PresentationLayer`, `PicturePicker`, `ReviewFacts`
    - ProjectMode: `CoverLayer`, `ProjectSheet`, `ensureLaneSeries`
    - SpecsMode: `SpecsLayer`, `AddRole`
    - ShareMode: `useLaneFeedback`, `FeedbackBadges`, `Thread`
  - `WorkspacePresentationView` is fixed to one lane: no series picker and no output select.
  - `StudioApp` keys the workspace by project and workspace only.

## Tests (local, synthetic)
- Unit: 620/620. Contracts: 13/13. Central: 224/224. Worker: 316 pass, 6 skipped.
- Template registry check: current.
- tsc and eslint: clean.
- DB, on the replica `eps-c11-filters-replica` (m35 base + m38 + m39):
  - m39: 18/18.
  - m38: 37/37, a3 and a6 pass.
  - a5-template-1-4-1 fails as it did before m39 (`A5_FAIL registration`).
- e2e `slide-editor-*`: 42/42, including the new `slide-editor-lanes.spec.ts` 8/8.
- **Failing by design: 9 tests in `foundation`, `summary-contracts-ui`, `presentation-first-p3` and `presentation-ui`.** They assert the removed step bar, step statuses, Next up, and the old Presentation and Share panels.
  - Before staging, retire or rewrite them, together with the about 40 older cycle-11 panel specs.
  - I tried to confirm their baseline on the previous commit in a temporary worktree, but the dev server there did not start, so that baseline was not checked.
- `tools/check_m07_parity.py` already fails: it references `WorkspaceReviewView.tsx`, which was removed in cycle 10.

## Preview
- Slides alias https://everyone-presentation-slides.vercel.app now points to `dpl_2F7yKzhhNUUWk2qixa9SaPLoNBVe` (pilot-2xt46dnhl).
  - Staged from 4f0894e1. Receipt `tracking/evidence/m07/controlled-pilot/2026-12-02T20-22-00-539Z-2505d658-web-source.json`: 514 files, 0 private hits.
  - Built with APP_BASE_URL set to the slides origin and `NEXT_PUBLIC_EPS_PREVIEW_GENERATION=off`. The staging alias is untouched.
- Rollback: `vc alias set everyone-presentation-pilot-owj8f2v3s-muhammed-abdelrahman.vercel.app everyone-presentation-slides.vercel.app --scope muhammed-abdelrahman`.
- The preview reads the live database, which does **not** have m39:
  - The UI derives the lanes in the browser with the new rules.
  - Existing live series keep their old meaning: an old `selection` series printed everyone, and an old `shortlist` series printed the starred people.
  - The Final lane cannot create a series. Its cover note and Generate say "after release", and remembering Final as the last lane is rejected quietly.
- Checked only that the alias responds (root 307, lane address 200). It has not been checked signed in.

## Next
1. The owner tries the preview signed in.
2. On approval:
   - apply m39, and m37 when 1.4.4 is registered, to live;
   - release the worker with the re-pinned 1.4.4;
   - retire or rewrite the step-bar e2e specs;
   - then merge to staging.
