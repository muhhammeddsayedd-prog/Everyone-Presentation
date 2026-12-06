# 2026-12-06 — Cycle 13 light and dark mode (cycle13/light-mode) — deployed to slides and staging

**Deployed 2026-12-06** (owner: "commit, deploy and merge all and push"). The build is from 71a87b8c, the pushed `cycle13/light-mode` branch.
- Slides preview: dpl_Dnk3uqZQ (pilot-5fc5qxodx). Rollback: pilot-2ilxj7wjp.
- Staging: dpl_GhJHxMYM (pilot-lkfwpe9t7). Rollback: pilot-gy58xlh5q.
- Signed-out smoke: both serve the theme boot script, `/api/session` answers, and a PATCH through each alias passes the origin check (AUTH_REQUIRED).
- **m57 is NOT live.** Until it is, the theme is saved in each browser only.

Owner request: a full light mode across colours, cards, buttons, text, text effects, animations and effects, plus a filled sun/moon button right beside the account button. The disc is always the opposite of the page (white on dark, black on light), and the glyph is the opposite of the disc.

## Owner decisions (2026-12-06)
- The icon shows the target: a sun on dark (switch to light), a moon on light (switch to dark).
- Dark is the default. Light is opt-in.
- The choice is saved per user, on every device. It lives on the server (m57) and is cached in the browser (`eps.theme.v1`) so the page loads without a flash of the wrong theme.
- These stay dark in both themes:
  - the sign-in page
  - overlays on photos and video
  - the slide editor's canvas
  - the guest review theatre, and the guest pages (including the `/m/` original-video viewer)
  - the scene slate and the cast detail card
- Slides and PDF/PPTX exports are untouched. They never read app tokens.

## What was built
- **Branch:** `cycle13/light-mode`, worktree `D:/Everyone/Presentation/EPS-c13-theme`. It was created from 2cba6cc3 (cycle13/global-panels).
- **Commits:** feature 42331eda. Merge 71a87b8c brings in cycle13/mcp-journey a429fa5b (folder invite, folder team, cast profile, MCP phases 0–3). **Pushed** to origin.
- **Server (m57):**
  - Migration `supabase/migrations/20261206210000_m57_user_display_preferences.sql`. It was renumbered from m53, because the folder-team m53 (`20261206170000_m53_project_teams`) went live first. It requires m51 and applies after m56 (live history 100). It creates the `eps.user_display_preferences` table and role `eps_user_pref_owner`, plus three functions: `eps_get_my_display_preferences`, `eps_update_my_display_preferences` and the worker guard.
  - API: `GET` and `PATCH /api/v1/me/preferences`. PATCH takes `{ row_version, theme }` and needs an Idempotency-Key.
  - `/api/session` returns `preferences: { theme, row_version } | null`.
  - MCP: `get_my_preferences` and `update_my_preferences`, with input `{ body: { row_version, theme }, idempotency_key }`.
  - OpenAPI, the MCP catalog, operation parity and the generated contracts were updated (161 tools after the merge). The preferences service is registered in `compose-services.ts` and in the MCP route probe. m57 is in `REQUIRED_MIGRATIONS`.
- **Theme runtime:**
  - `components/theme/theme.ts`: the store, the boot script and the circular View Transition reveal. Reduced motion makes the switch instant. The boot script also owns `<meta name="theme-color">`.
  - `theme-sync.ts`: on each session read the server value wins. The toggle saves optimistically; on a 409 it re-reads and retries, and any other failure rolls back with a toast.
  - `ThemeToggle.tsx`: the glyph swap with a spring overshoot.
  - `app/layout.tsx`: the inline boot script and `suppressHydrationWarning`.
- **Tokens (`app/styles/theme.css`, unlayered):**
  - Dark values sit on `:root` and on the forced-dark areas: `.theme-dark, .si-stage, .gv-root, .guest-shell, .se-canvas, .cast-detail-card`.
  - Light values sit on `:root[data-theme="light"]`.
  - New semantic tokens: inverse (selected fill), the card set, pill and notch, heads, shadows and glows, UI scrims, `--shadow-k` / `--glow-k` / `--glow-rgb` multipliers, and the effect colours.
  - The old, unused light block in `latest.tokens.css` was removed.
- **Component adjustments:**
  - `app/styles/theme-light.css`, loaded last, with every rule scoped to light: sheet, tray and upload-tray heads; the dock; scrims; the welcome guide and tour; the Home hero.
  - In-place re-pointing where the dark value is identical:
    - 19 "white = selected" rules now use `--color-inverse` / `--color-on-inverse`.
    - Nav pill and Home notch tokens, and the step bar.
    - 80 shadow and glow declarations are scaled by `--shadow-k` / `--glow-k`.
    - 162 dead `var(--brand-*, #hex)` fallbacks were removed.
    - The top bar wordmark is inverted on light.
- **Script-drawn effects:**
  - `useThemed()` picks values for the Home hero DotGrid and for the WorkspaceMenus sparks and glare. On light the glare uses multiply with deep green.
  - The sign-in DotGrid and GradientText, and the sparks on the slide canvas, stay dark.

## Evidence (local, synthetic)
- **Dark mode unchanged:** a pixel diff against the dark baseline is 0.000% on all fixture routes. On the mocked editor screens the only difference is the lane count colour (`#3d3f42` → `#626468`) plus animation-timing noise.
- **Light mode reviewed** on these screens:
  - Home, Projects, Library hub, Cast Library, Profile, Settings, Processing, Presentations, project overview, `/start`
  - The slide editor: selection and shortlist lanes, the project settings popover, the share menu, the download dialog
  - Brief & sources, People & Library, the profile panel, the minimized list, the account menu
  - Guest review and sign-in, both still dark
- **Tests:**
  - `tests/e2e/theme-ui.spec.ts`: 6/6 pass. They cover the button's placement and its inverted colours in both themes; save and restore; no flash; the server value winning; rollback on failure; reduced motion; forced-dark areas; and axe AA in light.
  - `tests/server/theme-literals.test.ts`: 2/2 pass. The colour-literal guardrail has a baseline of 1,264 and may only go down, and every light token must exist in the dark block.
  - `npm run test:unit`: 730/731. The failure is the known auth-sign-in loading error.
  - `test:contracts`: 13/13. `test:central`: 230/230.
  - The parity check passes. Typecheck and lint are clean.
  - **Full e2e suite (dark default):** 261 passed, 115 failed, 10 skipped (1.8 h).
    - The failures are older-flow specs on this line, such as casting-board, cycle7-a1-intake, live-stage, file/source-intake, role-order and foundation.
    - With the theme changes stashed, the same specs fail on the unmodified base 2cba6cc3: all 53 failures seen before that run was stopped at 54/67 match one for one. The theme work did not cause them; they are stale tests against the redesigned UI.
    - The theme spec still passes 6/6 after the changes were restored.
  - m57 (as m53) passed its 21 SQL checks on a throwaway replica (m49 → m51 → m57). A second run is refused. It has not been re-run on a replica at m56.
- **Visual audit:** `THEME_AUDIT=<folder> npx playwright test theme-visual-audit` captures the editor, panels, Cast Library, guest and sign-in in both themes.

## Not done / next exact action
1. Owner reviews light mode on a preview, signed in.
2. On approval, release:
   - **Migration:** apply m57 live through the owner tool step pattern (previous `20261206200000`), with a backup and a rolled-back dry run. This needs the owner's approval.
   - **Merge:** merge into the live line.
   - **Deploy:** deploy slides and staging (staging needs `APP_BASE_URL`), then record the rollback aliases.
3. Without m57 live, `/api/session` returns `preferences: null`. The toggle then works and is kept in each browser only, with no save call. get_capabilities reports m57 as missing.

## Gotchas
- **New layered CSS:** a stylesheet imported before `bi-theme.css` must not open `@layer components`. The bundler drops the `@layer` order statement, so the first file to open a layer fixes the order. When `theme.css` opened that layer, `base` started beating `components`, and buttons lost their text colour. Keep `theme.css` unlayered.
- **Forced-dark area roots:** they must not set `--color-*` tokens in a layer, because the unlayered dark block would override them. That is why the scene slate keeps its own remap and is not listed.

## Light mode pass — deployed 2026-12-06 (owner: "push, merge, commit and deploy")
- Fixes (f8376b4b):
  - Folders: darker grey #d6d6d0 in light; the green folder has white text.
  - Grid/List: inverse-colour pill; the pressed button fills itself if the pill is not painted.
  - Home newest card: the corner arrow is visible.
  - Upload tray counters are readable.
  - Consent page wordmark is inverted in light.
- Check:
  - `tools/light-sweep` (whole e2e suite in light with a contrast scanner) plus about 120 end-of-test screens reviewed by eye.
  - e2e 37/37 for the touched areas, dark mode unchanged, theme-literal guard clean.
- Merge and build: the branch was fast-forwarded to cycle13/mcp-journey c2a4d9fe, which had already merged f8376b4b and the claude-connect theme toggle expand/contract, and pushed. Built from c2a4d9fe.
- Slides: dpl_4zc8RRZR (pilot-bbz0ypke4). Rollback: pilot-nlfbrxboe.
- Staging: dpl_HkKS3gqT (pilot-eb8ovuc8a). Rollback: pilot-xx2brz1e7.
- Smoke: both serve the boot script and the fixed CSS, and a PATCH through each alias returns AUTH_REQUIRED, so the origin check is correct.
- m57 is still NOT live.

## m57 live — 2026-12-06 (owner: "Push m57 to live database. Apply and deploy.")
- m57 was already applied to the live database by the parallel session: owner tool step `c13_m57`, previous `20261206200000`, sha256 77c731fe…, with a dry run `dryrun-m57.mjs`.
- Live state: history 101, latest 20261206210000.
- Read-only readback:
  - role `eps_user_pref_owner` exists;
  - row-level security is on, with 3 policies;
  - `eps_get_my_display_preferences()` and `eps_update_my_display_preferences(jsonb,text)` can be executed by authenticated users, not by anon or public, and not by the worker;
  - 1 saved preference row already exists.
- Deploy: slides (pilot-137e8o8ny), staging (pilot-7gx2atwjn) and production (pilot-ok42qity0) were already rebuilt by the parallel session from cycle13/mcp-journey 53abf804, which contains this work. Both previews serve the theme boot script and the light-pass CSS.
- Not redeployed from here: that release carries per-host connector environment settings.
- The theme is now saved per user on every device.
