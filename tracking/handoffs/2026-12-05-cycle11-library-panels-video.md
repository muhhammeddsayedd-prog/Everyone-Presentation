# 2026-12-05 — Cycle 11: Cast Library page panels, toolbar and playing pictures (cycle11/slide-editor)

Owner request (message + screenshot of `/library/cast`):
1. No Open profile button. A click on the card text opens the profile side panel. The corner circle becomes an animated + / −: + puts the profile into the minimized panels, − closes it.
2. The toolbar is one row: a wide search, Filters, Add manually (plus icon only), Grid/List.
3. Every picture plays its video muted by default, with mute/unmute bottom right. A click on the picture pauses it.

Plan: `C:\Users\iway\.claude\plans\pasted-content-id-513c-cast-l-swift-elephant-of-f9307c82-0466-4c1b-b50a-7edcdd07b247.md`.
The details are in `docs/frontend/IMPLEMENTATION_RECORD.md` ("Cast Library page: profile panels…").

## Choices made without asking
- Only cards on screen play. At most 4 link requests run at once.
- Only one card is heard at a time.
- With reduced motion the videos wait for a click.
- List rows have no speaker button, because they are too small.
- The panel footer links to the full profile page.
- The workspace's embedded Library picker is unchanged.

## Status: implemented_unverified (synthetic e2e green; real video needs the owner signed in)
Client-only: no migration, API or MCP change.

## Next
1. The owner checks `/library/cast` signed in, with real videos (playback links, autoplay, sound).
2. If the many playback requests are too heavy on real data, add the preview asset id to the search row. That needs a cast_library_dto migration, so it was not done here.
