# 2026-12-05 — Cycle 11: Cast Library page panels, toolbar and playing pictures (cycle11/slide-editor)

Owner request (message + screenshot of `/library/cast`):
1. No Open profile button. A click on the card text opens the profile side panel. The corner circle becomes an animated + / −: + puts the profile into the minimized panels, − closes it.
2. The toolbar is one row: a wide search, Filters, Add manually (plus icon only), Grid/List.
3. Every picture plays its video muted by default, with mute/unmute bottom right. A click on the picture pauses it.

Plan: `C:\Users\iway\.claude\plans\pasted-content-id-513c-cast-l-swift-elephant-of-f9307c82-0466-4c1b-b50a-7edcdd07b247.md`.
The details are in `docs/frontend/IMPLEMENTATION_RECORD.md` ("Cast Library page: profile panels…").

## Follow-up the same day (owner)
All videos are stopped by default. A click on the picture plays it (the playback link is asked for only then), and the next click stops it. The play mark shows on hover or focus, and always on touch screens.
- Commit 441d5c0b is on the slides preview `dpl_5MZZw3nqfe2hs5t55Jngwj4SxYdc` (pilot-g3z0y6dtl).
- Stage receipt `2026-12-04T23-29-40-652Z-ef811cd9`: 0 private hits.
- Smoke: 307 / 200 / 401.
- Rollback to the autoplay build: pilot-23wezzhuz. Rollback to before this work: pilot-i0ahkmsgo.

## Choices made without asking
- Only cards on screen play. At most 4 link requests run at once.
- Only one card is heard at a time.
- With reduced motion the videos wait for a click.
- List rows have no speaker button, because they are too small.
- The panel footer links to the full profile page.
- The workspace's embedded Library picker is unchanged.

## Status: implemented_unverified (synthetic e2e green; real video needs the owner signed in)
Pushed a84f4377. The slides preview is `dpl_8c6NpiqQqsbCYGw6PQAtGDQfHPwD` (pilot-23wezzhuz) → https://everyone-presentation-slides.vercel.app. It was built from a84f4377 (which includes the other session's Settings commit 203b6864), with `APP_BASE_URL` = preview origin and Generate on.
- Stage receipt `2026-12-04T23-13-17-044Z-a04593fd`: 587 files, 0 private hits. The private inputs were copied in for the stage and deleted afterwards.
- Smoke: `/` 307, `/api/session` 200, `/api/v1/settings` 401. The served CSS contains `card-video-sound`, `profile-toggle-v` and `cast-add-manual`.
- Rollback: `vc alias set everyone-presentation-pilot-i0ahkmsgo-muhammed-abdelrahman.vercel.app everyone-presentation-slides.vercel.app --scope muhammed-abdelrahman` (dpl_8fuk3Pi1, workspace bar).
- No staging alias or production change was made.
Client-only: no migration, API or MCP change.

## Next
1. The owner checks `/library/cast` signed in, with real videos (playback links, autoplay, sound).
2. If the many playback requests are too heavy on real data, add the preview asset id to the search row. That needs a cast_library_dto migration, so it was not done here.

## Follow-up: card size and row height (owner, same day)
A third toolbar button sits after Filters and Add manually:
- **Grid:** Auto or 2–8 cards across, with the picture growing most.
- **List:** five row heights (Compact, Cozy, Detailed, Large, Showcase).
- Both are kept in this browser.

The details are in `docs/frontend/IMPLEMENTATION_RECORD.md` ("card size and row height").

Choices made without asking:
- Auto stays the default for the grid, and Cozy for the list.
- The detail card beside the list shows only in Compact, Cozy and Detailed.
- Phones cap at 2 across.

Release:
- Commit 849a9569 is on the slides preview `dpl_4VhCphXcgzGmwyqWyXpRbWz3rFP7` (pilot-kuiqzupm4).
- Stage receipt `2026-12-04T23-48-12-411Z-dcf2c1e8`: 591 files, 0 private hits.
- Smoke: 307 / 200 / 401. The served CSS contains `cast-size-preview` and `cast-density-skeleton`.
- Rollback: `vc alias set everyone-presentation-pilot-g3z0y6dtl-muhammed-abdelrahman.vercel.app everyone-presentation-slides.vercel.app --scope muhammed-abdelrahman`.
