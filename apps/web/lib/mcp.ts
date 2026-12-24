import { createHash, randomUUID } from 'node:crypto';
import Ajv2020 from 'ajv/dist/2020';
import type { ValidateFunction } from 'ajv';
import addFormats from 'ajv-formats';
import { Server, type CallToolResult, type Tool } from '@modelcontextprotocol/server';
import { DomainError, callScopeIds, hasProjectPeople, sanitizeAgentLabel, type Actor, type PrivateAccessOperations, type ProjectCreate, type WorkspaceCreate, type WorkspacePatch, type ProjectPatch,
  type UploadSessionCreate, type CompleteUpload, type AudiencePresetCreate, type AudiencePresetPatch } from '@eps/domain';
import type { createCentralStudio } from '@eps/central';
import catalog from '../../../contracts/mcp-tool-catalog.json';
import { handleSpecsRequest, isManualSpecsRoute, type SpecsOperations } from './specs-http';
import { handleScenesRequest, isScenesRoute, type ScenesOperations } from './scenes-http';
import { handleJobRequest, type JobOperations } from './job-http';
import { handleCandidatesRequest, isCandidatesRoute, type CandidatesOperations } from './candidates-http';
import { handleCastingRequest, isCastingRoute } from './casting-http';
import { handleReviewRequest, isReviewRoute } from './review-http';
import type { CastingOperations } from '@eps/domain';
import type { ReviewOperations } from '@eps/domain';
import type { ExportAttemptStart, ExportAttemptUpdate, PresentationOperations } from '@eps/domain';
import { handlePresentationRequest, isPresentationRoute } from './presentation-http';
import { handleReviewLinkRequest, isReviewLinkRoute } from './guest-http';
import type { ReviewLinkOperations } from '@eps/domain';
import { handleMediaPlaybackRequest, isMediaPlaybackRoute } from './media-http';
import { failure, json, NO_STORE } from './http';
import { serverInfo } from './server-info';
import { checkMcpSuccess, outputCheckMode, type McpContractWarning } from './mcp-output-validation';
import { handleJourneyRequest, isJourneyRoute } from './journey-http';
import { META_TOOL_NAMES, META_TOOLS, operationScore } from './mcp-meta';
import { packagePresentation } from './package-http';
import { fetchRemoteFile } from './remote-fetch';
import { transferTus } from './resumable-transfer';
import { readCentralConfig, retryAfterSeconds } from '@eps/central';
import type { UploadSession } from '@eps/domain';
import { readRuntimeConfig } from './config';
import type { JourneyContext, OperationResult, UploadTarget } from './journey/context';
import { mcpErrorText } from './mcp-error-text';
import { contactsFrom, explainRefusal, type ContactLookup } from './mcp-refusals';
import { mcpCapabilityAllowed } from './mcp-capabilities';
import { handleSettingsRequest, isSettingsRoute } from './settings-http';
import type { SettingsOperations } from '@eps/domain';
import { handleWorkspaceSummaryRequest, isWorkspaceSummaryRoute } from './workspace-summary-http';
import { handleAppearanceRequest, isAppearanceRoute } from './appearance-http';
import type { AppearanceOperations } from './appearance';
import { handleProfileRequest, isProfileRoute } from './profile-http';
import type { ProfileOperations } from './profile';
import { handleHomeRequest, handleOnboardingRequest, handlePromptMemoryRequest, isHomeRoute, isOnboardingRoute, isPromptMemoryRoute } from './home-http';
import type { HomeOperations } from './home';
import type { ClaudeConnectionOperations, DisplayPreferencesOperations, OnboardingOperations, ProjectFolderOperations, ProjectTeamOperations, PromptMemoryOperations, UserProfileOperations } from '@eps/domain';
import { handleUserProfileRequest, isUserProfileRoute } from './user-profile-http';
import { handleProjectTeamsRequest, isProjectTeamsRoute } from './project-teams-http';
import { handleDisplayPreferencesRequest, isDisplayPreferencesRoute } from './user-preferences-http';
import { handleClaudeConnectionRequest, isClaudeConnectionRoute } from './claude-connection-http';
import { handleCopiesRequest, isCopiesRoute } from './copies-http';
import { handleProjectAvailabilityRequest, isProjectAvailabilityRoute } from './project-availability-http';
import { handleCallLogRequest, isCallLogRoute } from './call-log-http';
import { handleProjectFoldersRequest, isProjectFoldersRoute } from './project-folders-http';
import type { CallLogOperations, CopyOperations, ProjectAvailabilityOperations } from '@eps/domain';
import { handleMembersRequest, isMembersRoute } from './members-http';
import { handleAccessScopeRequest, isAccessScopeRoute, type AccessHandlers } from './access-http';
import type { MemberOperations } from '@eps/domain';
import { handlePrivateAccessRequest, handleProjectCreateWithPeople, isPrivateAccessRoute } from './private-access-http';

const IMPLEMENTED = new Set(['get_capabilities','list_projects','list_clients','list_presentation_types','create_project','get_project','update_project','list_workspaces','create_workspace',
  'get_workspace','get_workspace_summary','get_workspace_role_counts','get_workspace_slide_roster','get_workspace_job_counts','update_workspace','get_specs','submit_specs','update_specs','list_roles','create_role','update_role',
  'archive_role','list_slots','resize_role_slots','update_slot','reorder_workspace','create_upload_session','get_upload_session',
  'complete_upload','cancel_upload','get_media','play_media','list_audience_presets','create_audience_preset','update_audience_preset',
  'archive_audience_preset','list_jobs','get_job','retry_job','cancel_job',
  'search_candidates','create_candidate','get_candidate','update_candidate','confirm_candidate_reviewed','archive_candidate',
  'get_candidate_media','update_candidate_frames','list_duplicate_matches','resolve_duplicate','suggest_candidate_filters','extract_candidate_frames',
  'list_candidate_support','archive_candidate_support','list_candidate_photos','request_auto_frames',
  'list_candidate_observations','review_candidate_observation','start_enrichment_batch','get_enrichment_batch','get_candidate_facets',
  'get_candidate_profile','update_candidate_profile','list_candidate_profile_fields',
  'list_workspace_candidates','add_workspace_candidate','update_workspace_candidate','remove_workspace_candidate',
  'list_workspace_uploads','suggest_media_repairs','apply_media_repairs','get_candidate_role_fits','get_cast_filter_options',
  // c19 (S7): another spelling of a person's name.
  'add_name_alias']);
const CASTING_TOOLS = new Set(['list_assignments','create_assignment','update_assignment','set_slot_main','undo_slot_main','remove_assignment',
  // Bulk casting (cycle 14, m66).
  'cast_slot_bulk','set_assignment_notes_bulk',
  // Many slots in one call (cycle 15).
  'cast_slots_bulk']);
const REVIEW_TOOLS = new Set(['list_presentation_series','create_presentation_series','get_presentation_series','update_presentation_series','get_workspace_review','create_ai_suggestion','get_ai_suggestion','request_workspace_review_fit','request_portrait_framing','get_casting_retirement','undo_casting_retirement']);
// package_presentation stays an in-app HTTP route (Download dialog); MCP clients get the export operation instead.
const PRESENTATION_TOOLS = new Set(['list_versions', 'generate_version', 'get_version', 'download_version_pdf', 'download_version_pptx', 'play_version_media']);
const SHARING_TOOLS = new Set(['list_review_links', 'create_review_link', 'update_review_link', 'revoke_review_link', 'rotate_review_link', 'list_feedback', 'get_feedback_summary', 'create_comment', 'update_comment', 'set_preference', 'prepare_pdf_export', 'get_pdf_export', 'download_pdf_export',
  // Live links (cycle 12): feedback on people, team replies, picks, availability answers, hold.
  'list_person_feedback', 'create_person_comment', 'set_staff_pick', 'answer_availability', 'hold_review_link']);
const SETTINGS_TOOLS = new Set(['get_settings', 'update_settings']);
/** Structured scenes (cycle 7). Always advertised; a composition without the central scene service answers FEATURE_NOT_IMPLEMENTED. */
const SCENE_TOOLS = new Set(['list_scenes', 'create_scene', 'update_scene', 'reorder_scenes', 'archive_scene', 'link_scene_occurrence',
  'update_scene_occurrence', 'unlink_scene_occurrence', 'list_role_occurrences', 'confirm_scene_proposals', 'reject_scene_proposals']);
/** Home overview and the user's own guide progress (cycle 12). Always advertised; a composition without them answers FEATURE_NOT_IMPLEMENTED. */
const HOME_TOOLS = new Set(['get_home_overview', 'get_onboarding', 'update_onboarding',
  // Claude prompt memory (cycle 13, m52).
  'get_prompt_memory', 'update_prompt_memory']);
/** The user's own profile (cycle 13, m51). Always advertised; a composition without the profile service answers FEATURE_NOT_IMPLEMENTED. */
const USER_PROFILE_TOOLS = new Set(['get_my_profile', 'update_my_profile', 'set_my_profile_photo']);
/** The user's own display preferences (cycle 13, m57: light/dark theme). Always advertised; a composition without the service answers FEATURE_NOT_IMPLEMENTED. */
const PREFERENCE_TOOLS = new Set(['get_my_preferences', 'update_my_preferences']);
const CLAUDE_CONNECTION_TOOLS = new Set(['get_my_claude_connection']);
const TEAM_TOOLS = new Set(['list_project_teams', 'get_person_profile']);
/** Presentation copies (cycle 11, m41). Always advertised; a composition without the central copy service answers FEATURE_NOT_IMPLEMENTED. */
const COPY_TOOLS = new Set(['list_copies', 'create_copy', 'update_copy', 'set_copy_slots', 'ungroup_copy', 'set_slides_hidden']);
/** Project availability (package K). Always advertised; a composition without the service answers FEATURE_NOT_IMPLEMENTED. */
const AVAILABILITY_TOOLS = new Set(['list_project_availability', 'set_project_availability']);
/** MCP call timing (c19 S8, m84). Always advertised; a composition without the service answers FEATURE_NOT_IMPLEMENTED. */
const CALL_LOG_TOOLS = new Set(['tool_call_report']);
/** Project members and invitations (cycle 12, m47). Always advertised; a composition without the member service answers FEATURE_NOT_IMPLEMENTED. */
const MEMBER_TOOLS = new Set(['invite_to_project', 'list_project_members', 'update_project_member', 'revoke_project_member', 'revoke_project_invitation',
  'resend_project_invite', 'accept_project_invitation', 'get_my_project_access']);
/** Invite scopes (cycle 14, m69g): folder and presentation access, shared-with-me. accept_project_invitation goes through the same
 * handler when it is composed, so one accept tool takes a project, folder or presentation link. */
const ACCESS_TOOLS = new Set(['invite_to_folder', 'list_folder_access', 'invite_to_presentation', 'list_presentation_access', 'revoke_access_grant',
  'revoke_scope_invitation', 'list_invite_scopes', 'list_shared_presentations', 'open_shared_presentation']);
/** Private projects (c25): my access, ownership transfer, the bell, guest opens and the admin People page. Always advertised;
 * a composition without the service answers FEATURE_NOT_IMPLEMENTED (central SQL refuses non-admins with ADMIN_REQUIRED). */
const PRIVATE_ACCESS_TOOLS = new Set(['get_my_access', 'transfer_project_ownership', 'note_project_open', 'list_my_notifications', 'mark_notifications_read',
  'admin_list_people', 'admin_get_person', 'admin_remove_person', 'admin_transfer_projects', 'admin_list_guests']);
/** Project folders and group folders (cycle 11, m42). Always advertised; a composition without the folder service answers FEATURE_NOT_IMPLEMENTED. */
const FOLDER_TOOLS = new Set(['list_project_folders', 'update_project_folder', 'list_project_groups', 'create_project_group', 'update_project_group',
  // Cycle 14 (m68): the Studio 'test' label.
  'set_project_label']);
/** Journey tools (MCP journey layer): intent-level reads composed from the operations above. With the escape hatch they form the default toolset. */
export const JOURNEY_TOOLS = new Set(['find_project', 'project_status', 'find_people', 'view_person', 'contact_sheet', 'review_digest', 'wait_for_job',
  // Journey writes (phase 4).
  'start_presentation', 'adjust_roles', 'add_person', 'cast_people', 'set_picture', 'organise_slides', 'share_with_client', 'invite_people', 'reply_to_client',
  // Files and export (phase 5).
  'export', 'check_export', 'bring_in_file',
  // Bulk casting (cycle 14).
  'cast_slot', 'set_notes',
  // Project lifecycle (cycle 14, m68).
  'archive_project', 'label_project',
  // c18 Bring in cast: Claude Code's local cast folders (ticket + script), the check, and the batch's progress.
  'bring_in_cast', 'check_cast_files', 'cast_intake_status']);
const entries = catalog.tools.filter(tool => IMPLEMENTED.has(tool.name) || JOURNEY_TOOLS.has(tool.name) || HOME_TOOLS.has(tool.name) || USER_PROFILE_TOOLS.has(tool.name) || PREFERENCE_TOOLS.has(tool.name) || CLAUDE_CONNECTION_TOOLS.has(tool.name) || TEAM_TOOLS.has(tool.name) || COPY_TOOLS.has(tool.name) || AVAILABILITY_TOOLS.has(tool.name) || CALL_LOG_TOOLS.has(tool.name) || MEMBER_TOOLS.has(tool.name) || ACCESS_TOOLS.has(tool.name) || PRIVATE_ACCESS_TOOLS.has(tool.name) || FOLDER_TOOLS.has(tool.name) || SCENE_TOOLS.has(tool.name) || CASTING_TOOLS.has(tool.name) || REVIEW_TOOLS.has(tool.name) || PRESENTATION_TOOLS.has(tool.name) || SHARING_TOOLS.has(tool.name) || SETTINGS_TOOLS.has(tool.name));
const ajv = new Ajv2020({ allErrors: true, strict: false }); addFormats(ajv);
// Compiled on first use: compiling every input schema at import slowed each cold start.
const checks = new Map<string, ValidateFunction>();
function inputCheck(name: string): ValidateFunction | undefined {
  let check = checks.get(name);
  if (!check) {
    const entry = entries.find(tool => tool.name === name);
    if (!entry) return undefined;
    check = ajv.compile(entry.inputSchema); checks.set(name, check);
  }
  return check;
}
export interface McpServices { studio: Awaited<ReturnType<typeof createCentralStudio>>; specs: SpecsOperations; jobs: JobOperations; candidates: CandidatesOperations; casting?: CastingOperations; review?: ReviewOperations; presentation?: PresentationOperations; sharing?: ReviewLinkOperations; settings?: SettingsOperations; scenes?: ScenesOperations; appearance?: AppearanceOperations; profile?: ProfileOperations; home?: HomeOperations; onboarding?: OnboardingOperations; userProfile?: UserProfileOperations; preferences?: DisplayPreferencesOperations; claudeConnection?: ClaudeConnectionOperations; promptMemory?: PromptMemoryOperations; copies?: CopyOperations; availability?: ProjectAvailabilityOperations; callLog?: CallLogOperations; members?: MemberOperations; access?: AccessHandlers; privateAccess?: PrivateAccessOperations; folders?: ProjectFolderOperations; teams?: ProjectTeamOperations }
export interface McpToolCompleted { operation: string; result: Record<string, unknown> }
export interface McpToolFailed { operation: string; request_id: string; code: string; status: number | null; retryable: boolean; trace_id?: string | null }
/** c19 S8: one record per tools/call. Only fixed fields: no arguments, results, names or credentials. */
export interface McpToolCall {
  tool: string; operation: string | null; started_at: string; duration_ms: number; result_code: string;
  workspace_id: string | null; project_id: string | null;
  /** From the call's _meta ('eps/agent' or 'agent'), already sanitised; the transport may override it with X-EPS-Agent. */
  agent: string | null;
}
export interface McpAuthority { allowedCapabilities?: readonly string[];
  /** Capabilities the transport already read for this exchange; saves a second lookup per message. */
  currentCapabilities?: { principal_id: string; capabilities: readonly string[] };
  /** Which tools tools/list shows; every tool stays callable by name either way. */
  toolset?: McpToolset;
  onToolCompleted?(event: McpToolCompleted): void | Promise<void>;
  onToolFailed?(event: McpToolFailed): void | Promise<void>;
  /** c19 S8: timing per call. Called once per tools/call after the result is ready and never awaited: a slow, failing or
   * throwing sink cannot change or delay the result. */
  onToolCall?(event: McpToolCall): void | Promise<void> }

const RESULT_CODE = /^[A-Z][A-Z0-9_]{0,63}$/u;
/** The public error code of a tool result ('ok' for a success). */
export function mcpResultCode(result: CallToolResult | undefined): string {
  if (!result) return 'INTERNAL_ERROR';
  if (!result.isError) return 'ok';
  const body = result.structuredContent && typeof result.structuredContent === 'object' ? result.structuredContent as Record<string, unknown> : {};
  const error = body.error && typeof body.error === 'object' ? body.error as Record<string, unknown> : {};
  return typeof error.code === 'string' && RESULT_CODE.test(error.code) ? error.code : 'UNKNOWN';
}
/** Builds the call record and hands it to the sink without waiting. Never throws. */
export function observeMcpToolCall(authority: Pick<McpAuthority, 'onToolCall'>, params: { name: string; arguments?: unknown; _meta?: unknown },
  startedAt: number, elapsedMs: number, resultCode: string): void {
  if (!authority.onToolCall) return;
  try {
    const scope = callScopeIds(params.arguments);
    const meta = params._meta && typeof params._meta === 'object' ? params._meta as Record<string, unknown> : {};
    const tool = /^[a-z][a-z0-9_]{0,63}$/u.test(params.name) ? params.name : 'unknown_tool';
    const event: McpToolCall = { tool, operation: META_TOOL_NAMES.has(tool) && tool !== 'find_operations' ? scope.operation : null,
      started_at: new Date(startedAt).toISOString(), duration_ms: Math.min(3_600_000, Math.max(0, Math.round(elapsedMs))), result_code: resultCode,
      workspace_id: scope.workspace_id, project_id: scope.project_id, agent: sanitizeAgentLabel(meta['eps/agent'] ?? meta.agent) };
    const pending = authority.onToolCall(event);
    if (pending && typeof (pending as Promise<void>).catch === 'function') (pending as Promise<void>).catch(() => { /* Logging never changes a result. */ });
  } catch { /* Logging never changes a result. */ }
}

/** Toolsets: 'default' is the journey tools plus the escape hatch (find/read/run any operation); 'full' lists every tool.
 * A client asks for 'full' with the X-EPS-Toolset: full header. MCP_DEFAULT_TOOLSET=full restores the old default. */
export type McpToolset = 'default' | 'full';
export function mcpToolsets(): McpToolset[] { return ['default', 'full']; }
export function defaultToolset(env: Record<string, string | undefined> = process.env): McpToolset {
  return env.MCP_DEFAULT_TOOLSET === 'full' || env.MCP_DEFAULT_TOOLSET === 'atomic' ? 'full' : 'default';
}
export interface McpToolListOptions { toolset?: McpToolset; allServices?: boolean;
  enabled?: { casting?: boolean; review?: boolean; presentation?: boolean; sharing?: boolean; settings?: boolean } }

export function implementedMcpTools(options?: McpToolListOptions): Tool[];
export function implementedMcpTools(castingEnabled?: boolean, reviewEnabled?: boolean, presentationEnabled?: boolean, sharingEnabled?: boolean, settingsEnabled?: boolean): Tool[];
export function implementedMcpTools(first: boolean | McpToolListOptions = false, reviewEnabled = false, presentationEnabled = false, sharingEnabled = false, settingsEnabled = false): Tool[] {
  const all = typeof first === 'object' && first.allServices === true;
  const enabled = typeof first === 'object' ? { casting: all || Boolean(first.enabled?.casting), review: all || Boolean(first.enabled?.review),
    presentation: all || Boolean(first.enabled?.presentation), sharing: all || Boolean(first.enabled?.sharing), settings: all || Boolean(first.enabled?.settings) }
    : { casting: first, review: reviewEnabled, presentation: presentationEnabled, sharing: sharingEnabled, settings: settingsEnabled };
  const toolset = typeof first === 'object' ? first.toolset ?? 'full' : 'full';
  return entries.filter(tool => toolset === 'full' || JOURNEY_TOOLS.has(tool.name)).filter(tool => (enabled.casting || !CASTING_TOOLS.has(tool.name)) && (enabled.review || !REVIEW_TOOLS.has(tool.name)) && (enabled.presentation || !PRESENTATION_TOOLS.has(tool.name)) && (enabled.sharing || !SHARING_TOOLS.has(tool.name)) && (enabled.settings || !SETTINGS_TOOLS.has(tool.name))).map(tool => ({ tool, title: (tool as { title?: string }).title })).map(({ tool: { name, description, inputSchema, outputSchema, annotations }, title }) =>
    // JSON-import inference widens literal schema values. The checked-in catalog
    // is validated by AJV here and by the official SDK in protocol tests.
    ({ name, ...(title ? { title } : {}), description, inputSchema, outputSchema, annotations }) as unknown as Tool);
}

/** What tools/list sends for a tool. Journey tools leave out their output schema: their results are open objects
 * (summary + next_actions), the server still validates every result against the catalog, and a client that caches an
 * output schema would otherwise reject results that gained a field. It also keeps the default list small. */
export function advertisedTool(tool: Tool): Tool {
  if (!JOURNEY_TOOLS.has(tool.name)) return tool;
  return Object.fromEntries(Object.entries(tool).filter(([field]) => field !== 'outputSchema')) as Tool;
}

/** Local development transport only. Browser sessions are not an OAuth authorization
 * server. Hosting/remote MCP stay disabled until M07 verifies resource audiences. */
export function requireLocalMcpRequest(request: Request, config: { adapterMode: string; environment: string; baseUrl: string }) {
  const url = new URL(config.baseUrl);
  if (config.adapterMode !== 'supabase' || !['development','test'].includes(config.environment)
    || url.protocol !== 'http:' || !['127.0.0.1','localhost','[::1]'].includes(url.hostname)) {
    throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Remote MCP authorization is pending its release milestone.', 503);
  }
  if (request.headers.get('host') !== url.host || request.headers.has('origin') && request.headers.get('origin') !== url.origin
    || !request.headers.has('origin') && !/^Bearer [^\s]{1,16384}$/iu.test(request.headers.get('authorization') ?? '')) {
    throw new DomainError('ACCESS_DENIED', 'Use the configured local MCP origin and an acting-user session.', 403);
  }
}

function required<T>(service: T | undefined, label: string): T {
  if (!service) throw new DomainError('FEATURE_NOT_IMPLEMENTED', `${label} is not available in this server composition.`, 503);
  return service;
}

/** Checks an operation's input against its catalog schema without running it (contract tests use this to prove every
 * internal journey call matches the operation it names). Returns the AJV-style field list; empty when it matches. */
export function validateOperationInput(name: string, supplied: unknown): { ok: boolean; known: boolean; message: string | null; fields: { path: string; keyword: string; message: string }[] } {
  try { operationRequest(name, supplied); return { ok: true, known: true, message: null, fields: [] }; }
  catch (error) {
    const fields = error instanceof DomainError && Array.isArray(error.details?.fields) ? error.details.fields as { path: string; keyword: string; message: string }[] : [];
    return { ok: false, known: !(error instanceof DomainError && error.code === 'RESOURCE_NOT_FOUND'), message: error instanceof Error ? error.message : String(error), fields };
  }
}

function operationRequest(name: string, supplied: unknown) {
  const entry = entries.find(tool => tool.name === name); const check = inputCheck(name);
  if (!entry || !check) throw new DomainError('RESOURCE_NOT_FOUND', `No tool or operation named ${JSON.stringify(String(name).slice(0, 64))}. Use find_operations to look one up.`, 404);
  if (!check(supplied)) {
    // Say which fields are wrong, so the caller can correct the call instead of guessing (no values are echoed back).
    const fields: { path: string; keyword: string; message: string; property?: string; allowed?: unknown[] }[] = (check.errors ?? []).slice(0, 10).map(error => ({ path: error.instancePath || '/', keyword: error.keyword, message: error.message ?? 'is invalid',
      ...(error.keyword === 'additionalProperties' ? { property: String((error.params as { additionalProperty?: unknown }).additionalProperty) }
        : error.keyword === 'required' ? { property: String((error.params as { missingProperty?: unknown }).missingProperty) }
        : error.keyword === 'enum' ? { allowed: (error.params as { allowedValues?: unknown[] }).allowedValues } : {}) }));
    const first = fields[0];
    throw new DomainError('VALIDATION_FAILED', `Tool input does not match the ${name} schema${first ? `: ${first.path}${first.property ? ` ${first.property}` : ''} ${first.message}` : ''}.`, 400, { fields });
  }
  const input = supplied as Record<string, unknown>;
  let path = entry.http.path;
  const parameters = new Set<string>();
  path = path.replace(/\{([^}]+)\}/gu, (_whole, key: string) => {
    const value = input[key]; parameters.add(key);
    if (typeof value !== 'string' || value.length > 200 || /[\\/\p{C}?#%]/u.test(value) || ['.','..'].includes(value)) {
      throw new DomainError('INVALID_REQUEST', 'Provide a bounded resource identifier.', 400);
    }
    return encodeURIComponent(value);
  });
  const url = new URL(`http://127.0.0.1/api/v1${path}`);
  for (const [key,value] of Object.entries(input)) {
    // Empty values mean 'not given' everywhere (some handlers rejected cursor= while others ignored it).
    if (!parameters.has(key) && !['body','idempotency_key'].includes(key) && value !== undefined && value !== '') url.searchParams.set(key, value !== null && typeof value === 'object' && (!Array.isArray(value) || key === 'names') ? JSON.stringify(value) : String(value)); // a facets object and a names list (c17) travel as JSON; other lists stay comma-separated
  }
  const headers = { 'Content-Type': 'application/json' };
  const request = new Request(url, { method: entry.http.method, headers,
    ...(Object.hasOwn(input,'body') ? { body: JSON.stringify(input.body) } : {}) });
  return { request, segments: path.split('/').filter(Boolean).map(decodeURIComponent), input };
}

/** The actor comes from the verified request, never from a tool argument. These are
 * the same Central/RPC and HTTP-mapping operations used by the signed-in UI. */
/** One operation through the shared HTTP mapping, as the signed-in UI calls it. */
async function operationResponse(name: string, supplied: unknown, actor: Actor, services: McpServices, requestId: string, clientType: 'mcp' | 'api', known?: readonly string[]): Promise<Response> {
  let response: Response;
  try {
    const { request, segments: s, input } = operationRequest(name, supplied);
    const context = { requestId, clientType, idempotencyKey: input.idempotency_key as string | undefined };
    if (isJourneyRoute(s)) response = await handleJourneyRequest(request, s, journeyContext(actor, services, clientType, name, known), requestId, context.idempotencyKey);
    else if (isHomeRoute(s) || isOnboardingRoute(s) || isPromptMemoryRoute(s)) {
      if (isHomeRoute(s) && services.home) response = await handleHomeRequest(request, s, actor, services.home, requestId);
      else if (isOnboardingRoute(s) && services.onboarding) response = await handleOnboardingRequest(request, s, actor, services.onboarding, context);
      else if (isPromptMemoryRoute(s) && services.promptMemory) response = await handlePromptMemoryRequest(request, s, actor, services.promptMemory, context);
      else throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Home is not available in this server composition.', 503);
    }
    else if (isUserProfileRoute(s) || USER_PROFILE_TOOLS.has(name)) {
      if (!services.userProfile) throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Profiles are not available in this server composition.', 503);
      response = await handleUserProfileRequest(request, s, actor, services.userProfile, context);
    }
    else if (isDisplayPreferencesRoute(s) || PREFERENCE_TOOLS.has(name)) {
      if (!services.preferences) throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Display preferences are not available in this server composition.', 503);
      response = await handleDisplayPreferencesRequest(request, s, actor, services.preferences, context);
    }
    else if (isClaudeConnectionRoute(s) || CLAUDE_CONNECTION_TOOLS.has(name)) {
      if (!services.claudeConnection) throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'The Claude connection is not available in this server composition.', 503);
      response = await handleClaudeConnectionRequest(request, s, actor, services.claudeConnection, context);
    }
    else if (isProjectTeamsRoute(s) || TEAM_TOOLS.has(name)) {
      if (!services.teams) throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Project teams are not available in this server composition.', 503);
      response = await handleProjectTeamsRequest(request, s, actor, services.teams, context);
    }
    else if (isProjectFoldersRoute(s) || FOLDER_TOOLS.has(name)) {
      if (!services.folders) throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Project folders are not available in this server composition.', 503);
      response = await handleProjectFoldersRequest(request, s, actor, services.folders, context);
    }
    else if (isCopiesRoute(s) || COPY_TOOLS.has(name)) {
      if (!services.copies) throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Copies are not available in this server composition.', 503);
      response = await handleCopiesRequest(request, s, actor, services.copies, context);
    }
    else if (isProjectAvailabilityRoute(s) || AVAILABILITY_TOOLS.has(name)) {
      if (!services.availability) throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Availability is not available in this server composition.', 503);
      response = await handleProjectAvailabilityRequest(request, s, actor, services.availability, context);
    }
    else if (isCallLogRoute(s) || CALL_LOG_TOOLS.has(name)) {
      if (!services.callLog) throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'The call report is not available in this server composition.', 503);
      response = await handleCallLogRequest(request, s, actor, services.callLog, context);
    }
    else if (isPrivateAccessRoute(s) || PRIVATE_ACCESS_TOOLS.has(name)) {
      if (!services.privateAccess) throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Private project access is not available in this server composition.', 503);
      response = await handlePrivateAccessRequest(request, s, actor, services.privateAccess, context);
    }
    else if (ACCESS_TOOLS.has(name) || (name === 'accept_project_invitation' && services.access) || (isAccessScopeRoute(s) && !isMembersRoute(s))) {
      if (!services.access) throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Folder and presentation access are not available in this server composition.', 503);
      response = await handleAccessScopeRequest(request, s, actor, services.access, context);
    }
    else if (isMembersRoute(s) || MEMBER_TOOLS.has(name)) {
      if (!services.members) throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Project members are not available in this server composition.', 503);
      response = await handleMembersRequest(request, s, actor, services.members, context);
    }
    else if (isWorkspaceSummaryRoute(s)) response = await handleWorkspaceSummaryRequest(request, s, actor, services.studio, requestId);
    else if (isSettingsRoute(s) && services.settings) response = await handleSettingsRequest(request, s, actor, services.settings, context);
    else if (SETTINGS_TOOLS.has(name)) throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Central settings are not available in this server composition.', 503);
    else if (isReviewLinkRoute(s) && services.sharing) response = await handleReviewLinkRequest(request, s, actor, services.sharing, context);
    else if (SHARING_TOOLS.has(name)) throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Guest sharing is not available in this server composition.', 503);
    else if (isPresentationRoute(s) && services.presentation) response = await handlePresentationRequest(request, s, actor, services.presentation, context);
    else if (PRESENTATION_TOOLS.has(name)) throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Fixed presentations are not available in this server composition.', 503);
    else if (isReviewRoute(s) && services.review) response = await handleReviewRequest(request, s, actor, services.review, context);
    else if (REVIEW_TOOLS.has(name)) throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Presentation review is not available in this server composition.', 503);
    else if (isScenesRoute(s) && services.scenes) response = await handleScenesRequest(request, s, actor, services.scenes, context);
    else if (SCENE_TOOLS.has(name)) throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Scenes are not available in this server composition.', 503);
    else if (isCastingRoute(s) && services.casting) response = await handleCastingRequest(request, s, actor, services.casting, context);
    else if (CASTING_TOOLS.has(name)) throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Casting assignments are not available in this server composition.', 503);
    else if (isManualSpecsRoute(s)) response = await handleSpecsRequest(request, s, actor, required(services.specs, 'Specs'), context);
    else if (s[0] === 'jobs') response = await handleJobRequest(request, s, actor, required(services.jobs, 'Jobs'), context);
    else if (isAppearanceRoute(s)) {
      if (!services.appearance) throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Appearance observations are not available in this server composition.', 503);
      response = await handleAppearanceRequest(request, s, actor, services.appearance, context);
    }
    else if (isProfileRoute(s)) {
      if (!services.profile) throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Candidate profiles are not available in this server composition.', 503);
      response = await handleProfileRequest(request, s, actor, services.profile, context);
    }
    else if (isCandidatesRoute(s)) response = await handleCandidatesRequest(request, s, actor, required(services.candidates, 'The cast library'), context);
    else if (isMediaPlaybackRoute(s)) response = await handleMediaPlaybackRequest(request, s, actor, services.studio, requestId);
    else {
      const studio = services.studio;
      const list = Object.fromEntries(new URL(request.url).searchParams);
      const options = { ...list, ...(list.limit ? { limit: Number(list.limit) } : {}) };
      const paged = (value: unknown) => Response.json({ request_id: requestId, ...(value as object) }, { headers: NO_STORE });
      switch (name) {
        case 'get_capabilities': response = json({ ...await studio.getCapabilities(actor), server: await serverInfo(studio, actor) }, requestId); break;
        case 'list_projects': response = paged(await studio.listProjects(actor, options)); break;
        case 'list_clients': response = paged(await studio.listClients(actor, options)); break;
        case 'list_presentation_types': response = json(await studio.listPresentationTypes(actor), requestId); break;
        // c25: with owner_email or members the project, its owner and its people are created in one transaction.
        case 'create_project': response = hasProjectPeople(input.body) ? await handleProjectCreateWithPeople(input.body, actor, services.privateAccess, context)
          : json(await studio.createProject(actor, input.body as ProjectCreate, context), requestId, 201); break;
        case 'get_project': response = json(await studio.getProject(actor, s[1]), requestId); break;
        case 'update_project': response = json(await studio.updateProject(actor, s[1], input.body as ProjectPatch, context), requestId); break;
        case 'list_workspaces': response = paged(await studio.listWorkspaces(actor, options)); break;
        case 'create_workspace': response = json(await studio.createWorkspace(actor, input.body as WorkspaceCreate, context), requestId, 201); break;
        case 'get_workspace': response = json(await studio.getWorkspace(actor, s[1]), requestId); break;
        case 'update_workspace': response = json(await studio.updateWorkspace(actor, s[1], input.body as WorkspacePatch, context), requestId); break;
        case 'create_upload_session': response = json(await studio.createUploadSession(actor, input.body as UploadSessionCreate, context), requestId, 201); break;
        case 'get_upload_session': response = json(await studio.getUploadSession(actor, s[1]), requestId); break;
        case 'complete_upload': response = json(await studio.completeUpload(actor, s[1], input.body as CompleteUpload, context), requestId); break;
        case 'cancel_upload': response = json(await studio.cancelUpload(actor, s[1], context), requestId); break;
        case 'get_media': response = json(await studio.getMedia(actor, s[1]), requestId); break;
        case 'list_audience_presets': response = paged(await studio.listAudiencePresets(actor, options)); break;
        case 'create_audience_preset': response = json(await studio.createAudiencePreset(actor, input.body as AudiencePresetCreate, context), requestId, 201); break;
        case 'update_audience_preset': response = json(await studio.updateAudiencePreset(actor, s[1], input.body as AudiencePresetPatch, context), requestId); break;
        case 'archive_audience_preset': response = json(await studio.archiveAudiencePreset(actor, s[1], input.body as { row_version: number }, context), requestId); break;
        default: throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'This tool is pending its implementation milestone.', 503);
      }
    }
  } catch (error) { response = failure(error, requestId); }
  return response;
}

function databaseCode(body: Record<string, unknown>): string | null {
  const details = ((body.error ?? {}) as { details?: Record<string, unknown> }).details;
  return details && typeof details.database_code === 'string' ? details.database_code : null;
}

/** Journey operations compose other operations through this same dispatcher, each with its own capability check. */
export function journeyContext(actor: Actor, services: McpServices, clientType: 'mcp' | 'api' = 'mcp', toolName?: string, known?: readonly string[]): JourneyContext {
  let permitted: Promise<Set<string>> | undefined;
  // Cycle 15 (B1): the MCP request already read this account's capabilities (and checked the principal); reuse them.
  const capabilities = () => permitted ??= known ? Promise.resolve(new Set(known)) : services.studio.getCapabilities(actor).then(current => new Set(current.capabilities));
  return {
    call: async <T,>(name: string, input: Record<string, unknown> = {}) => {
      const entry = entries.find(tool => tool.name === name);
      if (!entry || JOURNEY_TOOLS.has(name)) throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'A journey step named an unknown operation.', 503);
      if (!mcpCapabilityAllowed(entry.capability, await capabilities())) throw new DomainError('CAPABILITY_REQUIRED', `Nothing was changed: a step of this (${name}) needs ${entry.capability}, which your account does not have.`, 403, { capability: entry.capability, operations: [name] });
      let response = await operationResponse(name, input, actor, services, randomUUID(), clientType);
      let body = await response.json() as Record<string, unknown>;
      // A database statement timeout (57014) under a burst of parallel calls usually clears on a second try: retry once, after a short jittered pause.
      // Safe for writes too: every journey write carries a derived idempotency key, so a replay never applies twice.
      if (!response.ok && databaseCode(body) === '57014') {
        await new Promise(resolve => setTimeout(resolve, 300 + Math.floor(Math.random() * 500)));
        response = await operationResponse(name, input, actor, services, randomUUID(), clientType);
        body = await response.json() as Record<string, unknown>;
      }
      if (!response.ok) {
        const error = (body.error ?? {}) as { code?: string; message?: string; details?: Record<string, unknown>; retryable?: boolean };
        if (error.code === 'VALIDATION_FAILED' && toolName) {
          // Name the tool the caller used; the internal operation stays in the details for diagnosis.
          const message = (error.message ?? 'Input is invalid.').replace(/^Tool input does not match the [a-z_]+ schema/u, 'Input is invalid');
          throw new DomainError('VALIDATION_FAILED', `${toolName}: ${message}`, response.status, { ...(error.details ?? {}), operation: name }, false);
        }
        // c19 (S2): retryable DATABASE_BUSY with the wait the server chose (2-5 s, jittered).
        if (databaseCode(body) === '57014') {
          const wait = typeof error.details?.retry_after_seconds === 'number' ? error.details.retry_after_seconds : retryAfterSeconds();
          throw new DomainError('DATABASE_BUSY', `The database was busy and timed out twice. Nothing was applied twice; wait ${wait} seconds and run the same call again (fewer calls in parallel helps).`, response.status,
            { ...(error.details ?? {}), reason_code: 'DATABASE_BUSY', operation: name, retry_after_seconds: wait }, true);
        }
        throw new DomainError(error.code ?? 'DEPENDENCY_UNAVAILABLE', error.message ?? 'An operation could not be completed.', response.status, error.details ?? {}, error.retryable === true);
      }
      return checkMcpSuccess(name, body, outputCheckMode()).value as unknown as OperationResult<T>;
    },
    require: async operations => {
      const granted = await capabilities();
      const blocked = operations.flatMap(name => { const entry = entries.find(tool => tool.name === name); return entry && !mcpCapabilityAllowed(entry.capability, granted) ? [entry] : []; });
      if (blocked.length) {
        const needed = [...new Set(blocked.map(entry => entry.capability))];
        throw new DomainError('CAPABILITY_REQUIRED', `Nothing was changed: this needs ${needed.join(', ')}, which your account does not have.`, 403,
          { capability: needed[0], capabilities: needed, operations: blocked.map(entry => entry.name) });
      }
    },
    images: {
      photo: async id => (await required(services.candidates, 'The cast library').getCandidatePhotoContent(actor, id)).bytes,
      media: async id => (await services.studio.getMediaContent(actor, id)).bytes,
    },
    // The Download dialog's own packaging step, with this actor's permission check before it runs.
    packageLane: async (seriesId, format, idempotencyKey, options) => {
      if (!mcpCapabilityAllowed('presentations.generate', await capabilities())) throw new DomainError('CAPABILITY_REQUIRED', 'Your current delegation and business account do not permit exports.', 403, { capability: 'presentations.generate' });
      return packagePresentation(actor, seriesId, { format }, { review: required(services.review, 'Presentation review'), presentation: required(services.presentation, 'Presentations'),
        workspaceRowVersion: async (who, workspaceId) => (await services.studio.getWorkspace(who, workspaceId)).row_version }, { requestId: randomUUID(), clientType, idempotencyKey }, options);
    },
    // m65: export attempt records, when this composition's presentations service keeps them.
    exportAttempts: (() => {
      const presentation = services.presentation;
      if (!presentation?.startExportAttempt || !presentation.updateExportAttempt || !presentation.listExportAttempts) return undefined;
      return { start: (seriesId: string, input: ExportAttemptStart) => presentation.startExportAttempt!(actor, seriesId, { ...input, client_type: clientType }),
        update: (attemptId: string, input: ExportAttemptUpdate) => presentation.updateExportAttempt!(actor, attemptId, input),
        list: (workspaceId: string, options?: { series_id?: string; limit?: number }) => presentation.listExportAttempts!(actor, workspaceId, options) };
    })(),
    appOrigin: (() => { try { return new URL(readRuntimeConfig().baseUrl).origin; } catch { return undefined; } })(),
    // c18 Bring in cast: the same shared operations the Bring in cast sheet calls, as this person (the database checks access).
    intake: (() => {
      const cast = services.candidates;
      if (!cast) return undefined;
      const sub = (idempotencyKey?: string) => ({ requestId: randomUUID(), clientType, ...(idempotencyKey ? { idempotencyKey } : {}) });
      return { principalId: actor.principal_id,
        createTicket: (workspaceId: string | null) => cast.createIntakeTicket(actor, workspaceId),
        getTicket: (ticketId: string) => cast.getIntakeTicket(actor, ticketId),
        saveTicket: (ticketId: string, input: Parameters<typeof cast.saveIntakeTicket>[2]) => cast.saveIntakeTicket(actor, ticketId, input),
        check: (input: { files: unknown[]; workspace_id?: string }) => cast.checkCastIntake(actor, input),
        start: (input: unknown, key: string) => cast.startCastIntake(actor, input, sub(key)),
        reservePhoto: (input: unknown, key: string) => cast.reservePhotoUpload(actor, input, sub(key)),
        completePhoto: (uploadId: string, key: string) => cast.completePhotoUpload(actor, uploadId, sub(key)),
        cleanLeftovers: () => cast.cleanPhotoLeftovers(actor),
        status: (batchId: string) => cast.castIntakeStatus(actor, batchId) };
    })(),
    files: (() => {
      // One import shares one time budget inside the route's 180 s: the download from the link, then the transfer to storage.
      let started: number | undefined;
      const IMPORT_BUDGET_MS = 150_000;
      const tooSlow = () => new DomainError('IMPORT_LINK_FAILED', 'The file took too long to bring in within one call. Ask the person to upload it on the Studio page instead (call bring_in_file without link).', 504);
      return {
      fetch: (link: string, maxBytes: number) => { started = Date.now(); return fetchRemoteFile(link, maxBytes, 90_000); },
      // Upload targets come from our own upload session; still, only the central project's storage host is accepted.
      put: async (session: UploadTarget, bytes: Uint8Array, mimeType: string) => {
        const central = new URL(readCentralConfig(process.env).url); const target = new URL(session.upload_url ?? '');
        const project = central.hostname.split('.')[0];
        if (target.protocol !== 'https:' || ![central.hostname, `${project}.storage.supabase.co`].includes(target.hostname)) throw new DomainError('UPLOAD_TARGET_INVALID', 'The upload target was not the project storage.', 503);
        const remaining = IMPORT_BUDGET_MS - (Date.now() - (started ?? Date.now()));
        if (remaining < 10_000) throw tooSlow();
        const response = await fetch(target, { method: 'PUT', body: Buffer.from(bytes), redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(Math.min(120_000, remaining)),
          headers: { ...session.upload_headers, 'Content-Type': mimeType } }).catch(error => { throw error instanceof Error && error.name === 'TimeoutError' ? tooSlow() : error; });
        if (!response.ok) throw new DomainError('UPLOAD_TRANSFER_FAILED', `Storage refused the file (${response.status}).`, 502, {}, response.status >= 500);
      },
      tus: async (session: UploadTarget, bytes: Uint8Array) => {
        if (IMPORT_BUDGET_MS - (Date.now() - (started ?? Date.now())) < 10_000) throw tooSlow();
        await transferTus({ session: session as unknown as UploadSession, file: new Blob([Buffer.from(bytes)]), expectedStorageOrigin: new URL(readCentralConfig(process.env).url).origin });
      },
      };
    })(),
  };
}

/** A journey result's image goes out as an MCP image block, not as base64 inside the JSON. */
export function journeyContent(structured: Record<string, unknown>): { content: CallToolResult['content']; structuredContent: Record<string, unknown> } {
  const data = (structured.data ?? {}) as Record<string, unknown>;
  const image = data.image && typeof data.image === 'object' ? data.image as { base64?: string; mime_type?: string } : null;
  const { base64, ...imageMeta } = image ?? {};
  const shown = image ? { ...structured, data: { ...data, image: imageMeta } } : structured;
  const { summary, ...rest } = (shown.data ?? {}) as Record<string, unknown>;
  const content: CallToolResult['content'] = [{ type: 'text', text: `${typeof summary === 'string' ? summary : 'Done.'}\n\n${JSON.stringify(rest)}` }];
  if (base64 && image?.mime_type) content.push({ type: 'image', data: base64, mimeType: image.mime_type });
  return { content, structuredContent: shown };
}

/** Who can act on a refused project: its managers, then editors, read with the caller's own access (m47 members). */
export function refusalContacts(actor: Actor, services: McpServices): ContactLookup {
  return async scope => {
    if (!services.members) return [];
    const projectId = scope.projectId ?? (scope.workspaceId ? (await services.studio.getWorkspace(actor, scope.workspaceId)).project_id : undefined);
    if (!projectId) return [];
    return contactsFrom((await services.members.listProjectMembers(actor, projectId)).members);
  };
}

export async function invokeMcpTool(name: string, supplied: unknown, actor: Actor, services: McpServices,
  requestId: string = randomUUID(), clientType: 'mcp' | 'api' = 'mcp', known?: readonly string[]): Promise<CallToolResult> {
  let response = await operationResponse(name, supplied, actor, services, requestId, clientType, known);
  let structuredContent: Record<string, unknown>;
  let contractWarning: McpContractWarning | undefined;
  try {
    structuredContent = await response.json() as Record<string, unknown>;
    if (response.ok) {
      const checked = checkMcpSuccess(name, structuredContent, outputCheckMode());
      structuredContent = checked.value; contractWarning = checked.warning;
    }
  } catch (error) {
    response = failure(error instanceof DomainError ? error : new DomainError('OPERATION_RESPONSE_INVALID', 'The operation result did not match its published contract.', 503), requestId);
    structuredContent = await response.json() as Record<string, unknown>;
  }
  // Cycle 14: a refusal says what to tell the person (and, for a permission refusal, who can do it).
  if (!response.ok) structuredContent = await explainRefusal(structuredContent, supplied, refusalContacts(actor, services));
  // The spec asks servers with structured output to also return it as text: clients that
  // read only `content` (not every connector host documents structuredContent) still get the data.
  if (response.ok && JOURNEY_TOOLS.has(name)) {
    const shaped = journeyContent(structuredContent);
    return { ...shaped, ...(contractWarning ? { _meta: { 'eps/contract_warning': contractWarning } } : {}) };
  }
  return { content: [{ type: 'text', text: response.ok ? JSON.stringify(structuredContent) : mcpErrorText(structuredContent, entries.some(tool => tool.name === name && tool.http.method !== 'GET')) }],
    structuredContent, ...(response.ok ? {} : { isError: true }),
    ...(contractWarning ? { _meta: { 'eps/contract_warning': contractWarning } } : {}) };
}

export function createStudioMcpServer(actor: Actor, services: McpServices, authority: McpAuthority = {}) {
  const server = new Server({ name: 'everyone-presentation-studio', version: '0.1.0' }, { capabilities: { tools: {} } });
  // Journey tools reuse the capabilities this request already read, when they belong to this same principal.
  const knownCapabilities = authority.currentCapabilities?.principal_id === actor.principal_id ? authority.currentCapabilities.capabilities : undefined;
  async function currentCapabilities() {
    const current = authority.currentCapabilities ?? await services.studio.getCapabilities(actor);
    if (current.principal_id !== actor.principal_id || !Array.isArray(current.capabilities) || current.capabilities.some(value => typeof value !== 'string')) {
      throw new DomainError('CENTRAL_RESPONSE_INVALID', 'The current account authority could not be verified.', 503);
    }
    return new Set(current.capabilities.filter(capability => authority.allowedCapabilities === undefined || authority.allowedCapabilities.includes(capability)));
  }
  /** Fixed, public fields only: the error envelope was already projected by failure(). */
  async function reportFailure(operation: string, envelope: unknown, status: number | null = null) {
    if (!authority.onToolFailed) return;
    const body = envelope && typeof envelope === 'object' ? envelope as Record<string, unknown> : {};
    const error = body.error && typeof body.error === 'object' ? body.error as Record<string, unknown> : {};
    try {
      await authority.onToolFailed({ operation, request_id: typeof body.request_id === 'string' ? body.request_id.slice(0, 200) : 'unavailable',
        code: typeof error.code === 'string' && /^[A-Z][A-Z0-9_]{0,99}$/u.test(error.code) ? error.code : 'UNKNOWN',
        status: typeof error.status === 'number' ? error.status : status, retryable: error.retryable === true });
    } catch { /* Observability must not change the result. */ }
  }
  /** find_operations / read_operation / run_operation: the escape hatch to every operation, under the same gates. */
  async function metaTool(name: string, args: Record<string, unknown>): Promise<CallToolResult> {
    const permitted = await currentCapabilities();
    const usable = entries.filter(entry => !JOURNEY_TOOLS.has(entry.name) && mcpCapabilityAllowed(entry.capability, permitted));
    if (name === 'find_operations') {
      const limit = typeof args.limit === 'number' && Number.isFinite(args.limit) ? Math.min(20, Math.max(1, Math.trunc(args.limit))) : 8;
      const describe = (entry: typeof entries[number]) => ({ name: entry.name, title: (entry as { title?: string }).title ?? entry.name, description: entry.description,
        read_only: entry.annotations.readOnlyHint === true, destructive: entry.annotations.destructiveHint === true, call_with: entry.annotations.readOnlyHint ? 'read_operation' : 'run_operation',
        required: (entry.inputSchema as { required?: string[] }).required ?? [], arguments: Object.keys((entry.inputSchema as { properties?: object }).properties ?? {}) });
      if (typeof args.name === 'string') {
        const entry = usable.find(row => row.name === args.name);
        if (!entry) throw new DomainError('RESOURCE_NOT_FOUND', 'No operation with that name is available to you.', 404);
        const result = { operation: describe(entry), input_schema: entry.inputSchema };
        return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result };
      }
      const query = typeof args.query === 'string' ? args.query : '';
      const matches = usable.map(entry => ({ entry, score: operationScore(query, { name: entry.name, title: (entry as { title?: string }).title, description: entry.description }) }))
        .filter(row => !query || row.score > 0).sort((a, b) => b.score - a.score || a.entry.name.localeCompare(b.entry.name)).slice(0, limit).map(row => describe(row.entry));
      const result = { operations: matches, hint: 'Call find_operations with name for the full input schema, then read_operation or run_operation.' };
      return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result };
    }
    const target = typeof args.name === 'string' ? entries.find(entry => entry.name === args.name) : undefined;
    if (!target || META_TOOL_NAMES.has(target.name)) throw new DomainError('RESOURCE_NOT_FOUND', 'No operation with that name exists. Use find_operations.', 404);
    if (!mcpCapabilityAllowed(target.capability, permitted)) throw new DomainError('CAPABILITY_REQUIRED', 'Your current delegation and business account do not permit this operation.', 403, { capability: target.capability });
    const readOnly = target.annotations.readOnlyHint === true;
    if (name === 'read_operation' && !readOnly) throw new DomainError('VALIDATION_FAILED', `${target.name} changes data: use run_operation.`, 400);
    const input = { ...(args.arguments && typeof args.arguments === 'object' && !Array.isArray(args.arguments) ? args.arguments as Record<string, unknown> : {}) };
    const required = (target.inputSchema as { required?: string[] }).required ?? [];
    if (name === 'run_operation' && required.includes('idempotency_key') && input.idempotency_key === undefined) {
      // Same operation, same arguments, same person, same 10-minute window: the same key, so a retry is not applied twice.
      const canonical = (value: unknown): unknown => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
        ? Object.fromEntries(Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, canonical(item)])) : value;
      input.idempotency_key = 'auto-' + createHash('sha256').update(JSON.stringify([actor.principal_id, target.name, canonical(input), Math.floor(Date.now() / 600000)])).digest('hex').slice(0, 40);
    }
    return invokeMcpTool(target.name, input, actor, services, undefined, 'mcp', knownCapabilities);
  }
  server.setRequestHandler('tools/list', async () => {
    const permitted = await currentCapabilities();
    // The HTTP transport always says which toolset; a server built directly (tests, tools) lists every tool.
    const toolset = authority.toolset ?? 'full';
    return { tools: [...(toolset === 'default' ? META_TOOLS : []), ...implementedMcpTools({ toolset, enabled: { casting: Boolean(services.casting), review: Boolean(services.review), presentation: Boolean(services.presentation), sharing: Boolean(services.sharing), settings: Boolean(services.settings) } })
      .filter(tool => mcpCapabilityAllowed(entries.find(entry => entry.name === tool.name)!.capability, permitted)).map(advertisedTool)] };
  });
  server.setRequestHandler('tools/call', async request => {
    const startedAt = Date.now(); const clock = performance.now(); let result: CallToolResult | undefined;
    try { result = await callTool(request); return result; }
    finally { observeMcpToolCall(authority, request.params, startedAt, performance.now() - clock, mcpResultCode(result)); }
  });
  async function callTool(request: { params: { name: string; arguments?: Record<string, unknown> } }): Promise<CallToolResult> {
    if (META_TOOL_NAMES.has(request.params.name)) {
      try {
        const result = await metaTool(request.params.name, (request.params.arguments ?? {}) as Record<string, unknown>);
        if (result.isError) await reportFailure(request.params.name, result.structuredContent);
        return result;
      } catch (error) {
        const response = failure(error);
        const args = (request.params.arguments ?? {}) as Record<string, unknown>;
        const structuredContent = await explainRefusal(await response.json() as Record<string, unknown>, args.arguments, refusalContacts(actor, services));
        await reportFailure(request.params.name, structuredContent, response.status);
        return { content: [{ type: 'text', text: mcpErrorText(structuredContent) }], structuredContent, isError: true };
      }
    }
    try {
      const entry = entries.find(tool => tool.name === request.params.name);
      if (entry && !mcpCapabilityAllowed(entry.capability, await currentCapabilities())) {
        throw new DomainError('CAPABILITY_REQUIRED', 'Your current delegation and business account do not permit this operation.', 403, { capability: entry.capability });
      }
    } catch (error) {
      const response = failure(error);
      const structuredContent = await explainRefusal(await response.json() as Record<string, unknown>, request.params.arguments, refusalContacts(actor, services));
      await reportFailure(request.params.name, structuredContent, response.status);
      return { content: [{ type: 'text', text: mcpErrorText(structuredContent) }], structuredContent, isError: true };
    }
    const result = await invokeMcpTool(request.params.name, request.params.arguments ?? {}, actor, services, undefined, 'mcp', knownCapabilities);
    if (result.isError) await reportFailure(request.params.name, result.structuredContent);
    else if (result.structuredContent && typeof result.structuredContent === 'object' && !Array.isArray(result.structuredContent) && authority.onToolCompleted) {
      try { await authority.onToolCompleted({ operation: request.params.name, result: result.structuredContent as Record<string, unknown> }); }
      catch { /* Observability must not change a validated operation result. */ }
    }
    return result;
  }
  return server;
}
