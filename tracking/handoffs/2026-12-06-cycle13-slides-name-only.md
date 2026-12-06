# 2026-12-06 — Slides print only the name (m61)

Owner request: "remove the age completely from the layout of the presentation; only the name visible on the slides. Fix in the app directly in slides and staging."
Route chosen by the owner: blank the age in the slide data (not a new template version, because the worker cannot be released while Docker is hung).

## Change (cycle13/mcp-bugfix 1f3109c6, not pushed)
- `supabase/migrations/20261206230000_m61_slides_name_only.sql`: `eps.review_snapshot_data` and `eps.review_target_context` pass the facts without `age_or_range` to `eps.review_fields`, and ignore a per-deck `age_or_range` wording. Uses exact-once needles (m28 pattern). Every template prints the name only, because 1.4.4/1.4.5 drop an absent age; 1.0–1.3 field templates now read "Not provided" for age on new versions.
- `apps/web/components/workspace/draft-review.ts`: the live preview captures the same fields.
- `apps/web/components/slide-editor/PresentationMode.tsx`: there is no "Age not provided" alert, and the caption popover edits only the Name.
- `apps/web/lib/server-info.ts`: m61 is a required migration.
- Templates are untouched. They stay hash-pinned: editing 1.4.4/1.4.5 in place broke the worker's registry check with FIT_TEMPLATE_MISMATCH, so that edit was reverted. The worker is unchanged.
- Library facts, Reviewed fingerprints, stored slide wording and saved versions are untouched.

## Live database
- Dry run on live inside a rolled-back transaction: both bodies patched, and the age field reads "Not provided".
- Applied with the owner tool, step `c13_m61` (sha 8d11e3a6…, backup `apply-migration.mjs.bak-2026-12-06-m61`). History is **105, latest 20261206230000**. A post-check confirmed both functions are patched.
- Production shares this database, so new versions generated from production also leave the age out. The production web preview still draws the age until production is redeployed.

## Web
Stage receipt `2026-12-06T15-39-04-083Z-47a82873` (714 files, 0 private hits; the private copies were deleted). Built with the per-host MCP env, APP_BASE_URL and EPS_BUILD_SHA 1f3109c6.
| Site | Deployment | Rollback |
|---|---|---|
| Slides | pilot-lzqs2g948 (dpl_A8fAt7hD) | pilot-62dn1er9g (dpl_aCn2Don5) |
| Staging | pilot-1p8t9negw (dpl_9HAMPD8C) | pilot-5b7z8ftv4 (dpl_9v2b8YBr) |
Signed-out smoke on both sites: `/` 307, `/projects` and `/api/session` 200, `/mcp` 401, and the PRM names each site's own /mcp.

## Tests
- unit 821/822. The one failure is the theme-literals guard on `styles/presentation-start.css`, which was already failing before this change.
- web tsc clean.
- e2e slide-editor-modes and slide-editor-lanes: 19/19.
- worker: unchanged by this commit. 1 failure (1.2.0 nine-font fit) was already failing on the baseline.

## Not done / next
- Already generated versions and guest links keep the age they printed. Regenerate a presentation to get a name-only PDF.
- The signed-in visual check on slides/staging has not been done.
- Production web was not redeployed.
