import { recentExportAttempts } from './export';
import { laneSeries } from '../../components/workspace/lanes';
import { DomainError, type PresentationSeries, type WorkspaceRoleCounts, type WorkspaceSlideRoster } from '@eps/domain';
import { invalid, isLane, laneId, laneLine, LANES, listAll, mapLimit, optional, personName, studioUrl, type JourneyContext, type Lane, type LaneCounts, type NextAction } from './context';

interface Project { id: string; name: string; client_id: string | null; client_name: string | null; casting_workspace_id: string | null; presentation_type?: string; can_edit: boolean }
interface FolderProject extends Project { folder?: { archived: boolean }; labels?: string[] }
interface Workspace { id: string; title: string; active_output: string; row_version: number; draft_revision: number; has_unpublished_changes: boolean }
interface Summary { roles_needing_clarification: number; project_candidate_count: number; unreviewed_candidate_count: number | null; open_slot_count: number;
  assignment_count: LaneCounts }
interface Role { id: string; name: string; headcount: number | null; clarifications: { resolved?: boolean }[]; archived: boolean }
interface Link { id: string; series_id: string; label: string | null; expires_at: string | null; never_expires?: boolean; revoked_at: string | null; held?: boolean; feedback_visibility?: string }
interface JobError { code?: string; message?: string; details?: { reason_code?: string } }
interface Job { id: string; kind: string; status: string; stage: string | null; progress_completed: number | null; progress_total: number | null; created_at: string;
  updated_at?: string; attempt?: number; error?: JobError | null; last_attempt_error?: { code: string; reason_code?: string } | null;
  /** Not in the Job contract today; used when a later contract adds it (else updated_at stands in, see STALL_AFTER_MS). */
  lease_expires_at?: string | null; can_retry?: boolean }
interface Slot { id: string; label: string; archived: boolean }
interface Assignment { id: string; slot_id: string; position: string; final_included: boolean; shortlist_included?: boolean; workspace_candidate_id?: string }
interface PoolRow { id: string; candidate_id: string; portrait_asset_id: string | null; media_selection_state: string }
/** Cycle 15 (A3): who is on each slide. ids (default) costs nothing extra; names reads each person (8 at a time, up to 60). */
export type RosterMode = 'ids' | 'names' | 'none';
const ROSTER_NAMES_MAX = 60;
interface PersonFeedback { likes: number; dislikes: number; comment_count: number; unresolved_count: number }

/** Search projects (and their clients) by text. Archived projects (the Projects page archive) are left out unless
 * archived: true; label: 'test' lists only projects labelled test (m68). */
export async function findProject(ctx: JourneyContext, input: { q?: string; limit?: number; archived?: boolean; label?: string }) {
  const q = input.q?.trim();
  if (q !== undefined && (q.length < 1 || q.length > 200)) invalid('Search text must be 1–200 characters.');
  if (input.label !== undefined && input.label !== 'test') invalid('The only project label is test.');
  const limit = Math.min(Math.max(input.limit ?? 10, 1), 25);
  // The folder list knows the Projects page archive and labels; list_projects knows neither (it is the fallback for a
  // composition without project folders, where nothing can be archived or labelled).
  let projects: FolderProject[];
  try {
    projects = (await ctx.call<FolderProject[]>('list_project_folders', { ...(q ? { q } : {}), scope: 'all', view: input.archived ? 'archived' : 'active',
      ...(input.label ? { label: input.label } : {}), limit })).data;
  } catch (error) {
    if (!(error instanceof DomainError && error.code === 'FEATURE_NOT_IMPLEMENTED')) throw error;
    if (input.archived || input.label) return { summary: 'Archived projects and labels are not available on this server.', projects: [], next_actions: [] as NextAction[] };
    projects = (await ctx.call<Project[]>('list_projects', { ...(q ? { q } : {}), limit })).data;
  }
  const rows = projects.map(project => ({ project_id: project.id, name: project.name, client: project.client_name ?? 'Not provided',
    workspace_id: project.casting_workspace_id, started: Boolean(project.casting_workspace_id), can_edit: project.can_edit,
    archived: project.folder?.archived ?? false, labels: project.labels ?? [],
    // c19 (S7.4): the project's page in the Studio (it opens the presentation); no extra read per row.
    studio_url: studioUrl(ctx.appOrigin, project.id) }));
  const next_actions: NextAction[] = input.archived
    ? rows.slice(0, 3).map(row => ({ tool: 'archive_project', arguments: { project_id: row.project_id, body: { restore: true } }, why: `Restore "${row.name}" to Projects (send a new idempotency_key).` }))
    : rows.slice(0, 3).map(row => ({ tool: 'project_status', arguments: { project_id: row.project_id }, why: `See where "${row.name}" stands.` }));
  const what = `${input.archived ? 'archived ' : ''}${input.label ? `${input.label}-labelled ` : ''}project`;
  return { summary: rows.length ? `${rows.length} ${what}${rows.length === 1 ? '' : 's'} found${q ? ` for "${q}"` : ''}.` : `No ${what}s found${q ? ` for "${q}"` : ''}.`,
    projects: rows, next_actions };
}

/** c19 (S3): which project_status answer. counts = roles with slot and people counts (a few reads, any size); slides =
 * every slide with its people in order (one read); full = everything (slot ids, client links and feedback, failed jobs). */
export type StatusView = 'counts' | 'slides' | 'full';
/** Above this many people in the project, project_status answers counts unless a view is asked for (full timed out at 149-162). */
export const STATUS_FULL_MAX_PEOPLE = 60;
const VIEWS: readonly StatusView[] = ['counts', 'slides', 'full'];
/** The view to answer: the one asked for, else full up to 60 people and counts above. */
export function statusView(requested: string | undefined, people: number): { view: StatusView; defaulted: boolean } {
  if (requested !== undefined) {
    if (!(VIEWS as readonly string[]).includes(requested)) invalid('view is counts, slides or full.');
    return { view: requested as StatusView, defaulted: false };
  }
  return { view: people > STATUS_FULL_MAX_PEOPLE ? 'counts' : 'full', defaulted: true };
}
const MORE = 'Ask project_status with view: "slides" for who is on each slide (in order, with pictures), or view: "full" for slot ids, client links and feedback, and failed jobs.';
const roleWord = (n: number) => `${n} role${n === 1 ? '' : 's'}`;
const slotWord = (n: number) => `${n} open slot${n === 1 ? '' : 's'}`;

/** One read of where a project stands. view counts (default above 60 people): roles with slot and people counts; view slides:
 * every slide with its people; view full (default up to 60 people): roles and slots, lane counts, live links and their feedback,
 * running and failed work. Every view carries studio_url, the project's link in the Studio. */
/** The answer's fixed part; the rest depends on the view (catalog ProjectStatusResult is open). */
/* eslint-disable @typescript-eslint/no-explicit-any */
export interface ProjectStatusAnswer { summary: string; view: StatusView; studio_url: string | null; next_actions: NextAction[];
  roles: any[]; lanes: any[]; active_jobs: any[]; slides?: any[]; jobs?: Record<string, any>; [field: string]: any }
/* eslint-enable @typescript-eslint/no-explicit-any */
export async function projectStatus(ctx: JourneyContext, input: { project_id: string; roster?: RosterMode; view?: string }): Promise<ProjectStatusAnswer> {
  const roster: RosterMode = input.roster ?? 'ids';
  if (!['ids', 'names', 'none'].includes(roster)) invalid('roster is ids, names or none.');
  if (input.view !== undefined) statusView(input.view, 0);
  const project = (await ctx.call<Project>('get_project', { project_id: input.project_id })).data;
  const base = { project: { id: project.id, name: project.name, client: project.client_name ?? 'Not provided', presentation_type: project.presentation_type ?? 'casting', can_edit: project.can_edit } };
  const workspaceId = project.casting_workspace_id;
  if (!workspaceId) {
    return { summary: `"${project.name}" has no presentation yet.`, view: (input.view ?? 'full') as StatusView, studio_url: studioUrl(ctx.appOrigin, project.id), ...base, workspace: null, roles: [], counts: null, lanes: [], active_jobs: [], ...(({ groups, failed_last_24h }) => ({ jobs: groups, failed_last_24h }))(jobReport({ queued: [], running: [], waiting: [], failed: [] }, Date.now())),
      recent_exports: [], live_links_readable: null,
      next_actions: [{ tool: 'start_presentation', arguments: { body: { project_id: project.id } },
        why: 'Start the presentation for this project (send a new idempotency_key; add brief_text to read the breakdown into roles).' }] satisfies NextAction[] };
  }
  const [workspace, summary] = await Promise.all([
    ctx.call<Workspace>('get_workspace', { workspace_id: workspaceId }).then(result => result.data),
    ctx.call<Summary>('get_workspace_summary', { workspace_id: workspaceId }).then(result => result.data),
  ]);
  const { view, defaulted } = statusView(input.view, summary.project_candidate_count);
  const sized = defaulted && view === 'counts' ? `Counts only (${summary.project_candidate_count} people). ${MORE}` : null;
  if (view === 'counts') return statusCounts(ctx, project, base, workspace, summary, sized);
  if (view === 'slides') {
    const answer = await statusSlides(ctx, project, base, workspace, summary);
    if (answer) return answer;
    // A database without m82: the older reads, people named (up to 60), reshaped into slides.
    const full = await statusFull(ctx, project, base, workspace, summary, 'names', null);
    return { ...full, view: 'slides' as const, slides: slidesFromRoles(full.roles), summary: `${full.summary} (Slides from the older reads: names for up to ${ROSTER_NAMES_MAX} people.)` };
  }
  return statusFull(ctx, project, base, workspace, summary, roster, null);
}

type Base = { project: { id: string; name: string; client: string; presentation_type: string; can_edit: boolean } };
const workspaceView = (workspace: Workspace) => ({ id: workspace.id, title: workspace.title, active_lane: isLane(workspace.active_output) ? laneId(workspace.active_output) : workspace.active_output,
  row_version: workspace.row_version, draft_revision: workspace.draft_revision, has_unpublished_changes: workspace.has_unpublished_changes });
const countsOf = (summary: Summary) => ({ people_in_project: summary.project_candidate_count, unreviewed_people: summary.unreviewed_candidate_count, open_slots: summary.open_slot_count,
  roles_with_open_questions: summary.roles_needing_clarification });
const laneTotals = (summary: Summary) => LANES.map((lane: Lane) => ({ lane: laneId(lane), people: lane === 'final' ? summary.assignment_count.final : summary.assignment_count[lane] }));
type JobState = 'queued' | 'retrying' | 'running' | 'stalled' | 'waiting_for_input';
const JOB_STATES: readonly JobState[] = ['queued', 'retrying', 'running', 'stalled', 'waiting_for_input'];
interface JobCount { kind: string; state: JobState; count: number }
interface JobCounts { workspace_id: string; total: number; counts: JobCount[]; examples: Job[] }
/** Views counts and slides show at most this many jobs (active_jobs); the rest are counted. */
export const STATUS_JOB_EXAMPLES = 5;
const LIST_PAGE = 50;
/** c19 (S3b): views counts and slides: the workspace's queued, running and waiting jobs counted by kind and state, with up
 * to 5 examples, from one grouped read (m86). Without m86: one page each of queued and running jobs (list_jobs), counted the
 * same way (complete false when a page was full). Failed jobs are in view full. */
async function activeWork(ctx: JourneyContext, workspaceId: string, now: number) {
  const counted = await optional(ctx.call<JobCounts>('get_workspace_job_counts', { workspace_id: workspaceId }).then(result => result.data));
  if (counted) {
    const examples = counted.examples;
    const report = jobReport({ queued: examples.filter(job => job.status === 'queued'), running: examples.filter(job => job.status === 'running'),
      waiting: examples.filter(job => job.status === 'waiting_for_input'), failed: [] }, now);
    const order = new Map(examples.map((job, index) => [job.id, index]));
    return jobCountsReport(counted.counts, true, [...report.active].sort((a, b) => order.get(a.job_id)! - order.get(b.job_id)!));
  }
  const [queued, running] = await Promise.all([
    optional(listAll<Job>(ctx.call, 'list_jobs', { workspace_id: workspaceId, status: 'queued' }, LIST_PAGE)),
    optional(listAll<Job>(ctx.call, 'list_jobs', { workspace_id: workspaceId, status: 'running' }, LIST_PAGE)),
  ]);
  const report = jobReport({ queued, running, waiting: [], failed: [] }, now);
  const byKind = new Map<string, JobCount>();
  for (const job of report.active) {
    const key = `${job.kind}/${job.state}`;
    const entry = byKind.get(key) ?? { kind: job.kind, state: job.state as JobState, count: 0 };
    entry.count += 1; byKind.set(key, entry);
  }
  const counts = [...byKind.values()].sort((a, b) => b.count - a.count || a.kind.localeCompare(b.kind) || a.state.localeCompare(b.state));
  const complete = queued !== null && running !== null && queued.length < LIST_PAGE && running.length < LIST_PAGE;
  // Running and stalled first, as the grouped read orders its examples.
  const order = (state: string) => state === 'running' || state === 'stalled' ? 0 : state === 'waiting_for_input' ? 1 : 2;
  return jobCountsReport(counts, complete, [...report.active].sort((a, b) => order(a.state) - order(b.state)));
}
/** The jobs part of views counts and slides: jobs = { total, complete, by_state, by_kind }, active = at most 5 examples. */
export function jobCountsReport(counts: JobCount[], complete: boolean, examples: ReturnType<typeof jobReport>['active']) {
  const total = counts.reduce((sum, row) => sum + row.count, 0);
  const by_state = Object.fromEntries(JOB_STATES.map(state => [state, counts.filter(row => row.state === state).reduce((sum, row) => sum + row.count, 0)])) as Record<JobState, number>;
  const label: Record<JobState, string> = { queued: 'queued', retrying: 'retrying', running: 'running', stalled: 'stalled', waiting_for_input: 'waiting for input' };
  const parts = JOB_STATES.filter(state => by_state[state] > 0).map(state => {
    const kinds = counts.filter(row => row.state === state).map(row => `${words(row.kind)} ${row.count}`);
    return `${complete ? '' : 'at least '}${by_state[state]} ${label[state]} (${kinds.join(', ')})`;
  });
  return { active: examples.slice(0, STATUS_JOB_EXAMPLES), groups: { total, complete, by_state, by_kind: counts },
    line: parts.length ? `Jobs: ${parts.join('; ')}.` : '' };
}
const waitActions = (work: { active: ReturnType<typeof jobReport>['active'] }): NextAction[] => work.active.filter(row => row.state !== 'stalled').slice(0, 2)
  .map(job => ({ tool: 'wait_for_job', arguments: { job_id: job.job_id }, why: `Follow the ${job.kind.replaceAll('_', ' ')} in progress.` }));

/** view counts: get_project, get_workspace, get_workspace_summary, get_workspace_role_counts (one grouped read) and
 * get_workspace_job_counts (one grouped read); nothing per role, per person or per job. */
async function statusCounts(ctx: JourneyContext, project: Project, base: Base, workspace: Workspace, summary: Summary, sized: string | null) {
  const now = (ctx.now ?? Date.now)();
  const [counted, work] = await Promise.all([
    optional(ctx.call<WorkspaceRoleCounts>('get_workspace_role_counts', { workspace_id: workspace.id }).then(result => result.data)),
    activeWork(ctx, workspace.id, now),
  ]);
  // A database without m82: the roles alone (one paged read), without slot or people counts.
  const roles = counted ? counted.roles.map(role => ({ id: role.role_id, name: role.name, headcount: role.headcount, open_questions: role.open_questions, slots: role.slots,
    open_slots: role.open_slots, hidden_slots: role.hidden_slots, people: role.people, mains: role.mains }))
    : (await listAll<Role>(ctx.call, 'list_roles', { workspace_id: workspace.id })).filter(role => !role.archived).map(role => ({ id: role.id, name: role.name, headcount: role.headcount,
      open_questions: role.clarifications.filter(item => item.resolved !== true).length, slots: null, open_slots: null, hidden_slots: null, people: null, mains: null }));
  const next_actions: NextAction[] = waitActions(work);
  const questions = roles.filter(role => role.open_questions > 0);
  if (questions.length) next_actions.push({ tool: 'read_operation', arguments: { name: 'list_roles', arguments: { workspace_id: workspace.id } }, why: `${roles.length === 1 ? '' : ''}${questions.length} role${questions.length === 1 ? ' has' : 's have'} open questions from the brief.` });
  const unfilled = roles.find(role => (role.open_slots ?? 0) > 0);
  if (summary.open_slot_count > 0 && unfilled) next_actions.push({ tool: 'find_people', arguments: { workspace_id: workspace.id, role_id: unfilled.id }, why: `${slotWord(summary.open_slot_count)} still open; "${unfilled.name}" has ${unfilled.open_slots}.` });
  next_actions.push({ tool: 'project_status', arguments: { project_id: project.id, view: 'slides' }, why: 'See who is on each slide, in order, with their pictures (one read).' });
  const lines = [`"${project.name}" (${base.project.client}): ${roleWord(roles.length)}, ${slotWord(summary.open_slot_count)}.`, laneLine(summary.assignment_count)];
  if (questions.length) lines.push(`${roleWord(questions.length)} with open questions.`);
  if (work.line) lines.push(work.line);
  lines.push(sized ?? (counted ? MORE : 'This server has no grouped counts yet (migration m82): roles only.'));
  return { summary: lines.join(' '), view: 'counts' as const, studio_url: studioUrl(ctx.appOrigin, project.id, workspace), ...base, workspace: workspaceView(workspace),
    roles, counts: countsOf(summary), lanes: laneTotals(summary), active_jobs: work.active, jobs: work.groups, next_actions };
}

/** view slides: every active slide (slot) in casting order with the people on it, from one read (m82). Null without m82. */
async function statusSlides(ctx: JourneyContext, project: Project, base: Base, workspace: Workspace, summary: Summary) {
  const now = (ctx.now ?? Date.now)();
  const [roster, work] = await Promise.all([
    optional(ctx.call<WorkspaceSlideRoster>('get_workspace_slide_roster', { workspace_id: workspace.id }).then(result => result.data)),
    activeWork(ctx, workspace.id, now),
  ]);
  if (!roster) return null;
  const slides = roster.slides.map((slide, index) => ({ slide: index + 1, role_id: slide.role_id, role: slide.role, slot_id: slide.slot_id, label: slide.label, hidden: slide.hidden,
    people: slide.people.map(person => ({ candidate_id: person.candidate_id, name: roster.names_readable ? person.name ?? 'Not provided' : null, lane: person.lane, position: person.position,
      picture_chosen: person.picture_chosen, picture_state: person.picture_state, portrait_source: person.portrait_source, framed: person.framed,
      assignment_id: person.assignment_id, workspace_candidate_id: person.workspace_candidate_id })) }));
  const roles = [...new Map(slides.map(slide => [slide.role_id, { id: slide.role_id, name: slide.role, slot_ids: slides.filter(row => row.role_id === slide.role_id).map(row => row.slot_id) }])).values()];
  const people = slides.reduce((sum, slide) => sum + slide.people.length, 0);
  const noPicture = slides.reduce((sum, slide) => sum + slide.people.filter(person => !person.picture_chosen).length, 0);
  const next_actions: NextAction[] = waitActions(work);
  const open = slides.filter(slide => slide.people.length === 0);
  if (open.length) next_actions.push({ tool: 'find_people', arguments: { workspace_id: workspace.id, role_id: open[0].role_id }, why: `${open.length} slide${open.length === 1 ? ' has' : 's have'} nobody yet ("${open[0].role}", ${open[0].label}).` });
  const lines = [`"${project.name}" (${base.project.client}): ${slides.length} slide${slides.length === 1 ? '' : 's'} with ${people} people cast, ${open.length} empty.`, laneLine(summary.assignment_count),
    `${noPicture} without a chosen picture.`];
  if (!roster.names_readable) lines.push('Names are hidden: your account cannot read the cast library.');
  if (work.line) lines.push(work.line);
  return { summary: lines.join(' '), view: 'slides' as const, studio_url: studioUrl(ctx.appOrigin, project.id, workspace), ...base, workspace: workspaceView(workspace),
    roles, slides, counts: countsOf(summary), lanes: laneTotals(summary), active_jobs: work.active, jobs: work.groups, next_actions };
}

/** The full view's roles reshaped as slides (the slides view on a database without m82). */
function slidesFromRoles(roles: Awaited<ReturnType<typeof statusFull>>['roles']) {
  let index = 0;
  return roles.flatMap(role => (role.slots ?? []).map(slot => ({ slide: ++index, role_id: role.id, role: role.name, slot_id: slot.slot_id, label: slot.label, hidden: null,
    people: ('cast' in slot ? slot.cast ?? [] : []).map(person => ({ candidate_id: person.candidate_id, name: 'name' in person ? person.name : null, lane: person.lane, position: person.position,
      picture_chosen: person.picture_chosen, picture_state: null, portrait_source: null, framed: null, assignment_id: person.assignment_id, workspace_candidate_id: person.workspace_candidate_id })) })));
}

/** view full: the original project_status (roles with slots one read per role, links, feedback, failed jobs). */
async function statusFull(ctx: JourneyContext, project: Project, base: Base, workspace: Workspace, summary: Summary, roster: RosterMode, note: string | null) {
  const workspaceId = workspace.id;
  const [roles, series, links, queued, running, assignments, pool] = await Promise.all([
    listAll<Role>(ctx.call, 'list_roles', { workspace_id: workspaceId }),
    optional(listAll<PresentationSeries>(ctx.call, 'list_presentation_series', { workspace_id: workspaceId })),
    optional(listAll<Link>(ctx.call, 'list_review_links', { workspace_id: workspaceId })),
    optional(listAll<Job>(ctx.call, 'list_jobs', { workspace_id: workspaceId, status: 'queued' }, 50)),
    optional(listAll<Job>(ctx.call, 'list_jobs', { workspace_id: workspaceId, status: 'running' }, 50)),
    optional(listAll<Assignment>(ctx.call, 'list_assignments', { workspace_id: workspaceId, output_type: 'shortlist' }, 2000)),
    roster === 'none' ? Promise.resolve(null) : optional(listAll<PoolRow>(ctx.call, 'list_workspace_candidates', { workspace_id: workspaceId }, 2000)),
  ]);
  const poolById = new Map((pool ?? []).map(row => [row.id, row]));
  // Names only when asked: one read per person (no operation lists the project's people with their names).
  const people = roster === 'names' ? [...new Set((assignments ?? []).map(row => poolById.get(row.workspace_candidate_id ?? '')?.candidate_id).filter((id): id is string => Boolean(id)))].slice(0, ROSTER_NAMES_MAX) : [];
  const names = new Map(await mapLimit(people, 8, async id => [id, personName((await optional(ctx.call<{ facts: { name: string | null } }>('get_candidate', { candidate_id: id }).then(result => result.data)))?.facts)] as const));
  const [waiting, failed, exportAttempts] = await Promise.all([
    optional(listAll<Job>(ctx.call, 'list_jobs', { workspace_id: workspaceId, status: 'waiting_for_input' }, 50)),
    // list_jobs pages by job id, not time: read the failed ones (bounded) and keep the last 24 hours.
    optional(listAll<Job>(ctx.call, 'list_jobs', { workspace_id: workspaceId, status: 'failed' }, 500)),
    // Cycle 14 (m65): recent export attempts, so an export that failed or was cut off is visible here too.
    recentExportAttempts(ctx, workspaceId, { limit: 5 }),
  ]);
  // Slot ids per role, so casting, pictures and hide/show can name a slot without another read.
  const liveRoles = roles.filter(role => !role.archived);
  const slotsByRole = await mapLimit(liveRoles, 4, async role => (await optional(listAll<Slot>(ctx.call, 'list_slots', { role_id: role.id }))) ?? null);
  const activeRoles = liveRoles.map((role, index) => {
    const slots = slotsByRole[index]?.filter(slot => !slot.archived).map(slot => {
      const here = (assignments ?? []).filter(row => row.slot_id === slot.id);
      return { slot_id: slot.id, label: slot.label, people: here.length, // m69d: Mains exist only in Final, and a slot may have several.
      main_assignment_ids: here.filter(row => row.final_included && row.position === 'main').map(row => row.id), open: here.length === 0,
      ...(roster === 'none' || !pool ? {} : { cast: here.map(row => { const person = poolById.get(row.workspace_candidate_id ?? '');
        return { assignment_id: row.id, candidate_id: person?.candidate_id ?? null, ...(roster === 'names' && person ? { name: names.get(person.candidate_id) ?? 'Not provided' } : {}),
          workspace_candidate_id: row.workspace_candidate_id ?? null, lane: row.final_included ? 'final' : row.shortlist_included ? 'picked' : 'pool', position: row.final_included ? row.position : null,
          picture_chosen: Boolean(person?.portrait_asset_id && person.media_selection_state === 'pinned') }; }) }) };
    }) ?? null;
    return { id: role.id, name: role.name, headcount: role.headcount, open_questions: role.clarifications.filter(item => item.resolved !== true).length, slots };
  });
  const now = (ctx.now ?? Date.now)();
  const live = (link: Link) => !link.revoked_at && (link.never_expires || !link.expires_at || Date.parse(link.expires_at) > now);
  const lanes = await Promise.all(LANES.map(async (lane: Lane) => {
    const chosen = series ? laneSeries(series, lane) : null;
    const laneLinks = (links ?? []).filter(link => live(link) && (series ?? []).some(row => row.id === link.series_id && row.output_type === lane));
    let feedback: { likes: number; dislikes: number; comments: number; unresolved: number } | null = null;
    // Feedback lives on each series a live link belongs to: count them all, not only the editor's series.
    const seriesIds = [...new Set(laneLinks.map(link => link.series_id))];
    for (const seriesId of seriesIds) {
      const people = await optional(ctx.call<{ people: PersonFeedback[] }>('list_person_feedback', { series_id: seriesId, limit: 200 }).then(result => result.data.people));
      if (!people) continue;
      feedback = people.reduce((sum, row) => ({ likes: sum.likes + row.likes, dislikes: sum.dislikes + row.dislikes,
        comments: sum.comments + row.comment_count, unresolved: sum.unresolved + row.unresolved_count }), feedback ?? { likes: 0, dislikes: 0, comments: 0, unresolved: 0 });
    }
    return { lane: laneId(lane), people: lane === 'final' ? summary.assignment_count.final : summary.assignment_count[lane], series_id: chosen?.id ?? null,
      live_links: laneLinks.map(link => ({ id: link.id, series_id: link.series_id, label: link.label, expires_at: link.never_expires ? null : link.expires_at, never_expires: Boolean(link.never_expires), held: Boolean(link.held) })),
      feedback };
  }));
  const work = jobReport({ queued, running, waiting, failed }, now);
  const active_jobs = work.active;
  const next_actions: NextAction[] = [];
  for (const job of active_jobs.filter(row => row.state !== 'stalled').slice(0, 2)) next_actions.push({ tool: 'wait_for_job', arguments: { job_id: job.job_id }, why: `Follow the ${job.kind.replaceAll('_', ' ')} in progress.` });
  if (work.failed_last_24h.total) next_actions.push({ tool: 'read_operation', arguments: { name: 'list_jobs', arguments: { workspace_id: workspaceId, status: 'failed' } },
    why: `${work.failed_last_24h.total} job${work.failed_last_24h.total === 1 ? '' : 's'} failed in the last 24 hours: each says why and whether it can be retried (can_retry).` });
  const questions = activeRoles.filter(role => role.open_questions > 0);
  if (questions.length) next_actions.push({ tool: 'read_operation', arguments: { name: 'list_roles', arguments: { workspace_id: workspaceId } }, why: `${questions.length} role${questions.length === 1 ? ' has' : 's have'} open questions from the brief.` });
  const unfilled = activeRoles.find(role => role.slots?.some(slot => slot.open)) ?? activeRoles.find(role => role.slots === null);
  if (summary.open_slot_count > 0 && unfilled) next_actions.push({ tool: 'find_people', arguments: { workspace_id: workspaceId, role_id: unfilled.id }, why: `${summary.open_slot_count} slot${summary.open_slot_count === 1 ? ' is' : 's are'} still open.` });
  if (lanes.some(lane => lane.feedback && (lane.feedback.comments || lane.feedback.likes || lane.feedback.dislikes))) {
    const lane = lanes.find(row => row.feedback && (row.feedback.comments || row.feedback.likes || row.feedback.dislikes))!;
    next_actions.push({ tool: 'review_digest', arguments: { workspace_id: workspaceId, lane: lane.lane }, why: 'Read the client feedback on the live link.' });
  }
  if (summary.assignment_count.shortlist > 0) next_actions.push({ tool: 'contact_sheet', arguments: { workspace_id: workspaceId, lane: 'pool' }, why: 'See everyone cast so far in one picture.' });
  const lines = [`"${project.name}" (${base.project.client}): ${activeRoles.length} role${activeRoles.length === 1 ? '' : 's'}, ${summary.open_slot_count} open slot${summary.open_slot_count === 1 ? '' : 's'}.`,
    laneLine(summary.assignment_count)];
  if (questions.length) lines.push(`${questions.length} role${questions.length === 1 ? '' : 's'} with open questions.`);
  if (work.line) lines.push(work.line);
  const lastExport = exportAttempts[0];
  if (lastExport && ['failed', 'abandoned', 'blocked'].includes(lastExport.status)) lines.push(`Last export: ${lastExport.summary}`);
  if (note) lines.push(note);
  return { summary: lines.join(' '), view: 'full' as const, studio_url: studioUrl(ctx.appOrigin, project.id, workspace), ...base,
    workspace: { id: workspace.id, title: workspace.title, active_lane: isLane(workspace.active_output) ? laneId(workspace.active_output) : workspace.active_output, row_version: workspace.row_version, draft_revision: workspace.draft_revision,
      has_unpublished_changes: workspace.has_unpublished_changes },
    roles: activeRoles,
    counts: { people_in_project: summary.project_candidate_count, unreviewed_people: summary.unreviewed_candidate_count, open_slots: summary.open_slot_count,
      roles_with_open_questions: summary.roles_needing_clarification },
    lanes, live_links_readable: links !== null, active_jobs, jobs: work.groups, failed_last_24h: work.failed_last_24h, recent_exports: exportAttempts, next_actions };
}

/** A running job with no word from the worker for this long has stalled: a stage lease lasts 90 s and every
 * heartbeat or progress event renews it and moves updated_at. */
export const STALL_AFTER_MS = 5 * 60_000;
const DAY_MS = 86_400_000;
const words = (kind: string) => kind.replaceAll('_', ' ');
const reasonOf = (error: JobError | { code: string; reason_code?: string } | null | undefined) => {
  if (!error) return null;
  const detail = 'details' in error ? error.details?.reason_code : 'reason_code' in error ? error.reason_code : undefined;
  return detail ?? error.code ?? null;
};

/** Jobs of one workspace as project_status reports them: queued (a queued job with an error is retrying), running
 * (a running job past its lease is stalled), waiting for input, and failed in the last 24 hours, grouped by kind and
 * reason. Hook: failed export attempts (cycle 14, export agent) can join failed_last_24h when that read exists. */
export function jobReport(lists: { queued: Job[] | null; running: Job[] | null; waiting: Job[] | null; failed: Job[] | null }, now: number) {
  const progress = (job: Job) => job.progress_total ? `${job.progress_completed ?? 0}/${job.progress_total}` : null;
  const row = (job: Job, state: string, note: string | null) => ({ job_id: job.id, kind: job.kind, status: job.status, state, stage: job.stage, progress: progress(job), note });
  const queued = (lists.queued ?? []).map(job => {
    const reason = reasonOf(job.error) ?? reasonOf(job.last_attempt_error);
    return reason ? row(job, 'retrying', `retrying after ${reason}${job.attempt ? ` (attempt ${job.attempt + 1})` : ''}`) : row(job, 'queued', null);
  });
  const running = (lists.running ?? []).map(job => {
    const lease = job.lease_expires_at ? Date.parse(job.lease_expires_at) : NaN;
    const seen = job.updated_at ? Date.parse(job.updated_at) : NaN;
    const stalled = Number.isFinite(lease) ? lease < now : Number.isFinite(seen) && now - seen > STALL_AFTER_MS;
    const minutes = Number.isFinite(seen) ? Math.max(1, Math.round((now - seen) / 60_000)) : null;
    return stalled ? row(job, 'stalled', `stalled: no word from the worker for ${minutes ?? 'several'} minute${minutes === 1 ? '' : 's'}`) : row(job, 'running', null);
  });
  const waiting = (lists.waiting ?? []).map(job => row(job, 'waiting_for_input', 'waiting for input from a person'));
  const recent = (lists.failed ?? []).filter(job => { const at = Date.parse(job.updated_at ?? job.created_at); return Number.isFinite(at) && now - at <= DAY_MS; });
  const byKind = new Map<string, { kind: string; count: number; reasons: Map<string, number> }>();
  for (const job of recent) {
    const entry = byKind.get(job.kind) ?? { kind: job.kind, count: 0, reasons: new Map<string, number>() };
    const reason = reasonOf(job.error) ?? 'UNKNOWN';
    entry.count += 1; entry.reasons.set(reason, (entry.reasons.get(reason) ?? 0) + 1); byKind.set(job.kind, entry);
  }
  const failed_last_24h = { total: recent.length, complete: (lists.failed ?? []).length < 500 && lists.failed !== null,
    by_kind: [...byKind.values()].sort((a, b) => b.count - a.count).map(entry => ({ kind: entry.kind, count: entry.count,
      reasons: [...entry.reasons].sort((a, b) => b[1] - a[1]).map(([code, count]) => ({ code, count })) })),
    latest: [...recent].sort((a, b) => Date.parse(b.updated_at ?? b.created_at) - Date.parse(a.updated_at ?? a.created_at)).slice(0, 5)
      .map(job => ({ job_id: job.id, kind: job.kind, reason: reasonOf(job.error), message: job.error?.message ?? null, can_retry: job.can_retry ?? null })) };
  const count = (list: unknown[], one: string, many = `${one}s`) => `${list.length} ${list.length === 1 ? one : many}`;
  const parts: string[] = [];
  const plainQueued = queued.filter(job => job.state === 'queued'); const retrying = queued.filter(job => job.state === 'retrying');
  const live = running.filter(job => job.state === 'running'); const stalled = running.filter(job => job.state === 'stalled');
  if (plainQueued.length) parts.push(`${count(plainQueued, 'job')} queued`);
  if (retrying.length) parts.push(`${count(retrying, 'job')} retrying (${[...new Set(retrying.map(job => job.note!.replace(/^retrying after /u, '').replace(/ \(attempt \d+\)$/u, '')))].join(', ')})`);
  if (live.length) parts.push(`${count(live, 'job')} running`);
  if (stalled.length) parts.push(`${count(stalled, 'job')} stalled (${[...new Set(stalled.map(job => words(job.kind)))].join(', ')})`);
  if (waiting.length) parts.push(`${count(waiting, 'job')} waiting for input`);
  if (failed_last_24h.total) parts.push(`${failed_last_24h.total} failed in the last 24 h (${failed_last_24h.by_kind.map(entry =>
    `${words(entry.kind)} ${entry.count}: ${entry.reasons.map(reason => `${reason.code}${entry.reasons.length > 1 ? ` ×${reason.count}` : ''}`).join(', ')}`).join('; ')})`);
  return { active: [...queued, ...live, ...stalled, ...waiting], groups: { queued: plainQueued, retrying, running: live, stalled, waiting_for_input: waiting },
    failed_last_24h, line: parts.length ? `Jobs: ${parts.join('; ')}.` : '' };
}
