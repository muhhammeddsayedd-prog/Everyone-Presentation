# Cast search fix — results (c17)

Branch `c17/cast-search-fix` (from `c16/library-frames-preview` @ c7212709). Follows the read-only audit
`2026-12-14-match-names-and-library-speed.md`. Nothing here is applied to production; every number below is from a
local Docker replica (m76 schema plus a name-only snapshot of the live cast: 6,856 profiles; tapes, photos and
attributes as counts only, no personal details).

Status: **Part A built and tested on the replica.** Parts B–D to follow.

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
