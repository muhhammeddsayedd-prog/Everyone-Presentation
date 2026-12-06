import { invalid, listAll, optional, type JourneyContext, type NextAction } from './context';

interface Job { id: string; workspace_id: string; kind: string; status: string; stage: string | null; attempt: number; progress_completed: number | null; progress_total: number | null;
  resource_id: string | null; error: { code: string; message: string; retryable: boolean; details?: Record<string, unknown> } | null; row_version: number; can_retry?: boolean;
  last_attempt_error?: { code: string; reason_code?: string; attempt: number; at: string } | null;
  candidate_result?: { candidate_id: string; candidate_outcome?: string; membership_outcome?: string; workspace_candidate_id?: string | null } | null;
  frame_extraction?: unknown }
interface Role { name: string; archived: boolean; clarifications: { resolved?: boolean }[] }
const TERMINAL = new Set(['succeeded', 'failed', 'cancelled', 'waiting_for_input']);
const LABEL: Record<string, string> = { specs_extract: 'Reading the brief', candidate_scan: 'Processing the tape', frame_extract: 'Extracting frames', ai_suggestion: 'Writing a suggestion',
  review_fit: 'Measuring the slides', presentation_render: 'Rendering the presentation', presentation_export: 'Preparing the PDF', candidate_appearance: 'Reading appearance', portrait_framing: 'Framing portraits' };

/** The one way to follow long-running work: waits up to `wait_seconds` (max 45), then explains the outcome and what to do next. */
export async function waitForJob(ctx: JourneyContext, input: { job_id: string; wait_seconds?: number }) {
  const waitSeconds = input.wait_seconds ?? 25;
  if (!Number.isFinite(waitSeconds) || waitSeconds < 0 || waitSeconds > 45) invalid('wait_seconds is 0 to 45.');
  const now = ctx.now ?? Date.now; const sleep = ctx.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
  const deadline = now() + waitSeconds * 1000;
  let job = (await ctx.call<Job>('get_job', { job_id: input.job_id })).data;
  while (!TERMINAL.has(job.status) && now() < deadline) {
    await sleep(Math.min(2000, Math.max(0, deadline - now())));
    job = (await ctx.call<Job>('get_job', { job_id: input.job_id })).data;
  }
  const label = LABEL[job.kind] ?? job.kind.replaceAll('_', ' ');
  // EPS-08: a retry is not silent: the attempt number and the previous attempt's error (code only) are shown.
  const previous = job.last_attempt_error ?? null;
  const base = { job: { job_id: job.id, kind: job.kind, status: job.status, stage: job.stage, attempt: job.attempt, row_version: job.row_version,
    progress: job.progress_total ? { done: job.progress_completed ?? 0, total: job.progress_total } : null, resource_id: job.resource_id, workspace_id: job.workspace_id,
    ...(previous ? { previous_attempt_error: previous } : {}), ...(!TERMINAL.has(job.status) && job.error ? { pending_error: { code: job.error.code, retryable: job.error.retryable } } : {}) } };
  const retrying = job.attempt > 1 || previous ? ` Attempt ${job.attempt}${previous ? ` (the previous attempt ended with ${previous.reason_code ?? previous.code})` : ''}.` : '';
  const next_actions: NextAction[] = [];
  if (!TERMINAL.has(job.status)) {
    next_actions.push({ tool: 'wait_for_job', arguments: { job_id: job.id }, why: 'Still running; keep waiting.' });
    return { summary: `${label}: still ${job.status}${job.stage ? ` (${job.stage.replaceAll('_', ' ')})` : ''}.${retrying}`, ...base, outcome: null, next_actions };
  }
  if (job.status !== 'succeeded') {
    if (job.status === 'failed' && (job.can_retry ?? job.error?.retryable))
      next_actions.push({ tool: 'run_operation', arguments: { name: 'retry_job', arguments: { job_id: job.id, body: { row_version: job.row_version } } }, why: 'The failure is retryable: retry once, then wait_for_job again (new idempotency_key).' });
    const cause = job.error?.details && typeof job.error.details.cause_code === 'string' ? ` (cause: ${job.error.details.cause_code})` : '';
    return { summary: `${label}: ${job.status}${job.error ? ` — ${job.error.message}${cause}` : ''}.${retrying}`, ...base, outcome: { error: job.error, previous_attempt_error: previous }, next_actions };
  }
  let outcome: Record<string, unknown> = {};
  if (job.kind === 'specs_extract') {
    const roles = (await optional(listAll<Role>(ctx.call, 'list_roles', { workspace_id: job.workspace_id }))) ?? [];
    const active = roles.filter(role => !role.archived);
    const questions = active.reduce((sum, role) => sum + role.clarifications.filter(item => item.resolved !== true).length, 0);
    outcome = { roles: active.map(role => role.name), open_questions: questions };
    next_actions.push({ tool: 'read_operation', arguments: { name: 'list_roles', arguments: { workspace_id: job.workspace_id } }, why: 'Check the roles read from the brief and answer open questions.' });
    return { summary: `${label}: done. ${active.length} role${active.length === 1 ? '' : 's'} (${active.map(role => role.name).join(', ')}), ${questions} open question${questions === 1 ? '' : 's'}.`, ...base, outcome, next_actions };
  }
  if (job.kind === 'candidate_scan' && job.candidate_result) {
    outcome = { ...job.candidate_result };
    next_actions.push({ tool: 'view_person', arguments: { candidate_id: job.candidate_result.candidate_id, workspace_id: job.workspace_id }, why: 'See the person and the frames picked from the tape.' });
  } else if (job.kind === 'frame_extract') {
    outcome = { frame_extraction: job.frame_extraction ?? null };
  } else if (job.kind === 'presentation_render' && job.resource_id) {
    outcome = { version_id: job.resource_id };
    next_actions.push({ tool: 'check_export', arguments: { version_id: job.resource_id }, why: 'Check what the client will see in the rendered presentation.' });
  }
  return { summary: `${label}: done.`, ...base, outcome, next_actions };
}
