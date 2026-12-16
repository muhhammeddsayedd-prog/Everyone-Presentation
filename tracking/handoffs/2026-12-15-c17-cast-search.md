# 2026-12-15 — c17 cast search fix (Part A done)

Branch `c17/cast-search-fix` in worktree `C:\Everyone\EPS-c17-cast-search`, from `c16/library-frames-preview` @ c7212709.
Local commits only, nothing pushed. Migrations m77a–m80 are not applied live. On 2026-12-15 c17/cast-search-fix @ cf52c6af was deployed to the slides preview only, as dpl_GgvE6FjMpiDU98Q71jPNGFH87Yv7 (everyone-presentation-pilot-3822anmtl). The migrations are missing live, so batch reads answer 501 and the browser reads people one by one. The rollback is `vercel alias set everyone-presentation-pilot-rof3vm1i5-muhammed-abdelrahman.vercel.app everyone-presentation-slides.vercel.app` (dpl_ciutSfvk). Smoke check: /sign-in returned 200. Still to do: the owner signs in and confirms that photos load through signed links and that project pages list their people.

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
    - `eps-c17-merge`: snapshot + m77a–m80 with the 269 links applied (test copy).
- **Database tests** run as supabase_admin:
  `docker exec -i -u postgres <c> psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q < tests/db/...`.
- **Accuracy gate:** `npm run test:search-accuracy` (container `eps-c17-m77`).
- **After editing m77**, run `python development/c17/build-m78-search.py` and refresh m78's md5 pin of the m77 search
  body.

## Parts B–D (later on 2026-12-15)

- **B:** m79 `eps_search_candidates_batch`; POST `/candidates/search-batch`; `names` on find_people / search_candidates. Committed f61e64e3 and 8dd12870.
- **C:** m80 `eps_get_candidates` / `eps_get_candidates_media` (≤100 ids). `apps/web/components/candidate-batch.ts` coalesces per-person reads. It falls back to single reads when the server's answer has no `missing` list: the e2e mocks answer `?ids=` with a plain Library page. Photo responses are `private, max-age=31536000, immutable`.
- **D:** `tools/c17-cleanup-dry-run.mjs` writes the review files. `tools/c17-merge-batches.mjs plan | apply | undo` covers the 269 approved links. Test it with `development/c17/merge-undo-test.sh <container> <batch>` on a fresh replica (`eps-c17-merge` was used; it now holds all 269 links applied).
- **Live merge recipe** (only after Muhammed's yes):
  1. `node tools/c17-merge-batches.mjs apply --batch N --actor <staff user id> --run <date-id>`.
  2. Run `apply-NN.sql` against live as postgres and save its one output row as `tmp/cast-cleanup/merge/result-NN.json`.
  3. Undo, if needed: `undo --result result-NN.json`, then run `undo-NN.sql`.
  4. Rerun the A6 gate (D4) afterwards.

## Next exact action

1. Muhammed: yes or no for the live merge batches (and which staff user acts). Yes or no for C6 signed photo URLs. Review names-review.csv and aliases-review.csv.
2. Releasing the migrations m77a, m77, m78, m79 and m80 needs his explicit yes. The list, times and rollbacks are in the results doc.
3. Follow-ups: per-role slots calls and portrait-framing POSTs on project open.

## Cleanup at the very end

- Delete `.local/c17-snapshot/people.json` and `.local/c17-proto`.
- Remove the images `eps-c17-snapshot:m76` and `eps-c17-base:m76`, and every `eps-c17-*` container.

## 2026-12-16 RELEASED to production (owner's full approval)

- c17 now holds the live m74/m75 migration files (cherry-picked 309ce7ff, 6f3dde8f, f514b3b5; bytes equal the live pins).
  Gates at f514b3b5: typecheck 0, unit 1049/1049, contracts 13/13.
- Live DB: m77a, m77, m78, m79, m80 applied with the owner tool steps `c17_m77a` … `c17_m80` (bytes pinned; tool backup
  `apply-migration.mjs.bak-2026-12-16-c17`). History 130, head 20261215140000. m77 took 11 s. Read-only check: the four new
  functions exist and pg_trgm is on. m71 (template 1.4.7) is still NOT live, as before.
- Stage receipt `2026-12-16T12-14-39-563Z-4b13475e` (800 files, 0 private hits; private copies deleted).
- Production web: dpl_G2c1EJA9o7b9U5TBC7qsmcvFNuHS (pilot-4uyvab0ox). Rollback:
  `vercel alias set everyone-presentation-pilot-k9my3ddqa-muhammed-abdelrahman.vercel.app everyone-presentation-pilot.vercel.app` (dpl_29MNKpb8).
  This also takes cycle15/owner-review, c16 frame-zero and the invitee fix to production for the first time.
- Slides: pilot-86bamp08x (rollback pilot-3822anmtl). Staging: pilot-5xh9k3yiy (rollback pilot-3membaxbf). Both with the
  per-host MCP and APP_BASE_URL overrides.
- Smoke: prod `/` 307, `/sign-in` 200, `/mcp` 401 with its own protected-resource URL; slides and staging the same.
- Live MCP check (claude.ai connector, read only): find_people names on Floward NY – All Selections: "Zeyad Aly Adel" →
  matched Ziad Ali Adel (spelling), Arabic "اشرف عزب" → matched Ashraf Azab, "Asser Emad" → check (two child profiles),
  a made-up name → not_found.
- Duplicates (S6 of the agent-speed plan): of the 24 Floward NY deck people with duplicate profiles, 15 of 25 extra
  profiles are linked on live; 10 people still have a second profile. Fresh review of remaining groups:
  `tmp/cast-cleanup/review-2026-12-16/duplicates-review.csv` (67 groups, 190 rows; 7 groups touch the deck; groups with
  different names joined only by a shared tape moved to check). Waiting for the owner's yes per row.
