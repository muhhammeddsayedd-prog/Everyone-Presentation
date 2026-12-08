import { jobFailureMessage, jobStageLabel, processingActions, type ProcessingJob } from '../processing-view';

/* The shared progress model (package B, 2026-12-07). One shape for every long task the person started: a server job
 * (`job_id`, read from GET /api/v1/jobs/{id}) or a task running in this browser (an upload). The bell, its list and
 * any screen that shows progress read the same `TrackedTask`, so frame extraction and exports can reuse it later by
 * calling `trackJob` with their job id. Pure functions only; the provider does the reading and storing. */

export type TaskState = 'active' | 'succeeded' | 'failed' | 'cancelled' | 'needs_input';
export type JobKind = ProcessingJob['kind'];

/** What the person sees for one task. `percent` is null while the step has nothing to measure (a spinner, not a guess). */
export interface ProgressSnapshot { state: TaskState; percent: number | null; step: string; stepIndex: number; stepCount: number }

export interface TrackedTask {
  /** The job id, or `upload:<key>` for a task in this browser. */
  id: string;
  source: 'job' | 'upload';
  jobKind: JobKind | null;
  /** Short name of the work: "Breakdown", "Frame extraction". */
  title: string;
  fileName: string | null;
  projectName: string | null;
  /** Where the result is (a project link). */
  href: string | null;
  workspaceId: string | null;
  startedAt: number;
  state: TaskState;
  percent: number | null;
  step: string;
  /** The finished line ("Breakdown read: 8 roles, 2 open questions") or the failure reason. */
  message: string | null;
  canRetry: boolean;
  finishedAt: number | null;
  read: boolean;
  /** Job bookkeeping for retry and for easing the bar inside a step. */
  rowVersion: number | null;
  stage: string | null;
  stageSince: number | null;
}

export type TrackJobInput = { jobId: string; jobKind: JobKind; title: string; fileName?: string | null; projectName?: string | null; href?: string | null; workspaceId?: string | null };

/** Steps per job kind, in order, with a weight for how long each usually takes. Matches the worker's stage lists. */
const KIND_STEPS: Record<JobKind, readonly (readonly [stage: string, weight: number])[]> = {
  specs_extract: [['prepare_document', 2], ['extract_specs', 7], ['apply_specs', 1]],
  candidate_scan: [['prepare_candidate', 1], ['transcribe_candidate', 3], ['extract_candidate', 3], ['select_frames', 2], ['apply_candidate', 1]],
  frame_extract: [['extract_frames', 4], ['apply_frames', 1]],
  ai_suggestion: [['prepare_suggestion', 1], ['generate_suggestion', 4], ['validate_suggestion', 1]],
  review_fit: [['measure_review_fit', 1]],
  presentation_render: [['prepare_presentation', 1], ['render_presentation', 4], ['validate_presentation', 1], ['publish_presentation', 1]],
  presentation_export: [['render_export', 1]],
  candidate_appearance: [['analyze_appearance', 1]],
  portrait_framing: [['detect_subjects', 1]],
};
/** Plain step names for the breakdown (owner brief: Uploading → Reading document → Finding roles → Creating roles → Done). */
const STEP_NAMES: Record<string, string> = { prepare_document: 'Reading document', extract_specs: 'Finding roles', apply_specs: 'Creating roles',
  extract_frames: 'Finding frames', apply_frames: 'Adding to the frame grid' };
/** Typical step length; the bar eases toward the end of the step over about this long and never reaches it. */
const STEP_MS: Record<string, number> = { extract_specs: 90_000, transcribe_candidate: 60_000, render_presentation: 60_000, extract_frames: 45_000 };

export const stepName = (stage: string) => STEP_NAMES[stage] ?? jobStageLabel(stage);

export function jobState(status: ProcessingJob['status']): TaskState {
  return status === 'succeeded' ? 'succeeded' : status === 'failed' ? 'failed' : status === 'cancelled' ? 'cancelled' : status === 'waiting_for_input' ? 'needs_input' : 'active';
}

/** Where a job stands. Measurable steps (progress_total) use their real count; the rest ease with time inside the step's
 * share of the bar, so the bar moves but never claims a step is done before the server says so. */
export function jobSnapshot(job: Pick<ProcessingJob, 'kind' | 'status' | 'stage' | 'progress_completed' | 'progress_total'>, stageElapsedMs: number): ProgressSnapshot {
  const steps = KIND_STEPS[job.kind] ?? [[job.stage, 1]];
  const index = Math.max(0, steps.findIndex(([stage]) => stage === job.stage));
  const state = jobState(job.status);
  const base = { state, step: stepName(job.stage), stepIndex: index, stepCount: steps.length };
  if (state === 'succeeded') return { ...base, percent: 100, step: 'Done', stepIndex: steps.length - 1 };
  if (job.status === 'queued' && index === 0 && job.progress_completed === 0) return { ...base, percent: null, step: 'Waiting to start' };
  const total = steps.reduce((sum, [, weight]) => sum + weight, 0);
  const start = steps.slice(0, index).reduce((sum, [, weight]) => sum + weight, 0) / total * 100;
  const width = steps[index][1] / total * 100;
  const share = job.progress_total ? Math.min(1, job.progress_completed / job.progress_total)
    : 1 - Math.exp(-Math.max(0, stageElapsedMs) / (STEP_MS[job.stage] ?? 20_000));
  // Keep a little headroom: only a finished job shows 100.
  return { ...base, percent: Math.min(99, Math.round((start + width * share * 0.95) * 10) / 10) };
}

/** Applies a fresh read of a job to its tracked task. Returns the same object when nothing visible changed. */
export function applyJob(task: TrackedTask, job: ProcessingJob, now: number): TrackedTask {
  const stageSince = task.stage === job.stage && task.stageSince ? task.stageSince : now;
  const snapshot = jobSnapshot(job, now - stageSince);
  const finished = snapshot.state !== 'active';
  const next: TrackedTask = { ...task, state: snapshot.state, percent: snapshot.percent, step: snapshot.step, rowVersion: job.row_version, stage: job.stage, stageSince,
    canRetry: snapshot.state === 'failed' && processingActions(job).retry,
    message: snapshot.state === 'failed' ? jobFailureMessage(job.error) : snapshot.state === 'cancelled' ? 'Cancelled. Nothing was changed.'
      : snapshot.state === 'needs_input' ? 'Needs your input. Open the project to continue.' : task.message,
    finishedAt: finished ? task.finishedAt ?? now : null, read: finished && task.state === 'active' ? false : task.read };
  return (Object.keys(next) as (keyof TrackedTask)[]).every(key => next[key] === task[key]) ? task : next;
}

export function newJobTask(input: TrackJobInput, now: number): TrackedTask {
  return { id: input.jobId, source: 'job', jobKind: input.jobKind, title: input.title, fileName: input.fileName ?? null, projectName: input.projectName ?? null,
    href: input.href ?? null, workspaceId: input.workspaceId ?? null, startedAt: now, state: 'active', percent: null, step: 'Waiting to start', message: null,
    canRetry: false, finishedAt: null, read: true, rowVersion: null, stage: null, stageSince: null };
}

/** How often to read an active job: every 2 s while the page is in view (owner budget: progress at least every 2 s). */
export function pollDelay(visible: boolean, failures: number): number {
  if (failures > 0) return Math.min(60_000, 4000 * 2 ** Math.min(4, failures - 1));
  return visible ? 2000 : 10_000;
}

const KEEP_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_TASKS = 30;
/** Newest first; finished tasks older than a week and anything past the cap drop off. Active tasks are always kept. */
export function pruneTasks(tasks: TrackedTask[], now: number): TrackedTask[] {
  const sorted = [...tasks].sort((a, b) => b.startedAt - a.startedAt);
  const active = sorted.filter(task => task.state === 'active');
  const done = sorted.filter(task => task.state !== 'active' && now - (task.finishedAt ?? task.startedAt) < KEEP_MS);
  return [...active, ...done.slice(0, Math.max(0, MAX_TASKS - active.length))];
}

const text = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max;
const nullable = (value: unknown, max: number) => value === null || text(value, max);
const time = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;
const STATES: TaskState[] = ['active', 'succeeded', 'failed', 'cancelled', 'needs_input'];
/** Reads tasks back from browser storage, dropping anything malformed. A browser task (an upload) cannot outlive the page
 * that ran it, so one still marked active is reported as stopped rather than left spinning. */
export function readStoredTasks(value: unknown, now: number): TrackedTask[] {
  if (!Array.isArray(value)) return [];
  const tasks: TrackedTask[] = [];
  for (const item of value.slice(0, MAX_TASKS * 2)) {
    if (!item || typeof item !== 'object') continue;
    const task = item as Record<string, unknown>;
    if (!text(task.id, 240) || !(task.source === 'job' || task.source === 'upload') || !(task.jobKind === null || text(task.jobKind, 40) && Object.hasOwn(KIND_STEPS, task.jobKind))
      || !text(task.title, 120) || !nullable(task.fileName, 255) || !nullable(task.projectName, 300) || !nullable(task.href, 1000) || !nullable(task.workspaceId, 200)
      || !time(task.startedAt) || !STATES.includes(task.state as TaskState) || !(task.percent === null || typeof task.percent === 'number' && task.percent >= 0 && task.percent <= 100)
      || !text(task.step, 120) || !nullable(task.message, 600) || typeof task.canRetry !== 'boolean' || !(task.finishedAt === null || time(task.finishedAt))
      || typeof task.read !== 'boolean' || !(task.rowVersion === null || typeof task.rowVersion === 'number') || !nullable(task.stage, 80) || !(task.stageSince === null || time(task.stageSince))) continue;
    if (typeof task.href === 'string' && !task.href.startsWith('/')) continue;
    const stored = task as unknown as TrackedTask;
    tasks.push(stored.source === 'upload' && stored.state === 'active'
      ? { ...stored, state: 'failed', percent: null, message: 'The upload stopped when the page closed. Drop the file again.', finishedAt: now, read: false, canRetry: false }
      : stored);
  }
  return pruneTasks(tasks, now);
}

/** The ring on the bell: the average of active tasks that can be measured, or null (spinning) when none can. */
export function overallPercent(tasks: TrackedTask[]): number | null {
  const measured = tasks.filter(task => task.state === 'active' && task.percent !== null);
  return measured.length ? Math.round(measured.reduce((sum, task) => sum + (task.percent ?? 0), 0) / measured.length) : null;
}

/** "8 roles, 2 open questions" — counts in words for a finished breakdown. */
export function breakdownSummary(roles: number, openQuestions: number, more = false): string {
  const roleText = `${roles}${more ? '+' : ''} ${roles === 1 && !more ? 'role' : 'roles'}`;
  return openQuestions ? `Breakdown read: ${roleText}, ${openQuestions} open ${openQuestions === 1 ? 'question' : 'questions'}` : `Breakdown read: ${roleText}`;
}
