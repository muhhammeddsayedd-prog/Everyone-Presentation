# Cycle 9: latest everyone. design across the whole app (2026-11-19)

Branch `cycle9/latest-design` (pushed), worktree `D:/Everyone/Presentation/EPS-c9-design`. Base `cycle8/v2-template` cf8e5c37.
Plan approved by the owner: `C:\Users\iway\.claude\plans\steady-sparking-bear.md`.

## Scope

- **Frontend only:** `apps/web` CSS, components and motion.
- **Outside apps/web:** three files changed — `package-lock.json` (for the `motion` dependency), `eslint.config.mjs` (the vendored-code exception) and `tests/e2e/frame-ui.spec.ts`. Two specs had small selector updates: `project-create-ui` (scoped locator) and the cycle 7 specs (Add-to-project name).
- **Unchanged:** API, MCP, contracts, packages, worker, migrations and database. Verified by diff and by local-replica parity (25/25 REST, 112 MCP tools by name).

## Owner decisions (2026-11-19)

- Install `motion` (motion.dev), pinned at **14.9.1**, plus React Bits components. Use only Motion or CSS variants, never GSAP. This supersedes the earlier "no new dependency, port to WAAPI" rule.
- The motion level is "expressive but purposeful": layout and shared-element transitions, springs, count-ups, staggered lists and hero reveals. No confetti, parallax or cursor effects. Reduced motion turns everything off.

## What was built

- **Wave 0, foundation (me):**
  - Tokens: `latest.tokens.css` (`--ui-*`, `--bi-*`), with the old token names aliased onto the new scale.
  - The verbatim `bi` layer is imported as `@layer bi`, the lowest layer.
  - General Sans woff2 fonts.
  - The new shell: a black top bar with the white navigation pill, a project-frame band and a 7-step pill bar.
  - Paper config panels: colour tokens are remapped to ink, and `--color-accent-text` is used for green text.
  - `latest.css` primitives.
  - The motion layer: `components/motion/README.md`.
- **Wave 1, five parallel agents in their own worktrees and branches:**
  - A: global pages.
  - B: workspace steps 1–4 and the live stage.
  - C: Review, Presentation, Share and the saved viewer.
  - D: Library, profile, Processing and Settings.
  - E: guest, OAuth and system states, then the whole-app phone pass in `latest-mobile.css`.
- **Wave 2, three independent reviews (design fidelity, accessibility and motion, full-stack and performance), then two fix agents (X, Y) plus my own core fixes:**
  - The Studio shell moved to the `app/(studio)/layout.tsx` route group. The catch-all page used to remount the whole app on every navigation; this was found by a probe.
  - LazyMotion with `domMax` loaded on demand.
  - Reduced-motion entrances start settled, and the hero reveal is SSR-safe (this fixed the `auth-sign-in` unit regression).
  - The nav pill glides via `layoutId`; the step pill slides via FLIP.
  - A step chosen from the keyboard keeps focus.
  - `KpiNumber` uses a CSS counter, so the DOM text is always the real value. The React Bits CountUp source was removed because it made a polling spec flaky.
  - WCAG fixes:
    - label-in-name: "Add to project: <name>";
    - nested-interactive frame strip is now `role=group`;
    - focus ring on the white pill is now ink;
    - contrast of the count chip on paper.
  - Touch targets of at least 44px on phones.
  - P1 and P2 layout fixes from the fidelity review.

## Evidence (real runs)

- **e2e full suite** (47 specs, Chromium, fixture server on :3191): **218/218** at ddbe1f28. It was also 218/218 after each Wave 1 merge.
- **Unit:** 551/551 at ddbe1f28.
- **Other suites at 41573712** (Wave 2 run; the later changes are web-only): contracts 13/13, jobs 19/19, integrations 92/92, worker 293 pass + 5 skipped, central 220/220.
- **typecheck and lint:** clean.
- **Local replica (Docker), compared with the base web:**
  - REST read parity 25/25.
  - MCP tools/list 112 = 112 (names identical; the schemas were compared by total length only, not byte for byte).
  - Browser journeys (projects, candidates, casting board, review, saved 1.4 version, guest link create/open/revoke): 0 errors on both servers.
  - The full `run-all.sh` was **not** run, because it resets a stack owned by another session.
- **Bundle (gzip, first measured at 41573712):**
  - Motion added about 50 KB per app route; the shared chunk was unchanged.
  - LazyMotion was applied afterwards; it has not been re-measured.
  - CSS went from 31 KB to 58 KB.
- **Accessibility:** axe was clean on 32/34 route×width runs before the fixes. The two failures (`ws-cast`) were fixed and are covered by the specs' axe checks.
- **Screenshots:**
  - `.local/cycle9/ui/{before,wave0,a..e,fx,fy,wv2design}` in the respective worktrees.
  - The a11y artifacts are in `.local/cycle9/wave2-a11y/`.

## Staging

- **Sealed source:** receipt `tracking/evidence/m07/controlled-pilot/2026-11-19T08-48-58-709Z-fecaa1bb-web-source.json` — 447 entries, 0 private hits, base ddbe1f28.
- **Vercel PREVIEW:** `dpl_2s8AapuKSc8qgUVDPtEa4M9afqRz` (`-e APP_BASE_URL=https://everyone-presentation-staging.vercel.app`), READY, aliased to **https://everyone-presentation-staging.vercel.app**.
- **Production alias:** unchanged (`dpl_Et3KieHUi9jLZ1iU1cmdSqpAauDY`).
- **Smoke checks via `vercel curl`:**
  - `/projects` returns 200 and serves the new CSS.
  - `/api/session` returns `mode: supabase`.
  - The guest route returns 200.
  - **Pending:** a signed-in click-through on staging needs the owner's login.
- **Rollback:** point the alias back at `dpl_3hyf85md2n4Di5JqYykVaa2UJHvw` (the cycle 8 staging build):
  `vc alias set everyone-presentation-pilot-o1dufvobx-muhammed-abdelrahman.vercel.app everyone-presentation-staging.vercel.app`

## Open items

- The owner tests on staging, signed in.
- Production promotion needs separate owner approval.
- Accepted design deviations, all recorded in the agent reports:
  - No data is invented, so there are no KPIs or progress figures the API doesn't provide.
  - The casting board stays in the 400px panel.
  - On phones, the workspace steps stay in the top pill bar and are not in the tab bar.
  - The profile hero has no fact strip (it would duplicate strictly-matched age text).
- Uncommitted gallery work from another session in the main checkout (`CandidateMediaGallery.tsx`, `profile.css`, and others) was not merged. Reconcile it against the restyled profile.
- `polish.css` customizable select: a long label pushes the chevron out. The series selects use a classic-select override instead.
- Worktrees `EPS-c9-{a..e,verify}` hold only screenshots and branches now; their `node_modules` were removed because drive D: was nearly full.

## Round 2 (2026-11-19, owner requests): Review step removed, Presentation fixed, Specs and Scenes redesigned

Commit 48e59308 (pushed on `cycle9/latest-design`).

- **Presentation fix:** generation was blocked by `FIT_MEASUREMENT_REQUIRED` ("This exact template snapshot has not been measured") and only the Review step could measure. Generate now posts `/review/fit`, follows the job, re-reads the checked draft and generates. A measured overflow stops before generation and names the field, with a profile link.
- **Review step removed** (owner: "we don't need it at all"):
  - The steps are now Project, Specs, Candidates, Casting, Presentation, Share & feedback.
  - The Presentation step creates the series (default-audience recovery kept) and saves the cover note.
  - `/review` links redirect to `/presentations` with the same `series_id`.
  - Removed UI-only features: per-assignment slide wording overrides, AI shortening, the inline Reviewed confirmation (still on the Cast Library profile) and the source-video inspector.
  - API and MCP review endpoints are unchanged.
- **Specs side panel and Scene breakdown:** redesigned by two parallel subagents; CSS is in `specs-panel.css` and `scenes-latest.css`. The Presentation step CSS is in `presentation-step.css`.
- **Gates:** typecheck and lint clean; unit 551/551; e2e full suite 216 passed plus the 1 updated foundation spec re-run green (217/217). Specs changed: `review-ui` removed, 2 review tests removed from p3, and a new spec `presentation-generate-ui`.
- **Staging:**
  - Sealed source receipt `tracking/evidence/m07/controlled-pilot/2026-11-19T10-17-15-665Z-7c7c62d2-web-source.json` (0 private hits).
  - **Deploy blocked:** the Vercel CLI is now signed in as another account (no access to project `everyone-presentation-pilot`, "Not authorized").
  - Next action: the owner signs the CLI back into the owning account, then `vercel deploy --yes --env APP_BASE_URL=https://everyone-presentation-staging.vercel.app` from `.local/m07-pilot/web-source-2026-11-19T10-17-15-665Z-7c7c62d2`, then `vercel alias set <deployment> everyone-presentation-staging.vercel.app`.
  - Staging still serves `dpl_2s8AapuKSc8qgUVDPtEa4M9afqRz` (round 1).

## 2026-11-26: upload sizes in MB, staging redeploy

- Commit e09fd5c9: the Candidates upload queue shows `x.x / y.y MB confirmed` instead of raw bytes, and the size-limit error says MB.
- Staged from a clean detached worktree at e09fd5c9, so uncommitted work in this worktree (template 1.4.2, agency logo, cover preview) was **not** shipped. Receipt `tracking/evidence/m07/controlled-pilot/2026-11-26T12-56-55-026Z-e3149c00-web-source.json` (0 private hits).
- Staging alias → `dpl_3GNqR5Kd3VoBQUFjHMxVdhT4Xjzw`. This build includes round 2 (Review removed, Generate fix), which had never reached staging.
- Smoke checks: `/api/session` returns `mode: supabase`; `/projects` returns 200.
- Rollback: `vc alias set everyone-presentation-pilot-h9u02hwxr-muhammed-abdelrahman.vercel.app everyone-presentation-staging.vercel.app` (round 1, dpl_2s8Aap…).
- Not run: e2e (drive D: is too full for a second node_modules). typecheck is clean on the committed tree.

## 2026-11-26: agency logo (template 1.4.2, m25/m25b), sidebar cover preview removed

- Owner request: remove the small cover preview from the Project sidebar; add an agency logo shown lower left on the cover (mirror of the client logo box, aligned with the title) and in the live preview.
- Commits dc1c7c07 (template 1.4.2, m25, web/worker/API/MCP, tests) and d4d3be3e (m25b: the agency logo is captured only for 1.4.2 series). Not pushed.
- Gates at dc1c7c07/d4d3be3e: typecheck + lint clean; unit 555, central 220, contracts 13, worker 297 (incl. a real Chromium 1.4.2 PDF render/validate with both logos), jobs 19, integrations 92; e2e full suite 214/218, the 4 failures fixed and re-run green (plus a new live-stage 1.4.2 cover test).
- Live DB (owner-approved in session, `apply-migration.mjs --step=c9_m25` then `--step=c9_m25b`, pinned sha256): history 65. Both dry-run applied and rolled back on live first. Studio default still 1.4.1.
- Staging: receipt `tracking/evidence/m07/controlled-pilot/2026-11-26T14-11-08-942Z-eb8b177f-web-source.json` (0 private hits); preview `dpl_BxstPDYyM6tvP89tubFvgsPM1tpF` aliased to https://everyone-presentation-staging.vercel.app (`/api/session` mode supabase, `/projects` 200). Rollback (previous staging dpl_BxstPDYy…): `vc alias set everyone-presentation-pilot-xquzb5j04-muhammed-abdelrahman.vercel.app everyone-presentation-staging.vercel.app`.
- NOT DONE: worker release with 1.4.2 (needs a native + daemon rebuild; D: has ~1.7 GB free, C: ~4.9 GB — not enough). Until it ships, do NOT switch the Studio default to 1.4.2 (owner approved the switch once the worker is out): the live worker cannot render 1.4.2 versions. Agency logos on 1.3.0/1.4.1 series are safe (m25b keeps them out of those snapshots).
- Production web domain unchanged; previous-release requests never receive the agency key (m21 contract header).

## 2026-11-27: worker released with template 1.4.2; Studio default 1.4.2

- Owner approved freeing space (node_modules deleted in 23 idle merged worktrees) and the default switch.
- Built from a clean detached worktree `EPS-c9-worker` at b40c2b53: run fc00ae54, source 415370a9…; native `sha256:58901bb7…` (tag native:agency142-fc00ae54), daemon `sha256:5de212c3…` (tag daemon:agency142-fc00ae54); pushed with regctl 0.11.7, registry digests read back equal.
- Rollout (worker_rollout.py with EPS_ROLLOUT_SQL = owner's run-sql.mjs): pause 14:50:52Z (queues empty) → env (three seal hashes) → deploy `dpl_9JfdZzVxH1bpRDVBsgh3UNEuJvT4` → ready (1 instance, new image, alive) → native pinned 58901bb7 → resumed 14:52:07Z (~1.5 min paused). Receipts: tracking/evidence/cycle9/worker-release/.
- Previous worker for rollback: dpl_FxwaeT3q… (run b6aee335, native a9cb812b…, seals aae43721…/d09aa946…/afa1f500…).
- Studio default set to 1.4.2 via MCP update_settings (row_version 13 → 14).
- Not yet exercised: a real live 1.4.2 generation with an agency logo (verified locally through the same worker code in Chromium).

## 2026-11-29: panel drawers open from the right edge

- Owner request: the candidate profile (opened from the Candidates panel arrow) covered the left panel. Commit ec5cc4b3 removes the >=1024px rule in `workspace.css` that pinned panel drawers left; they now use the standard right-edge drawer.
- Verified: e2e `candidate-pagination-ui` at 2560x1280 in this worktree, drawer x 1880 to 2560 (flush right).
- Staging: receipt `tracking/evidence/m07/controlled-pilot/2026-11-29T08-02-16-807Z-9a0138a4-web-source.json` (0 private hits); preview `dpl_28UjJVsrArujBxKVY6EuKfgWey2Z` aliased to https://everyone-presentation-staging.vercel.app. `/api/session` mode supabase; the served CSS has the right-edge `.drawer` and no left-pinning rule. Rollback (previous staging dpl_BxstPDYy…): `vc alias set everyone-presentation-pilot-xquzb5j04-muhammed-abdelrahman.vercel.app everyone-presentation-staging.vercel.app`.
- Same CSS fix applied uncommitted in EPS-c10-profile, EPS-c9-design, EPS-c9-verify and main so later branches keep it.

## 2026-11-29: cast filter panel restyle, staging redeploy

- Branch `cycle10/filters-ui` (03aa093d, on top of cycle9/latest-design cff5080a; pushed). Worktree `D:/Everyone/Presentation/EPS-c10-filters`.
- Fix: in the narrow Candidates panel the facet panel was a 180px auto-fill grid, squeezing the profile facets into one cell. New `apps/web/app/styles/filters.css`; `CastLibraryView` facets (segmented Fact review, two-up fields, switch cards with described hints) and `LibraryFacetFilters` (classes instead of inline styles, facet groups as cards with one right chevron via `data-own-marker`).
- Gates: tsc clean, eslint clean on changed files, Playwright 27/27 (appearance-ui, cast-library-ui, cycle7-a1-intake-ui, cycle7-review-fixes-ui) on the rebased commit; screenshots at 1908 and 1280 px with no panel overflow.
- Staging: receipt `tracking/evidence/m07/controlled-pilot/2026-11-29T08-15-04-407Z-b3e1907c-web-source.json` (458 entries, 0 private hits); preview `dpl_5zYAyJETQaZ1rhnS9aL3cmS2gTYy` aliased to https://everyone-presentation-staging.vercel.app. `/api/session` mode supabase; served CSS has `.facet-fields` and `.lib-facet-group>summary`. Rollback (previous staging dpl_28UjJVsr…): `vc alias set everyone-presentation-pilot-54bbll46b-muhammed-abdelrahman.vercel.app everyone-presentation-staging.vercel.app`.
- Not merged into `cycle9/latest-design`: a later staging deploy from that branch without this commit drops the fix.
