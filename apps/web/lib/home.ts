import { composeHomeOverview, DomainError, HOME_LINK_LIMIT, HOME_WORKSPACE_LIMIT, type Actor, type FeedbackCounts, type HomeJobSource,
  type HomeOverview, type HomeSources, type Project, type ReviewLink, type Workspace, type WorkspaceSummary } from '@eps/domain';
import { getStudio } from './studio';
import { getJobs } from './jobs';
import { getReviewLinkService } from './guest';

/** The reads Home composes. Every one is an existing acting-user operation; nothing here widens access. */
export interface HomeReads {
  listProjects(actor: Actor): Promise<{ items: Project[]; more: boolean }>;
  listWorkspaces(actor: Actor): Promise<Workspace[]>;
  getWorkspaceSummary(actor: Actor, workspaceId: string): Promise<WorkspaceSummary>;
  listJobs(actor: Actor, status: 'running' | 'queued' | 'waiting_for_input' | 'failed'): Promise<HomeJobSource[]>;
  listReviewLinks(actor: Actor): Promise<ReviewLink[]>;
  getFeedbackCounts(actor: Actor, versionId: string): Promise<FeedbackCounts>;
}
export interface HomeOperations { getHomeOverview(actor: Actor): Promise<HomeOverview> }

/** A source the user may not read, or one this composition does not have, becomes "unavailable" (null).
 * Anything else (a bug, a malformed central response) still fails the request. */
async function optional<T>(read: () => Promise<T>): Promise<T | null> {
  try { return await read(); }
  catch (error) {
    if (error instanceof DomainError && (['FEATURE_NOT_IMPLEMENTED', 'CAPABILITY_REQUIRED', 'ACCESS_DENIED', 'RESOURCE_NOT_FOUND', 'DEPENDENCY_UNAVAILABLE'].includes(error.code)
      || error.status === 403 || error.status === 503)) return null;
    throw error;
  }
}

export function createHomeOperations(reads: HomeReads, now: () => Date = () => new Date()): HomeOperations {
  return {
    async getHomeOverview(actor) {
      const [projects, workspaces, jobs, links] = await Promise.all([
        optional(() => reads.listProjects(actor)),
        optional(() => reads.listWorkspaces(actor)),
        optional(async () => (await Promise.all((['running', 'queued', 'waiting_for_input', 'failed'] as const).map(status => reads.listJobs(actor, status)))).flat()),
        optional(() => reads.listReviewLinks(actor)),
      ]);
      const recent = [...(workspaces ?? [])].sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, HOME_WORKSPACE_LIMIT);
      const time = now();
      // A link that never expires sorts last (cycle 12).
      const ends = (link: { expires_at: string | null }) => link.expires_at === null ? Number.POSITIVE_INFINITY : Date.parse(link.expires_at);
      const versions = [...new Set((links ?? []).filter(link => link.revoked_at === null && ends(link) > time.getTime() && link.latest_ready_version_id)
        .sort((a, b) => ends(a) - ends(b)).slice(0, HOME_LINK_LIMIT).map(link => link.latest_ready_version_id as string))];
      const [summaries, feedback] = await Promise.all([
        Promise.all(recent.map(async workspace => [workspace.id, await optional(() => reads.getWorkspaceSummary(actor, workspace.id))] as const)),
        Promise.all(versions.map(async id => [id, await optional(() => reads.getFeedbackCounts(actor, id))] as const)),
      ]);
      const sources: HomeSources = { now: time, projects, workspaces, jobs, links, summaries: new Map(summaries), feedback: new Map(feedback) };
      return composeHomeOverview(sources);
    },
  };
}

/** Production composition: the same services the signed-in HTTP routes and MCP use. */
export async function getHomeService(): Promise<HomeOperations> {
  const studio = await getStudio();
  const jobs = await optional(() => getJobs());
  const sharing = await optional(() => getReviewLinkService());
  const unavailable = (): never => { throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'This source requires the central business connection.', 503); };
  return createHomeOperations({
    async listProjects(actor) { const result = await studio.listProjects(actor, { limit: 100 }); return { items: result.data, more: result.page.next_cursor !== null }; },
    async listWorkspaces(actor) { return (await studio.listWorkspaces(actor, { limit: 100 })).data; },
    getWorkspaceSummary: (actor, id) => studio.getWorkspaceSummary(actor, id),
    async listJobs(actor, status) { if (!jobs) unavailable(); return (await jobs!.listJobs(actor, { status, limit: 20 })).data; },
    async listReviewLinks(actor) { if (!sharing) unavailable(); return (await sharing!.listReviewLinks(actor, { limit: 100 })).data; },
    async getFeedbackCounts(actor, versionId) { if (!sharing) unavailable(); return (await sharing!.getFeedbackSummary(actor, versionId)).totals; },
  });
}
