import type { Project, Workspace } from './types.ts';
import type { WorkspaceSummary } from './workspace-summary.ts';
import type { ReviewLink } from './guest-types.ts';
import type { FeedbackCounts } from './feedback-summary.ts';

/* Home (cycle 12): the Studio dashboard every sign-in lands on. The overview is composed on the server from the
   acting user's existing scoped reads (projects, workspaces, workspace summaries, jobs, review links and feedback
   summaries); it adds no new permission and stores nothing. A source the user cannot read, or one that is not
   available in this composition, is reported as unavailable: its counts are null, never shown as zero. */

export const HOME_WORKSPACE_LIMIT = 8;
export const HOME_ATTENTION_LIMIT = 8;
export const HOME_LINK_LIMIT = 6;
export const HOME_JOB_LIMIT = 6;
/** A guest link expiring within this many days is called out. */
export const HOME_EXPIRY_WINDOW_DAYS = 7;
/** Failed jobs older than this are history, not something waiting on you. */
export const HOME_FAILURE_WINDOW_DAYS = 7;

export type HomeLane = 'shortlist' | 'selection' | 'final';
export type HomeSection = 'projects' | 'workspaces' | 'jobs' | 'sharing';
export type HomeTone = 'danger' | 'warning' | 'info';
export type HomeAttentionKind = 'job_failed' | 'job_waiting' | 'roles_unclear' | 'cast_unreviewed' | 'open_slots' | 'link_expiring'
  | 'feedback_unresolved' | 'unpublished_changes';

export interface HomeAttention {
  kind: HomeAttentionKind; tone: HomeTone; count: number;
  /** Plain sentence: "3 roles need clarification". The UI adds the project name when present. */
  title: string;
  project_name: string | null; href: string;
}
export interface HomeWorkspace {
  id: string; project_id: string; project_name: string; client_name: string | null; logo_asset_id: string | null;
  active_output: HomeLane; updated_at: string; has_unpublished_changes: boolean; href: string;
  /** Null when the workspace summary was not read (beyond the first few, or unavailable). */
  lanes: { shortlist: number; selection: number; final: number | null } | null;
  open_slots: number | null; roles_needing_clarification: number | null; unreviewed_candidates: number | null; cast_count: number | null;
  latest_ready: { series_id: string; output_type: HomeLane; version_no: number }[];
}
export interface HomeJob {
  id: string; kind: string; status: 'queued' | 'running' | 'waiting_for_input' | 'failed';
  stage: string; progress_completed: number; progress_total: number | null; updated_at: string; href: string;
}
export interface HomeLink {
  id: string; series_id: string; label: string; expires_at: string | null; expires_in_days: number | null;
  latest_ready_version_id: string | null; href: string;
  feedback: FeedbackCounts | null;
}
export interface HomeOverview {
  generated_at: string;
  /** Which sources were read; an unavailable one makes its counts null and its section say so. */
  available: Record<HomeSection, boolean>;
  pulse: { projects: number | null; open_slots: number | null; unreviewed_candidates: number | null; ready_versions: number | null;
    active_links: number | null; jobs_running: number | null };
  attention: HomeAttention[];
  workspaces: HomeWorkspace[];
  jobs: HomeJob[];
  links: HomeLink[];
}

export interface HomeJobSource {
  id: string; workspace_id: string | null; kind: string; status: string; stage: string;
  progress_completed: number; progress_total: number | null; updated_at: string;
}
export interface HomeSources {
  now: Date;
  /** Null = unavailable. `more` = the first page did not hold everything (totals then become a floor, shown with "+"). */
  projects: { items: Project[]; more: boolean } | null;
  workspaces: Workspace[] | null;
  summaries: Map<string, WorkspaceSummary | null>;
  jobs: HomeJobSource[] | null;
  links: ReviewLink[] | null;
  feedback: Map<string, FeedbackCounts | null>;
}

const DAY = 86_400_000;
const TONE_RANK: Record<HomeTone, number> = { danger: 0, warning: 1, info: 2 };
/** Within a tone: what blocks work first, then what affects guests, then housekeeping. */
const KIND_RANK: Record<HomeAttentionKind, number> = { job_failed: 0, job_waiting: 1, link_expiring: 2, roles_unclear: 3, feedback_unresolved: 4, open_slots: 5, cast_unreviewed: 6, unpublished_changes: 7 };
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;
const segment = encodeURIComponent;
const lane = (value: string): HomeLane => value === 'shortlist' || value === 'final' ? value : 'selection';
const sum = (values: (number | null)[]) => values.some(value => value === null) ? null : values.reduce<number>((total, value) => total + (value as number), 0);

export function workspaceHref(workspace: Pick<Workspace, 'id' | 'project_id' | 'active_output'>): string {
  return `/projects/${segment(workspace.project_id)}/casting/${segment(workspace.id)}/${lane(workspace.active_output)}`;
}

/** Pure: the same sources always give the same overview. Tested without any service. */
export function composeHomeOverview(sources: HomeSources): HomeOverview {
  const now = sources.now.getTime();
  const projects = new Map((sources.projects?.items ?? []).map(project => [project.id, project]));
  const recent = [...(sources.workspaces ?? [])].sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, HOME_WORKSPACE_LIMIT);
  const workspaces: HomeWorkspace[] = recent.map(workspace => {
    const project = projects.get(workspace.project_id);
    const summary = sources.summaries.get(workspace.id) ?? null;
    return { id: workspace.id, project_id: workspace.project_id, project_name: project?.name ?? workspace.title, client_name: project?.client_name ?? null,
      logo_asset_id: workspace.logo_asset_id, active_output: lane(workspace.active_output), updated_at: workspace.updated_at,
      has_unpublished_changes: workspace.has_unpublished_changes, href: workspaceHref(workspace),
      lanes: summary ? { ...summary.assignment_count } : null, open_slots: summary?.open_slot_count ?? null,
      roles_needing_clarification: summary?.roles_needing_clarification ?? null, unreviewed_candidates: summary ? summary.unreviewed_candidate_count : null,
      cast_count: summary?.project_candidate_count ?? null,
      latest_ready: summary ? summary.latest_ready_versions.map(item => ({ ...item, output_type: lane(item.output_type) })) : [] };
  });
  const summarised = workspaces.filter(item => item.lanes !== null);
  const everySummary = workspaces.length > 0 && summarised.length === workspaces.length && (sources.workspaces?.length ?? 0) <= HOME_WORKSPACE_LIMIT;

  const attention: HomeAttention[] = [];
  const jobs = sources.jobs ?? [];
  const recentFailures = jobs.filter(job => job.status === 'failed' && now - Date.parse(job.updated_at) <= HOME_FAILURE_WINDOW_DAYS * DAY);
  if (recentFailures.length) attention.push({ kind: 'job_failed', tone: 'danger', count: recentFailures.length, project_name: null, href: '/processing?status=failed',
    title: `${plural(recentFailures.length, 'processing job', 'processing jobs')} failed this week` });
  const waiting = jobs.filter(job => job.status === 'waiting_for_input');
  if (waiting.length) attention.push({ kind: 'job_waiting', tone: 'warning', count: waiting.length, project_name: null, href: '/processing?status=waiting_for_input',
    title: `${plural(waiting.length, 'job needs', 'jobs need')} your input` });
  for (const item of workspaces) {
    const at = { project_name: item.project_name, href: item.href };
    if (item.roles_needing_clarification) attention.push({ kind: 'roles_unclear', tone: 'warning', count: item.roles_needing_clarification, ...at,
      title: `${plural(item.roles_needing_clarification, 'role needs', 'roles need')} clarification` });
    if (item.unreviewed_candidates) attention.push({ kind: 'cast_unreviewed', tone: 'info', count: item.unreviewed_candidates, ...at,
      title: `${plural(item.unreviewed_candidates, 'person', 'people')} not reviewed yet` });
    if (item.open_slots) attention.push({ kind: 'open_slots', tone: 'info', count: item.open_slots, ...at,
      title: `${plural(item.open_slots, 'slot is', 'slots are')} still open` });
    // "Unpublished changes" is not raised any more (cycle 12): the workspace flag never cleared, and downloads are per
    // lane; the Share button shows "changed since last download" for the open lane.
  }

  // A link that never expires (cycle 12) has no end date and never raises an expiry alert.
  const ends = (link: { expires_at: string | null }) => link.expires_at === null ? Number.POSITIVE_INFINITY : Date.parse(link.expires_at);
  const active = (sources.links ?? []).filter(link => link.revoked_at === null && ends(link) > now);
  const links: HomeLink[] = [...active].sort((a, b) => ends(a) - ends(b)).slice(0, HOME_LINK_LIMIT).map(link => ({
    id: link.id, series_id: link.series_id, label: link.label, expires_at: link.expires_at,
    expires_in_days: link.expires_at === null ? null : Math.max(0, Math.ceil((ends(link) - now) / DAY)), latest_ready_version_id: link.latest_ready_version_id,
    href: `/presentations/series/${segment(link.series_id)}/sharing`,
    feedback: link.latest_ready_version_id ? sources.feedback.get(link.latest_ready_version_id) ?? null : null }));
  for (const link of links) {
    if (link.expires_in_days !== null && link.expires_in_days <= HOME_EXPIRY_WINDOW_DAYS) attention.push({ kind: 'link_expiring', tone: 'warning', count: link.expires_in_days, project_name: link.label, href: link.href,
      title: link.expires_in_days === 0 ? 'Guest link expires today' : `Guest link expires in ${plural(link.expires_in_days, 'day', 'days')}` });
    if (link.feedback?.unresolved_count && link.latest_ready_version_id) attention.push({ kind: 'feedback_unresolved', tone: 'info', count: link.feedback.unresolved_count,
      project_name: link.label, href: `/presentations/versions/${segment(link.latest_ready_version_id)}`,
      title: `${plural(link.feedback.unresolved_count, 'guest comment is', 'guest comments are')} unresolved` });
  }
  // Expiring links: soonest first; everything else: largest first.
  attention.sort((a, b) => TONE_RANK[a.tone] - TONE_RANK[b.tone] || KIND_RANK[a.kind] - KIND_RANK[b.kind] || (a.kind === 'link_expiring' ? a.count - b.count : b.count - a.count));

  const openJobs = jobs.filter(job => ['running', 'queued', 'waiting_for_input'].includes(job.status));
  const homeJobs: HomeJob[] = [...openJobs, ...recentFailures].sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, HOME_JOB_LIMIT)
    .map(job => ({ id: job.id, kind: job.kind, status: job.status as HomeJob['status'], stage: job.stage, progress_completed: job.progress_completed,
      progress_total: job.progress_total, updated_at: job.updated_at, href: `/processing?job=${segment(job.id)}` }));

  return {
    generated_at: sources.now.toISOString(),
    available: { projects: sources.projects !== null, workspaces: sources.workspaces !== null, jobs: sources.jobs !== null, sharing: sources.links !== null },
    pulse: {
      projects: sources.projects && !sources.projects.more ? sources.projects.items.length : null,
      open_slots: everySummary ? sum(workspaces.map(item => item.open_slots)) : null,
      unreviewed_candidates: everySummary ? sum(workspaces.map(item => item.unreviewed_candidates)) : null,
      ready_versions: everySummary ? workspaces.reduce((total, item) => total + item.latest_ready.length, 0) : null,
      active_links: sources.links ? active.length : null,
      jobs_running: sources.jobs ? jobs.filter(job => job.status === 'running' || job.status === 'queued').length : null,
    },
    attention: attention.slice(0, HOME_ATTENTION_LIMIT),
    workspaces, jobs: homeJobs, links,
  };
}
