import { DomainError, parseOnboardingPatch, parsePromptMemoryPatch, type Actor, type MutationContext, type OnboardingOperations, type PromptMemoryOperations } from '@eps/domain';
import { failure, json, readJson } from './http';
import type { HomeOperations } from './home';

/* Home overview and the user's own guide progress. The same handlers serve the signed-in HTTP route and MCP. */
export function isHomeRoute(segments: string[]) { return segments.length === 1 && segments[0] === 'home'; }
export function isOnboardingRoute(segments: string[]) { return segments.length === 2 && segments[0] === 'me' && segments[1] === 'onboarding'; }
/** The user's own Claude prompt memory (cycle 13, m52). */
export function isPromptMemoryRoute(segments: string[]) { return segments.length === 2 && segments[0] === 'me' && segments[1] === 'prompt-memory'; }

export async function handleHomeRequest(request: Request, segments: string[], actor: Actor, home: HomeOperations, requestId: string) {
  try {
    if (!isHomeRoute(segments)) throw new DomainError('RESOURCE_NOT_FOUND', 'Home operation not found.', 404);
    if (request.method !== 'GET') throw new DomainError('METHOD_NOT_ALLOWED', 'Use GET for the Home overview.', 405);
    if (new URL(request.url).searchParams.size) throw new DomainError('INVALID_REQUEST', 'The Home overview does not accept query parameters.', 400);
    return json(await home.getHomeOverview(actor), requestId);
  } catch (error) { return failure(error, requestId); }
}

export async function handleOnboardingRequest(request: Request, segments: string[], actor: Actor, onboarding: OnboardingOperations, context: MutationContext & { requestId: string }) {
  try {
    if (!isOnboardingRoute(segments)) throw new DomainError('RESOURCE_NOT_FOUND', 'Onboarding operation not found.', 404);
    if (new URL(request.url).searchParams.size) throw new DomainError('INVALID_REQUEST', 'Guide progress does not accept query parameters.', 400);
    if (request.method === 'GET') return json(await onboarding.getOnboarding(actor), context.requestId);
    if (request.method === 'PATCH') return json(await onboarding.updateOnboarding(actor, parseOnboardingPatch(await readJson(request)), context), context.requestId);
    throw new DomainError('METHOD_NOT_ALLOWED', 'Use GET or PATCH for guide progress.', 405);
  } catch (error) { return failure(error, context.requestId); }
}

export async function handlePromptMemoryRequest(request: Request, segments: string[], actor: Actor, memory: PromptMemoryOperations, context: MutationContext & { requestId: string }) {
  try {
    if (!isPromptMemoryRoute(segments)) throw new DomainError('RESOURCE_NOT_FOUND', 'Prompt memory operation not found.', 404);
    if (new URL(request.url).searchParams.size) throw new DomainError('INVALID_REQUEST', 'Prompt memory does not accept query parameters.', 400);
    if (request.method === 'GET') return json(await memory.getPromptMemory(actor), context.requestId);
    if (request.method === 'PATCH') return json(await memory.updatePromptMemory(actor, parsePromptMemoryPatch(await readJson(request)), context), context.requestId);
    throw new DomainError('METHOD_NOT_ALLOWED', 'Use GET or PATCH for prompt memory.', 405);
  } catch (error) { return failure(error, context.requestId); }
}
