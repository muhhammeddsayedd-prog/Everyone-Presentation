import { randomUUID } from 'node:crypto';
import { handleJourneyRequest, isJourneyRoute } from '../../../../lib/journey-http';
import { journeyContext } from '../../../../lib/mcp';
import { composeServices } from '../../../../lib/compose-services';
import { createRateLimiter } from '../../../../lib/rate-limit';
import { serverInfo } from '../../../../lib/server-info';
import { DomainError, type ProjectCreate, type ListOptions, type ProjectPatch, type WorkspaceCreate, type WorkspacePatch,
  type UploadSessionCreate, type CompleteUpload, type AudiencePresetCreate, type AudiencePresetPatch } from '@eps/domain';
import { currentActor } from '../../../../lib/session';
import { getStudio } from '../../../../lib/studio';
import { failure, json, NO_STORE, readJson, requireSameOrigin } from '../../../../lib/http';
import { validateContract } from '../../../../lib/validation';
import { handleJobRequest } from '../../../../lib/job-http';
import { getJobs } from '../../../../lib/jobs';
import { handleSpecsRequest, isManualSpecsRoute } from '../../../../lib/specs-http';
import { getSpecsService } from '../../../../lib/specs';
import { handleScenesRequest, isScenesRoute } from '../../../../lib/scenes-http';
import { getScenesService } from '../../../../lib/scenes';
import { getCandidatesService } from '../../../../lib/candidates';
import { handleCandidatesRequest, isCandidatesRoute } from '../../../../lib/candidates-http';
import { handleMediaPlaybackRequest, handleMediaSignRequest, isMediaPlaybackRoute, isMediaSignRoute } from '../../../../lib/media-http';
import { handleCastingRequest, isCastingRoute } from '../../../../lib/casting-http';
import { getCastingService } from '../../../../lib/casting';
import { handleReviewRequest, isReviewRoute } from '../../../../lib/review-http';
import { getReviewService } from '../../../../lib/review';
import { getPresentationService } from '../../../../lib/presentation';
import { handlePresentationRequest, isPresentationRoute } from '../../../../lib/presentation-http';
import { handlePackageRequest, isPackageRoute } from '../../../../lib/package-http';
import { getGuestReviewService, getReviewLinkService } from '../../../../lib/guest';
import { handleGuestReviewRequest, handleReviewLinkRequest, isGuestReviewRoute, isReviewLinkRoute } from '../../../../lib/guest-http';
import { readRuntimeConfig } from '../../../../lib/config';
import { guestOperationClass, logGuestRequestFailure, type GuestOperationClass } from '../../../../lib/guest-error-log';
import { logLogoRequestFailure } from '../../../../lib/logo-error-log';
import { getSettingsService } from '../../../../lib/settings';
import { handleSettingsRequest, isSettingsRoute } from '../../../../lib/settings-http';
import { handleWorkspaceSummaryRequest, isWorkspaceSummaryRoute } from '../../../../lib/workspace-summary-http';
import { getAppearanceService } from '../../../../lib/appearance';
import { handleAppearanceRequest, isAppearanceRoute } from '../../../../lib/appearance-http';
import { getProfileService } from '../../../../lib/profile';
import { handleProfileRequest, isProfileRoute } from '../../../../lib/profile-http';
import { handleHomeRequest, handleOnboardingRequest, handlePromptMemoryRequest, isHomeRoute, isOnboardingRoute, isPromptMemoryRoute } from '../../../../lib/home-http';
import { getHomeService } from '../../../../lib/home';
import { getOnboardingService } from '../../../../lib/onboarding';
import { getUserProfileService } from '../../../../lib/user-profile-service';
import { handleUserProfileRequest, isUserProfileRoute } from '../../../../lib/user-profile-http';
import { getDisplayPreferencesService } from '../../../../lib/user-preferences-service';
import { handleDisplayPreferencesRequest, isDisplayPreferencesRoute } from '../../../../lib/user-preferences-http';
import { getClaudeConnectionService } from '../../../../lib/claude-connection-service';
import { handleClaudeConnectionRequest, isClaudeConnectionRoute } from '../../../../lib/claude-connection-http';
import { getProjectTeamsService } from '../../../../lib/project-teams-service';
import { handleProjectTeamsRequest, isProjectTeamsRoute } from '../../../../lib/project-teams-http';
import { getPromptMemoryService } from '../../../../lib/prompt-memory';
import { handleCopiesRequest, isCopiesRoute } from '../../../../lib/copies-http';
import { getCopiesService } from '../../../../lib/copies';
import { handleProjectAvailabilityRequest, isProjectAvailabilityRoute } from '../../../../lib/project-availability-http';
import { getProjectAvailabilityService } from '../../../../lib/project-availability';
import { handleCallLogRequest, isCallLogRoute } from '../../../../lib/call-log-http';
import { getCallLogService } from '../../../../lib/call-log';
import { handleInvitationLookup, handleMembersRequest, isInvitationLookupRoute, isMembersRoute } from '../../../../lib/members-http';
import { handleIntakeTicketRequest, isIntakeTicketRoute } from '../../../../lib/intake-ticket-http';
import { createCentralIntakeTicketHolder } from '@eps/central';
import { getCentralClient } from '../../../../lib/central-client';
import { callerHasNoCapability, getAccessHandlers, getInvitationLookup, getMembersService, getPrivateAccessService } from '../../../../lib/members';
import { handlePrivateAccessRequest, handleProjectCreateWithPeople, isPrivateAccessRoute } from '../../../../lib/private-access-http';
import { hasProjectPeople } from '@eps/domain';
import { concealRefusal, handleAccessScopeRequest, isAccessScopeRoute } from '../../../../lib/access-http';
import { handleProjectFoldersRequest, isProjectFoldersRoute } from '../../../../lib/project-folders-http';
import { getProjectFoldersService } from '../../../../lib/project-folders';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Exports wait for a render and link imports download a file; 180 s stays inside a connector's 240 s tool timeout.
export const maxDuration = 180;
const apiRateLimit = createRateLimiter({ perMinute: 1200, label: 'Studio API' });
type Context = { params: Promise<{ segments: string[] }> };

/** Frame and logo images are immutable per asset id (a new picture is a new asset), so the signed-in browser may keep
 * them (c17 C4: for a year, immutable) instead of re-reading each one through Auth, two RPCs and Storage on every screen. `private` keeps
 * them out of shared caches; every other media type (documents, transcripts) stays no-store. Same policy as
 * /candidate-photos/:id/content. */
// c17 (C4): an asset id always names the same bytes (sha256-checked), so the browser keeps the picture for a year.
const MEDIA_IMAGE_CACHE = { 'Cache-Control': 'private, max-age=31536000, immutable', Vary: 'Cookie', 'X-Content-Type-Options': 'nosniff' };
function mediaContentHeaders(mimeType: string) { return /^image\/(?:jpeg|png|webp)$/u.test(mimeType) ? MEDIA_IMAGE_CACHE : NO_STORE; }

function foundationListQuery(url: URL): ListOptions {
  const result: ListOptions = {};
  const invalid = (): never => { throw new DomainError('INVALID_REQUEST', 'Provide supported list filters and a bounded decimal page size.', 400); };
  for (const [key, value] of url.searchParams) {
    if (!['q', 'cursor', 'limit'].includes(key) || url.searchParams.getAll(key).length !== 1) invalid();
    if (key === 'limit') {
      if (!/^[1-9][0-9]*$/u.test(value) || Number(value) > 100) invalid();
      result.limit = Number(value);
    } else if (key === 'q') result.q = value;
    else result.cursor = value;
  }
  return result;
}

async function dispatch(request: Request, context: Context) {
  const requestId = randomUUID();
  let guestOperation: GuestOperationClass | null = null;
  try {
    const method = request.method;
    const { segments: s } = await context.params;
    const mutation = { idempotencyKey: request.headers.get('Idempotency-Key') ?? undefined, requestId,
      clientType: request.headers.has('authorization') ? 'api' as const : 'browser' as const };
    if (isGuestReviewRoute(s)) {
      guestOperation = guestOperationClass(s);
      return await handleGuestReviewRequest(request, s, getGuestReviewService(), mutation, { origin: readRuntimeConfig().baseUrl });
    }
    // The invite accept page reads its invitation before anyone signs in (token in X-Invite-Token, never the URL).
    if (isInvitationLookupRoute(s)) return await handleInvitationLookup(request, s, await getInvitationLookup(), requestId);
    // c18: Claude's cast-folder script hands over a listing and reads upload targets with a ticket that acts as nobody.
    if (isIntakeTicketRoute(s)) return await handleIntakeTicketRequest(request, s, async () => {
      if (readRuntimeConfig().adapterMode !== 'supabase') throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Folder hand-over requires the central business connection.', 503);
      return createCentralIntakeTicketHolder(await getCentralClient(false));
    }, requestId);
    if (method !== 'GET') requireSameOrigin(request, true);
    const actor = (await currentActor())!;
    apiRateLimit(actor.principal_id);
    // Journey reads compose other operations through the same dispatcher MCP uses (one code path, each step capability-checked).
    if (isJourneyRoute(s)) return await handleJourneyRequest(request, s, journeyContext(actor, await composeServices(requestId), 'api'), requestId, request.headers.get('Idempotency-Key') ?? undefined);
    if (isHomeRoute(s)) return await handleHomeRequest(request, s, actor, await getHomeService(), requestId);
    if (isOnboardingRoute(s)) return await handleOnboardingRequest(request, s, actor, await getOnboardingService(), mutation);
    if (isUserProfileRoute(s)) return await handleUserProfileRequest(request, s, actor, await getUserProfileService(), mutation);
    if (isDisplayPreferencesRoute(s)) return await handleDisplayPreferencesRequest(request, s, actor, await getDisplayPreferencesService(), mutation);
    if (isClaudeConnectionRoute(s)) return await handleClaudeConnectionRequest(request, s, actor, await getClaudeConnectionService(), mutation);
    if (isProjectTeamsRoute(s)) return await handleProjectTeamsRequest(request, s, actor, await getProjectTeamsService(), mutation);
    if (isPromptMemoryRoute(s)) return await handlePromptMemoryRequest(request, s, actor, await getPromptMemoryService(), mutation);
    if (isCopiesRoute(s)) return await handleCopiesRequest(request, s, actor, await getCopiesService(), mutation);
    if (isProjectAvailabilityRoute(s)) return await handleProjectAvailabilityRequest(request, s, actor, await getProjectAvailabilityService(), mutation);
    if (isCallLogRoute(s)) return await handleCallLogRequest(request, s, actor, await getCallLogService(), mutation);
    // c25 private projects: my access, ownership, the bell, guest opens and the admin People page.
    if (isPrivateAccessRoute(s)) return await handlePrivateAccessRequest(request, s, actor, await getPrivateAccessService(), mutation);
    // Folder and presentation scopes, and the one accept route for every invitation (m69g), before the project members routes.
    if (isAccessScopeRoute(s)) return await handleAccessScopeRequest(request, s, actor, await getAccessHandlers(), mutation);
    if (isMembersRoute(s)) return await handleMembersRequest(request, s, actor, await getMembersService(), mutation);
    if (isProjectFoldersRoute(s)) return await handleProjectFoldersRequest(request, s, actor, await getProjectFoldersService(), mutation);
    if (isSettingsRoute(s)) return handleSettingsRequest(request, s, actor, await getSettingsService(), mutation);
    if (isReviewLinkRoute(s)) return await handleReviewLinkRequest(request, s, actor, await getReviewLinkService(), mutation);
    if (s[0] === 'jobs') return await handleJobRequest(request, s, actor, await getJobs(), mutation);
    if (isPackageRoute(s)) {
      const studio = await getStudio();
      return await handlePackageRequest(request, s, actor, { review: await getReviewService(), presentation: await getPresentationService(),
        workspaceRowVersion: async (who, id) => (await studio.getWorkspace(who, id)).row_version }, mutation);
    }
    if (isPresentationRoute(s)) return await handlePresentationRequest(request, s, actor, await getPresentationService(), mutation);
    if (isReviewRoute(s)) return await handleReviewRequest(request, s, actor, await getReviewService(), mutation);
    if (isScenesRoute(s)) return await handleScenesRequest(request, s, actor, await getScenesService(), mutation);
    // Canonical20 composes the full assignment/order transactions. Dispatch
    // before the older role-only specs mapping; failures must never fall through.
    if (isCastingRoute(s)) return await handleCastingRequest(request, s, actor, await getCastingService(), mutation);
    if (isManualSpecsRoute(s)) return await handleSpecsRequest(request, s, actor, await getSpecsService(), mutation);
    if (isAppearanceRoute(s)) return await handleAppearanceRequest(request, s, actor, await getAppearanceService(), mutation);
    if (isProfileRoute(s)) return await handleProfileRequest(request, s, actor, await getProfileService(), mutation);
    if (isCandidatesRoute(s)) return await handleCandidatesRequest(request, s, actor, await getCandidatesService(), mutation);
    const studio = await getStudio();
    if (isWorkspaceSummaryRoute(s)) return await handleWorkspaceSummaryRequest(request, s, actor, studio, requestId);
    const url = new URL(request.url);
    const body = async <T,>(schema: string) => validateContract<T>(schema, await readJson(request));
    const paged = (result: { data: unknown; page: { next_cursor: string | null } }) =>
      Response.json({ request_id: requestId, ...result }, { headers: NO_STORE });
    if (s.length === 1 && s[0] === 'capabilities' && method === 'GET') return json({ ...await studio.getCapabilities(actor), server: await serverInfo(studio, actor) }, requestId);
    if (s.length === 1 && s[0] === 'presentation-types' && method === 'GET') {
      if (url.search) throw new DomainError('INVALID_REQUEST', 'This catalogue does not accept query parameters.', 400);
      return json(await studio.listPresentationTypes(actor), requestId);
    }
    if (s.length === 1 && s[0] === 'clients' && method === 'GET') return paged(await studio.listClients(actor, foundationListQuery(url)));
    if (s[0] === 'projects') {
      if (s.length === 1 && method === 'GET') return paged(await studio.listProjects(actor, foundationListQuery(url)));
      if (s.length === 1 && method === 'POST') {
        const created = validateContract<ProjectCreate>('ProjectCreate', await readJson(request));
        // c25: with owner_email or members the project, its owner and its people are created in one transaction.
        if (hasProjectPeople(created)) return await handleProjectCreateWithPeople(created, actor, await getPrivateAccessService(), mutation);
        return json(await studio.createProject(actor, created, mutation), requestId, 201);
      }
      if (s.length === 2 && method === 'GET') return json(await studio.getProject(actor, s[1]), requestId);
      if (s.length === 2 && method === 'PATCH') return json(await studio.updateProject(actor, s[1], await body<ProjectPatch>('ProjectPatch'), mutation), requestId);
    }
    if (s[0] === 'workspaces') {
      if (s.length === 1 && method === 'GET') return paged(await studio.listWorkspaces(actor, foundationListQuery(url)));
      if (s.length === 1 && method === 'POST') return json(await studio.createWorkspace(actor, await body<WorkspaceCreate>('WorkspaceCreate'), mutation), requestId, 201);
      if (s.length === 2 && method === 'GET') return json(await studio.getWorkspace(actor, s[1]), requestId);
      if (s.length === 2 && method === 'PATCH') return json(await studio.updateWorkspace(actor, s[1], await body<WorkspacePatch>('WorkspacePatch'), mutation), requestId);
    }
    if (s[0] === 'uploads') {
      if (s.length === 1 && method === 'POST') return json(await studio.createUploadSession(actor, await body<UploadSessionCreate>('UploadSessionCreate'), mutation), requestId, 201);
      if (s.length === 2 && method === 'GET') return json(await studio.getUploadSession(actor, s[1]), requestId);
      if (s.length === 3 && s[2] === 'complete' && method === 'POST') return json(await studio.completeUpload(actor, s[1], await body<CompleteUpload>('CompleteUpload'), mutation), requestId);
      if (s.length === 3 && s[2] === 'cancel' && method === 'POST') {
        return json(await studio.cancelUpload(actor, s[1], mutation), requestId);
      }
    }
    if (s[0] === 'media') {
      if (isMediaSignRoute(s)) {
        if (!('signMediaFrames' in studio)) throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Picture signing needs the central storage connection.', 503);
        return await handleMediaSignRequest(request, actor, { frames: (who, ids) => studio.signMediaFrames(who, ids),
          photos: async (who, ids) => (await getCandidatesService()).signCandidatePhotos(who, ids) }, requestId);
      }
      if (s.length === 2 && method === 'GET') return json(await studio.getMedia(actor, s[1]), requestId);
      if (isMediaPlaybackRoute(s) && 'playMedia' in studio) return await handleMediaPlaybackRequest(request, s, actor, studio, requestId);
      if (s.length === 3 && s[2] === 'content' && method === 'GET') {
        const media = await studio.getMediaContent(actor, s[1]);
        return new Response(new Uint8Array(media.bytes), { headers: { ...mediaContentHeaders(media.mimeType), 'Content-Type': media.mimeType } });
      }
    }
    if (s[0] === 'audience-presets') {
      if (s.length === 1 && method === 'GET') return paged(await studio.listAudiencePresets(actor, {
        q: url.searchParams.get('q') ?? undefined, cursor: url.searchParams.get('cursor') ?? undefined,
        limit: url.searchParams.has('limit') ? Number(url.searchParams.get('limit')) : undefined,
      }));
      if (s.length === 1 && method === 'POST') return json(await studio.createAudiencePreset(actor, await body<AudiencePresetCreate>('AudiencePresetCreate'), mutation), requestId, 201);
      if (s.length === 2 && method === 'PATCH') return json(await studio.updateAudiencePreset(actor, s[1], await body<AudiencePresetPatch>('AudiencePresetPatch'), mutation), requestId);
      if (s.length === 3 && s[2] === 'archive' && method === 'POST') return json(await studio.archiveAudiencePreset(actor, s[1], await body<{ row_version: number }>('ArchiveRequest'), mutation), requestId);
    }
    throw new DomainError('RESOURCE_NOT_FOUND', 'No such operation. Check the path and method against the API contract.', 404);
  } catch (e) {
    if (guestOperation !== null) logGuestRequestFailure(guestOperation, e, requestId);
    logLogoRequestFailure(e, requestId);
    const response = failure(e, requestId);
    if (e instanceof DomainError && e.status === 429) response.headers.set('Retry-After', '60');
    return response;
  }
}
/** A signed-in person with no capability at all (someone a single presentation was shared with) gets "not found" for
 * every refusal, exactly as for an id that does not exist, so a refusal never confirms what exists (m69g). */
async function handle(request: Request, context: Context) {
  const response = await dispatch(request, context);
  if (response.status !== 403) return response;
  const { segments: s } = await context.params;
  if (isGuestReviewRoute(s) || isInvitationLookupRoute(s)) return response;
  const body = await response.clone().json().catch(() => null) as { request_id?: string; error?: { code?: string; message?: string } } | null;
  const refused = new DomainError(body?.error?.code ?? 'ACCESS_DENIED', body?.error?.message ?? 'Access denied.', 403);
  const outcome = await concealRefusal(refused, callerHasNoCapability);
  return outcome === refused ? response : failure(outcome, body?.request_id);
}
export { handle as GET, handle as POST, handle as PATCH, handle as PUT, handle as DELETE };
