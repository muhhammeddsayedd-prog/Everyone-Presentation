# 2026-12-15 — c17 cast search fix (Part A done)

Branch `c17/cast-search-fix` in worktree `C:\Everyone\EPS-c17-cast-search`, from `c16/library-frames-preview` @ c7212709.
Local commits only. Nothing pushed, deployed or applied live.

## Done (Part A)

| Commit | What |
|---|---|
| 0dd535be | Floward NY 230-name fixture (ids only); `tmp/` ignored |
| 95489d64 | Replica snapshot loader + `tools/match-names-eval.mjs` |
| dc7e9e78 | m77a (pg_trgm), m77 scored search, confidence, duplicate groups, TS mirror, gate |
| 02e2f8a1 | API/MCP: `match`, `other_profiles` (contracts regenerated, parity PASS) |
| fc30a5bd | `possible_duplicate` and the duplicate list on the same groups; fold keeps digits |
| 6d41745a | UI: reason notes and "2 profiles" in the Library and the slide picker |
| 52326557 | m78 Library speed (page rows at once, one-pass facets, policy, budgets) |

Results and numbers: `docs/audits/2026-12-14-cast-search-fix-results.md`.

## Replica

- **Images.**
  - `eps-c17-base:m76`: the empty m76 schema.
  - `eps-c17-snapshot:m76`: the same, plus the name-only snapshot.
- **Rebuilding.** `development/c17/fresh-replica.sh <container> [--no-trgm]` rebuilds a container and applies every
  `202612151*` migration. With `C17_IMAGE=eps-c17-base:m76` it starts from the empty schema.
- **Containers.**
  - `eps-c17-m77`: snapshot, m77a + m77 + m78.
  - `eps-c17-notrgm`: snapshot, m77 + m78, without pg_trgm.
  - `eps-c17-clean`: empty, all three.
  - `eps-c17-base76`: empty m76.
  - `eps-c17-search-replica`: snapshot m76, the baseline.
- **Database tests** run as supabase_admin:
  `docker exec -i -u postgres <c> psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q < tests/db/...`.
- **Accuracy gate:** `npm run test:search-accuracy` (container `eps-c17-m77`).
- **After editing m77**, run `python development/c17/build-m78-search.py` and refresh m78's md5 pin of the m77 search
  body.

## Next exact action

1. Muhammed reviews the Part A results (check-in 3 of the plan).
2. Part B: build m79 `eps_search_candidates_batch`, set-based, up to 100 names, top 3 groups per name, with
   `excluded_by` for hints. It needs a cheaper scoring core than the single search: "mohamed" spends about 310 ms
   aligning. Then `POST /api/v1/candidates/search-batch` and the MCP `names` argument. Target: 230 names in 3 calls of
   under 5 s each.
3. Part C waits on the HAR of `/library/cast` (L1).
4. Part D: dry-run review files in `tmp/cast-cleanup/`. Known items so far:
   - dba0ffc9 and 7dd90d43 have Latin text in `name_ar`;
   - 2c58ef3c / 8faaf868 and 839f3385 / 7dd90d43 are probably the same people.

## Cleanup at the very end

- Delete `.local/c17-snapshot/people.json` and `.local/c17-proto`.
- Remove the images `eps-c17-snapshot:m76` and `eps-c17-base:m76`, and every `eps-c17-*` container.
