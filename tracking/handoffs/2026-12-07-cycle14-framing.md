# 2026-12-07 — Cycle 14 Agent 1: framing (portrait_framing / detect_subjects)

Branch `cycle14/fix-framing` (worktree `D:/Everyone/Presentation/EPS-c14/framing`), based on 7ca71c3e. Not pushed.

## Cause (live, read-only evidence)

Failed framing jobs had empty details and the stored message was the database's catch-all text, not the worker's own text. They were not a detector or sandbox fault:

| portrait_framing jobs (live, 2026-12-07) | count | frozen native image | window (UTC) |
|---|---|---|---|
| succeeded | 26 / 4 / 12 / 62 | d6086c34 / a79fc0fb / f4301b25 / 70d37181 | 11-29 … 12-06 15:55 |
| failed `PROCESSING_FAILED`, details `{}` | 223 | 70d37181 (= `portrait_framing_config`) | 12-06 16:43 … 12-07 00:49 |

- **12-06 16:27:28Z:** the EPS-01 worker release (dpl_AUA3AhRG, native **e23f7951**; receipts in `tracking/evidence/cycle13/worker-release-eps01`, commit 8c136ee6) resumed.
  - Its `worker_rollout.py pin` step moves **only** `eps.frame_extraction_config.native_image_id`.
  - Live now: frame pin `e23f7951…`, portrait pin still `70d37181…`.
- **From then on:** every framing job froze 70d37181 while the worker runs e23f7951.
  - The executor's guard ("worker image does not match the image frozen for this job") failed each one at once: average 1.6 s end to end, one event, no heartbeat, no sandbox run.
  - In the same hours, `review_fit` (also a sandbox task) succeeded, so the sandbox was healthy.
- **Why it was invisible:** `eps.record_framing_job_event` (m29) maps every worker code except four to `PROCESSING_FAILED`, replaces the message and drops `details`.
- **The hosted detector itself works:** 62 hosted jobs on 70d37181 succeeded on 12-06 between 04:37 and 15:55.

The hosted probe (`tools/probe-hosted-native.mjs`) was **not** extended or run, for two reasons:
- it is pinned to an old probe release, with source hashes and a lock under `.local/m07-pilot` that this worktree does not have;
- running it creates a VM in the production worker project.

The evidence above made it unnecessary.

## Changes

- **`apps/worker/src/portrait-framing-stage-executor.ts`**
  - New exported `framingFailure()` and `FRAMING_RETRYABLE_CODES`.
  - Each native, sandbox, local-container and detector code maps to its own job code, with `details.reason` (plain words) and `details.reason_code` (native code; m60 keeps it in `last_attempt_error`).
  - **Retryable:** `DEPENDENCY_UNAVAILABLE` (picture read), `DETECTOR_BUSY` (NATIVE_BUSY / VIDEO_PREPARATION_BUSY), `DETECTOR_TIMEOUT` (NATIVE_TIMEOUT / VIDEO_PROCESS_TIMEOUT).
  - **Permanent:** `DETECTOR_IMAGE_MISMATCH`, `DETECTOR_MODEL_INVALID`, `DETECTOR_UNAVAILABLE` ("could not start"), `SOURCE_UNREADABLE`, `RESULT_INVALID`, `DETECTOR_ISOLATION_FAILED`, `DETECTOR_OUTPUT_INVALID`, `DETECTOR_CONFIGURATION_INVALID`, `DETECTOR_CLEANUP_UNCONFIRMED`, `DETECTOR_INPUT_INVALID`, `DETECTOR_RUN_FAILED`, with `PROCESSING_FAILED` as the fallback.
  - A result whose shape does not match is now `SUBJECT_RESULT_REJECTED` → `RESULT_INVALID`.
- **`apps/worker/src/native-sandbox.ts`:** a task that used its whole time budget reports `NATIVE_TIMEOUT`. Every other code is unchanged. There is a `now` seam for tests.
- **`apps/worker/src/portrait-subject-process.mjs`:**
  - an onnxruntime load or session failure reports `SUBJECT_DETECTOR_UNAVAILABLE`;
  - codes that `portrait-subject.ts` throws as the message (e.g. `SUBJECT_IMAGE_SIZE_INVALID`) pass through instead of becoming `SUBJECT_PROCESS_FAILED`.
- **`development/editorial-template/release/worker_rollout.py`:** `pin` also sets `eps.portrait_framing_config.native_image_id` and checks it. `state` shows the portrait pin under its own key, so pause/resume is unchanged.
- **`supabase/migrations/20261207100000_m63_framing_errors.sql`**, applied after m62 / history 106:
  - **Pins:**
    - `eps.record_framing_job_event(jsonb)`: md5 **d4750d71821216a5d3faaf8d996a14ef** before, **997c9e9441df4290e1f2aeffdff93e95** after;
    - `eps.framing_error(text,boolean)`: md5 **da69aefea4d8360d71079a1da15b7280** before, **2ea7452751730d7e1eb5420490c8badd** after.
  - **`framing_error`:** same messages as before plus one per new code. `details.reason` is always set, and it is server text, never worker text.
  - **`record_framing_job_event`:**
    - the known worker code is kept, otherwise `PROCESSING_FAILED`;
    - `details.reason_code` is taken from the worker (code regex only);
    - BUSY, TIMEOUT and DEPENDENCY_UNAVAILABLE are retried within the existing 3-attempt budget, with backoff 15 s then 30 s.
  - **New trigger:** `eps.framing_follow_native_pin()` (owner eps_framing_owner, no PUBLIC execute) on `eps.frame_extraction_config`. The portrait pin follows every frame pin change.
  - **One-time realign:** portrait pin := frame pin (live: 70d37181 → e23f7951). With m63 live, framing works on the **current** worker even before the cycle 14 release.
  - **Ownership:** owner and ACL of both replaced functions are re-checked. The temporary `create on schema eps` grant needed for the owner change is revoked and checked. A second run is refused (`M63_ALREADY_APPLIED`).
- **Tests:**
  - `tests/worker/portrait-framing.test.ts`:
    - the mismatch case now expects `DETECTOR_IMAGE_MISMATCH`, and wrong order expects `RESULT_INVALID`;
    - new: mapping of every code with its reason and retry flag;
    - new: detector-process codes end to end through the executor;
    - new: a thrown NATIVE_BUSY is published as a retryable failure;
    - new: m63 text agrees with the worker (retry set, admitted codes, md5 pins, trigger).
  - `tests/worker/native-sandbox.test.ts`: NATIVE_TIMEOUT against a quick failure.

The picture agent's presets (69ffe94f) were **not** cherry-picked. Framing only writes `eps.portrait_subjects`, and the head-to-chest crop is computed from them by A2's code.

## Tests

- `node tools/run-tests.mjs tests/worker/portrait-framing.test.ts tests/worker/native-sandbox.test.ts`: 23 tests, 22 pass, 0 fail, 1 skipped (the real-model test needs a private `EPS_PORTRAIT_FIXTURE_DIR`).
- `npm run test:worker`: 332 tests, 323 pass, **1 fail**, 8 skipped.
  - The failure is `editorial-presentation.test.ts` "1.2.0 fit … 1.1.0 font set is refused".
  - It fails identically on the base with my changes stashed, so it was already there.
- `npx tsc --noEmit -p .`: the only error is the existing `tests/e2e/cast-profile-inline-video.spec.ts(114)`. None in the changed files.
- Not done: the DB test in `tests/db/cycle7/a6-portrait-framing.sql`, because there is no local database (Docker disk). It was covered by the live dry run below instead.

## Dry run (live, rolled back)

The file was m63 plus a harness. Run: `npx supabase@2.122.0 db query --linked`, starting with `begin; lock_timeout 3s; statement_timeout 60s` and ending with `rollback`. Wall clock about 7 s. The harness block took 96 ms.

- The m63 checks passed. The pins came back realigned (frame = portrait = e23f7951…).
- **Trigger:** setting the frame pin to a test value moved the portrait pin to it.
- **Job events:** one recent failed job (id not recorded) was re-queued and claimed through `eps.claim_framing_job_stage`, then given failed events:

| event sent | job afterwards |
|---|---|
| `DETECTOR_BUSY` (retryable) | queued, retry in 15 s; details `{reason, reason_code: NATIVE_BUSY}`; `last_attempt_error` kept the code on the next claim |
| `DETECTOR_IMAGE_MISMATCH` | failed, retryable false, reason given |
| bare `PROCESSING_FAILED` (old worker) | failed, with `details.reason` |
| unknown `SOMETHING_NEW` | `PROCESSING_FAILED` with `reason_code: SOMETHING_NEW`, retry refused |

- Everything was rolled back.

## Still unverified

- m63 is not live. Apply it with the owner tool step `c14_m63` (version `20261207100000`, previous `20261206231000`).
- The worker is not released. **Native + daemon rebuild needed:** `native-sandbox.ts` and `portrait-subject-process.mjs` are in the native image, and the executor is in the daemon.
- No live 10-picture batch yet.

## Steps for the orchestrator after release

1. Apply m63. It realigns the portrait pin to the frame pin. Confirm with `select f.native_image_id = c.native_image_id from eps.frame_extraction_config f, eps.portrait_framing_config c` → true.
2. Release the worker with the **merged** `worker_rollout.py`.
   - The main checkout's copy only pins frames. The m63 trigger covers that anyway, but the new `pin` postcondition also checks the portrait pin.
   - Afterwards, both pins must equal the new native digest.
3. Re-request framing for Breadfast (`request_portrait_framing`, or open the presentation).
   - Assets whose failed jobs are more than an hour old are queued again automatically.
   - Expect jobs `succeeded` and rows in `eps.portrait_subjects` for the 10 pictures.
   - Head-to-chest comes from A2's `cropFromSubject` / `set_picture` on those rows.
4. **Forced failure:** a picture the detector cannot decode should give `SOURCE_UNREADABLE` with `details.reason` "A picture could not be read…" and `reason_code` `SUBJECT_IMAGE_UNREADABLE`, and `retryable: false`.
   - Cheapest way to cause it: a malformed JPEG through a synthetic asset on staging.
   - Also check that `get_job` / MCP `wait_for_job` shows the reason.
