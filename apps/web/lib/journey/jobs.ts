import type { WorkspaceSlideRoster } from '@eps/domain';
import { invalid, listAll, mapLimit, optional, studioUrl, type JourneyContext, type NextAction } from './context';

interface Job { id: string; workspace_id: string; kind: string; status: string; stage: string | null; attempt: number; progress_completed: number | null; progress_total: number | null;
  resource_id: string | null; error: { code: string; message: string; retryable: boolean; details?: Record<string, unknown> } | null; row_version: number; can_retry?: boolean;
  last_attempt_error?: { code: string; reason_code?: string; attempt: number; at: string } | null;
  candidate_result?: { candidate_id: string; candidate_outcome?: string; membership_outcome?: string; workspace_candidate_id?: string | null } | null;
  frame_extraction?: unknown;
  /** Claims per stage, when the job record carries them (stage name -> count). */
  stage_attempts?: Record<string, number> | null }
interface Role { id: string; name: string; headcount?: number; archived: boolean; clarifications: { resolved?: boolean }[]; cast_filters?: Record<string, unknown> | null }
interface Slot { id: string; label: string; archived: boolean }
const TERMINAL = new Set(['succeeded', 'failed', 'cancelled', 'waiting_for_input']);
const LABEL: Record<string, string> = { specs_extract: 'Reading the brief', candidate_scan: 'Processing the tape', frame_extract: 'Extracting frames', ai_suggestion: 'Writing a suggestion',
  review_fit: 'Measuring the slides', presentation_render: 'Rendering the presentation', presentation_export: 'Preparing the PDF', candidate_appearance: 'Reading appearance', portrait_framing: 'Framing portraits' };

// Stages run in this order (the eps.job_stage_attempts check). Every stage claim adds 1 to jobs.attempt, so a clean three-stage
// brief reading ends at attempt 3 with every stage tried once: `attempt` counts claims, not retries.
const STAGES: Record<string, readonly string[]> = {
  specs_extract: ['prepare_document', 'extract_specs', 'apply_specs'],
  candidate_scan: ['prepare_candidate', 'transcribe_candidate', 'extract_candidate', 'select_frames', 'apply_candidate'],
  frame_extract: ['extract_frames', 'apply_frames'], ai_suggestion: ['prepare_suggestion', 'generate_suggestion', 'validate_suggestion'],
  review_fit: ['measure_review_fit'], presentation_render: ['prepare_presentation', 'render_presentation', 'validate_presentation', 'publish_presentation'],
  presentation_export: ['render_export'], candidate_appearance: ['analyze_appearance'], portrait_framing: ['detect_subjects'],
};

/** Real retries so far. With per-stage claim counts (stage_attempts): every claim of a stage after its first.
 * Without them: stage claims beyond one per stage reached. A queued stage without an error has not been claimed yet
 * (the previous stage just finished); a queued stage with an error was claimed and is waiting for its retry. */
export function jobRetries(job: Pick<Job, 'kind' | 'stage' | 'attempt' | 'status'> & Partial<Pick<Job, 'error' | 'stage_attempts'>>): { retries: number; step: { number: number; of: number } | null } {
  const order = STAGES[job.kind]; const index = order && job.stage ? order.indexOf(job.stage) : -1;
  const step = index < 0 ? null : { number: index + 1, of: order.length };
  const counts = job.stage_attempts && typeof job.stage_attempts === 'object' && !Array.isArray(job.stage_attempts) ? Object.values(job.stage_attempts) : null;
  if (counts && counts.every(n => Number.isSafeInteger(n) && n >= 0)) return { retries: counts.reduce((sum, n) => sum + Math.max(0, n - 1), 0), step };
  if (index < 0) return { retries: Math.max(0, job.attempt - 1), step };
  const claimedStages = job.status === 'queued' && !job.error ? index : index + 1;
  return { retries: Math.max(0, job.attempt - claimedStages), step };
}

/** Cycle 15 (A6): one wait covers most jobs. The MCP route allows 180 s and the connector about 240 s, so 120 s leaves room. */
export const WAIT_MAX_SECONDS = 120; export const WAIT_DEFAULT_SECONDS = 90;
/** The one way to follow long-running work: waits up to `wait_seconds` (max 120), then explains the outcome and what to do next. */
export async function waitForJob(ctx: JourneyContext, input: { job_id: string; wait_seconds?: number }) {
  const waitSeconds = input.wait_seconds ?? WAIT_DEFAULT_SECONDS;
  if (!Number.isFinite(waitSeconds) || waitSeconds < 0 || waitSeconds > WAIT_MAX_SECONDS) invalid(`wait_seconds is 0 to ${WAIT_MAX_SECONDS}.`);
  const now = ctx.now ?? Date.now; const sleep = ctx.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
  const deadline = now() + waitSeconds * 1000;
  let job = (await ctx.call<Job>('get_job', { job_id: input.job_id })).data;
  while (!TERMINAL.has(job.status) && now() < deadline) {
    await sleep(Math.min(2000, Math.max(0, deadline - now())));
    job = (await ctx.call<Job>('get_job', { job_id: input.job_id })).data;
  }
  const label = LABEL[job.kind] ?? job.kind.replaceAll('_', ' ');
  // EPS-08: a retry is not silent: real retries (not stage claims) and the previous try's error (code only) are shown.
  const previous = job.last_attempt_error ?? null;
  const { retries, step } = jobRetries(job);
  const base = { job: { job_id: job.id, kind: job.kind, status: job.status, stage: job.stage, step, retries, row_version: job.row_version,
    progress: job.progress_total ? { done: job.progress_completed ?? 0, total: job.progress_total } : null, resource_id: job.resource_id, workspace_id: job.workspace_id,
    ...(previous ? { previous_attempt_error: previous } : {}), ...(!TERMINAL.has(job.status) && job.error ? { pending_error: { code: job.error.code, retryable: job.error.retryable } } : {}) } };
  const lastCode = !TERMINAL.has(job.status) && job.error ? job.error.code : previous ? previous.reason_code ?? previous.code : null;
  const ended = lastCode ? ` (the previous try ended with ${lastCode})` : '';
  const retrying = retries > 0 ? ` Retried ${retries} time${retries === 1 ? '' : 's'}${ended}.` : lastCode && !TERMINAL.has(job.status) ? ` Trying again${ended}.` : '';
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
    // Cycle 15 (A2): the roles with their ids and slide ids, so casting can start without project_status or list_roles.
    // c19: the slide ids of every role from one read (m82) with the workspace for the Studio link; one read per role without m82.
    const [roster, workspace] = await Promise.all([
      optional(ctx.call<WorkspaceSlideRoster>('get_workspace_slide_roster', { workspace_id: job.workspace_id }).then(result => result.data)),
      optional(ctx.call<{ id: string; project_id: string; active_output: string }>('get_workspace', { workspace_id: job.workspace_id }).then(result => result.data)),
    ]);
    const slots = roster ? active.map(role => roster.slides.filter(slide => slide.role_id === role.id).map(slide => ({ id: slide.slot_id, label: slide.label, archived: false })))
      : await mapLimit(active, 4, async role => (await optional(listAll<Slot>(ctx.call, 'list_slots', { role_id: role.id }))) ?? null);
    const studio_url = workspace ? studioUrl(ctx.appOrigin, workspace.project_id, workspace) : null;
    outcome = { workspace_id: job.workspace_id, open_questions: questions, roles: active.map((role, index) => ({ role_id: role.id, name: role.name, headcount: role.headcount ?? null,
      slot_ids: slots[index]?.filter(slot => !slot.archived).map(slot => slot.id) ?? null, open_questions: role.clarifications.filter(item => item.resolved !== true).length,
      cast_filters_set: Boolean(role.cast_filters && Object.values(role.cast_filters).some(value => Array.isArray(value) ? value.length > 0 : value !== null && value !== undefined && value !== false)) })) };
    if (active.length) next_actions.push({ tool: 'find_people', arguments: { workspace_id: job.workspace_id, role_ids: active.slice(0, 6).map(role => role.id) }, why: 'Find people for these roles in one call.' });

    return { summary: `${label}: done. ${active.length} role${active.length === 1 ? '' : 's'} (${active.map(role => role.name).join(', ')}), ${questions} open question${questions === 1 ? '' : 's'}.${studio_url ? ` Open it in the Studio: ${studio_url}` : ''}`,
      ...base, outcome, studio_url, next_actions };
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
