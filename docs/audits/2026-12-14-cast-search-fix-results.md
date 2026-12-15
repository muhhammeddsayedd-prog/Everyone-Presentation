# Cast search fix — results (c17)

Branch `c17/cast-search-fix` (from `c16/library-frames-preview` @ c7212709). Follows the read-only audit
`2026-12-14-match-names-and-library-speed.md`. Nothing here is applied to production; every number below is from a
local Docker replica (m76 schema plus a name-only snapshot of the live cast: 6,856 profiles; tapes, photos and
attributes as counts only, no personal details).

Status: **Parts A, B and C (C1, C4) built and tested on the replica; Part D merge tooling tested on the replica.**
Nothing is pushed, deployed or applied live.

## Part A — the search

### What changed

| Migration | What it does |
|---|---|
| `20261215100000_m77a_pg_trgm` | `create extension pg_trgm` in `extensions`. Optional: the search works without it (spelling recall uses a vocabulary table instead). |
| `20261215110000_m77_cast_search_score` | Scored matcher, confidence, duplicate groups, cursor v3, `match` + `other_profiles` on each result, `possible_duplicate` and the duplicate list on the same groups. |
| `20261215120000_m78_cast_library_speed` | Page cards built at once, "reviewed" worked out once, one-pass facet counts, `cast_attributes_read` with `(select has_capability(...))`, 15 s budgets. Same responses. |

- **Score and reason (A1).** Each result has `match {tier, score 0–1, reason, duplicate_group, confidence}`. Order:
  tier, then same word order before reordered, then score, then newest. Reasons: exact, alias, spelling, arabic,
  sounds_like, casting_id, text. Signals: whole-name and word similarity after Al/El/Abd handling (an edit distance
  where a vowel change costs less), a bonus for words in the same order, a small penalty for extra words, and trigram overlap.
  The consonant key only finds candidates and never scores them, so Mohamed and Mahmoud no longer tie.
- **Confidence.** `matched` only for the top person, and only when every typed word matched strongly in order from the
  first name, the score is ≥ 0.85, and no other person matching every word scores within 0.24 of it. A namesake
  stored only in Arabic (or only in English) that sounds the same also blocks it. `check` when the score is ≥ 0.45.
  Otherwise `not_found`.
- **Duplicate groups (A2).** A group is one of:
  - the same folded name, the same gender and an overlapping age band;
  - the same supplied casting ID.
  
  Profiles marked "Different person" are never grouped. Results show one row per group, and the representative is
  the reviewed profile, then the one with the most tapes, then the newest. `possible_duplicate` and the duplicate
  list on a profile use the same rule.
- **Gaps (A3).**
  - `search_match` is filled for every name hit.
  - The cursor carries the tier and score.
  - The slide picker passes `name_ar`.
  - The TypeScript mirror in `packages/domain/src/name-search.ts` matches the SQL to 1e-6 on the shared cases.
  - `find_people` returns `match` and `other_profiles`.
- **UI (A5).** Library cards, list rows and the slide picker show the database's reason ("Similar spelling",
  "Sounds like", "Arabic name") and "2 profiles". In the Library, "2 profiles" links to the profile's "Same person?"
  section.

### Accuracy (230-name Floward NY deck; 145 names have an expected profile)

| | Before (m76) | m77/m78 with pg_trgm | m77/m78 without pg_trgm |
|---|---|---|---|
| Right group first | 136/145 (93.8%) | **141/145 (97.2%)** | 140/145 (96.6%) |
| Right profile first | 125/145 | 134/145 | — |
| Right group in top 3 | — | 145/145 | 144/145 |
| Confident (safe to cast without a look) | 44/145 (30.3%) | **69/145 (47.6%)** | 78/145 (53.8%) |
| Confident but wrong | 0 | **0** | **0** |
| Search time, mean / max (limit 10) | 185 / 410 ms | 211 / 467 ms | — |

`npm run test:search-accuracy` is the gate. It fails when confident-wrong > 0 or first place < 95%.

The confident share falls short of the prompt's 70%, and this is deliberate. With the 0-wrong rule (owner's
choice), the rest stay at `check` because a namesake scores too close or the data is ambiguous. Four names are not
first, and all four are data problems for Part D:

- مارينا ايمن: the expected profile has no Arabic name.
- وسام اشرف: two probable duplicate profiles (7dd90d43 / 839f3385), and 7dd90d43 has Latin text in `name_ar`.
- Ibrahim El Gamal: two close profiles.
- Body Rezk: 2c58ef3c "Body Rizk" and 8faaf868 "Body Rizk Ali" are probably the same person.

### Speed (replica, signed-in reader)

| Call | m76 | m77 + m78 |
|---|---|---|
| Library page of 48, no search | 0.76 s | 0.36 s |
| Search "mohamed" (1,960 hits), 48 | 0.86 s | 0.78 s |
| Search "ahmed hamad", 48 | 0.86 s | 0.59 s |
| Facet counts, no filter | 1.3–1.6 s | 0.39 s |

Where the time went:
- **Page cards:** about 15 ms per row, because each row ran its own queries and re-checked every policy, and
  `cast_is_reviewed` hashed the facts three times. Building the page in one statement fixes both.
- **Facets:** 38 facets × every person were tested twice, about 260,000 tests. Now everyone who fails no facet filter
  is counted in one pass, and anyone else takes the old path, so the result is the same. m78's readback compares both
  on the database's own data before it commits.
- **Name scoring:** for a very common first name (1,960 hits), about 310 ms goes on aligning 3,483 name variants and
  130 ms on the old ranked matcher. Part B needs a cheaper set-based core, and the single search will reuse it.

Not changed (a later candidate): many other policies call `has_capability(...)` without `(select ...)`, for example
`media_assets.candidate_upload_assets_read`, which the photo pick reads. The prompt asked only for
`cast_attributes_read`.

### Tests (replica)

- `tests/db/c17/name-match.sql`: 106 checks, synthetic names. Covers scoring parity, edges, groups, confidence,
  paging, triggers, the duplicate flag and list, grants and the budget.
- `tests/db/c17/library-speed.sql`: 25 checks. Page cards equal per-row cards; facets equal the old counts under
  6 filters × 3 searches; privileges, budgets and the policy.
- These pass on m78: `wp-f/smart-search` (719), `cycle15/search-speed` (11), `cycle15/cast-lanes-fit` (35),
  `cycle7/c8-library-search-speed` (36) and `cycle7/a4-appearance`. The c8 and cast-lanes duplicate checks follow
  the m77 rule when it is present and still pass on m76.
- `npm run test:unit`, typecheck and lint pass. Playwright: `cast-search-match` (new), `live-search-ui`,
  `project-cast-panel`, `slide-editor-cast` and `candidate-pagination-ui`, 28 tests, all passed.

### Apply and rollback (when approved)

| Migration | Replica time | Rollback |
|---|---|---|
| m77a | < 1 s | `drop extension pg_trgm` (nothing else uses it). |
| m77 | ~15 s (backfills keys, edges and vocabulary for 6.9k profiles) | Forward fix: restore the m76 bodies (md5 in the header), drop the trigger, functions, tables and new columns. All additive. |
| m78 | ~25 s (includes the readback) | Forward fix: restore the m77 bodies (md5 in the header), the old policy and settings; drop the two new functions. |

The live history guard expects m77a next after `20261214120000` (m76).
| m79 | ~24 s | Drop `eps_search_candidates_batch` and its helpers (nothing else calls them). |
| m80 | < 1 s | Drop `eps_get_candidates`, `eps_get_candidates_media` and `eps.cast_batch_ids` (new, read-only). |

## Part B — a list of names on the existing tools

- **m79** `eps_search_candidates_batch(names, options)`: up to 100 names, set-based, at most 3 groups per name.
  Hints (gender, age, casting id, role) only exclude, and say why. Keeps `cast.read`, the internal-library check, RLS and
  its own time budget.
- **HTTP**: `POST /api/v1/candidates/search-batch` and `GET /candidates?names=<JSON>`. Answers 413 above 100 names.
- **MCP**: `find_people` and `search_candidates` take `names`. Each name comes back as matched (safe to cast), check
  (show a person or a contact sheet) or not found (leave it empty). The casting skill has a "Find a list of names"
  section.
- **B4 on the replica**: the 230-name deck takes 3 calls (3.4 s, 3.6 s, 1.1 s). All 230 answers equal the single
  search. 12 parallel batch calls gave no time-outs (57014). `tests/db/c17/search-batch.sql`: 57 checks.

## Part C — Library and project loading

**What the HARs showed** (slides preview, signed in; only paths, status codes and timings were read):
- Library opened on its own: 59 requests, no 429. The list and facet calls each waited about 3 s on the server;
  21 photos took about 1.1 s each; photos appeared about 4.4 s after opening.
- A 142-person project page: 550 requests over 88 s, no 429. `WorkspaceDraftProvider` made
  142 `GET /candidates/:id` and 128 `GET /candidates/:id/media` (8 at a time, seconds 7–19). Then 142 photos started
  at once (median 3.3 s, max 7 s). This is the request burst the audit saw.

**Built:**
- **C1, m80 + client batcher.** `GET /candidates?ids=` and `GET /candidate-media?candidate_ids=` (1–100 ids, the same
  access check, `missing` lists unknown ids). The browser's `candidate-batch.ts` sends the ids asked for at the same
  moment together, keeps answers for 30 s, and clears them on any change. On a server without the routes it falls back
  to one-by-one reads. Project pages, the casting board, the slide editor pool, profile labels, Claude prompts, upload
  status and the portrait all use it. A 142-person project now makes 2 profile calls and 2 video calls instead of 270.
- **C4.** Photo and frame responses are cached `private, max-age=31536000, immutable` (asset ids never change
  content). Repeat views and other pages make no photo requests. Trade-off: a browser keeps a picture it has already
  shown after access to it is removed. It is private to that browser and never shared.

**Not built:**
- **C2** (6 photos at a time plus a retry on 429): neither HAR shows a 429.
- **C3** (separate media rate limit): same reason.
- **The photo route was ~1 s a photo on the server**: sign-in, capabilities, the asset read, storage info, download,
  sha256. Built as C6 (owner OK, 2026-12-15), below.
- **Follow-ups seen in the HAR:** 36 per-role `/roles/:id/slots` calls and 14 `portrait-framing` POSTs on project open.

**C6, signed picture links (owner OK 2026-12-15; no migration):**
- `POST /api/v1/media/sign` takes `{frames, photos}`, 1–100 ids in all, and returns 6-hour signed Storage links.
- Each id is authorized as the caller through the same central reads as the `/content` routes (cast.read). Ids the
  caller cannot see come back under `missing`. One Storage call per bucket signs them all, and the links must point at
  this project's Storage.
- `SignedImg` replaces `<img>` for frames and archive photos: cards, project pictures, the slide editor pool and tray,
  profile video posters and appearance thumbnails.
  - Pictures shown together are signed in one call.
  - Links are kept in the tab (sessionStorage) until 30 minutes before they expire, and cleared on sign-out.
  - Fallback to the `/content` URL when the route is missing (older server) or a signed link fails to load.
- **Trade-offs:**
  - A signed link works for anyone holding it until it expires (6 h max), like video playback links.
  - Pictures loaded through signed links skip the server's per-request sha256/JPEG check. Storage serves the file the
    worker wrote and verified. The `/content` routes, which Claude, guests, PDF and PowerPoint use, keep the check.
- Logos and supporting files still use their `/content` routes.
- **Not verified yet:** real signed links in a browser against live Storage. The e2e mocks do not answer the signing
  route, so they exercise the fallback. This needs a preview deployment.

**Tests:**
- `tests/server/c17-signed-images.test.ts`: the handler (limits, missing, no-store) and the browser signer (one call
  per 100, kept, fallback).
- Central: `signFrames` and `signCandidatePhotos` sign in one Storage call, never download, and refuse foreign links,
  extra parameters, other actors and assets that are not ready.
- `tests/db/c17/batch-reads.sql`: 25 checks, passing on the snapshot replica, the no-trgm replica and the empty
  base. Batch rows equal the single reads.
- Reads of 100 random people: profiles 270–490 ms, videos 88–118 ms.
- `tests/server/c17-batch-reads.test.ts`: 5 tests.
- Unit tests: 1049/1049; central 239/239; contracts 13/13; parity PASS.
- Playwright: the 28 affected specs (139 tests) all pass, with C6 in place as well. The first run had 7 failures: a server answering `?ids=` with a plain Library page was read as "not found". Fixed: such answers fall back to one-by-one reads.

## Part D — data cleanup

Review files are in `tmp/cast-cleanup/` (git-ignored; candidate id plus name only), from
`tools/c17-cleanup-dry-run.mjs`:
- **Duplicates:** 277 groups; 19 certain links, 250 likely, 95 for a person to check.
- **Names:** 944 `name_ar` fields that only copy the English name, 84 with another Latin spelling (alias first),
  77 casing/spacing fixes, 44 to check.
- **Aliases:** 46 per-person aliases, 31 optional, 10 global word pairs.

**Owner decision (2026-12-15):** approve all certain + likely duplicate links (269). The names and aliases files are
not approved yet.

**Merge tooling** (`tools/c17-merge-batches.mjs`, tested by `development/c17/merge-undo-test.sh`):
- `plan` splits the 269 links into 6 batches (50, 48, 50, 50, 50, 21) and never splits a group.
- `apply` writes one transaction per batch. Each pair goes through the normal "Link to this profile" action
  (`eps_resolve_candidate_duplicate` → `cast_link_duplicate`) as an acting staff user. A pair that is already
  linked or archived, or that fails, is skipped and reported. The single JSON row it returns holds the before and
  after state of every row a link can change: profiles, tapes, photos, labels, profile values, support files,
  project picks, assignments and slots. That row is the before-state file.
- `undo` restores those rows to their before values, moving row_version forward. It refuses to change anything if
  one of those rows changed again after the merge, and it never deletes a row. There is no unlink function in the
  app, so this is the undo.

**Replica results** (snapshot replica plus a synthetic project where a duplicate pair shares a slot and a third person
sits in another):

| Batch | Links | Apply | Undo | After undo | Re-apply |
|---|---|---|---|---|---|
| 1 | 50 | 6.9 s | 6.6 s | identical | 50 linked |
| 2 | 48 | 7.7 s | 7.1 s | identical | 48 linked |
| 3 | 50 | 6.5 s | 6.7 s | identical | 50 linked |
| 4 | 50 | 7.5 s | 7.9 s | identical | 50 linked |
| 5 | 50 | 7.6 s | 7.2 s | identical | 50 linked |
| 6 | 21 | 3.3 s | 3.4 s | identical | 21 linked |

"Identical" means every row of those people and their projects matches the before state, including search keys and
duplicate edges (row_version and updated_at aside). The undo also refused, and changed nothing, when one profile had
been edited after the merge.

**Live apply (2026-12-15, owner's yes, recorded under his @everyone.film staff account):**
1. A rehearsal of batch 1 on live ended in a rollback: 50 linked, 0 skipped, 24 s, nothing kept.
2. All 6 batches were applied: 269 linked, 0 skipped, 12–21 s each.
3. **12 groups were wrong (28 links).** In each, a group tape shared by two different people chained a cluster of
   names onto another person's profile (for example "Seif Hisham Anwar" into "Maya Thabet"). The review file had
   classed them "certain". The rerun accuracy check exposed it.
4. With the owner's OK, batches 6 → 2 were undone, newest first; all 219 links were restored.
   - The undo now compares row content and ignores row_version/updated_at. A later batch's undo bumps those without
     changing anything else.
   - Undo files now carry only the rows the merge changed, because the database API rejects files over ~3 MB.
5. The 191 correct links from batches 2–6 were re-applied as batches 7–10 (50, 50, 50, 41; 0 skipped, ~17 s each).
   - The wrong pairs are listed in `tmp/cast-cleanup/merge/wrong-links.csv`.
   - The same-name sub-groups inside them (for example three "Doris Ghali/Ghaly" profiles) are left for review.
6. **Live result:** 258 linked profiles (17 before + 50 + 191); 6,596 active profiles.
   - Rollback per batch: `tmp/cast-cleanup/merge/undo-01.sql`, `undo-07.sql` to `undo-10.sql`, run newest first.
   - Before/after state: `result-NN.json`.

**D4, the accuracy check after the merges** (a replica in the same state; the check now follows links):
- Right person first: 138/145 (95.2%).
- Confidently wrong: 0.
- Confident: 70/145.
- The gate passes.
- Three names rank lower than before: Amal Hammam, يحيي زكريا, وليد ابو زيد. Linking keeps the newer profile's spelling
  (newest wins for facts staff did not type), so the kept profile lost the searched spelling. The names/aliases
  review can restore it.

**Rule fix still to do:** in the dry run, a shared file must never join profiles whose names differ. Those groups go
to "check".

