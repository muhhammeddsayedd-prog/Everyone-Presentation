import type { SupabaseClient } from '@supabase/supabase-js';
import { DomainError, type Actor } from '../../domain/src/types.ts';
import type { Slot } from '../../domain/src/specs-types.ts';
import { parseAssignmentCreate, parseAssignmentListOptions, parseAssignmentPatch, parseAssignmentRemove,
  parseCastingMutationContext, parseCastingReorderWorkspace, parseMainUndo, parseSetSlotMain, parseSlideWording } from '../../domain/src/casting.ts';
import { castingRequestMaximumBytes, inCastingOutput, type Assignment, type CastingMutationContext, type CastingOperations, type SetSlotMainResult } from '../../domain/src/casting-types.ts';
import { parseAssignmentNotesBulk, parseCastSlotBulk, parseCastSlotsBulk, type AssignmentNotesBulkResult, type CastSlotBulkResult, type CastSlotsBulkGroupResult } from '../../domain/src/casting-bulk.ts';
import { verifyCentralUser } from './client.ts';
import { centralRpcError } from './errors.ts';
import { workspaceDto } from './dto.ts';

function failed(): never { throw new DomainError('CENTRAL_RESPONSE_INVALID', 'Central casting data did not match its published contract.', 503); }
function invalid(): never { throw new DomainError('VALIDATION_FAILED', 'Provide valid casting resource identifiers and operation metadata.', 400); }
function missing(): never { throw new DomainError('RESOURCE_NOT_FOUND', 'The casting resource is not in the requested project scope.', 404); }
const version = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
const ordinal = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
function text(value: unknown, maximum = castingRequestMaximumBytes): value is string {
  if (typeof value !== 'string' || value.length > maximum) return false;
  for (const char of value) { const point = char.codePointAt(0)!; if (point >= 0xd800 && point <= 0xdfff || point < 32 && ![9, 10, 13].includes(point) || point === 127) return false; }
  return true;
}
const isId = (value: unknown): value is string => text(value, 200) && value.length > 0 && value.trim() === value;
function identifier(value: unknown): string { if (!isId(value)) invalid(); return value; }
function exact(value: unknown, fields: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || ![null, Object.prototype].includes(Object.getPrototypeOf(value))
    || Object.keys(value).length !== fields.length || fields.some(key => !Object.hasOwn(value, key))) failed();
  return value as Record<string, unknown>;
}
function checked<T>(parse: () => T): T { try { return parse(); } catch { return failed(); } }
/** c19 S8 (m84): list_assignments rows carry created_at (UTC, microseconds) for contract 2026-12-cycle19-s8; other reads do not. */
function assignmentDto(value: unknown): Assignment { return checkedAssignment(value, false); }
function listedAssignmentDto(value: unknown): Assignment { return checkedAssignment(value, true); }
function checkedAssignment(value: unknown, allowCreatedAt: boolean): Assignment {
  const hasCreated = allowCreatedAt && Boolean(value && typeof value === 'object' && Object.hasOwn(value, 'created_at'));
  const row = exact(value, ['id', 'workspace_id', 'slot_id', 'workspace_candidate_id', 'position', 'shortlist_included', 'final_included', 'presentation_notes', 'internal_notes', 'slide_wording', 'sort_order', 'row_version', 'archived', ...(hasCreated ? ['created_at'] : [])]);
  if (hasCreated && !(typeof row.created_at === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/u.test(row.created_at))) failed();
  if (![row.id, row.workspace_id, row.slot_id, row.workspace_candidate_id].every(isId) || !version(row.row_version) || !ordinal(row.sort_order)
    || row.position !== 'option' && row.position !== 'main' && row.position !== 'backup'
    || typeof row.shortlist_included !== 'boolean' || typeof row.final_included !== 'boolean' || row.final_included && !row.shortlist_included || typeof row.archived !== 'boolean'
    || !(row.presentation_notes === null || text(row.presentation_notes)) || !(row.internal_notes === null || text(row.internal_notes))) failed();
  const wording = checked(() => parseSlideWording(row.slide_wording));
  return structuredClone({ ...row, slide_wording: wording }) as unknown as Assignment;
}
function slotDto(value: unknown): Slot {
  const row = exact(value, ['id', 'role_id', 'label', 'sort_order', 'row_version', 'archived']);
  if (!isId(row.id) || !isId(row.role_id) || !text(row.label) || !ordinal(row.sort_order) || !version(row.row_version) || typeof row.archived !== 'boolean') failed();
  return structuredClone(row) as unknown as Slot;
}
interface CastingContext { workspace_id: string; slot_id: string; role_id: string; workspace_candidate_id: string | null }
function contextDto(value: unknown, kind: 'assignment' | 'slot', resourceId: string): CastingContext {
  const row = exact(value, ['workspace_id', 'slot_id', 'role_id', 'workspace_candidate_id']);
  if (!isId(row.workspace_id) || !isId(row.slot_id) || !isId(row.role_id)
    || (kind === 'assignment' ? !isId(row.workspace_candidate_id) : row.workspace_candidate_id !== null || row.slot_id !== resourceId)) failed();
  return structuredClone(row) as unknown as CastingContext;
}
function mainDto(value: unknown, parent: CastingContext): SetSlotMainResult {
  const row = exact(value, ['slot', 'affected_assignments', 'undo']); const slot = slotDto(row.slot);
  if (slot.id !== parent.slot_id || slot.role_id !== parent.role_id || slot.archived || !Array.isArray(row.affected_assignments) || row.affected_assignments.length > 500) failed();
  const affected = row.affected_assignments.map(assignmentDto);
  if (new Set(affected.map(item => item.id)).size !== affected.length || affected.some(item => item.workspace_id !== parent.workspace_id || item.slot_id !== parent.slot_id || item.archived)
    ) failed();
  const undo = row.undo === null ? null : checked(() => parseMainUndo(row.undo));
  if (undo && (undo.slot_id !== slot.id || undo.expected_slot_row_version !== slot.row_version || undo.restore_assignment_positions.length !== affected.length
    || undo.restore_assignment_positions.some(item => !affected.some(changed => changed.id === item.assignment_id)))) failed();
  return { slot, affected_assignments: affected, undo };
}
const businessErrors: Record<string, string> = {
  MAIN_OPERATION_REQUIRED: 'Use the slot Main operation to clear or replace its Main.',
  MAIN_UNDO_INVALID: 'This inverse does not match the recorded slot Main change.',
  MAIN_UNDO_ALREADY_USED: 'This slot Main change was already undone.',
  ASSIGNMENT_STATE_INVALID: 'Casting relationships changed unexpectedly. Reload the workspace.',
  ROLE_ORDER_INVALID: 'Use every eligible resource exactly once in its current ordering scope.',
};

// m66 bulk refusals carry a plain message naming the field or the people; it is passed on (never raw SQL details).
const bulkRefusals: Record<string, number> = { VALIDATION_FAILED: 400, RESOURCE_NOT_FOUND: 404, STALE_RESOURCE_VERSION: 409, ROLE_REQUIREMENTS_NOT_MET: 409,
  IDEMPOTENCY_KEY_REUSED: 409, MEMBERSHIP_REMOVED: 409, LIBRARY_UNAVAILABLE: 403 };
export function castingBulkError(error: unknown): DomainError | null {
  const value = error && typeof error === 'object' ? error as Record<string, unknown> : null;
  if (value?.code !== 'P0001' || typeof value.message !== 'string' || !Object.hasOwn(bulkRefusals, value.message)) return null;
  let detail: Record<string, unknown> = {};
  try { const parsed = typeof value.details === 'string' ? JSON.parse(value.details) : value.details; if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) detail = parsed as Record<string, unknown>; } catch { /* keep the default message */ }
  const code = value.message;
  const message = code === 'IDEMPOTENCY_KEY_REUSED' ? 'This idempotency key was already used for a different change. Send a new key for this one.'
    : typeof detail.message === 'string' && detail.message.length > 0 && detail.message.length <= 2000 ? detail.message : 'The casting change was refused.';
  const people = Array.isArray(detail.people) && detail.people.every(item => Number.isSafeInteger(item)) ? { people: detail.people as number[] } : {};
  const version = typeof detail.current_row_version === 'number' && Number.isSafeInteger(detail.current_row_version) ? { current_row_version: detail.current_row_version } : {};
  return new DomainError(code, message, bulkRefusals[code], { ...people, ...version });
}
function list(value: unknown, maximum: number): unknown[] { if (!Array.isArray(value) || value.length > maximum) failed(); return value as unknown[]; }
function castSlotDto(value: unknown, workspaceId: string): CastSlotBulkResult {
  const row = exact(value, ['slot', 'changed', 'people', 'removed_assignment_ids', 'demoted_assignment_ids', 'assignments']);
  const slot = slotDto(row.slot); const assignments = list(row.assignments, 10000).map(assignmentDto);
  if (typeof row.changed !== 'boolean' || assignments.some(item => item.workspace_id !== workspaceId || item.slot_id !== slot.id || item.archived)) failed();
  const people = list(row.people, 50).map(item => {
    const person = exact(item, ['index', 'candidate_id', 'workspace_candidate_id', 'assignment_id', 'outcome', 'added_to_presentation']);
    if (!ordinal(person.index) || ![person.candidate_id, person.workspace_candidate_id, person.assignment_id].every(isId) || !['created', 'updated', 'unchanged'].includes(person.outcome as string)
      || typeof person.added_to_presentation !== 'boolean') failed();
    return structuredClone(person) as unknown as CastSlotBulkResult['people'][number];
  });
  const ids = (key: string) => { const values = list(row[key], 10000); if (!values.every(isId)) failed(); return values as string[]; };
  return { slot, changed: row.changed as boolean, people, removed_assignment_ids: ids('removed_assignment_ids'), demoted_assignment_ids: ids('demoted_assignment_ids'), assignments };
}
function notesDto(value: unknown, workspaceId: string, expected: string[]): AssignmentNotesBulkResult {
  const row = exact(value, ['workspace_id', 'changed_count', 'assignments']); const assignments = list(row.assignments, 200).map(assignmentDto);
  if (row.workspace_id !== workspaceId || !ordinal(row.changed_count) || (row.changed_count as number) > expected.length
    || assignments.length !== expected.length || assignments.some((item, index) => item.id !== expected[index] || item.workspace_id !== workspaceId || item.archived)) failed();
  return { workspace_id: workspaceId, changed_count: row.changed_count as number, assignments };
}

/** Request-scoped verified-user RPC facade. No JWT export or service-role fallback.
 * Parent reads bind DTOs; locked SQL remains authoritative for permissions/replay. */
export async function createCentralCasting(client: SupabaseClient): Promise<CastingOperations> {
  const identity = await verifyCentralUser(client);
  function actorRequired(actor: Actor) {
    if (actor?.principal_id !== identity.principal_id) throw new DomainError('ACCESS_DENIED', 'The casting actor does not match the verified session.', 403);
  }
  function mutationContext(value: unknown): CastingMutationContext {
    if (!value || typeof value !== 'object' || typeof (value as Record<string, unknown>).idempotencyKey !== 'string'
      || !(value as { idempotencyKey: string }).idempotencyKey.trim()) throw new DomainError('IDEMPOTENCY_KEY_REQUIRED', 'A stable Idempotency-Key is required for this operation.', 400);
    const context = parseCastingMutationContext(value);
    if (context.requestId && !/^[A-Za-z0-9._:-]{1,128}$/u.test(context.requestId)) invalid(); return context;
  }
  async function rpc(actor: Actor, name: string, args: Record<string, unknown>, context?: CastingMutationContext): Promise<unknown> {
    actorRequired(actor);
    try {
      let request = client.rpc(name, args);
      if (context?.requestId) request = request.setHeader('X-EPS-Request-ID', context.requestId);
      if (context?.clientType) request = request.setHeader('X-EPS-Client-Type', context.clientType);
      const { data, error } = await request;
      if (error) {
        if (error.code === 'P0001' && typeof error.message === 'string' && Object.hasOwn(businessErrors, error.message)) throw new DomainError(error.message, businessErrors[error.message], 409);
        throw centralRpcError(error);
      }
      return data;
    } catch (error) { if (error instanceof DomainError) throw error; throw new DomainError('DEPENDENCY_UNAVAILABLE', 'Central casting is temporarily unavailable.', 503, {}, true); }
  }
  /** The m66 bulk functions: the same verified-user RPC, with their plain refusals passed on. */
  async function bulkRpc(actor: Actor, name: string, args: Record<string, unknown>, context: CastingMutationContext): Promise<unknown> {
    actorRequired(actor);
    try {
      let request = client.rpc(name, args);
      if (context.requestId) request = request.setHeader('X-EPS-Request-ID', context.requestId);
      if (context.clientType) request = request.setHeader('X-EPS-Client-Type', context.clientType);
      const { data, error } = await request;
      if (error) throw castingBulkError(error) ?? centralRpcError(error);
      return data;
    } catch (error) { if (error instanceof DomainError) throw error; throw new DomainError('DEPENDENCY_UNAVAILABLE', 'Central casting is temporarily unavailable.', 503, {}, true); }
  }
  async function parent(actor: Actor, kind: 'assignment' | 'slot', resourceId: string, context: CastingMutationContext) {
    return contextDto(await rpc(actor, 'eps_get_casting_context', { p_resource_type: kind, p_resource_id: resourceId }, context), kind, resourceId);
  }
  function boundAssignment(value: unknown, scope: CastingContext, assignmentId?: string) {
    const row = assignmentDto(value);
    if (row.workspace_id !== scope.workspace_id || row.slot_id !== scope.slot_id || row.archived
      || assignmentId !== undefined && row.id !== assignmentId || scope.workspace_candidate_id !== null && row.workspace_candidate_id !== scope.workspace_candidate_id) failed(); return row;
  }
  const api: CastingOperations = {
    async listAssignments(actor, workspaceId, options = {}) {
      actorRequired(actor); identifier(workspaceId); const input = parseAssignmentListOptions(options);
      const limit = input.limit ?? 25;
      const row = exact(await rpc(actor, 'eps_list_assignments', { p_workspace_id: workspaceId, p_output_type: input.output_type ?? null, p_cursor: input.cursor ?? null, p_limit: limit }), ['data', 'page']);
      const page = exact(row.page, ['next_cursor']);
      if (!Array.isArray(row.data) || row.data.length > limit || !(page.next_cursor === null || text(page.next_cursor, 4000) && page.next_cursor.length > 0)
        || page.next_cursor !== null && row.data.length !== limit) failed();
      const data = row.data.map(listedAssignmentDto);
      if (new Set(data.map(item => item.id)).size !== data.length || data.some(item => item.workspace_id !== workspaceId || item.archived || input.output_type !== undefined && !inCastingOutput(input.output_type, item))
        || new Set(data.map(item => JSON.stringify([item.slot_id, item.workspace_candidate_id]))).size !== data.length) failed();
      return { data, page: { next_cursor: page.next_cursor as string | null } };
    },
    async createAssignment(actor, workspaceId, supplied, metadata) {
      actorRequired(actor); identifier(workspaceId); const input = parseAssignmentCreate(supplied); const context = mutationContext(metadata);
      const scope = await parent(actor, 'slot', input.slot_id, context); if (scope.workspace_id !== workspaceId) missing();
      const row = boundAssignment(await rpc(actor, 'eps_create_assignment', { p_workspace_id: workspaceId, p_input: input, p_idempotency_key: context.idempotencyKey }, context), scope);
      if (row.workspace_candidate_id !== input.workspace_candidate_id) failed(); return row;
    },
    async updateAssignment(actor, assignmentId, supplied, metadata) {
      actorRequired(actor); identifier(assignmentId); const input = parseAssignmentPatch(supplied); const context = mutationContext(metadata); const scope = await parent(actor, 'assignment', assignmentId, context);
      const row = boundAssignment(await rpc(actor, 'eps_update_assignment', { p_assignment_id: assignmentId, p_input: input, p_idempotency_key: context.idempotencyKey }, context), scope, assignmentId);
      if (row.row_version < input.row_version || row.row_version > input.row_version + 1) failed(); return row;
    },
    async setSlotMain(actor, slotId, supplied, metadata) {
      actorRequired(actor); identifier(slotId); const input = parseSetSlotMain(supplied); const context = mutationContext(metadata); const scope = await parent(actor, 'slot', slotId, context);
      if (input.assignment_id !== null) { const target = await parent(actor, 'assignment', input.assignment_id, context); if (target.workspace_id !== scope.workspace_id || target.slot_id !== slotId || target.role_id !== scope.role_id) missing(); }
      const row = mainDto(await rpc(actor, 'eps_set_slot_main', { p_slot_id: slotId, p_input: input, p_idempotency_key: context.idempotencyKey }, context), scope);
      if (!row.affected_assignments.length) { if (row.undo !== null || row.slot.row_version !== input.expected_slot_row_version) failed(); }
      else if (!row.undo || row.slot.row_version !== input.expected_slot_row_version + 1
        // m69d: a cleared Main turns every Main into a Backup; a new Main changes only that person.
        || input.assignment_id === null && row.affected_assignments.some(item => item.position !== 'backup')
        || input.assignment_id !== null && (row.affected_assignments.length !== 1 || row.affected_assignments[0].id !== input.assignment_id || row.affected_assignments[0].position !== 'main')) failed();
      return row;
    },
    async undoSlotMain(actor, slotId, supplied, metadata) {
      actorRequired(actor); identifier(slotId); const input = parseMainUndo(supplied); const context = mutationContext(metadata); if (input.slot_id !== slotId) invalid();
      const scope = await parent(actor, 'slot', slotId, context);
      const row = mainDto(await rpc(actor, 'eps_undo_slot_main', { p_slot_id: slotId, p_input: input, p_idempotency_key: context.idempotencyKey }, context), scope);
      if (row.undo !== null || row.slot.row_version !== input.expected_slot_row_version + 1 || row.affected_assignments.length !== input.restore_assignment_positions.length
        || input.restore_assignment_positions.some(item => !row.affected_assignments.some(changed => changed.id === item.assignment_id && changed.position === item.position))) failed(); return row;
    },
    async removeAssignment(actor, assignmentId, supplied, metadata) {
      actorRequired(actor); identifier(assignmentId); const input = parseAssignmentRemove(supplied); const context = mutationContext(metadata); await parent(actor, 'assignment', assignmentId, context);
      const row = exact(await rpc(actor, 'eps_remove_assignment', { p_assignment_id: assignmentId, p_input: input, p_idempotency_key: context.idempotencyKey }, context), ['success', 'affected_ids']);
      if (row.success !== true || !Array.isArray(row.affected_ids) || row.affected_ids.length !== 1 || row.affected_ids[0] !== assignmentId) failed();
      return { success: true, affected_ids: [assignmentId] };
    },
    async castSlotBulk(actor, workspaceId, supplied, metadata) {
      actorRequired(actor); identifier(workspaceId); const input = parseCastSlotBulk(supplied); const context = mutationContext(metadata);
      return castSlotDto(await bulkRpc(actor, 'eps_cast_slot_bulk', { p_input: { workspace_id: workspaceId, ...input }, p_idempotency_key: context.idempotencyKey }, context), workspaceId);
    },
    async castSlotsBulk(actor, workspaceId, supplied, metadata) {
      actorRequired(actor); identifier(workspaceId); const input = parseCastSlotsBulk(supplied); const context = mutationContext(metadata);
      const args = { p_input: { workspace_id: workspaceId, stop_on_error: input.stop_on_error ?? true, groups: input.groups.map(group => ({ input: group.body, idempotency_key: group.idempotency_key })) } };
      let data: unknown;
      try {
        let request = client.rpc('eps_cast_slots_bulk', args);
        if (context.requestId) request = request.setHeader('X-EPS-Request-ID', context.requestId);
        if (context.clientType) request = request.setHeader('X-EPS-Client-Type', context.clientType);
        const answer = await request;
        // Before migration 20261212110000 the function does not exist: callers fall back to one slot per call.
        if (answer.error && (answer.error as { code?: string }).code === 'PGRST202') throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Casting many slots in one call is not available yet.', 503);
        if (answer.error) throw castingBulkError(answer.error) ?? centralRpcError(answer.error);
        data = answer.data;
      } catch (error) { if (error instanceof DomainError) throw error; throw new DomainError('DEPENDENCY_UNAVAILABLE', 'Central casting is temporarily unavailable.', 503, {}, true); }
      const row = exact(data, ['workspace_id', 'groups']);
      const groups = list(row.groups, 30);
      if (row.workspace_id !== workspaceId || groups.length !== input.groups.length) failed();
      return { workspace_id: workspaceId, groups: groups.map((value, index): CastSlotsBulkGroupResult => {
        const item = value && typeof value === 'object' ? value as Record<string, unknown> : failed();
        if (item.index !== index) failed();
        if (item.status === 'ok') return { index, status: 'ok', result: castSlotDto(exact(item, ['index', 'status', 'result']).result, workspaceId) };
        if (item.status === 'skipped') { exact(item, ['index', 'status']); return { index, status: 'skipped' }; }
        if (item.status !== 'error') failed();
        const raw = exact(item, ['index', 'status', 'error']).error as Record<string, unknown>;
        const mapped = castingBulkError(raw) ?? centralRpcError(raw);
        return { index, status: 'error', error: { code: mapped.code, message: mapped.message, status: mapped.status, details: mapped.details } };
      }) };
    },
    async setAssignmentNotesBulk(actor, workspaceId, supplied, metadata) {
      actorRequired(actor); identifier(workspaceId); const input = parseAssignmentNotesBulk(supplied); const context = mutationContext(metadata);
      return notesDto(await bulkRpc(actor, 'eps_set_notes_bulk', { p_input: { workspace_id: workspaceId, ...input }, p_idempotency_key: context.idempotencyKey }, context),
        workspaceId, input.notes.map(item => item.assignment_id));
    },
    async reorderWorkspace(actor, workspaceId, supplied, metadata) {
      actorRequired(actor); identifier(workspaceId); const input = parseCastingReorderWorkspace(supplied); const context = mutationContext(metadata);
      const response = await rpc(actor, 'eps_reorder_workspace', { p_workspace_id: workspaceId, p_input: input, p_idempotency_key: context.idempotencyKey }, context);
      const value = checked(() => workspaceDto(response));
      if (value.id !== workspaceId) failed(); return value;
    },
  };
  return api;
}
export type CentralCasting = Awaited<ReturnType<typeof createCentralCasting>>;
