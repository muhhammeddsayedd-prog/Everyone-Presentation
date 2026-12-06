import { randomUUID } from 'node:crypto';
import { createMcpHttpHandler, mcpProjectReadReceipt } from '../../lib/mcp-http';
import { observeMcpAuthorizationStage, mcpAuthorizationErrorCode, type McpAuthorizationTraceOptions } from '../../lib/mcp-auth';
import { createMcpCentralSessionCheck, readMcpServerEnvironment } from '../../lib/mcp-central-session';
import { currentActor } from '../../lib/session';
import type { createCentralStudio } from '@eps/central';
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
import { getDisplayPreferencesService } from '../../lib/user-preferences-service';
import { getPromptMemoryService } from '../../lib/prompt-memory';
import { getCopiesService } from '../../lib/copies';
import { getMembersService } from '../../lib/members';
import { getProjectFoldersService } from '../../lib/project-folders';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
async function handle(request: Request) {
  const traceId = randomUUID();
  const authorizationTrace: McpAuthorizationTraceOptions = { traceId, log: value => console.info('EPS MCP auth trace', JSON.stringify(value)) };
  try {
    const { config, central, runtime: runtimeConfig } = readMcpServerEnvironment();
    async function services() {
      // All factories read the current Next request's same user bearer/session.
      // The transport verifies their central principal against its authenticated actor.
      const studio = await getStudio() as Awaited<ReturnType<typeof createCentralStudio>>;
      return { studio, specs: await getSpecsService(), jobs: await getJobs(), candidates: await getCandidatesService(), appearance: await getAppearanceService(), profile: await getProfileService(),
        casting: await getCastingService(), review: await getReviewService(), presentation: await getPresentationService(),
        sharing: await optionalSharing(getReviewLinkService), settings: await getSettingsService(), scenes: await getScenesService(),
        home: await getHomeService(), onboarding: await getOnboardingService(), promptMemory: await getPromptMemoryService(), userProfile: await getUserProfileService(), preferences: await getDisplayPreferencesService(), copies: await getCopiesService(), members: await getMembersService(), folders: await getProjectFoldersService() };
    }
    return createMcpHttpHandler({ config, runtime: runtimeConfig, authorizationTrace,
      verifiedTokenLog: value => console.info('EPS MCP verified token', JSON.stringify(value)),
      ...(config.mode === 'oauth' && central ? { checkSession: createMcpCentralSessionCheck(central, config.resourceUrl) } : {}),
      localContext: async () => ({ actor: (await currentActor())!, services: await services() }),
      // OAuth never invokes currentActor or obtains identity through a browser fallback.
      oauthContext: async () => services(),
      onToolCompleted: (identity, event) => {
        const receipt = mcpProjectReadReceipt(identity, event);
        if (receipt) console.info('EPS MCP read receipt', JSON.stringify({ ...receipt, trace_id: traceId }));
      },
    })(request);
  } catch (error) {
    observeMcpAuthorizationStage(authorizationTrace, { stage: 'boundary', result: 'unavailable', status: 503,
      reason: 'configuration_unavailable', code: mcpAuthorizationErrorCode(error) });
    return failure(error);
  }
}
export { handle as POST, handle as GET, handle as DELETE };
