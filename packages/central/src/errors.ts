import { DomainError } from '@eps/domain';

const KNOWN: Record<string, { status: number; message: string }> = {
  AUTH_REQUIRED: { status: 401, message: 'Sign in with an authorized business account.' },
  CAPABILITY_REQUIRED: { status: 403, message: 'Your business account does not have permission for this operation.' },
  ACCESS_DENIED: { status: 403, message: 'Your business account cannot access this resource.' },
  RESOURCE_NOT_FOUND: { status: 404, message: 'The resource is unavailable in your accessible scope.' },
  STALE_RESOURCE_VERSION: { status: 409, message: 'This record changed. Reload it before saving again.' },
  IDEMPOTENCY_KEY_REUSED: { status: 409, message: 'This idempotency key was used with different input.' },
  // c18 photo uploads: a refusal the person or Claude can act on (was reported as a database refusal).
  PHOTO_ALREADY_THERE: { status: 409, message: 'This profile already has this photo.' },
  UPLOAD_NOT_OPEN: { status: 409, message: 'This upload is closed. Reserve it again.' },
  UPLOAD_INCOMPLETE: { status: 409, message: 'The photo has not arrived in storage yet. Send it again, then complete.' },
  SOURCE_UNREADABLE: { status: 422, message: 'The stored file is not the one that was reserved (size, type or checksum differ).' },
  IDEMPOTENCY_KEY_REQUIRED: { status: 400, message: 'A valid Idempotency-Key is required for this operation.' },
  VALIDATION_ERROR: { status: 400, message: 'The request contains an invalid value.' },
  VALIDATION_FAILED: { status: 400, message: 'The request does not match the operation contract.' },
  AUDIENCE_PRESET_EXISTS: { status: 409, message: 'This audience preset key already exists.' },
  INVALID_TRANSITION: { status: 409, message: 'The requested operation is not valid in the current state.' },
  INVALID_REQUEST: { status: 400, message: 'The request contains an invalid or unsupported value.' },
  PAYLOAD_TOO_LARGE: { status: 413, message: 'Too many names in one call (at most 100). Split the list.' },
  INVALID_CURSOR: { status: 400, message: 'This page link is from an older or different list. Reload the list from the start.' },
  FEATURE_NOT_IMPLEMENTED: { status: 503, message: 'This operation is not available yet. Your saved data remains available.' },
  UPLOAD_EXPIRED: { status: 409, message: 'This upload is closed or expired. Start another upload.' },
  SPECS_STATE_INVALID: { status: 409, message: 'The requirements changed unexpectedly. Reload before trying again.' },
  WORKSPACE_SUMMARY_INVALID: { status: 503, message: 'Workspace summary data is inconsistent. Reload or contact your workspace administrator.' },
  WORKSPACE_SUMMARY_LIMIT_EXCEEDED: { status: 503, message: 'Workspace summary exceeds its supported response budget.' },
  // m47b: externals (Guests) never reach the global talent library.
  LIBRARY_UNAVAILABLE: { status: 403, message: 'The talent library is available to the Everyone team only. People in your projects are still available there.' },
  ROLE_REQUIREMENTS_NOT_MET: { status: 409, message: 'This person does not fit the role requirements. Confirm to place them anyway.' },
  IDEMPOTENCY_WINDOW_EXPIRED: { status: 409, message: 'This idempotency replay window expired. Refresh the saved state before creating another request.' },
  // Permanent refusals raised by the database that used to surface as a retryable DEPENDENCY_UNAVAILABLE:
  // retrying them cannot succeed, so they carry their own code and are not marked retryable.
  IMMUTABLE_VERSION: { status: 409, message: 'Saved versions never change. Make the change in the presentation and export a new version.' },
  RETAINED_VERSION_ASSET: { status: 409, message: 'A saved version still uses this file, so it cannot be changed or removed.' },
  INVALID_RELATIONSHIP: { status: 422, message: 'These records do not belong together (for example a series and a review of another lane).' },
  SERIES_SCOPE_EXISTS: { status: 409, message: 'An active presentation series already exists for this lane and audience. Use that series.' },
  READY_POINTER_INVALID: { status: 409, message: 'The latest version must be a ready version of this series.' },
  READY_POINTER_REGRESSION: { status: 409, message: 'The latest ready version cannot move back to an older one.' },
  AI_SOURCE_REQUIRED: { status: 409, message: 'Provide the source text before asking for wording.' },
  BACKEND_CREDENTIAL_REQUIRED: { status: 403, message: 'Create or rotate review links through the Studio operations.' },
  REVIEW_TOO_LARGE: { status: 422, message: 'This presentation is too large to check in one review. Hide or split slides, then try again.' },
  ENRICHMENT_UNAVAILABLE: { status: 503, message: 'Appearance reading is not set up on this Studio. Ask a Studio administrator.' },
  REVIEW_PROCESSING_UNAVAILABLE: { status: 503, message: 'Presentation review processing is not enabled on this Studio. Ask a Studio administrator.' },
  // m68: update_project says what is missing instead of a generic permission refusal.
  CLIENT_NOT_LINKED: { status: 409, message: 'Nothing was changed: this project has no client record linked, so its client name and client logo cannot be set here. '
    + 'For the logo on the slides, use bring_in_file with kind logo (it sets the logo of this presentation). To link a client, ask a producer to link it to the project in the central projects records.' },
  // c25 private projects: refusals the folder, project and access adapters share. The database message (from eps.fail)
  // is shown when present (see DETAIL_MESSAGE); these are the fallbacks.
  PROJECT_MANAGER_REQUIRED: { status: 403, message: 'Only a manager of this project can do this.' },
  GROUP_MANAGER_REQUIRED: { status: 403, message: 'Only a manager of every project in this group can do this.' },
  OWNER_REQUIRED: { status: 403, message: 'Only the project owner or an admin can do this.' },
  OWNER_LOCKED: { status: 409, message: 'The project owner cannot be removed or changed here. Transfer ownership first.' },
  OWNER_TARGET_INVALID: { status: 400, message: 'Choose an active team member.' },
  OWNER_NOT_FOUND: { status: 404, message: 'No team account uses that email.' },
  ADMIN_REQUIRED: { status: 403, message: 'Only an admin can do this.' },
  ADMIN_TARGET_FORBIDDEN: { status: 403, message: 'Admins cannot be removed here.' },
  TRANSFER_TARGET_REQUIRED: { status: 409, message: 'This person owns projects. Choose who takes them first.' },
  NOT_ALLOWED: { status: 403, message: 'This is not allowed for your account.' },
  GUEST_END_REQUIRED: { status: 400, message: 'Guest access needs an end date.' },
  GUEST_ROLE_LIMIT: { status: 400, message: 'Guests can be viewers or editors only.' },
  CLIENT_WRITE_NOT_GRANTED: { status: 403, message: 'Nothing was changed: your account cannot edit the record of this client (name and logo). '
    + 'Ask a producer who manages this client to change it, or to give you client edit access. The presentation logo can still be set with bring_in_file kind logo.' },
  STALE_CLIENT_VERSION: { status: 409, message: 'Nothing was changed: the client record changed since you read it. Read the project again (get_project) and send its client_row_version as expected_client_row_version.' },
  CLIENT_LOGO_NOT_READY: { status: 422, message: 'Nothing was changed: that file is not a finished client logo upload. Bring the logo in first with bring_in_file kind logo (from a shared link, or the Studio upload page it returns), then use the asset it gives.' },
};
/** Codes whose database message (eps.fail details.message, written for people) replaces the fallback text. */
const DETAIL_MESSAGE = new Set(['ROLE_REQUIREMENTS_NOT_MET', 'PROJECT_MANAGER_REQUIRED', 'GROUP_MANAGER_REQUIRED', 'OWNER_REQUIRED', 'OWNER_LOCKED',
  'OWNER_TARGET_INVALID', 'OWNER_NOT_FOUND', 'ADMIN_REQUIRED', 'ADMIN_TARGET_FORBIDDEN', 'TRANSFER_TARGET_REQUIRED', 'NOT_ALLOWED', 'GUEST_END_REQUIRED', 'GUEST_ROLE_LIMIT']);
function record(value: unknown): Record<string, unknown> | null { return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null; }

export function centralRpcError(value: unknown): DomainError {
  const error = record(value);
  const known = error?.code === 'P0001' && typeof error.message === 'string' && Object.hasOwn(KNOWN, error.message) ? KNOWN[error.message] : undefined;
  if (known) {
    let detail: Record<string, unknown> | null = null;
    try { detail = typeof error!.details === 'string' ? record(JSON.parse(error!.details)) : record(error!.details); } catch { /* Never serialize raw SQL details. */ }
    const version = detail?.current_row_version;
    // m38: the refusal names the role and the requirements not met (labels only, never candidate data).
    const message = DETAIL_MESSAGE.has(error!.message as string) && typeof detail?.message === 'string' && detail.message.length <= 600 ? detail.message : known.message;
    return new DomainError(error!.message as string, message, known.status,
      typeof version === 'number' && Number.isSafeInteger(version) && version > 0 ? { current_row_version: version } : {});
  }
  if (error?.code === '42501') return new DomainError('CAPABILITY_REQUIRED', 'Your business account does not have permission for this operation.', 403);
  if (error?.code === 'PGRST301' || error?.code === 'PGRST303') return new DomainError('AUTH_REQUIRED', 'Your business session is invalid or expired. Sign in again.', 401);
  if (error?.code === '23505' || error?.code === '23503') return new DomainError('RESOURCE_CONFLICT', 'This change conflicts with an existing or referenced record.', 409);
  if (error?.code === '22P02' || error?.code === '22023') return new DomainError('VALIDATION_ERROR', 'The request contains an invalid value.', 400);
  // c19 (S2): a statement time-out (57014) means the database was busy; nothing was applied (the transaction rolled
  // back). Say how long to wait, with jitter so callers that failed together do not retry together.
  if (error?.code === '57014') return databaseBusy();
  // Unmapped: keep the validated SQLSTATE or PostgREST code (as the presentation adapter does) so the person, Claude and
  // support can tell what refused. The raised message, hint and details never leave the server.
  const code = databaseCode(error);
  // An exception a database function raised on purpose (P0001) is a refusal: retrying the same call cannot succeed.
  const refused = code === 'P0001';
  return new DomainError('DEPENDENCY_UNAVAILABLE', refused ? 'The central database refused this operation (database code P0001). Retrying the same call will not help; ask a Studio administrator.'
    : `The central data operation is unavailable${code ? ` (database code ${code})` : ''}. Check service access and the migration state.`, 503, code ? { database_code: code } : {}, !refused);
}

/** c19 (S2): how long a caller waits after DATABASE_BUSY or a full search queue: 2-5 s, jittered. */
export function retryAfterSeconds(random: () => number = Math.random): number {
  return 2 + Math.min(3, Math.floor(random() * 4));
}
/** c19 (S2): the database timed a statement out (57014). Retryable; nothing was applied. */
export function databaseBusy(retryAfter: number = retryAfterSeconds()): DomainError {
  return new DomainError('DATABASE_BUSY', `The database was busy and this call timed out; nothing was changed. Wait ${retryAfter} seconds and run the same call again (fewer calls at once helps).`,
    503, { database_code: '57014', retry_after_seconds: retryAfter }, true);
}

function databaseCode(error: Record<string, unknown> | null) {
  return typeof error?.code === 'string' && /^(?:[0-9A-Z]{5}|PGRST[0-9]{3})$/u.test(error.code) ? error.code : null;
}
/** For the server log only (never a response): the database code and, when it is a constant UPPER_CASE token, the
 * reason a database function raised. */
export function unmappedFacts(value: unknown): { database_code?: string; reason?: string } {
  const error = record(value); const facts: { database_code?: string; reason?: string } = {};
  const code = databaseCode(error); if (code) facts.database_code = code;
  if (typeof error?.message === 'string' && /^[A-Z][A-Z0-9_]{2,79}$/u.test(error.message)) facts.reason = error.message;
  return facts;
}
