import { createHash, randomUUID } from 'node:crypto';
import { createMcpHttpHandler, mcpProjectReadReceipt } from '../../lib/mcp-http';
import { observeMcpAuthorizationStage, mcpAuthorizationErrorCode, type McpAuthorizationTraceOptions, type McpIdentity } from '../../lib/mcp-auth';
import { createMcpCentralSessionCheck, readMcpServerEnvironment } from '../../lib/mcp-central-session';
import { currentActor } from '../../lib/session';
import type { createCentralStudio } from '@eps/central';
import { DomainError } from '@eps/domain';
import type { McpServices, McpToolFailed } from '../../lib/mcp';
import { getSpecsService } from '../../lib/specs';
import { getScenesService } from '../../lib/scenes';
import { getJobs } from '../../lib/jobs';
import { failure } from '../../lib/http';
import { getStudio } from '../../lib/studio';
import { getCandidatesService } from '../../lib/candidates';
import { getAppearanceService } from '../../lib/appearance';
import { getProfileService } from '../../lib/profile';
import { getCastingService } from '../../lib/casting';
import { getReviewService } from '../../lib/review';
import { getPresentationService } from '../../lib/presentation';
import { getReviewLinkService } from '../../lib/guest';
import { optionalSharing } from '../../lib/optional-sharing';
import { getSettingsService } from '../../lib/settings';
import { getHomeService } from '../../lib/home';
import { getOnboardingService } from '../../lib/onboarding';
import { getUserProfileService } from '../../lib/user-profile-service';
import { getProjectTeamsService } from '../../lib/project-teams-service';
import { getPromptMemoryService } from '../../lib/prompt-memory';
import { getCopiesService } from '../../lib/copies';
import { getMembersService } from '../../lib/members';
import { getProjectFoldersService } from '../../lib/project-folders';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Every factory except the studio is optional: when one cannot be built, only its own
 * tools answer FEATURE_NOT_IMPLEMENTED; discovery and every other tool keep working. */
const OPTIONAL_FACTORIES = {
  specs: getSpecsService, jobs: getJobs, candidates: getCandidatesService, appearance: getAppearanceService, profile: getProfileService,
  casting: getCastingService, review: getReviewService, presentation: getPresentationService, sharing: () => optionalSharing(getReviewLinkService),
  settings: getSettingsService, scenes: getScenesService, home: getHomeService, onboarding: getOnboardingService, promptMemory: getPromptMemoryService,
  userProfile: getUserProfileService, copies: getCopiesService, members: getMembersService, folders: getProjectFoldersService, teams: getProjectTeamsService,
} as const;

async function services(traceId: string): Promise<McpServices> {
  // All factories read the current Next request's same user bearer/session.
  // The transport verifies their central principal against its authenticated actor.
  const studio = await getStudio() as Awaited<ReturnType<typeof createCentralStudio>>;
  const names = Object.keys(OPTIONAL_FACTORIES) as (keyof typeof OPTIONAL_FACTORIES)[];
  const settled = await Promise.allSettled(names.map(name => OPTIONAL_FACTORIES[name]()));
  const composed: Record<string, unknown> = { studio };
  settled.forEach((result, index) => {
    if (result.status === 'fulfilled') { if (result.value !== undefined) composed[names[index]] = result.value; return; }
    const code = result.reason instanceof DomainError ? result.reason.code : 'UNAVAILABLE';
    console.error('EPS MCP service unavailable', JSON.stringify({ event: 'eps.mcp.service_unavailable', trace_id: traceId, service: names[index], code }));
  });
  return composed as unknown as McpServices;
}

function principalHash(identity: McpIdentity | null) {
  return identity ? createHash('sha256').update(identity.principalId, 'utf8').digest('hex').slice(0, 16) : null;
}

type Handler = ReturnType<typeof createMcpHttpHandler>;
let handler: Handler | undefined;
const traces = new WeakMap<Request, string>();
const traceOf = (request: Request) => traces.get(request) ?? 'unavailable';
/** Built once per process so the resource gate's JWKS cache survives between requests.
 * If configuration is invalid nothing is cached and the next request reads it again. */
function mcpHandler(): Handler {
  if (handler) return handler;
  const { config, central, runtime: runtimeConfig } = readMcpServerEnvironment();
  handler = createMcpHttpHandler({ config, runtime: runtimeConfig,
    verifiedTokenLog: value => console.info('EPS MCP verified token', JSON.stringify(value)),
    ...(config.mode === 'oauth' && central ? { checkSession: createMcpCentralSessionCheck(central, config.resourceUrl) } : {}),
    localContext: async request => ({ actor: (await currentActor())!, services: await services(traceOf(request)) }),
    // OAuth never invokes currentActor or obtains identity through a browser fallback.
    oauthContext: async request => services(traceOf(request)),
    onToolCompleted: (identity, event) => {
      const receipt = mcpProjectReadReceipt(identity, event);
      if (receipt) console.info('EPS MCP read receipt', JSON.stringify(receipt));
    },
    onToolFailed: (identity: McpIdentity | null, event: McpToolFailed) => {
      console.error('EPS MCP tool failed', JSON.stringify({ event: 'eps.mcp.tool_failed', ...event,
        principal_sha256_16: principalHash(identity), client_id: identity?.clientId ?? null }));
    },
  });
  return handler;
}

async function handle(request: Request) {
  const traceId = randomUUID();
  traces.set(request, traceId);
  const authorizationTrace: McpAuthorizationTraceOptions = { traceId, log: value => console.info('EPS MCP auth trace', JSON.stringify(value)) };
  try {
    return await mcpHandler()(request, { authorizationTrace });
  } catch (error) {
    observeMcpAuthorizationStage(authorizationTrace, { stage: 'boundary', result: 'unavailable', status: 503,
      reason: 'configuration_unavailable', code: mcpAuthorizationErrorCode(error) });
    return failure(error);
  }
}
export { handle as POST, handle as GET, handle as DELETE };
