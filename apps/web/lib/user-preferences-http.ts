import { DomainError, parseDisplayPreferencesPatch, type Actor, type DisplayPreferencesOperations, type MutationContext } from '@eps/domain';
import { failure, json, readBoundedBody } from './http';

/* The signed-in user's own display preferences (m57). The same handler serves the signed-in HTTP route and MCP. */
export function isDisplayPreferencesRoute(segments: string[]) {
  return segments.length === 2 && segments[0] === 'me' && segments[1] === 'preferences';
}

async function readPatchJson(request: Request) {
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') throw new DomainError('VALIDATION_ERROR', 'Use application/json.', 400);
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await readBoundedBody(request, 16 * 1024))); }
  catch (e) { if (e instanceof DomainError) throw e; throw new DomainError('VALIDATION_ERROR', 'Malformed JSON body.', 400); }
}

export async function handleDisplayPreferencesRequest(request: Request, segments: string[], actor: Actor, preferences: DisplayPreferencesOperations,
  context: MutationContext & { requestId: string }) {
  try {
    if (!isDisplayPreferencesRoute(segments)) throw new DomainError('RESOURCE_NOT_FOUND', 'Preferences operation not found.', 404);
    if (new URL(request.url).searchParams.size) throw new DomainError('INVALID_REQUEST', 'Your display preferences do not accept query parameters.', 400);
    if (request.method === 'GET') return json(await preferences.getDisplayPreferences(actor), context.requestId);
    if (request.method === 'PATCH') return json(await preferences.updateDisplayPreferences(actor, parseDisplayPreferencesPatch(await readPatchJson(request)), context), context.requestId);
    throw new DomainError('METHOD_NOT_ALLOWED', 'Use GET or PATCH for your display preferences.', 405);
  } catch (error) { return failure(error, context.requestId); }
}
