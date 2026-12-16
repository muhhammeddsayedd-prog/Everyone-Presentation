# c19 search load: measurements and the per-account search limit (S2)

Date: 2026-12-16. Branch `c19/search`. Migrations `20261216190000` (S2) and `20261216210000` (S7), replica only; nothing
was applied live. All numbers below are aggregates. No names or profile data were recorded.

## What went wrong

On 16 Dec four agents shared one Studio account and sent up to 12 Cast Library searches at once. The database timed
some of them out with SQLSTATE 57014 (statement timeout). The caller saw `DEPENDENCY_UNAVAILABLE`, with no advice on
how long to wait.

## Live database (read-only queries only)

| Measure | Value |
|---|---|
| Profiles | 6,856 |
| `max_connections` / in use at the time of reading | 60 / 51 |
| `statement_timeout`: authenticated, authenticator, anon | 8 s, 8 s, 3 s |
| PostgREST search calls in `pg_stat_statements` | 18 calls, mean 384 ms, max 706 ms |
| md5 of the 8 search functions | identical to the replica (all generator pins checked) |

`EXPLAIN` of `eps.cast_library_scored` on the live database was refused (42501 for the read-only role), so the plan
evidence comes from the replica with `auto_explain`.

## Replica (24-CPU Docker host, shared with other projects' containers)

Tool: `node tools/c19-search-load.mjs --container <c> --rounds 3`. Each call runs on its own psql connection with
`statement_timeout` 8 s, as one account (the c17 reader), like several agents on one login. "Wall" includes about
0.3–0.5 s of `docker exec` overhead. "Server" is the time measured inside the database.

### One search at a time (230-name deck, before S2)

- Single search: average 290 ms, p50 261 ms, p95 514 ms, max 864 ms. The scorer accounts for an average of 225 ms and a p95 of 393 ms.
- `auto_explain`: about 300 ms of a 430 ms search is spent in `eps.cast_library_ranked`, which evaluates the tier
  expression for every one of the 6,856 rows. Tier 5 already uses `search_text` (c15).
- This was **not optimised** in c19: changing the ranking risks the accuracy gate. The limit below removes the overload
  instead. A later change could reach tiers 0–4 through `candidate_name_keys` first, as the batch scorer does.

### Concurrency

| Run | Phase | Calls | OK | 57014 | Rate limited | Queued | Wall p50 / p95 | Server p50 / p95 |
|---|---|---|---|---|---|---|---|---|
| Before (m80, busy host) | 20 single searches at once | 60 | 60 | 0 | 0 | 0 | 2,123 / 3,205 ms | 1,195 / 1,997 ms |
| Before (m80, busy host) | 6 lists of 40 names at once | 18 | 18 | 0 | 0 | 0 | 2,973 / 5,280 ms | 2,577 / 4,856 ms |
| Before (m80, quiet host) | 20 single searches at once | 60 | 60 | 0 | 0 | 0 | 1,052 / 1,231 ms | 592 / 763 ms |
| Before (m80, quiet host) | 6 lists of 40 names at once | 18 | 18 | 0 | 0 | 0 | 2,064 / 2,579 ms | 1,774 / 2,333 ms |
| After (S2 + S7, quiet host) | 20 single searches at once | 60 | 60 | 0 | 0 | 42 | 1,480 / 2,623 ms | 430 / 638 ms |
| After (S2 + S7, quiet host) | 6 lists of 40 names at once | 18 | 18 | 0 | 0 | 0 | 1,989 / 2,638 ms | 1,619 / 2,409 ms |

The host's load from other projects changed during the day. Compare rows from the same host state: the two "quiet host"
runs were taken back to back.

How to read the results:

- **The limit caps database work.** With 20 searches from one account, at most 6 run at once. The rest wait their turn:
  42 of 60 calls were queued at least once. Each search then costs less inside the database (p95 638 ms against
  763 ms). The caller waits longer instead (wall p95 2.6 s against 1.2 s on a quiet host), but nothing times out. On a
  busy host the unlimited version reached a server p95 of 2.0 s per search.
- **No 57014s and no `RATE_LIMITED` in any run.** The local queue never had to give up within its 2.5 s wait.
- **List searches are unchanged.** Six lists hold six slots, so they never queue. Their server time is the same as
  before; S7 adds an empty alias branch that costs nothing measurable.
- **Batch scorer alone:** 100 names took about 1.8–2.0 s before and after S7. The full list RPC took about 3.0–3.3 s
  before and 2.9–3.5 s after.

### Gates on the final migration files (fresh m80 replica + both c19 files)

- `match-names-eval --gate`: passed. Matched 69/145, 0 ambiguous, 0 confident-wrong, confidence levels check 122 /
  matched 69 / not_found 39, the same as c17.
- `match-names-batch-eval --gate`: passed. 230/230 answers are the same as the single search, with 0 timeouts. The
  gate's concurrent phase (12 list calls and 12 library calls from one account) now queues behind the 6 slots. Its
  `list_call_ms_max` includes that queueing; the tool retries `SEARCH_BUSY` like the server does.
  One earlier run on the busy host failed the 5 s single-call threshold (9.1 s). Run straight away on the m80 base, the
  same gate also exceeded 5 s. On the quiet host, both passed (max 3.7–4.0 s). The cause was the host, not the change.
- SQL: `tests/db/c19/search-slots.sql` passed (24 checks), as did `tests/db/c19/name-aliases.sql` (54 checks). The c17
  regression files also passed: batch-reads 25, library-speed 25, name-match 106 and search-batch 57 checks.

## Design: why database slots plus a short local queue

The web app runs on Vercel serverless functions. Several instances serve one account, and each instance can be frozen
or killed at any moment. An in-memory limit alone cannot hold across instances. A table of "running" rows would leak a
row whenever an instance died mid-call.

- **Database slots (`eps.cast_search_slot`, m 20261216190000).** Every Cast Library search (single and list) first
  takes one of 6 transaction-level advisory locks keyed on the account (`pg_try_advisory_xact_lock`). The limit
  therefore holds across every instance. The lock goes away when the transaction ends: commit, error, statement
  timeout, or a dropped connection. Nothing can leak. Taking a lock costs microseconds, and a seventh search is refused
  at once with `SEARCH_BUSY` before any search work starts.
  - Locks are re-entrant within one session, so a session that already holds a slot never blocks itself.
  - Accounts without a user id (service jobs) are not limited.
- **Local queue (`packages/central/src/search-gate.ts`).** Each instance sends at most 6 searches per account at once.
  Extra calls wait first come, first served, holding no database connection. A call the database still refuses because
  another instance holds the slots waits 150–400 ms (jittered) and tries again. A call that has not started within
  2.5 s gets `RATE_LIMITED` (429) with `details.retry_after_seconds` (2–5 s, jittered), `reason_code:
  SEARCH_CONCURRENCY` and a `Retry-After` header.
- **Why 6.** The pool has 60 connections, and 51 were in use when we read it. Six searches per account keep one busy
  account from taking a large share of the free connections and CPU. Six also matches `find_people role_ids`, which
  sends up to 6 role searches at once.
- **57014 is now `DATABASE_BUSY`** (503, retryable). It comes with `details.retry_after_seconds` 2–5 s (jittered so callers
  that failed together don't retry together) and a `Retry-After` header. The MCP journey layer still retries a 57014
  once, then answers `DATABASE_BUSY` with the wait.

## Not done here

- `eps.cast_library_ranked` still evaluates tiers for every row (see above).
- No load test through the deployed API (`--api` mode exists in the tool, but no deployment or live write was allowed).
- `EXPLAIN` on the live database was not permitted for the read-only role.
