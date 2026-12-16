import { DomainError, type Actor, type ClaudeConnectionOperations } from '@eps/domain';
import { failure, json } from './http';

/* Whether the signed-in user's Claude is connected (m81). The same handler serves the signed-in HTTP route and MCP. */
export function isClaudeConnectionRoute(segments: string[]) {
  return segments.length === 2 && segments[0] === 'me' && segments[1] === 'claude-connection';
}

export async function handleClaudeConnectionRequest(request: Request, segments: string[], actor: Actor, connection: ClaudeConnectionOperations, context: { requestId: string }) {
  try {
    if (!isClaudeConnectionRoute(segments)) throw new DomainError('RESOURCE_NOT_FOUND', 'Claude connection operation not found.', 404);
    if (new URL(request.url).searchParams.size) throw new DomainError('INVALID_REQUEST', 'The Claude connection does not accept query parameters.', 400);
    if (request.method !== 'GET') throw new DomainError('METHOD_NOT_ALLOWED', 'Use GET for your Claude connection.', 405);
    return json(await connection.getClaudeConnection(actor), context.requestId);
  } catch (error) { return failure(error, context.requestId); }
}
