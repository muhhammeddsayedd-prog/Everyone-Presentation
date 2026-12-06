import { laneSeries } from '../../components/workspace/lanes';
import type { PresentationSeries } from '@eps/domain';
import { invalid, LANES, listAll, mapLimit, optional, type JourneyContext, type Lane, type NextAction } from './context';

interface Project { id: string; name: string; client_id: string | null; client_name: string | null; casting_workspace_id: string | null; presentation_type?: string; can_edit: boolean }
interface Workspace { id: string; title: string; active_output: string; row_version: number; draft_revision: number; has_unpublished_changes: boolean }
interface Summary { roles_needing_clarification: number; project_candidate_count: number; unreviewed_candidate_count: number | null; open_slot_count: number;
  assignment_count: { shortlist: number; selection: number; final: number | null } }
interface Role { id: string; name: string; headcount: number | null; clarifications: { resolved?: boolean }[]; archived: boolean }
interface Link { id: string; series_id: string; label: string | null; expires_at: string | null; never_expires?: boolean; revoked_at: string | null; held?: boolean; feedback_visibility?: string }
interface Job { id: string; kind: string; status: string; stage: string | null; progress_completed: number | null; progress_total: number | null; created_at: string }
interface Slot { id: string; label: string; archived: boolean }
interface Assignment { id: string; slot_id: string; position: string }
interface PersonFeedback { likes: number; dislikes: number; comment_count: number; unresolved_count: number }

/** Search projects (and their clients) by text; newest first. */
export async function findProject(ctx: JourneyContext, input: { q?: string; limit?: number }) {
  const q = input.q?.trim();
  if (q !== undefined && (q.length < 1 || q.length > 200)) invalid('Search text must be 1–200 characters.');
  const limit = Math.min(Math.max(input.limit ?? 10, 1), 25);
  const projects = (await ctx.call<Project[]>('list_projects', { ...(q ? { q } : {}), limit })).data;
  const rows = projects.map(project => ({ project_id: project.id, name: project.name, client: project.client_name ?? 'Not provided',
    workspace_id: project.casting_workspace_id, started: Boolean(project.casting_workspace_id), can_edit: project.can_edit }));
  const next_actions: NextAction[] = rows.slice(0, 3).map(row => ({ tool: 'project_status', arguments: { project_id: row.project_id }, why: `See where "${row.name}" stands.` }));
  return { summary: rows.length ? `${rows.length} project${rows.length === 1 ? '' : 's'} found${q ? ` for "${q}"` : ''}.` : `No projects found${q ? ` for "${q}"` : ''}.`,
    projects: rows, next_actions };
}

/** One read of where a project stands: roles and open questions, lane counts, live links and their feedback, running work. */
export async function projectStatus(ctx: JourneyContext, input: { project_id: string }) {
  const project = (await ctx.call<Project>('get_project', { project_id: input.project_id })).data;
  const base = { project: { id: project.id, name: project.name, client: project.client_name ?? 'Not provided', presentation_type: project.presentation_type ?? 'casting', can_edit: project.can_edit } };
  const workspaceId = project.casting_workspace_id;
  if (!workspaceId) {
    return { summary: `"${project.name}" has no presentation yet.`, ...base, workspace: null, roles: [], counts: null, lanes: [], active_jobs: [], live_links_readable: null,
      next_actions: [{ tool: 'start_presentation', arguments: { body: { project_id: project.id } },
        why: 'Start the presentation for this project (send a new idempotency_key; add brief_text to read the breakdown into roles).' }] satisfies NextAction[] };
  }
  const [workspace, summary, roles, series, links, queued, running, assignments] = await Promise.all([
    ctx.call<Workspace>('get_workspace', { workspace_id: workspaceId }).then(result => result.data),
    ctx.call<Summary>('get_workspace_summary', { workspace_id: workspaceId }).then(result => result.data),
    listAll<Role>(ctx.call, 'list_roles', { workspace_id: workspaceId }),
    optional(listAll<PresentationSeries>(ctx.call, 'list_presentation_series', { workspace_id: workspaceId })),
    optional(listAll<Link>(ctx.call, 'list_review_links', { workspace_id: workspaceId })),
    optional(listAll<Job>(ctx.call, 'list_jobs', { workspace_id: workspaceId, status: 'queued' }, 50)),
    optional(listAll<Job>(ctx.call, 'list_jobs', { workspace_id: workspaceId, status: 'running' }, 50)),
    optional(listAll<Assignment>(ctx.call, 'list_assignments', { workspace_id: workspaceId, output_type: 'shortlist' }, 2000)),
  ]);
  // Slot ids per role, so casting, pictures and hide/show can name a slot without another read.
  const liveRoles = roles.filter(role => !role.archived);
  const slotsByRole = await mapLimit(liveRoles, 4, async role => (await optional(listAll<Slot>(ctx.call, 'list_slots', { role_id: role.id }))) ?? null);
  const activeRoles = liveRoles.map((role, index) => {
    const slots = slotsByRole[index]?.filter(slot => !slot.archived).map(slot => {
      const here = (assignments ?? []).filter(row => row.slot_id === slot.id);
      return { slot_id: slot.id, label: slot.label, people: here.length, main_assignment_id: here.find(row => row.position === 'main')?.id ?? null, open: here.length === 0 };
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
    return { lane, people: lane === 'final' ? summary.assignment_count.final : summary.assignment_count[lane], series_id: chosen?.id ?? null,
      live_links: laneLinks.map(link => ({ id: link.id, series_id: link.series_id, label: link.label, expires_at: link.never_expires ? null : link.expires_at, never_expires: Boolean(link.never_expires), held: Boolean(link.held) })),
      feedback };
  }));
  const active_jobs = [...(queued ?? []), ...(running ?? [])].map(job => ({ job_id: job.id, kind: job.kind, status: job.status, stage: job.stage,
    progress: job.progress_total ? `${job.progress_completed ?? 0}/${job.progress_total}` : null }));
  const next_actions: NextAction[] = [];
  for (const job of active_jobs.slice(0, 2)) next_actions.push({ tool: 'wait_for_job', arguments: { job_id: job.job_id }, why: `Follow the ${job.kind.replaceAll('_', ' ')} in progress.` });
  const questions = activeRoles.filter(role => role.open_questions > 0);
  if (questions.length) next_actions.push({ tool: 'read_operation', arguments: { name: 'list_roles', arguments: { workspace_id: workspaceId } }, why: `${questions.length} role${questions.length === 1 ? ' has' : 's have'} open questions from the brief.` });
  const unfilled = activeRoles.find(role => role.slots?.some(slot => slot.open)) ?? activeRoles.find(role => role.slots === null);
  if (summary.open_slot_count > 0 && unfilled) next_actions.push({ tool: 'find_people', arguments: { workspace_id: workspaceId, role_id: unfilled.id }, why: `${summary.open_slot_count} slot${summary.open_slot_count === 1 ? ' is' : 's are'} still open.` });
  if (lanes.some(lane => lane.feedback && (lane.feedback.comments || lane.feedback.likes || lane.feedback.dislikes))) {
    const lane = lanes.find(row => row.feedback && (row.feedback.comments || row.feedback.likes || row.feedback.dislikes))!;
    next_actions.push({ tool: 'review_digest', arguments: { workspace_id: workspaceId, lane: lane.lane }, why: 'Read the client feedback on the live link.' });
  }
  if (summary.assignment_count.shortlist > 0) next_actions.push({ tool: 'contact_sheet', arguments: { workspace_id: workspaceId, lane: 'shortlist' }, why: 'See everyone cast so far in one picture.' });
  const lines = [`"${project.name}" (${base.project.client}): ${activeRoles.length} role${activeRoles.length === 1 ? '' : 's'}, ${summary.open_slot_count} open slot${summary.open_slot_count === 1 ? '' : 's'}.`,
    `Shortlist ${summary.assignment_count.shortlist}, Selection ${summary.assignment_count.selection}, Final ${summary.assignment_count.final ?? 0}.`];
  if (questions.length) lines.push(`${questions.length} role${questions.length === 1 ? '' : 's'} with open questions.`);
  if (active_jobs.length) lines.push(`${active_jobs.length} job${active_jobs.length === 1 ? '' : 's'} running.`);
  return { summary: lines.join(' '), ...base,
    workspace: { id: workspace.id, title: workspace.title, active_lane: workspace.active_output, row_version: workspace.row_version, draft_revision: workspace.draft_revision,
      has_unpublished_changes: workspace.has_unpublished_changes },
    roles: activeRoles,
    counts: { people_in_project: summary.project_candidate_count, unreviewed_people: summary.unreviewed_candidate_count, open_slots: summary.open_slot_count,
      roles_with_open_questions: summary.roles_needing_clarification },
    lanes, live_links_readable: links !== null, active_jobs, next_actions };
}
