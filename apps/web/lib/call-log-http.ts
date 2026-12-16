import { DomainError, type Actor, type CallLogOperations } from '@eps/domain';
import { failure, json } from './http';

/* MCP call timing (c19 S8, m84) under /api/v1. The same handler serves the signed-in HTTP route and MCP.
     GET /workspaces/{workspace_id}/tool-calls?from=&to=   tool_call_report (workspaces.read) */
export function isCallLogRoute(s: string[]): boolean {
  return s[0] === 'workspaces' && s.length === 3 && s[2] === 'tool-calls';
}

export async function handleCallLogRequest(request: Request, s: string[], actor: Actor, service: CallLogOperations, context: { requestId: string }) {
  try {
    if (!isCallLogRoute(s)) throw new DomainError('RESOURCE_NOT_FOUND', 'This call report is unavailable.', 404);
    if (s.some(part => !part || part.length > 200)) throw new DomainError('INVALID_REQUEST', 'Use bounded resource identifiers.', 400);
    if (request.method !== 'GET') throw new DomainError('METHOD_NOT_ALLOWED', 'Use GET for the call report.', 405);
    const query = Object.fromEntries(new URL(request.url).searchParams);
    return json(await service.toolCallReport(actor, s[1], query), context.requestId);
  } catch (error) { return failure(error, context.requestId); }
}
