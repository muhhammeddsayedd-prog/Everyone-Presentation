import type { createCentralStudio } from '@eps/central';
import { DomainError } from '@eps/domain';
import type { McpServices } from './mcp';
import { getSpecsService } from './specs';
import { getScenesService } from './scenes';
import { getJobs } from './jobs';
import { getStudio } from './studio';
import { getCandidatesService } from './candidates';
import { getAppearanceService } from './appearance';
import { getProfileService } from './profile';
import { getCastingService } from './casting';
import { getReviewService } from './review';
import { getPresentationService } from './presentation';
import { getReviewLinkService } from './guest';
import { optionalSharing } from './optional-sharing';
import { getSettingsService } from './settings';
import { getHomeService } from './home';
import { getOnboardingService } from './onboarding';
import { getUserProfileService } from './user-profile-service';
import { getDisplayPreferencesService } from './user-preferences-service';
import { getClaudeConnectionService } from './claude-connection-service';
import { getProjectTeamsService } from './project-teams-service';
import { getPromptMemoryService } from './prompt-memory';
import { getCopiesService } from './copies';
import { getProjectAvailabilityService } from './project-availability';
import { getCallLogService } from './call-log';
import { getAccessHandlers, getMembersService, getPrivateAccessService } from './members';
import { getProjectFoldersService } from './project-folders';

/** Every factory except the studio is optional: when one cannot be built, only its own
 * tools answer FEATURE_NOT_IMPLEMENTED; discovery and every other tool keep working. */
const OPTIONAL_FACTORIES = {
  specs: getSpecsService, jobs: getJobs, candidates: getCandidatesService, appearance: getAppearanceService, profile: getProfileService,
  casting: getCastingService, review: getReviewService, presentation: getPresentationService, sharing: () => optionalSharing(getReviewLinkService),
  settings: getSettingsService, scenes: getScenesService, home: getHomeService, onboarding: getOnboardingService, promptMemory: getPromptMemoryService,
  userProfile: getUserProfileService, preferences: getDisplayPreferencesService, claudeConnection: getClaudeConnectionService, copies: getCopiesService, availability: getProjectAvailabilityService, callLog: getCallLogService, members: getMembersService, access: getAccessHandlers, privateAccess: getPrivateAccessService, folders: getProjectFoldersService, teams: getProjectTeamsService,
} as const;

export async function composeServices(traceId: string): Promise<McpServices> {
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
