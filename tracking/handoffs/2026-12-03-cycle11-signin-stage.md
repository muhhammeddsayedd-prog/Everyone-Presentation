# 2026-12-03 — Sign-in on the everyone. stage (Google only)

Branch `cycle11/slide-editor` (worktree `D:/Everyone/Presentation/EPS-c11-slides`). Committed as 13bb9260 and pushed. Deployed only to the slides preview.

**Preview:** https://everyone-presentation-slides.vercel.app → dpl_DeQDPS6FghwDuYF1gKzDV4AvK3f6 (pilot-75ygsklqm), built from 13bb9260 in a clean temporary worktree, with `APP_BASE_URL` = the preview origin and `NEXT_PUBLIC_EPS_PREVIEW_GENERATION=off`. Stage receipt `2026-12-03T08-39-03-037Z-7454f8ac`: 531 files, 0 private hits. Rollback: `vc alias set everyone-presentation-pilot-6qlfdpxwg-muhammed-abdelrahman.vercel.app everyone-presentation-slides.vercel.app --scope muhammed-abdelrahman`. The staging alias is untouched.

## Owner request
Apply the Everyone Bidding sign-in design exactly (`AUTH_PAGES_DESIGN.md`, source `everyone-bidding--onboarding` @ 4b8a3ff), with its animation, Google sign-in only. Owner decisions: add gsap 3.15.1; title "Sign in to *Everyone* Presentation Studio"; leave `/oauth/consent` unchanged.

## What was built
- `SignInStage.tsx` + `app/styles/sign-in.css`: a full-viewport black stage with the DotGrid (WebGL2), a green halo, a frosted box, the logo `public/brand/everyone-lockup-ar.png` and a "Central workspace" tag. While signed out, `StudioApp` returns the stage instead of the shell.
- `BusinessSignIn.tsx`: GradientText on "Everyone", and a white Google pill inside GlareHover (one intro sweep). The email-link form was removed from this page. `/api/auth/sign-in` and the consent email flow are unchanged.
- `components/ui/{DotGrid,AnimatedContent,GradientText,GlareHover}`: React Bits copies. Their render-time ref writes were moved into a no-deps layout effect for `react-hooks/refs`.
- `.si-stage .si-dots` is scoped because `DotGrid.css` loads after `globals.css`.

## Evidence
- Branch: `tsc --noEmit` and eslint are clean on the changed files. `motion-ui.spec.ts` and `oauth-consent.spec.ts` pass 13/13 on port 3140. A local screenshot matches the main checkout.
- Live preview: a headless Chromium check found the stage rendered with no navigation and no text field. "Continue with Google" navigated to `accounts.google.com`.
- The Google sign-in was not completed with a real account.
