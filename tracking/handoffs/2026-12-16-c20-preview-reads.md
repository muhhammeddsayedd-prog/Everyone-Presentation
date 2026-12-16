# 2026-12-16 c20 preview reads — slide preview of large projects

## Problem
Floward NY – All Selections 3 (154 people, 44 slides) in the slide editor showed
"100 profiles or introductions could not be read" and "126 images could not be opened".

## Causes
- c17 group reads (m80) were all-or-nothing: one failed call of 100 people left 100 out. The video-list call (every
  tape and frame for 100 people) most likely ran past its 8 s statement budget; a single unreadable row would fail it too.
- The stage requested every picture at once through the app routes (server download per picture), with one shared
  30 s clock and no retry; it never used the c17 signed Storage links. Every deck change re-fetched all pictures.

## Fix (c20/preview-reads 1c9dd31a, from c19/agent-speed f60d5b89)
- candidate-batch.ts: failed groups split in half, one by one below 12 people; 401/403 not split; video lists 25 per call.
- central candidates.ts: an unreadable batch row marks only that person missing (count-only log line).
- EditorialSlide.tsx: 8 pictures at a time, own 30 s clock, one retry, shown as they arrive, kept across deck changes.
- useStageDeck.ts: pictures from signed links (POST /api/v1/media/sign), app route as fallback (refused, failed, non-image).
- No migration.

## Checks
Unit 1100/1100 (branch), 1139/1139 (merged), typecheck, lint, new tests/server/c20-preview-reads.test.ts 3/3,
Playwright stage specs 60/60.

## Release (owner: "Yes go ahead")
- Release branch c20/previews = edc81511 (the build live on previews, c18 intake) + c20/preview-reads. The server-info
  migration list conflict was resolved in time order (m87 20261217150000 between c18 140000 and 160000).
- slides dpl via pilot-j0uuk9rb1 (rollback pilot-dryva85uv); staging pilot-13i0tvzl6 (rollback pilot-pft2ooqru).
- Smoke: / 307, API 401, /mcp 401 on both.
- Production web unchanged (pilot-7qhllj4np). Not pushed.

## Next
1. Owner opens Floward NY – All Selections 3 on slides; both messages should be gone (a real unreadable person would
   show as "1 profile or introduction could not be read").
2. With owner yes: production from c20/previews (it holds c18 intake + c19 + this fix).
