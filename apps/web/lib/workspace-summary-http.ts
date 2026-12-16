import { DomainError, type Actor, type WorkspaceJobCountOperations, type WorkspaceStatusOperations, type WorkspaceSummaryOperations, workspaceSummaryId } from '@eps/domain';
import { json } from './http';

/** GET /workspaces/{id}/summary, and (c19, m82) /role-counts and /slide-roster, (m86) /job-counts: whole-workspace reads, one call each. */
const READS = ['summary', 'role-counts', 'slide-roster', 'job-counts'];
export function isWorkspaceSummaryRoute(segments: string[]) {
  return segments.length === 3 && segments[0] === 'workspaces' && READS.includes(segments[2]);
}
/** The same handler is used by the signed-in HTTP route and MCP dispatcher. */
export async function handleWorkspaceSummaryRequest(request: Request, segments: string[], actor: Actor,
  service: WorkspaceSummaryOperations & WorkspaceStatusOperations & Partial<WorkspaceJobCountOperations>, requestId: string) {
  if (!isWorkspaceSummaryRoute(segments) || request.method !== 'GET') throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'This workspace summary operation is unavailable.', 503);
  if ([...new URL(request.url).searchParams].length || request.body !== null) throw new DomainError('VALIDATION_FAILED', 'Workspace summary accepts only its workspace path identifier.', 400);
  const workspaceId = workspaceSummaryId(segments[1]);
  if (segments[2] === 'role-counts') return json(await service.getWorkspaceRoleCounts(actor, workspaceId), requestId);
  if (segments[2] === 'slide-roster') return json(await service.getWorkspaceSlideRoster(actor, workspaceId), requestId);
  if (segments[2] === 'job-counts') {
    if (!service.getWorkspaceJobCounts) throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Job counts are unavailable on this server.', 501);
    return json(await service.getWorkspaceJobCounts(actor, workspaceId), requestId);
  }
  return json(await service.getWorkspaceSummary(actor, workspaceId), requestId);
}
