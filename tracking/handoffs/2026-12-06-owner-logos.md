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
