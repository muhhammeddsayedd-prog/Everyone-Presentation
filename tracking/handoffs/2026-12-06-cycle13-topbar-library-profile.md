# 2026-12-06 Cycle 13 — Top bar Projects · Home · Library, Library hub, account menu, Profile (m51) — released

## What the owner asked
- Top bar: only Projects (left) · Home (icon, middle) · Library (right; was "Cast Library"), as in the owner's reference image but in the Studio style.
- Settings: an icon button in the top-right group.
- Account: only the photo or initials; a popup with Profile, Processing and Sign out.
- Library: a hub page that will hold many libraries. Cast Library is live; Wardrobe, Locations and others are greyed and planned.
- Profile: a full page, filled from Google at sign-up and always editable, including the photo. Smooth and subtle.

## What shipped
- **Pill:**
  - A 3-cell grid. The Home circle (58px, ink, white 6px notch ring) sits on the true page centre; e2e checks the centre to within 1px at 1920, 1440, 1280 and 1024.
  - The green fill (`layoutId`, `glide`) moves between all three items and morphs pill↔circle.
  - Guests see Projects · Home.
  - Presentations is out of the nav. It is reachable from Projects, Home and breadcrumbs.
- **Top right:** Help, Recent, the Settings gear (aria-current ring on /settings; hidden for guests), and the account button.
- **Account button (`ActionMenu`):**
  - The menu head shows name and email. `ActionMenu` gained `icon`, `current`, `head`, `menuClassName` and `triggerTip`.
  - Initials are drawn with CSS `::before` so the button's accessible name matches its label (axe label-content-name-mismatch).
- **/library:** a `LibraryHub` card grid. Cast Library is a live paper card; Wardrobe, Locations, Props and Crew are planned, not links. Cast pages gain Library breadcrumbs.
- **/profile:**
  - `ProfileView` with a centred column in the Settings rhythm: hero photo with change/drag-drop, cards, and a save bar only while dirty. A stale save asks to reload.
  - API: GET/PATCH `/me/profile` and GET/PUT `/me/profile/photo`.
  - MCP: `get_my_profile`, `update_my_profile`, `set_my_profile_photo` (151 tools).
  - The session carries `display_name`, `email` and `photo_url`.
- **m51 `20261206150000_m51_user_profiles`:**
  - `eps.user_profiles` with forced own-row RLS, owned by `eps_user_profile_owner`. (`eps_profile_owner` is the talent-profile owner from m26; the replica caught the clash.)
  - A postgres-owned `eps.profile_auth_self()` reads only the caller's own Google details.
  - The photo is a 512px WebP `bytea` on the user's own row, with no storage changes (decision below).

## Release (owner approved: apply, merge, deploy)
- **Live DB:** m51 dry run on live, rolled back. Latest was 20261206130000/94; the worker kept its 12 functions; grants as intended.
- **Applied:** with owner tool step `c13_m51` (backup `apply-migration.mjs.bak-2026-12-06-m51`, script `dryrun-m51.mjs`). History is **95**, latest **20261206150000**. m52 (prompt memory, another session) must now use previous `20261206150000`; that session has been told.
- **Git:**
  - 1a0de4cd (feature) → merges 2a49def5 (68075e73, smart blanks/m52 code) and d6df74e4 (ecf2f454, roles check redesign).
  - `cycle13/project-overview` fast-forwarded to d6df74e4 and pushed; `cycle13/topbar-profile` pushed.
- **Slides preview:** `dpl_GY16ZCG39YCbZPWYcQrnXwipBViY` (pilot-ckmbk7p69).
  - Rollback: `vc alias set everyone-presentation-pilot-nws4b16yn-muhammed-abdelrahman.vercel.app everyone-presentation-slides.vercel.app --scope muhammed-abdelrahman`
- **Staging:** `dpl_HMoS1DUYCXzs9Zu1zWxkQog7xWLZ` (pilot-p6njsgoeb).
  - Rollback: `vc alias set everyone-presentation-pilot-rhnqvwxya-muhammed-abdelrahman.vercel.app everyone-presentation-staging.vercel.app --scope muhammed-abdelrahman`
- Receipt: `tracking/evidence/m07/controlled-pilot/2026-12-06T03-50-14-266Z-7e4b991a-web-source.json` (671 files, 0 private hits).
- **Smoke, signed out, both sites:** `/` 307, `/library` 200, `/profile` 200, `/api/session` 200; `/api/v1/me/profile` and the photo route answer 401 AUTH_REQUIRED.

## Evidence
- tsc and lint clean; MCP parity 151/151.
- Unit 720/721: auth-sign-in fails identically on the base.
- Contracts 13/13; profile server tests 6/6.
- m51 replica (`eps-c11-hidden-base:m48` + m49 + m50 + m51) 29/29; second apply refused.
- e2e: frame-ui 6/6, library-hub 2/2, profile-ui 3/3, home-ui and project-invitations pass.
- Six cycle7-review-fixes/foundation e2e tests fail identically on untouched base c2d57004 (stale selectors from earlier redesigns). Not caused by this change.

## Not verified yet
- **Signed-in on the hosted sites:** Google prefill, saving, photo upload, Google picture proxy and the top-bar avatar after a save.

## Next exact action
- Owner signs in on the slides preview and checks /profile (edit, save, change photo) and the top bar at desktop and phone widths.
