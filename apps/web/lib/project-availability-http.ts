import { DomainError, parseProjectAvailabilitySet, type Actor, type MutationContext, type ProjectAvailabilityOperations } from '@eps/domain';
import { failure, json, readJson } from './http';

/* Project availability (package K, item 19) under /api/v1. The same handler serves the signed-in HTTP route and MCP.
     GET  /workspaces/{workspace_id}/availability   list_project_availability
     POST /workspaces/{workspace_id}/availability   set_project_availability (Idempotency-Key; status null clears) */
export function isProjectAvailabilityRoute(s: string[]): boolean {
  return s[0] === 'workspaces' && s.length === 3 && s[2] === 'availability';
}

export async function handleProjectAvailabilityRequest(request: Request, s: string[], actor: Actor, service: ProjectAvailabilityOperations, context: MutationContext & { requestId: string }) {
  try {
    if (!isProjectAvailabilityRoute(s)) throw new DomainError('RESOURCE_NOT_FOUND', 'This availability operation is unavailable.', 404);
    if (s.some(part => !part || part.length > 200)) throw new DomainError('INVALID_REQUEST', 'Use bounded resource identifiers.', 400);
    if (new URL(request.url).search) throw new DomainError('INVALID_REQUEST', 'Availability operations do not accept query parameters.', 400);
    const id = s[1];
    if (request.method === 'GET') return json(await service.listProjectAvailability(actor, id), context.requestId);
    if (request.method === 'POST') return json(await service.setProjectAvailability(actor, id, parseProjectAvailabilitySet(await readJson(request)), context), context.requestId);
    throw new DomainError('METHOD_NOT_ALLOWED', 'Use GET or POST for a project\'s availability.', 405);
  } catch (error) { return failure(error, context.requestId); }
}
