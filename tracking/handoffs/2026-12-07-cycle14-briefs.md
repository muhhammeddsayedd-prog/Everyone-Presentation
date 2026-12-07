# Cycle 14 — Briefs and library ages (Agent 5), 2026-12-07

Branch `cycle14/fix-briefs` (from 7ca71c3e). Not pushed. Nothing applied live.

## 1. Brief reading "needed 3 attempts": a display artefact

**Cause.** `specs_extract` has three stages (prepare_document → extract_specs → apply_specs). Each stage claim does
`attempt = attempt + 1` (m02 `claim_specs_stage`) and never resets it, so a clean run ends at `attempt = 3`.
`wait_for_job` printed "Attempt N" whenever `attempt > 1`.

**Live evidence (read-only, rolled back).**
- Every recent `specs_extract` job (12-05 → 12-07) has `attempt = 3` and `stage_attempts = {prepare_document:1, extract_specs:1, apply_specs:1}`, with no `error` and no `last_attempt_error`.
- This includes the Breadfast workspace job `b8dd8791` (2 min 45 s) and the latest one, `69865a23` (4 min 21 s).
- `eps.job_stage_attempts` shows exactly one claim per stage for each of these jobs (stage_attempt = 1).
- `job_events` shows only heartbeats (every 20 s) and `succeeded` events. There were no failures.
- Across all 46 specs jobs, 8 had real retries:
  - 2026-10-29: 1 job, prepare_document tried 3 times.
  - 2026-11-01/02 and 2026-11-29: 6 jobs, extract_specs tried 3 times, then RETRY_EXHAUSTED. Nov 29 is the incident where OpenAI returned HTTP 200 followed by a stream error event.
  - 2026-11-05: 1 job, extract_specs tried twice.
  - None of these are recent or from Breadfast.
- **Timeouts:** n8n routing is 10 s, heartbeat 20 s, callback 15 s. None of them caused a first-attempt failure in the data, so they are unchanged. The longest extract_specs stage took about 4 minutes and heartbeats kept the lease alive.

**Fix (JS only).** `apps/web/lib/journey/jobs.ts`:
- New `jobRetries(job)`, using the stage order from the `eps.job_stage_attempts` check. Real retries = `attempt` − stages reached. A queued, not-yet-claimed next stage is not counted.
- The job object now carries `step {number, of}` and `retries` instead of the raw `attempt`.
- Summary wording:
  - "Retried N time(s) (the previous try ended with CODE)" when there were real retries.
  - "Trying again (…)" while a retry is pending.
  - Nothing for a clean run.

**Streamed OpenAI errors.** `packages/integrations/src/openai-specs.ts` has a new `streamErrorClass(code)`. It is used in `providerError` when there is no HTTP status, which is the case for an SSE `error` event: the SDK raises APIError with status undefined but keeps `code`.
- `context_length_exceeded`, `invalid_prompt`, `invalid_*` and similar → `OPENAI_REQUEST_REJECTED`, not retryable.
- `rate_limit_exceeded` → `OPENAI_RATE_LIMITED`, retryable.
- `insufficient_quota` / billing codes → `OPENAI_QUOTA_EXCEEDED`.
- `invalid_api_key` and similar → `OPENAI_ACCESS_DENIED`.
- `server_error` and similar → `OPENAI_UNAVAILABLE`, retryable.
- Unknown or invalid codes → `OPENAI_UNAVAILABLE`, as before.
- `details.provider_code` is added (a code string only, never the message).

The Nov 29 jobs' provider code can't be recovered: m60 did not exist yet and `job_events` keeps only digests.

## 2. Library ages — m67 `20261207140000_m67_search_age_reliability.sql`

- **Pins:**
  - Target: `public.eps_search_candidates(jsonb)` md5 must be `d94956fa0386be22529a5688889b54c2`. This is the m59 body, and live matches it as of 2026-12-07.
  - After replacement the body md5 must be `3068a4e11e8a21f358c78bd0b0594e0e`.
  - Owner `eps_cast_owner`, ACL `{eps_cast_owner=X/eps_cast_owner,authenticated=X/eps_cast_owner}` and security definer are all re-checked.
- **New helpers:** `eps.search_age_exact(jsonb)` and `eps.search_age_reliability(jsonb)`. They get the same grants as `eps.role_age_span`: never PUBLIC, never the worker.
- **New input keys:**
  - `exact_age_only` (bool) filters the page and `hidden_count`.
  - `age_reliability` (bool).
  - Both are added to `check_input` and removed from `base`.
- **Rows:** carry `age_kind` (exact|range|playing_age|unknown), `age_span` [min,max] or null, and `possible_minor` (span min < 18, playing-age spans included).
  - **Only when asked:** rows have these keys only when `age_reliability` or `exact_age_only` is set.
  - **Deviation from the brief:** this opt-in was added because the central `libraryDto` parser is strict (`exact()`). Rows always carrying the keys would break search on web releases already serving.
- **TypeScript plumbing:**
  - Domain `CandidateSearch` / `LibraryCandidate` / `parseCandidateSearch`.
  - Central `libraryDto`: the three keys must arrive together and be valid; they are required when asked, and every row must be `exact` under `exact_age_only`.
  - `candidates-http` query params.
- **find_people (`people.ts` — only `findPeople` and new helpers `ageInWords` / `findPeopleQuery`; `viewPerson` untouched):**
  - It always sends `age_reliability: true`, and passes `age_or_range`, `exact_age_only` and `fits_role` (as before).
  - Each person shows `age: "34 (exact)" | "25–34 (range)" | "65+ (range)" | "13–24 (playing age only)" | "Not provided"`, plus `age_kind`, `age_as_given` (the supplied text when the age is not exact) and `possible_minor: true`.
  - The summary counts exact vs range ages and warns about possible minors, telling the user to check age and guardian consent.
  - Route `/workspaces/{id}/people` accepts `age_or_range` and `exact_age_only`.
- **Contracts:** `tools/update_cycle14_briefs_contracts.py` (idempotent; two runs give byte-identical files). It covers:
  - openapi: search_candidates params, LibraryCandidate props, find_people params and description;
  - MCP catalog: search_candidates input, LibraryCandidate $defs, find_people input and description.

  `generate_runtime_contracts.py` was regenerated and `check_m07_parity.py` reports PASS.

### Dry run (live, one transaction, rolled back)
Run as a real project member (JWT claims, role authenticated). Breadfast workspace for the plain and exact searches; workspace 8f9914f9 for the role searches (its only role with cast filters). Two passes each, in ms:

| search | before m67 | after m67 |
|---|---|---|
| plain (25) | 656 / 876 | 1399 / 632 |
| role (fits) | 1109 / 1538 | 1408 / 1005 |
| age_or_range "30-40" | 2354 / 4014 | 1270 / 1237 |
| role + age_reliability | – | 1320 / 991 |
| exact_age_only | – | 2063 / 678 |
| role + exact_age_only | – | 1196 / 834 |
| age_or_range + exact_age_only | – | 1665 / 1512 |

All runs are at or under about 2 s, the same as m59; the spread is noise on a shared database.
- **No keys unless asked:** the rows of searches that did not ask carry no age keys (`keys_without_ask=0`).
- **Migration checks:** all of m67's own checks passed, including that the exact filter and the reported kind agree on every fit row.
- **Library age counts** (active people, 6,839): exact 120, range 6,716, unknown 3, playing_age 0. 1,842 are possible minors.
- **Filtered results:** an exact-age search returned 20 possible minors out of 25 rows, mostly self-tape answers such as "14 years old". With the role filter plus exact_age_only, 13 people fit and 107 are hidden.

## Tests
- `node tools/run-tests.mjs tests/server/journey.test.ts tests/server/journey-audit-fixes.test.ts tests/server/journey-bug-report.test.ts tests/server/mcp-journey.test.ts tests/server/mcp-every-tool.test.ts tests/server/candidates-http.test.ts tests/server/cycle7-a1-candidates-http.test.ts tests/server/m07-candidate-parity.test.ts tests/server/journey-briefs-ages.test.ts` → 60/60 pass. The new file `tests/server/journey-briefs-ages.test.ts` has 8 tests: jobRetries on live shapes, wait_for_job wording, ageInWords, input mapping with schema checks, findPeople output, the route, and the central parser.
- `npm run test:integrations` → 96/97. The 1 failure, "real installed SDK connection timeout class…" in `specs-sdk-errors.test.ts`, **already failed on the base commit 7ca71c3e** (checked with `git stash`). It is not caused by this change. The 9 new stream-classification cases in `specs-streaming.test.ts` pass.
- `npm run test:worker` → 329 tests: 320 pass, 1 fail, the rest skipped. The failure, "1.2.0 fit through the real stage executor…" in `tests/worker/editorial-presentation.test.ts`, **also fails on the base commit 7ca71c3e**. It is a font measurement test that this change does not touch.
- `npx tsc --noEmit -p .` → 1 error, in `tests/e2e/cast-profile-inline-video.spec.ts`, which this branch does not touch.

## Unverified / needs release
- m67 must be applied live with owner tool step `c14_m67` after 20261206231000 (history 106). It has no dependency on m63–m66 or m68.
- The find_people age fields need m67 live and the web deploy. Without m67, find_people sends `age_reliability` and the old search function rejects it with INVALID_REQUEST. **Deploy web only after m67 is live.**
- The wait_for_job wording needs the web deploy. Stream classification needs the worker release, since it lives in packages/integrations, which the worker uses.
- A brief run end to end after release has not been done: in testing, nothing could be run without a release.

## Orchestrator checks on staging after release
1. `start_presentation` with a brief → `wait_for_job`. The summary must not say "Attempt" and should end with "Reading the brief: done…". `job.retries` = 0, `job.step` = {3,3}. On the DB: `stage_attempts` all 1.
2. `find_people` on Breadfast: ages read like "25–34 (range)", and the summary has the "Ages: X exact, Y only a range…" line.
3. `find_people exact_age_only=true`: only "(exact)" ages, and the possible-minor note appears when it applies.
4. `find_people age_or_range="30-40"`: works. A `search_candidates` call without the new keys returns rows with no age keys (older clients see no change).

## Review fixes (branch `cycle14/review-briefs` from 2c75c40f)
1. **Odd age spans no longer fail a search page.**
   - **m67 (edited in place, not applied):** `eps.search_age_reliability` reports `unknown` (span null, possible_minor false) when the span is impossible: youngest < 0 (a future date of birth), youngest > 130, or youngest > oldest. It caps the oldest age at 130.
   - **m67 exact filter:** the page and hidden_count filter is now `search_age_exact(vals) and search_age_reliability(vals)->>'age_kind'='exact'`. The reliability function is declared `cost 1000` so the cheap jsonb test runs first, and the filter always agrees with the reported kind.
   - **New self-checks:** future date of birth, age_years -3 and 200, min > max, and [100,140] capped to [100,130]. A whole-library check (`M67_SPAN_OUT_OF_RANGE`) confirms every live row gets an in-range span or none. The old `M67_EXACT_DISAGREES` check was replaced, since the filter now uses the kind itself.
   - **New body md5 pin:** `50b14e89322d49510b2a817efa9afb58`. The target pin `d94956fa0386be22529a5688889b54c2` is unchanged.
   - **Central parser (`packages/central/src/candidates.ts`):** a row with a bad span becomes `{age_kind:'unknown', age_span:null, possible_minor:false}` and the rest of the page is kept. Only a broken shape still fails: a missing key, an unknown kind, or possible_minor that is not a boolean. `exact_age_only` no longer fails the page over a non-exact row.
   - **Dry run again (live, rolled back):** all m67 checks passed. Live has 0 rows with a raw `role_age_span` outside 0–130 or with min > max. Counts are unchanged: exact 120, range 6,716, unknown 3. Timings after m67, in ms:

     | search | pass 1 | pass 2 |
     |---|---|---|
     | plain | 631 | 635 |
     | role | 997 | 1027 |
     | role + age_reliability | 978 | 961 |
     | exact_age_only | 711 | 685 |
     | role + exact_age_only | 957 | 825 |
     | age_or_range | 1259 | 1466 |
     | age_or_range + exact_age_only | 1683 | 1771 |

     Before m67: plain 632–748, role 1019–1259, age_or_range 1238–1252.
2. **`jobRetries` uses `stage_attempts` when the job record has it** (sum of max(0, n-1) per stage).
   - Without it, the old rule is fixed: a queued stage with no error has not been claimed yet, so it counts `index` stages. A queued stage with an error was claimed and waits for its retry, so it counts `index + 1`.
   - Note: `get_job` (jobs_dto) does not return `stage_attempts` today, so live uses the corrected fallback. Adding it to the job record would be an eps.jobs_dto change, which I did not make.
