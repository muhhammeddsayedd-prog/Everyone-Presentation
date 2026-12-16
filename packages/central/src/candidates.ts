import type { SupabaseClient } from '@supabase/supabase-js';
import { CANDIDATE_MEMBERSHIP_OUTCOMES, CANDIDATE_SCAN_OUTCOMES, DomainError, parseCandidateBatchSearch, candidateEnglishFields, parseCandidateConfirmation, parseCandidateCreate, parseCandidateFacts, parseCandidatePatch,
  parseCandidateSearch, parseDuplicateResolution, parseFrameSelection, parseNameAliasCreate, NAME_ALIAS_OUTCOMES, NAME_ALIAS_SOURCES, type NameAlias, type NameAliasCreate, type NameAliasResult, parseRoleFit, type RoleFit, parseMediaRepairApply, parseWorkspaceCandidateCreate, parseWorkspaceCandidatePatch,
  type Actor, type Candidate, type CandidateBatchOption, type CandidateBatchResult, type CandidateBatchSearch, type CandidateConfirmation, type CandidateMembershipOutcome, type CandidateScanOutcome, type CandidateCreate, type CandidateFrame, type CandidateMedia,
  type CandidatePatch, type CandidateSearch, type CandidateUploadRow, type DuplicateMatch, type DuplicateResolution, type FrameSelection,
  type LibraryCandidate, type MediaRepairApply, type MediaRepairResult, type MediaRepairSuggestion,
  type MutationContext, type NameMatch, type Page, type WorkspaceCandidate, type WorkspaceCandidateAdded, type WorkspaceCandidateCreate, type WorkspaceCandidatePatch } from '@eps/domain';
import { checkCastFiles, parseCastIntakeCheck, CastIntakeInputError, type CastIntakeCheckResult, type CastIntakePerson, type FileLookupHit, type StoredTape } from '@eps/domain';
import { verifyCentralUser } from './client.ts';
import { centralRpcError } from './errors.ts';
import { createSearchGate } from './search-gate.ts';
import { candidateListPage, parseCandidateListOptions, type CandidateListOptions } from './candidate-list.ts';

/** c19 (S2): one queue per server instance in front of the database's per-account search slots (see search-gate.ts). */
const searchGate = createSearchGate();

export interface CandidateVersionInput { row_version: number; reason?: string | null }
/** m38 */
export interface RoleFilterSummary { hidden_count: number | null; show_all: boolean }
export interface CandidateRoleFits { candidate_id: string; roles: { role_id: string; fit: RoleFit }[] }
export interface CastFilterOptions { version: string; values: Record<'nationality' | 'lookalike' | 'languages' | 'accents', { value: string; count: number }[]> }
export interface CandidateSuccess { success: true; affected_ids: string[] }
const invalid = (): never => { throw new DomainError('INVALID_REQUEST', 'Provide bounded resource IDs, row versions and a stable Idempotency-Key.', 400); };
const failed = (): never => { throw new DomainError('CENTRAL_RESPONSE_INVALID', 'Central candidate data did not match its published contract.', 503); };
const isId = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 200;
const isVersion = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
const isDate = (value: unknown): value is string => typeof value === 'string' && !Number.isNaN(Date.parse(value));
const isNullableText = (value: unknown) => value === null || typeof value === 'string';
/** Opaque versioned keyset cursor (base64 JSON); the database validates its content. */
const isCursor = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 1000 && /^[A-Za-z0-9+/=]+$/u.test(value);
function strings(value: unknown): value is string[] { return Array.isArray(value) && value.every(item => typeof item === 'string'); }
function exact(value: unknown, fields: string[], optional: string[] = []) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !fields.includes(key) && !optional.includes(key)) || fields.some(key => !Object.hasOwn(value, key))) failed();
  return value as Record<string, unknown>;
}
function response<T>(parser: () => T): T { try { return parser(); } catch { return failed(); } }
function candidateDto(value: unknown): Candidate {
  const row = exact(value, ['id', 'facts', 'review_status', 'reviewed_at', 'reviewed_by', 'search_match', 'possible_duplicate', 'merged_into_candidate_id', 'archived', 'row_version', 'created_at', 'updated_at']);
  if (!isId(row.id) || !isVersion(row.row_version) || !isDate(row.created_at) || !isDate(row.updated_at)
    || !['unreviewed', 'reviewed'].includes(row.review_status as string) || typeof row.possible_duplicate !== 'boolean' || typeof row.archived !== 'boolean'
    || !(row.merged_into_candidate_id === null || isId(row.merged_into_candidate_id))
    || row.review_status === 'reviewed' && (!isDate(row.reviewed_at) || !isId(row.reviewed_by))
    || row.review_status === 'unreviewed' && (row.reviewed_at !== null || row.reviewed_by !== null)) failed();
  const facts = response(() => parseCandidateFacts(row.facts));
  if (row.search_match !== null) {
    const match = exact(row.search_match, ['matched_filter_fields', 'unknown_filter_fields']);
    if (!strings(match.matched_filter_fields) || !strings(match.unknown_filter_fields)) failed();
  }
  return structuredClone({ ...row, facts }) as unknown as Candidate;
}
const fractionOk = (value: unknown, positive = false) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1 && (!positive || value > 0);
function cropOk(value: unknown): boolean {
  if (value === null) return true;
  const crop = exact(value, ['focal_x', 'focal_y'], ['zoom']);
  return fractionOk(crop.focal_x) && fractionOk(crop.focal_y)
    && (!Object.hasOwn(crop, 'zoom') || typeof crop.zoom === 'number' && Number.isFinite(crop.zoom) && crop.zoom >= 1 && crop.zoom <= 4);
}
/** Library search row: the profile plus card fields. */
function libraryDto(value: unknown): LibraryCandidate {
  const extras = ['name_ar', 'talent_type', 'tape_count', 'portrait_photo', 'portrait_frame_asset_id', 'processing', 'membership'];
  const fitKeys = ['role_fit', 'fitting_role_ids', 'age_kind', 'age_span', 'possible_minor', 'match', 'other_profiles'];
  const row = exact(value, ['id', 'facts', 'review_status', 'reviewed_at', 'reviewed_by', 'search_match', 'possible_duplicate', 'merged_into_candidate_id', 'archived', 'row_version', 'created_at', 'updated_at', ...extras], fitKeys);
  const base = candidateDto(Object.fromEntries(Object.entries(row).filter(([key]) => !extras.includes(key) && !fitKeys.includes(key))));
  const fit: Pick<LibraryCandidate, 'role_fit' | 'fitting_role_ids'> = {};
  if (Object.hasOwn(row, 'role_fit')) fit.role_fit = response(() => parseRoleFit(row.role_fit));
  if (Object.hasOwn(row, 'fitting_role_ids')) { if (!Array.isArray(row.fitting_role_ids) || !row.fitting_role_ids.every(isId)) failed(); fit.fitting_role_ids = [...row.fitting_role_ids as string[]]; }
  Object.assign(fit, ageReliability(row), nameMatchFields(row));
  if (!isNullableText(row.name_ar) || !(row.talent_type === null || ['talent', 'real_family', 'group'].includes(row.talent_type as string))
    || typeof row.tape_count !== 'number' || !Number.isSafeInteger(row.tape_count) || row.tape_count < 0
    || !(row.portrait_frame_asset_id === null || isId(row.portrait_frame_asset_id)) || typeof row.processing !== 'boolean') failed();
  if (row.portrait_photo !== null) { const photo = exact(row.portrait_photo, ['photo_id', 'asset_id', 'thumb_asset_id']); if (![photo.photo_id, photo.asset_id, photo.thumb_asset_id].every(isId)) failed(); }
  if (row.membership !== null) { const member = exact(row.membership, ['workspace_candidate_id', 'state']); if (!isId(member.workspace_candidate_id) || member.state !== 'in_project') failed(); }
  return { ...base, name_ar: row.name_ar, talent_type: row.talent_type, tape_count: row.tape_count, portrait_photo: structuredClone(row.portrait_photo),
    portrait_frame_asset_id: row.portrait_frame_asset_id, processing: row.processing, membership: structuredClone(row.membership), ...fit } as LibraryCandidate;
}
const MATCH_REASONS = ['exact', 'alias', 'spelling', 'arabic', 'sounds_like', 'casting_id', 'text'];
const MATCH_CONFIDENCE = ['matched', 'check', 'not_found'];
/** c17: name searches add match (how the row matched, how sure) and other_profiles (probable duplicates shown as this row). */
function nameMatchFields(row: Record<string, unknown>): Pick<LibraryCandidate, 'match' | 'other_profiles'> {
  const out: Pick<LibraryCandidate, 'match' | 'other_profiles'> = {};
  if (Object.hasOwn(row, 'match')) {
    const m = exact(row.match, ['tier', 'score', 'reason', 'duplicate_group', 'confidence']);
    if (typeof m.tier !== 'number' || !Number.isInteger(m.tier) || m.tier < 0 || m.tier > 5 || !fractionOk(m.score)
      || !MATCH_REASONS.includes(m.reason as string) || !MATCH_CONFIDENCE.includes(m.confidence as string)
      || !(m.duplicate_group === null || isId(m.duplicate_group))) failed();
    out.match = { tier: m.tier as number, score: m.score as number, reason: m.reason as NameMatch['reason'], duplicate_group: m.duplicate_group as string | null,
      confidence: m.confidence as NameMatch['confidence'] };
  }
  if (Object.hasOwn(row, 'other_profiles')) {
    if (!Array.isArray(row.other_profiles) || row.other_profiles.length > 50) failed();
    out.other_profiles = (row.other_profiles as unknown[]).map(item => {
      const o = exact(item, ['id', 'name']);
      if (!isId(o.id) || !isNullableText(o.name)) failed();
      return { id: o.id as string, name: o.name as string | null };
    });
  }
  return out;
}
const AGE_KINDS = ['exact', 'range', 'playing_age', 'unknown'];
const ageYears = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 130;
/** m67: the three age keys arrive together or not at all. A row whose span is not a real age (outside 0-130, youngest
 * above oldest, missing) is reported as unknown instead of failing the whole page; only a broken shape fails. */
function ageReliability(row: Record<string, unknown>): Pick<LibraryCandidate, 'age_kind' | 'age_span' | 'possible_minor'> {
  const present = ['age_kind', 'age_span', 'possible_minor'].filter(key => Object.hasOwn(row, key)).length;
  if (present === 0) return {};
  if (present !== 3 || !AGE_KINDS.includes(row.age_kind as string) || typeof row.possible_minor !== 'boolean') failed();
  const span = row.age_span;
  const valid = Array.isArray(span) && span.length === 2 && ageYears(span[0]) && ageYears(span[1]) && span[0] <= span[1];
  if (row.age_kind === 'unknown' || !valid) return { age_kind: 'unknown', age_span: null, possible_minor: false };
  return { age_kind: row.age_kind as LibraryCandidate['age_kind'], age_span: [span[0], span[1]] as [number, number], possible_minor: row.possible_minor as boolean };
}
function frameDto(value: unknown, source: string): CandidateFrame {
  const hasAuto = !!value && typeof value === 'object' && Object.hasOwn(value, 'auto');
  const row = exact(value, ['asset_id', 'source_asset_id', 'timestamp_ms', 'width', 'height', 'quality_flags', ...(hasAuto ? ['auto'] : [])]);
  if (hasAuto && typeof row.auto !== 'boolean') failed();
  if (!isId(row.asset_id) || row.source_asset_id !== source || typeof row.timestamp_ms !== 'number' || !Number.isSafeInteger(row.timestamp_ms)
    || row.timestamp_ms < 0 || !isVersion(row.width) || !isVersion(row.height) || !strings(row.quality_flags)) failed();
  return structuredClone(row) as unknown as CandidateFrame;
}
function mediaDto(value: unknown): CandidateMedia {
  const row = exact(value, ['id', 'candidate_id', 'source_asset_id', 'preview_asset_id', 'transcript_asset_id', 'original_transcript', 'languages', 'available_frames', 'selected_frame_asset_ids', 'processing_issues', 'row_version'], ['english_transcript', 'english_transcript_status']);
  response(() => candidateEnglishFields(row));
  if (!isId(row.id) || !isId(row.candidate_id) || !isId(row.source_asset_id) || !isVersion(row.row_version)
    || !(row.preview_asset_id === null || isId(row.preview_asset_id)) || !(row.transcript_asset_id === null || isId(row.transcript_asset_id))
    || !isNullableText(row.original_transcript) || !strings(row.languages) || !Array.isArray(row.available_frames)
    || row.available_frames.length > 100 || !strings(row.selected_frame_asset_ids) || row.selected_frame_asset_ids.length > 3
    || !strings(row.processing_issues) || row.processing_issues.length > 6 || new Set(row.processing_issues).size !== row.processing_issues.length
    || row.processing_issues.some(code => !['NO_AUDIO','TRANSCRIPTION_FAILED','EXTRACTION_FAILED','INSUFFICIENT_FRAMES','FRAME_SELECTION_UNAVAILABLE','ENGLISH_TRANSCRIPT_UNAVAILABLE'].includes(code))) failed();
  const frames = (row.available_frames as unknown[]).map(frame => frameDto(frame, row.source_asset_id as string));
  const selected = row.selected_frame_asset_ids as string[];
  if (new Set(frames.map(frame => frame.asset_id)).size !== frames.length || new Set(selected).size !== selected.length || selected.some(id => !frames.some(frame => frame.asset_id === id))) failed();
  return structuredClone({ ...row, available_frames: frames }) as unknown as CandidateMedia;
}
const POOL_FIELDS = ['id', 'workspace_id', 'candidate_id', 'selected_candidate_media_id', 'selected_frame_asset_ids', 'availability', 'fresh_material_required', 'media_confirmed', 'internal_notes',
  'portrait_asset_id', 'portrait_source', 'portrait_crop', 'media_selection_state', 'row_version'];
function poolDto(value: unknown, extra: string[] = []): WorkspaceCandidate {
  const row = exact(value, [...POOL_FIELDS, ...extra]);
  if (!(row.portrait_asset_id === null || isId(row.portrait_asset_id)) || (row.portrait_asset_id === null) !== (row.portrait_source === null)
    || !(row.portrait_source === null || ['frame', 'photo'].includes(row.portrait_source as string)) || !cropOk(row.portrait_crop)
    || !['unset', 'pinned', 'intentionally_empty'].includes(row.media_selection_state as string)
    || row.media_selection_state === 'intentionally_empty' && row.portrait_asset_id !== null) failed();
  if (!isId(row.id) || !isId(row.workspace_id) || !isId(row.candidate_id) || !isVersion(row.row_version)
    || !(row.selected_candidate_media_id === null || isId(row.selected_candidate_media_id)) || !strings(row.selected_frame_asset_ids)
    || row.selected_frame_asset_ids.length > 3 || new Set(row.selected_frame_asset_ids).size !== row.selected_frame_asset_ids.length
    || row.selected_candidate_media_id === null && row.selected_frame_asset_ids.length > 0
    || !isNullableText(row.availability) || !isNullableText(row.internal_notes)
    || typeof row.fresh_material_required !== 'boolean' || typeof row.media_confirmed !== 'boolean') failed();
  return structuredClone(row) as unknown as WorkspaceCandidate;
}
function addedDto(value: unknown): WorkspaceCandidateAdded {
  const row = poolDto(value, ['already_member']) as WorkspaceCandidateAdded;
  if (typeof row.already_member !== 'boolean') failed();
  return row;
}
function uploadRowDto(value: unknown): CandidateUploadRow & { id: string } {
  const row = exact(value, ['upload_id', 'workspace_id', 'asset_id', 'filename', 'size_bytes', 'mime_type', 'target_candidate_id', 'created_at', 'upload_status', 'state', 'job', 'candidate_id', 'workspace_candidate_id', 'candidate_outcome', 'membership_outcome']);
  if (!isId(row.upload_id) || !isId(row.workspace_id) || !isId(row.asset_id) || !isNullableText(row.filename) || !isVersion(row.size_bytes) || typeof row.mime_type !== 'string'
    || !(row.target_candidate_id === null || isId(row.target_candidate_id)) || !isDate(row.created_at)
    || !['open', 'completed', 'cancelled', 'expired'].includes(row.upload_status as string)
    || !['uploading', 'processing', 'ready', 'needs_attention', 'failed', 'cancelled', 'expired'].includes(row.state as string)
    || !(row.candidate_id === null || isId(row.candidate_id)) || !(row.workspace_candidate_id === null || isId(row.workspace_candidate_id))
    || !(row.candidate_outcome === null || CANDIDATE_SCAN_OUTCOMES.includes(row.candidate_outcome as CandidateScanOutcome))
    || !(row.membership_outcome === null || CANDIDATE_MEMBERSHIP_OUTCOMES.includes(row.membership_outcome as CandidateMembershipOutcome))
    // Outcomes are recorded only by a finished job.
    || ((row.candidate_outcome !== null || row.membership_outcome !== null) && row.state !== 'ready')) failed();
  if (row.job !== null) {
    const job = exact(row.job, ['id', 'status', 'stage', 'error_code', 'retryable', 'row_version', 'updated_at']);
    if (!isId(job.id) || !['queued', 'running', 'waiting_for_input', 'succeeded', 'failed', 'cancelled'].includes(job.status as string) || typeof job.stage !== 'string'
      || !isNullableText(job.error_code) || typeof job.retryable !== 'boolean' || !isVersion(job.row_version) || !isDate(job.updated_at)) failed();
  }
  return { ...structuredClone(row), id: row.upload_id } as unknown as CandidateUploadRow & { id: string };
}
function repairSuggestionDto(value: unknown): MediaRepairSuggestion {
  const row = exact(value, ['workspace_candidate_id', 'candidate_id', 'row_version', 'reason', 'suggestion']);
  if (!isId(row.workspace_candidate_id) || !isId(row.candidate_id) || !isVersion(row.row_version) || !['default_available', 'no_media_available'].includes(row.reason as string)
    || (row.reason === 'no_media_available') !== (row.suggestion === null)) failed();
  if (row.suggestion !== null) {
    const item = exact(row.suggestion, ['selected_candidate_media_id', 'selected_frame_asset_ids', 'portrait_asset_id', 'portrait_source']);
    if (!(item.selected_candidate_media_id === null || isId(item.selected_candidate_media_id)) || !strings(item.selected_frame_asset_ids) || item.selected_frame_asset_ids.length > 3
      || !(item.portrait_asset_id === null || isId(item.portrait_asset_id)) || !(item.portrait_source === null || ['frame', 'photo'].includes(item.portrait_source as string))) failed();
  }
  return structuredClone(row) as unknown as MediaRepairSuggestion;
}
function repairResultDto(value: unknown): MediaRepairResult {
  const row = exact(value, ['applied', 'skipped']);
  if (!Array.isArray(row.applied) || !Array.isArray(row.skipped) || row.applied.length + row.skipped.length > 100) failed();
  const applied = (row.applied as unknown[]).map(item => poolDto(item));
  const skipped = (row.skipped as unknown[]).map(item => { const entry = exact(item, ['workspace_candidate_id', 'reason'], ['current_row_version']);
    if (!isId(entry.workspace_candidate_id) || !['changed', 'already_chosen', 'no_media_available', 'not_found'].includes(entry.reason as string)
      || entry.current_row_version !== undefined && !isVersion(entry.current_row_version)) failed();
    return structuredClone(entry); });
  return { applied, skipped } as MediaRepairResult;
}
function successDto(value: unknown): CandidateSuccess {
  const row = exact(value, ['success', 'affected_ids']);
  if (row.success !== true || !Array.isArray(row.affected_ids) || !row.affected_ids.every(isId)) failed();
  return structuredClone(row) as unknown as CandidateSuccess;
}
function pageDto<T extends { id: string }>(value: unknown, maximum: number, parser: (value: unknown) => T, optional: string[] = []): { data: T[]; page: Page } {
  const row = exact(value, ['data', 'page'], optional); const page = exact(row.page, ['next_cursor']);
  if (!Array.isArray(row.data) || row.data.length > maximum || !(page.next_cursor === null || typeof page.next_cursor === 'string' && page.next_cursor.length <= 4000)) failed();
  const data = (row.data as unknown[]).map(parser); if (new Set(data.map(item => item.id)).size !== data.length) failed();
  return { data, page: { next_cursor: page.next_cursor as string | null } };
}
/** c17 (m79): one person of a list search answer (an option, or a person a hint ruled out). */
function batchOption(value: unknown, excluded: boolean): CandidateBatchOption {
  // c19 (S2, m 20261216190000): city and reviewed, when the database sends them (find_people detail "brief").
  const row = exact(value, ['candidate_id', 'name', 'name_ar', 'gender', 'age_band', 'tape_count', 'thumbnail_asset_id', 'portrait_photo', 'portrait_frame_asset_id', 'match', 'other_profiles'],
    excluded ? ['excluded_by', 'city', 'reviewed'] : ['city', 'reviewed']);
  if (Object.hasOwn(row, 'city') && !isNullableText(row.city) || Object.hasOwn(row, 'reviewed') && typeof row.reviewed !== 'boolean') failed();
  if (!isId(row.candidate_id) || ![row.name, row.name_ar, row.gender, row.age_band].every(isNullableText) || !(typeof row.tape_count === 'number' && Number.isSafeInteger(row.tape_count) && row.tape_count >= 0)
    || !(row.thumbnail_asset_id === null || isId(row.thumbnail_asset_id)) || !(row.portrait_frame_asset_id === null || isId(row.portrait_frame_asset_id))) failed();
  if (row.portrait_photo !== null) { const photo = exact(row.portrait_photo, ['photo_id', 'asset_id', 'thumb_asset_id']); if (![photo.photo_id, photo.asset_id, photo.thumb_asset_id].every(isId)) failed(); }
  const fields = nameMatchFields(row);
  if (!fields.match || !fields.other_profiles) failed();
  if (excluded && !(Array.isArray(row.excluded_by) && row.excluded_by.length > 0 && row.excluded_by.every(item => ['gender', 'age', 'casting_id', 'role'].includes(item as string)))) failed();
  return structuredClone({ ...row, ...fields }) as unknown as CandidateBatchOption;
}
/** c17 (m79): the list search answer: one block per name, in the order given. */
function batchResult(value: unknown, input: CandidateBatchSearch): { data: CandidateBatchResult[] } {
  const body = exact(value, ['data']);
  if (!Array.isArray(body.data) || body.data.length !== input.names.length) failed();
  const most = input.max_options ?? 3;
  return { data: (body.data as unknown[]).map((item, index) => {
    const block = exact(item, ['ref', 'name', 'confidence', 'options', 'excluded', 'hints_ignored']);
    const given = input.names[index];
    if (block.name !== (typeof given === 'string' ? given : given.name) || !MATCH_CONFIDENCE.includes(block.confidence as string)
      || !(block.ref === null || typeof block.ref === 'string' || typeof block.ref === 'number')
      || !Array.isArray(block.options) || block.options.length > most || !Array.isArray(block.excluded) || block.excluded.length > 3
      || !Array.isArray(block.hints_ignored) || !block.hints_ignored.every(item => item === 'gender' || item === 'age')) failed();
    const options = (block.options as unknown[]).map(option => batchOption(option, false));
    if ((options[0]?.match.confidence ?? 'not_found') !== block.confidence) failed();
    return { ref: block.ref as string | number | null, name: block.name as string, confidence: block.confidence as CandidateBatchResult['confidence'],
      options, excluded: (block.excluded as unknown[]).map(option => batchOption(option, true)), hints_ignored: block.hints_ignored as CandidateBatchResult['hints_ignored'] };
  }) };
}
/** c17 (m80): a list of 1-100 profile ids (repeats read once). */
/** c17: a database without the c17 migration answers "function not found" (PostgREST PGRST202). Say so as 501, so the
 * browser falls back to one-by-one reads and Claude is told the feature is not installed yet, instead of a retryable 503. */
async function notYet<T>(migration: string, call: Promise<T>): Promise<T> {
  try { return await call; } catch (error) {
    if (error instanceof DomainError && error.details?.database_code === 'PGRST202') throw new DomainError('FEATURE_NOT_IMPLEMENTED', `This needs database migration ${migration}, which is not installed yet.`, 501);
    throw error;
  }
}
function batchIds(ids: unknown): string[] {
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > 100 || !ids.every(isId)) invalid();
  return [...new Set(ids as string[])];
}
/** c20: the id of a batch row, read before the row is checked (so an unreadable row can be named missing), or null. */
function rowId(item: unknown, key: string): string | null {
  const value = item && typeof item === 'object' && !Array.isArray(item) ? (item as Record<string, unknown>)[key] : undefined;
  return isId(value) ? value : null;
}
/** One line per batch read that left people out: the function and a count only, never ids, rows or values. */
function logUnreadableRows(name: string, count: number) { try { console.warn('EPS central batch rows unreadable', JSON.stringify({ rpc: name, count })); } catch { /* Logging never changes the outcome. */ } }
/** Every id asked for comes back once, as a row or as missing, and nothing else does. */
function batchCovers(asked: string[], answered: string[]) {
  if (answered.length !== asked.length || new Set(answered).size !== answered.length || answered.some(id => !asked.includes(id))) failed();
}
function versionInput(value: unknown): CandidateVersionInput {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !['row_version','reason'].includes(key)) || !isVersion((value as Record<string, unknown>).row_version)) invalid();
  const input=value as CandidateVersionInput;
  if(Object.hasOwn(input,'reason') && input.reason!==null && (typeof input.reason!=='string'||input.reason.length>10000))invalid();
  return { row_version: input.row_version, ...(Object.hasOwn(input,'reason')?{reason:input.reason?.trim()||null}:{}) };
}

/** c19 (S7): one stored spelling, and the add result (exact keys; anything else means the database answered wrongly). */
function nameAliasDto(value: unknown): NameAlias {
  const row = exact(value, ['id', 'alias', 'source', 'note', 'created_at']);
  if (!isId(row.id) || typeof row.alias !== 'string' || !row.alias || !NAME_ALIAS_SOURCES.includes(row.source as NameAlias['source'])
    || !isNullableText(row.note) || typeof row.created_at !== 'string') failed();
  return { id: row.id as string, alias: row.alias as string, source: row.source as NameAlias['source'], note: row.note as string | null, created_at: row.created_at as string };
}
function nameAliasResultDto(value: unknown, candidateId: string): NameAliasResult {
  const row = exact(value, ['candidate_id', 'outcome', 'alias', 'aliases']);
  if (row.candidate_id !== candidateId || !NAME_ALIAS_OUTCOMES.includes(row.outcome as NameAliasResult['outcome']) || !Array.isArray(row.aliases)
    || (row.outcome === 'added') !== (row.alias !== null)) failed();
  return { candidate_id: candidateId, outcome: row.outcome as NameAliasResult['outcome'], alias: row.alias === null ? null : nameAliasDto(row.alias), aliases: (row.aliases as unknown[]).map(nameAliasDto) };
}

/** User-JWT-only library operations; the database derives capabilities and scope. */
export async function createCentralCandidates(client: SupabaseClient) {
  const identity = await verifyCentralUser(client);
  function actorRequired(actor: Actor) { if (actor?.principal_id !== identity.principal_id) throw new DomainError('ACCESS_DENIED', 'The candidate actor does not match this verified session.', 403); }
  function identifier(value: string): string { if (!isId(value)) invalid(); return value; }
  function contextKey(context: MutationContext | undefined): string {
    const value = context?.idempotencyKey;
    if (typeof value !== 'string' || value.trim().length < 16 || value.length > 200) return invalid();
    return value;
  }
  async function rpc<T>(actor: Actor, name: string, args: Record<string, unknown>, parser: (value: unknown) => T, context?: MutationContext): Promise<T> {
    actorRequired(actor);
    try {
      let query = client.rpc(name, args);
      if (context?.requestId && /^[A-Za-z0-9._:-]{1,128}$/u.test(context.requestId)) query = query.setHeader('X-EPS-Request-ID', context.requestId);
      if (context?.clientType) { if (!['browser', 'api', 'mcp'].includes(context.clientType)) invalid(); query = query.setHeader('X-EPS-Client-Type', context.clientType); }
      const { data, error } = await query;
      if (error) {
        const domainErrors: Record<string, { status: number; message: string }> = {
          MEDIA_REFERENCE_INVALID: { status: 422, message: 'Choose accessible ready media and frames belonging to this candidate source.' },
          DUPLICATE_WORKSPACE_CONFLICT: { status: 409, message: 'Resolve project participation before linking these profiles.' },
          ASSIGNMENT_RETIREMENT_UNAVAILABLE: { status: 503, message: 'Assignment archival must be available before removing this project candidate.' },
          // c19 (S2): every search slot of this account is busy; the search gate waits and tries again.
          SEARCH_BUSY: { status: 429, message: 'This account already has the most searches running at once.' },
        };
        const known = error.code === 'P0001' ? domainErrors[error.message] : undefined;
        if (known) throw new DomainError(error.message, known.message, known.status, {}, error.message === 'SEARCH_BUSY');
        // An add replayed with an old key after that membership was removed: name the removed row, start a new add.
        if (error.code === 'P0001' && error.message === 'MEMBERSHIP_REMOVED') {
          let removed: unknown; try { removed = (JSON.parse(String(error.details ?? '')) as Record<string, unknown>)?.removed_workspace_candidate_id; } catch { /* never surface raw details */ }
          throw new DomainError('MEMBERSHIP_REMOVED', 'This person was removed from the project after this add. Start a new add (new Idempotency-Key) to bring them back.', 409,
            typeof removed === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(removed) ? { removed_workspace_candidate_id: removed } : {});
        }
        throw centralRpcError(error);
      }
      return response(() => parser(data));
    } catch (error) { if (error instanceof DomainError) throw error; throw new DomainError('DEPENDENCY_UNAVAILABLE', 'The central cast library is temporarily unavailable.', 503, {}, true); }
  }
  function mutate<T>(actor: Actor, operation: string, resource: Record<string, unknown>, input: unknown, parser: (value: unknown) => T, context?: MutationContext) {
    actorRequired(actor); const key = contextKey(context);
    return rpc(actor, `eps_${operation}`, { ...resource, p_input: input, p_idempotency_key: key }, parser, context);
  }
  return {
    async searchCandidates(actor: Actor, options: CandidateSearch = {}): Promise<{ data: LibraryCandidate[]; page: Page; role_filter?: RoleFilterSummary }> {
      const input = parseCandidateSearch(options);
      const filtering = Boolean(input.role_id || input.fits_any_role);
      return searchGate(actor.principal_id, () => rpc(actor, 'eps_search_candidates', { p_search: input }, value => {
        const result: { data: LibraryCandidate[]; page: Page; role_filter?: RoleFilterSummary } = pageDto(value, input.limit ?? 25, libraryDto, filtering ? ['role_filter'] : []);
        if (result.data.some(row => row.archived || row.merged_into_candidate_id !== null)) failed();
        if (input.role_id && result.data.some(row => !row.role_fit) || input.fits_any_role && result.data.some(row => !row.fitting_role_ids)) failed();
        if ((input.age_reliability || input.exact_age_only) && result.data.some(row => !row.age_kind)) failed();
        if (filtering) {
          const item = exact((value as Record<string, unknown>).role_filter, ['hidden_count', 'show_all']);
          if (!(item.hidden_count === null || typeof item.hidden_count === 'number' && Number.isSafeInteger(item.hidden_count) && item.hidden_count >= 0) || typeof item.show_all !== 'boolean') failed();
          result.role_filter = { hidden_count: item.hidden_count as number | null, show_all: item.show_all as boolean };
        }
        return result;
      }));
    },
    /** c17 (m79): up to 100 names in one call; per name the best people (as the single search ranks them) with match and card fields. */
    async searchCandidatesBatch(actor: Actor, options: CandidateBatchSearch): Promise<{ data: CandidateBatchResult[] }> {
      const input = parseCandidateBatchSearch(options);
      const settings: Record<string, unknown> = {};
      if (input.workspace_id) settings.workspace_id = input.workspace_id;
      if (input.role_id) settings.role_id = input.role_id;
      if (input.max_options) settings.max_options = input.max_options;
      return searchGate(actor.principal_id, () => notYet('m79', rpc(actor, 'eps_search_candidates_batch', { p_names: input.names, p_options: settings }, value => batchResult(value, input))));
    },
    /** c17 (m80): up to 100 profiles in one call (Library rows, in the order given); ids that do not exist come back in missing. */
    async getCandidates(actor: Actor, ids: string[]): Promise<{ data: LibraryCandidate[]; missing: string[] }> {
      const list = batchIds(ids);
      return notYet('m80', rpc(actor, 'eps_get_candidates', { p_ids: list }, value => {
        const body = exact(value, ['data', 'missing']);
        if (!Array.isArray(body.data) || !Array.isArray(body.missing) || !body.missing.every(isId)) failed();
        // c20: a row this server cannot read leaves out that person only (listed as missing, like the single read failing
        // for them), never the other 99. The row itself is never passed on; the shape of the answer is still checked.
        const data: LibraryCandidate[] = []; const unreadable: string[] = [];
        for (const item of body.data as unknown[]) {
          const id = rowId(item, 'id');
          try { data.push(libraryDto(item)); } catch { if (id) unreadable.push(id); else failed(); }
        }
        const missing = [...body.missing as string[], ...unreadable];
        batchCovers(list, [...data.map(row => row.id), ...missing]);
        if (unreadable.length) logUnreadableRows('eps_get_candidates', unreadable.length);
        return { data, missing };
      }));
    },
    /** c18: which files of a batch the library already holds (public.eps_cast_intake_lookup); returns profile ids only. */
    async castIntakeLookup(actor: Actor, files: unknown[], candidateIds: string[]): Promise<{ hits: FileLookupHit[]; tapes: StoredTape[] }> {
      return notYet('c18_cast_intake_lookup', rpc(actor, 'eps_cast_intake_lookup', { p_files: files, p_candidate_ids: candidateIds }, value => {
        const body = exact(value, ['hits', 'tapes']);
        if (!Array.isArray(body.hits) || !Array.isArray(body.tapes)) failed();
        const hits = (body.hits as unknown[]).map(item => {
          const hit = exact(item, ['ref', 'how', 'candidate_ids']);
          if (typeof hit.ref !== 'string' || !['sha256', 'fingerprint', 'perceptual'].includes(hit.how as string) || !Array.isArray(hit.candidate_ids) || !hit.candidate_ids.every(isId)) failed();
          return { ref: hit.ref as string, how: hit.how as FileLookupHit['how'], candidate_ids: [...hit.candidate_ids as string[]] };
        });
        const tapes = (body.tapes as unknown[]).map(item => {
          const tape = exact(item, ['candidate_id', 'duration_ms', 'size_bytes']);
          if (!isId(tape.candidate_id) || !(tape.duration_ms === null || Number.isSafeInteger(tape.duration_ms)) || !Number.isSafeInteger(tape.size_bytes)) failed();
          return { candidate_id: tape.candidate_id as string, duration_ms: tape.duration_ms as number | null, size_bytes: tape.size_bytes as number };
        });
        return { hits, tapes };
      }));
    },
    /** c18 Bring in cast: check a folder listing (paths, sizes, fingerprints) against the library. Nothing is written. */
    async checkCastIntake(actor: Actor, raw: unknown): Promise<CastIntakeCheckResult> {
      let input; try { input = parseCastIntakeCheck(raw); } catch (error) {
        if (error instanceof CastIntakeInputError) throw new DomainError('INVALID_REQUEST', error.message, 400); throw error;
      }
      const card = (o: CandidateBatchOption): CastIntakePerson => ({ candidate_id: o.candidate_id, name: o.name, name_ar: o.name_ar,
        thumbnail_asset_id: o.portrait_photo?.thumb_asset_id ?? o.thumbnail_asset_id ?? null, tape_count: o.tape_count });
      const row = (c: LibraryCandidate): CastIntakePerson => ({ candidate_id: c.id, name: c.facts.name ?? null, name_ar: c.name_ar,
        thumbnail_asset_id: c.portrait_photo?.thumb_asset_id ?? null, tape_count: c.tape_count });
      return checkCastFiles(input, {
        lookup: (files, ids) => this.castIntakeLookup(actor, files, ids),
        searchNames: async names => (await this.searchCandidatesBatch(actor, { names: names.map(n => ({ ref: n.ref, name: n.name })), max_options: 3 })).data
          .map(block => ({ ref: String(block.ref), confidence: block.confidence, options: block.options.map(card) })),
        people: async ids => (await this.getCandidates(actor, ids)).data.map(row),
      });
    },
    /** c17 (m80): the videos of up to 100 profiles in one call, each list exactly as getCandidateMedia lists it. */
    async getCandidatesMedia(actor: Actor, ids: string[]): Promise<{ data: { candidate_id: string; media: CandidateMedia[] }[]; missing: string[] }> {
      const list = batchIds(ids);
      return notYet('m80', rpc(actor, 'eps_get_candidates_media', { p_ids: list }, value => {
        const body = exact(value, ['data', 'missing']);
        if (!Array.isArray(body.data) || !Array.isArray(body.missing) || !body.missing.every(isId)) failed();
        // c20: one tape this server cannot read leaves out that person's video list only (listed as missing).
        const data: { candidate_id: string; media: CandidateMedia[] }[] = []; const unreadable: string[] = [];
        for (const item of body.data as unknown[]) {
          const row = exact(item, ['candidate_id', 'media']);
          if (!isId(row.candidate_id) || !Array.isArray(row.media)) failed();
          try {
            const media = (row.media as unknown[]).map(mediaDto);
            if (media.some(entry => entry.candidate_id !== row.candidate_id)) failed();
            data.push({ candidate_id: row.candidate_id as string, media });
          } catch { unreadable.push(row.candidate_id as string); }
        }
        const missing = [...body.missing as string[], ...unreadable];
        batchCovers(list, [...data.map(row => row.candidate_id), ...missing]);
        if (unreadable.length) logUnreadableRows('eps_get_candidates_media', unreadable.length);
        return { data, missing };
      }));
    },
    /** m38: how up to 100 people fit every open role of a project. */
    async candidateRoleFits(actor: Actor, workspaceId: string, candidateIds: string[]): Promise<CandidateRoleFits[]> {
      if (!Array.isArray(candidateIds) || candidateIds.length < 1 || candidateIds.length > 100 || !candidateIds.every(isId)) invalid();
      return rpc(actor, 'eps_candidate_role_fits', { p_workspace_id: identifier(workspaceId), p_input: { candidate_ids: [...new Set(candidateIds)] } }, value => {
        const row = exact(value, ['data']); if (!Array.isArray(row.data)) failed();
        return (row.data as unknown[]).map(item => {
          const entry = exact(item, ['candidate_id', 'roles']); if (!isId(entry.candidate_id) || !candidateIds.includes(entry.candidate_id) || !Array.isArray(entry.roles)) failed();
          return { candidate_id: entry.candidate_id as string, roles: (entry.roles as unknown[]).map(role => {
            const fit = exact(role, ['role_id', 'fit']); if (!isId(fit.role_id)) failed();
            return { role_id: fit.role_id as string, fit: response(() => parseRoleFit(fit.fit)) };
          }) };
        });
      });
    },
    /** m38: stored values offered for the nationality, lookalike, languages and accents filters. */
    async castFilterOptions(actor: Actor): Promise<CastFilterOptions> {
      return rpc(actor, 'eps_cast_filter_options', {}, value => {
        const row = exact(value, ['version', 'values']); const values = exact(row.values, ['nationality', 'lookalike', 'languages', 'accents']);
        if (typeof row.version !== 'string') failed();
        const parsed = Object.fromEntries(Object.entries(values).map(([key, list]) => {
          if (!Array.isArray(list) || list.length > 300) failed();
          return [key, (list as unknown[]).map(item => { const option = exact(item, ['value', 'count']);
            if (typeof option.value !== 'string' || !option.value || option.value.length > 200 || typeof option.count !== 'number' || !Number.isSafeInteger(option.count) || option.count < 1) failed();
            return { value: option.value as string, count: option.count as number }; })];
        }));
        return { version: row.version as string, values: parsed as CastFilterOptions['values'] };
      });
    },
    async createCandidate(actor: Actor, input: CandidateCreate, context?: MutationContext) {
      return mutate(actor, 'create_candidate', {}, parseCandidateCreate(input), candidateDto, context);
    },
    async getCandidate(actor: Actor, candidateId: string) {
      return rpc(actor, 'eps_get_candidate', { p_candidate_id: identifier(candidateId) }, value => { const result = candidateDto(value); if (result.id !== candidateId) failed(); return result; });
    },
    async updateCandidate(actor: Actor, candidateId: string, input: CandidatePatch, context?: MutationContext) {
      return mutate(actor, 'update_candidate', { p_candidate_id: identifier(candidateId) }, parseCandidatePatch(input), candidateDto, context);
    },
    async confirmCandidateReviewed(actor: Actor, candidateId: string, input: CandidateConfirmation, context?: MutationContext) {
      return mutate(actor, 'confirm_candidate_reviewed', { p_candidate_id: identifier(candidateId) }, parseCandidateConfirmation(input), candidateDto, context);
    },
    async archiveCandidate(actor: Actor, candidateId: string, input: CandidateVersionInput, context?: MutationContext) {
      return mutate(actor, 'archive_candidate', { p_candidate_id: identifier(candidateId) }, versionInput(input), successDto, context);
    },
    /** c19 (S7): add another spelling of the person's name (cast.write); idempotent, never stored twice. */
    async addNameAlias(actor: Actor, candidateId: string, input: NameAliasCreate, context?: MutationContext): Promise<NameAliasResult> {
      return notYet('20261216210000', mutate(actor, 'add_name_alias', { p_candidate_id: identifier(candidateId) }, parseNameAliasCreate(input), value => nameAliasResultDto(value, candidateId), context));
    },
    async getCandidateMedia(actor: Actor, candidateId: string, options: CandidateListOptions = {}) {
      actorRequired(actor); identifier(candidateId);
      const position = parseCandidateListOptions(options, { operation: 'candidate_media', principalId: actor.principal_id, candidateId });
      return rpc(actor, 'eps_get_candidate_media', { p_candidate_id: identifier(candidateId) }, value => {
        if (!Array.isArray(value)) failed(); const result = (value as unknown[]).map(mediaDto);
        if (result.some(row => row.candidate_id !== candidateId)) failed();
        return candidateListPage(result, position, row => row.id);
      });
    },
    async updateCandidateFrames(actor: Actor, mediaId: string, input: FrameSelection, context?: MutationContext) {
      return mutate(actor, 'update_candidate_frames', { p_candidate_media_id: identifier(mediaId) }, parseFrameSelection(input), mediaDto, context);
    },
    async findCandidateDuplicates(actor: Actor, candidateId: string, options: CandidateListOptions = {}) {
      actorRequired(actor); identifier(candidateId);
      const position = parseCandidateListOptions(options, { operation: 'duplicate_matches', principalId: actor.principal_id, candidateId });
      return rpc(actor, 'eps_find_candidate_duplicates', { p_candidate_id: identifier(candidateId) }, value => {
        if (!Array.isArray(value)) failed(); const result = (value as unknown[]).map(item => {
          const row = exact(item, ['candidate_id', 'display_name', 'match_reasons']);
          if (!isId(row.candidate_id) || row.candidate_id === candidateId || !isNullableText(row.display_name) || !strings(row.match_reasons)) failed();
          return structuredClone(row) as unknown as DuplicateMatch;
        });
        return candidateListPage(result, position, row => row.candidate_id);
      });
    },
    async resolveCandidateDuplicate(actor: Actor, candidateId: string, input: DuplicateResolution, context?: MutationContext) {
      return mutate(actor, 'resolve_candidate_duplicate', { p_candidate_id: identifier(candidateId) }, parseDuplicateResolution(input), candidateDto, context);
    },
    async listWorkspaceCandidates(actor: Actor, workspaceId: string, options: { cursor?: string; limit?: number } = {}) {
      if (!options || typeof options !== 'object' || Object.keys(options).some(key => !['cursor', 'limit'].includes(key)) || options.cursor !== undefined && !isCursor(options.cursor)
        || options.limit !== undefined && (!isVersion(options.limit) || options.limit > 100)) invalid();
      return rpc(actor, 'eps_list_workspace_candidates', { p_workspace_id: identifier(workspaceId), p_cursor: options.cursor ?? null, p_limit: options.limit ?? 25 }, value => {
        const result = pageDto(value, options.limit ?? 25, item => poolDto(item)); if (result.data.some(row => row.workspace_id !== workspaceId)) failed(); return result;
      });
    },
    async addWorkspaceCandidate(actor: Actor, workspaceId: string, input: WorkspaceCandidateCreate, context?: MutationContext) {
      return mutate(actor, 'add_workspace_candidate', { p_workspace_id: identifier(workspaceId) }, parseWorkspaceCandidateCreate(input), value => { const row = addedDto(value); if (row.workspace_id !== workspaceId || row.candidate_id !== input.candidate_id) failed(); return row; }, context);
    },
    async updateWorkspaceCandidate(actor: Actor, poolId: string, input: WorkspaceCandidatePatch, context?: MutationContext) {
      return mutate(actor, 'update_workspace_candidate', { p_workspace_candidate_id: identifier(poolId) }, parseWorkspaceCandidatePatch(input), value => poolDto(value), context);
    },
    async removeWorkspaceCandidate(actor: Actor, poolId: string, input: CandidateVersionInput, context?: MutationContext) {
      return mutate(actor, 'remove_workspace_candidate', { p_workspace_candidate_id: identifier(poolId) }, versionInput(input), successDto, context);
    },
    /** The caller's candidate video uploads in a project, newest first, with processing state. */
    async listWorkspaceUploads(actor: Actor, workspaceId: string, options: { cursor?: string; limit?: number } = {}) {
      if (!options || typeof options !== 'object' || Object.keys(options).some(key => !['cursor', 'limit'].includes(key)) || options.cursor !== undefined && !isCursor(options.cursor)
        || options.limit !== undefined && (!isVersion(options.limit) || options.limit > 100)) invalid();
      return rpc(actor, 'eps_list_workspace_uploads', { p_workspace_id: identifier(workspaceId), p_cursor: options.cursor ?? null, p_limit: options.limit ?? 25 }, value => {
        const result = pageDto(value, options.limit ?? 25, uploadRowDto); if (result.data.some(row => row.workspace_id !== workspaceId)) failed();
        return { data: result.data.map(row => Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'id')) as unknown as CandidateUploadRow), page: result.page };
      });
    },
    async suggestMediaRepairs(actor: Actor, workspaceId: string) {
      return rpc(actor, 'eps_suggest_media_repairs', { p_workspace_id: identifier(workspaceId) }, value => {
        const row = exact(value, ['data', 'has_more']); if (!Array.isArray(row.data) || row.data.length > 200 || typeof row.has_more !== 'boolean') failed();
        return { data: (row.data as unknown[]).map(repairSuggestionDto), has_more: row.has_more as boolean };
      });
    },
    async applyMediaRepairs(actor: Actor, workspaceId: string, input: MediaRepairApply, context?: MutationContext) {
      return mutate(actor, 'apply_media_repairs', { p_workspace_id: identifier(workspaceId) }, parseMediaRepairApply(input), value => {
        const result = repairResultDto(value); if (result.applied.some(row => row.workspace_id !== workspaceId)) failed(); return result;
      }, context);
    },
  };
}
export type CentralCandidates = Awaited<ReturnType<typeof createCentralCandidates>>;
