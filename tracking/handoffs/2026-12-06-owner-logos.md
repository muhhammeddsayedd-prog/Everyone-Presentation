# 2026-12-06 — Owner logos on slides preview and staging

**What:** owner-supplied logos. Sign-in uses the الناس كلها calligraphy lockup (`/brand/everyone-calligraphy.png`). Every other Everyone logo uses the new "everyone." wordmark: white (`everyone-wordmark-white.png`) on dark (top bar, OAuth, guest pages, saved-version viewer for 1.1.0), black copy (`everyone-wordmark-black.png`) on light (cover cards, folders except ink, welcome card, saved-version viewer, 1.4.5 editor cover preview via `brand-wordmark-data.ts`).

**Owner decisions:** black copy of the same artwork on light backgrounds; app screens only. PDF/PowerPoint and the template's embedded wordmark are unchanged until a worker/template release; saved versions keep their slides.

**Commits:**
- cycle11/slide-editor cece2242 (pushed).
- cycle12/logo-swap cc28ed92 = cycle12/share-live-invite 8cce8a95 + cycle11 merge. GuestReviewView conflict resolved keeping cycle 12's GuestLegacySlide; cycle 12 `GuestPresentation` also switched to the white wordmark. `cycle12/share-live-invite` itself was not moved (its worktree has another session's uncommitted edits): fast-forward it to cycle12/logo-swap when that work lands.

**Deploys (signed-out smoke passed on both: calligraphy loads on /sign-in, wordmark assets 200):**
- Stage receipt `2026-12-05T22-43-28-856Z-c7ff2526`: 632 files, 0 private hits. Private inputs copied in and deleted afterwards.
- Slides preview → `dpl_EPXeztbnPHrhPSrSKzoHd59VfcyJ` (pilot-dugo2lltz). Rollback: `vc alias set everyone-presentation-pilot-h5hqzno0b-muhammed-abdelrahman.vercel.app everyone-presentation-slides.vercel.app --scope muhammed-abdelrahman`.
- Staging → `dpl_5UgEiyCzryvLXc9ZXAvYMe7kpnjp` (pilot-pbx1i0hy2), APP_BASE_URL = staging origin. Rollback: `vc alias set everyone-presentation-pilot-26bv2zflg-muhammed-abdelrahman.vercel.app everyone-presentation-staging.vercel.app --scope muhammed-abdelrahman`.

**Checks:** tsc + eslint clean on cycle 11. Local fixture screenshots of every spot. Not yet checked signed in on the cloud URLs.

**Next:** worker/template release if the owner wants the new wordmark in PDF/PowerPoint (new template version; 1.4.5 is sealed by hash).

## 2026-12-06 later — Home: Needs you now matches Pulse height

**Owner request:** the Needs you now card is as tall as the Pulse card; extra items scroll inside it.

**Change:** `apps/web/app/styles/home.css`. The top row stretches; `.home-needs` uses `contain: size`, so its list doesn't affect the row height and it takes the Pulse card's height. The list scrolls (thin scrollbar, soft top/bottom fade). Under 1024px the cards stack and the list caps at 440px. New e2e in `home-ui.spec.ts` (8 items: heights equal within 1.5px, list overflows, last item reachable); all 7 Home tests pass locally.

**Commits:** cycle11/slide-editor 695daf55 (pushed); cycle12/logo-swap merge a3834cc1.

**Deploys (stage receipt `2026-12-05T22-57-52-981Z-b7b419d2`, 632 files, 0 private hits; signed-out smoke: /sign-in 200 and the new CSS served on both):**
- Slides preview → `dpl_768rvUGPPPLatYfj14sQAPsDdAh4` (pilot-fhqbw4jl2). Rollback: `vc alias set everyone-presentation-pilot-dugo2lltz-muhammed-abdelrahman.vercel.app everyone-presentation-slides.vercel.app --scope muhammed-abdelrahman`.
- Staging → `dpl_3stBAsFH3VbmL6iACp9Nyz8uicre` (pilot-1z2rf7smz), APP_BASE_URL = staging origin. Rollback: `vc alias set everyone-presentation-pilot-pbx1i0hy2-muhammed-abdelrahman.vercel.app everyone-presentation-staging.vercel.app --scope muhammed-abdelrahman`.

## 2026-12-06 later — Projects: clicking the chosen folder again closes its details

**Owner request:** when a folder is chosen and its details panel is open, clicking that folder again closes the panel and deselects it.

**Change:** `apps/web/components/ProjectList.tsx` `onPick`: a plain click (no Ctrl/Shift, first click of a sequence) on the only chosen folder whose details are showing clears the selection and closes the panel. Double-click still opens the project. New e2e steps in `projects-folders.spec.ts` (close, then click again to reopen); all 7 folder tests pass locally; tsc + eslint clean on cycle 11.

**Commits:** cycle11/slide-editor edca601a (pushed); cycle12/logo-swap merge 878b519e.

**Deploys (stage receipt `2026-12-05T23-06-47-005Z-6857fd04`, 632 files, 0 private hits; private inputs copied in and deleted afterwards; signed-out smoke: /sign-in and /projects 200, POST /api/auth/google returns the Supabase authorize URL on both):**
- Slides preview → `dpl_8HbfSWAPv1m3x3MuvzppoYk1tYuT` (pilot-348eh1ujz). Rollback: `vc alias set everyone-presentation-pilot-fhqbw4jl2-muhammed-abdelrahman.vercel.app everyone-presentation-slides.vercel.app --scope muhammed-abdelrahman`.
- Staging → `dpl_F3jxxp7jwN4FjBDyaCEsE3vfDJzB` (pilot-aozbqerz2), APP_BASE_URL = staging origin. Rollback: `vc alias set everyone-presentation-pilot-1z2rf7smz-muhammed-abdelrahman.vercel.app everyone-presentation-staging.vercel.app --scope muhammed-abdelrahman`.

## 2026-12-06 later — Projects folders: client logo instead of the Everyone wordmark

**Owner request:** remove the Everyone wordmark from the Projects folders; show the client's logo in its place only when the project has a linked client with a logo.

**Change:** `ProjectFolder` takes `logo` (media id) and draws `/api/v1/media/{id}/content` as `.pf-logo` (height max(14px, 6.5cqw), max 34% width, contained, right-aligned). `FolderViews` passes `client_logo_asset_id` only when `client_id` is set; group folders get none. No logo, or an image that fails to load: nothing is drawn. The `.pf-wordmark` rules are gone. Ink folders: a dark client logo may be hard to see (not handled). New e2e checks in `projects-folders.spec.ts`; all 7 pass locally; tsc + eslint clean.

**Commits:** cycle11/slide-editor 3ae107ba (pushed); cycle12/logo-swap merge a39d14a0.

**Deploys (stage receipt `2026-12-05T23-17-04-948Z-50bd9cf4`, 632 files, 0 private hits; private inputs deleted afterwards; signed-out smoke: /sign-in and /projects 200, Google sign-in starts, the new `.pf-logo` CSS is served):**
- Slides preview → `dpl_2oW3nQ4Ghhy5QFMofenuQYEi1982` (pilot-m6kpmszo8). Rollback: `vc alias set everyone-presentation-pilot-348eh1ujz-muhammed-abdelrahman.vercel.app everyone-presentation-slides.vercel.app --scope muhammed-abdelrahman`.
- Staging → `dpl_7bjeqqSWh7k45mjdoSoo1WgXd1HA` (pilot-o58omt1rq), APP_BASE_URL = staging origin. Rollback: `vc alias set everyone-presentation-pilot-aozbqerz2-muhammed-abdelrahman.vercel.app everyone-presentation-staging.vercel.app --scope muhammed-abdelrahman`.
