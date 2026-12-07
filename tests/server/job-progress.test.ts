import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyJob, breakdownSummary, jobSnapshot, newJobTask, overallPercent, pollDelay, pruneTasks, readStoredTasks, type TrackedTask } from '../../apps/web/components/jobs/job-progress';
import type { ProcessingJob } from '../../apps/web/components/processing-view';

const jobId = '92900000-0000-4000-8000-000000000101';
const job = (patch: Partial<ProcessingJob> = {}): ProcessingJob => ({ id: jobId, workspace_id: '93900000-0000-4000-8000-000000000101', kind: 'specs_extract', status: 'running',
  stage: 'prepare_document', attempt: 1, progress_completed: 0, progress_total: 0, batch_id: null, input_asset_id: null, resource_id: null, error: null,
  row_version: 1, created_at: '2026-12-07T00:00:00Z', updated_at: '2026-12-07T00:00:00Z', ...patch } as ProcessingJob);
const tracked = (patch: Partial<TrackedTask> = {}): TrackedTask => ({ ...newJobTask({ jobId, jobKind: 'specs_extract', title: 'Breakdown', href: '/projects/p' }, 1000), ...patch });

test('a breakdown moves through named steps and only a finished job reaches 100', () => {
  assert.deepEqual(jobSnapshot(job({ status: 'queued' }), 0), { state: 'active', percent: null, step: 'Waiting to start', stepIndex: 0, stepCount: 3 });
  const reading = jobSnapshot(job({ stage: 'prepare_document' }), 5000);
  const finding = jobSnapshot(job({ stage: 'extract_specs' }), 0);
  const finding_late = jobSnapshot(job({ stage: 'extract_specs' }), 10 * 60_000);
  const creating = jobSnapshot(job({ stage: 'apply_specs' }), 0);
  assert.equal(reading.step, 'Reading document'); assert.equal(finding.step, 'Finding roles'); assert.equal(creating.step, 'Creating roles');
  assert.ok(reading.percent! > 0 && reading.percent! < finding_late.percent!);
  assert.ok(finding_late.percent! <= creating.percent!, 'easing inside a step never passes the next step');
  assert.ok(creating.percent! < 100);
  assert.equal(jobSnapshot(job({ status: 'succeeded', stage: 'apply_specs' }), 0).percent, 100);
});

test('measurable steps use the real count', () => {
  const half = jobSnapshot(job({ kind: 'frame_extract', stage: 'extract_frames', progress_completed: 5, progress_total: 10 }), 0);
  const full = jobSnapshot(job({ kind: 'frame_extract', stage: 'extract_frames', progress_completed: 10, progress_total: 10 }), 0);
  assert.ok(half.percent! > 30 && half.percent! < full.percent!);
});

test('a finished read marks the task unread once, keeps its stage clock, and returns the same object when nothing changed', () => {
  const running = applyJob(tracked(), job({ stage: 'extract_specs' }), 2000);
  assert.equal(running.state, 'active'); assert.equal(running.stageSince, 2000); assert.equal(running.read, true);
  assert.equal(applyJob(running, job({ stage: 'extract_specs' }), 2000), running);
  assert.equal(applyJob(running, job({ stage: 'extract_specs' }), 9000).stageSince, 2000);
  const failed = applyJob(running, job({ status: 'failed', error: { code: 'DEPENDENCY_UNAVAILABLE', message: 'x', details: {}, retryable: true } }), 9000);
  assert.equal(failed.state, 'failed'); assert.equal(failed.read, false); assert.equal(failed.finishedAt, 9000); assert.ok(failed.message);
  assert.equal(applyJob({ ...failed, read: true }, job({ status: 'failed', error: failed as never }), 9500).read, true);
});

test('polling is every 2 s in view and backs off after failures', () => {
  assert.equal(pollDelay(true, 0), 2000); assert.equal(pollDelay(false, 0), 10_000);
  assert.ok(pollDelay(true, 1) > 2000); assert.equal(pollDelay(true, 50), 60_000);
});

test('stored tasks are validated, uploads cut off by a closed page are reported as stopped, and old results drop off', () => {
  const now = Date.parse('2026-12-07T12:00:00Z');
  const done = tracked({ state: 'succeeded', finishedAt: now - 1000, startedAt: now - 5000 });
  const old = tracked({ id: 'old', state: 'succeeded', finishedAt: now - 8 * 86_400_000, startedAt: now - 9 * 86_400_000 });
  const upload = tracked({ id: 'upload:breakdown:w', source: 'upload', jobKind: null, state: 'active', percent: 40, startedAt: now - 100 });
  const tasks = readStoredTasks([done, old, upload, { id: 'x' }, tracked({ id: 'evil', href: 'https://example.com' }), 'junk'], now);
  assert.deepEqual(tasks.map(task => task.id), ['upload:breakdown:w', jobId]);
  assert.equal(tasks[0].state, 'failed'); assert.equal(tasks[0].read, false);
  assert.deepEqual(readStoredTasks(null, now), []);
});

test('active tasks are never pruned and the list is capped', () => {
  const now = 10_000_000;
  const many = Array.from({ length: 40 }, (_, index) => tracked({ id: `t${index}`, state: 'succeeded', startedAt: now - index, finishedAt: now - index }));
  const pruned = pruneTasks([...many, tracked({ id: 'running', startedAt: 1 })], now);
  assert.equal(pruned.length, 30); assert.equal(pruned[0].id, 'running');
});

test('the bell ring averages measurable active tasks', () => {
  assert.equal(overallPercent([tracked({ percent: null })]), null);
  assert.equal(overallPercent([tracked({ percent: 20 }), tracked({ percent: 60 }), tracked({ state: 'succeeded', percent: 100 })]), 40);
});

test('finished breakdown lines count roles and open questions in words', () => {
  assert.equal(breakdownSummary(8, 2), 'Breakdown read: 8 roles, 2 open questions');
  assert.equal(breakdownSummary(1, 1), 'Breakdown read: 1 role, 1 open question');
  assert.equal(breakdownSummary(25, 0, true), 'Breakdown read: 25+ roles');
});
