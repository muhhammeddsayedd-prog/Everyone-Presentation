import type { Actor, MutationContext, Page, Workspace } from './types.ts';
import type { Role, Slot, WorkingSlot } from './specs-types.ts';
import type { ReorderWorkspace } from './role-order.ts';
import type { AssignmentNotesBulk, AssignmentNotesBulkResult, CastSlotBulk, CastSlotBulkResult, CastSlotsBulk, CastSlotsBulkResult } from './casting-bulk.ts';

export type AssignmentPosition = 'option' | 'main' | 'backup';
/**
 * Stored lane (series output) ids. They are storage keys only and never shown: since m69d (owner decision 2026-12-07)
 * the lanes read Selection → Shortlist → Final, so the stored id 'shortlist' is the Selection lane (everyone cast) and
 * 'selection' is the Shortlist lane (the picked people). The ids are not swapped, so saved series, guest links and
 * old scripts keep pointing at the same people. Talk to people and Claude with the neutral ids below.
 */
export type CastingOutput = 'selection' | 'shortlist' | 'final';
/** Lanes, widest first: everyone cast (stored 'shortlist'), the picked (stored 'selection'), Final. */
export const CASTING_OUTPUTS = ['shortlist', 'selection', 'final'] as const satisfies readonly CastingOutput[];
export function isCastingOutput(value: unknown): value is CastingOutput { return value === 'shortlist' || value === 'selection' || value === 'final'; }
/** Neutral lane ids for the connector, URLs and prompts: pool = everyone (Selection), picked = Shortlist, final = Final. */
export type NeutralLane = 'pool' | 'picked' | 'final';
export const NEUTRAL_LANES = ['pool', 'picked', 'final'] as const satisfies readonly NeutralLane[];
export const LANE_TO_OUTPUT: Record<NeutralLane, CastingOutput> = { pool: 'shortlist', picked: 'selection', final: 'final' };
export const OUTPUT_TO_LANE: Record<CastingOutput, NeutralLane> = { shortlist: 'pool', selection: 'picked', final: 'final' };
/** A lane from a request: the neutral ids, or the stored ids with their old meaning (shortlist = everyone, selection = picked). */
export function laneOutput(value: unknown): CastingOutput | null {
  if (value === 'pool' || value === 'picked') return LANE_TO_OUTPUT[value];
  return isCastingOutput(value) ? value : null;
}
/**
 * Lane membership. `shortlist_included` means picked (m39); `final_included` (m69d) means in Final and implies picked.
 * Main/Backup only count in Final; a slot may have any number of Mains.
 */
export function inCastingOutput(output: CastingOutput, row: { shortlist_included: boolean; final_included: boolean }): boolean {
  if (output === 'shortlist') return true;
  if (output === 'selection') return row.shortlist_included;
  return row.final_included;
}
/** The narrowest lane a casting choice is in. */
export function outputOf(row: { shortlist_included: boolean; final_included: boolean }): CastingOutput {
  return row.final_included ? 'final' : row.shortlist_included ? 'selection' : 'shortlist';
}
/** Serialized UTF-8 mutation budget; not a headcount or stored-field maximum. */
export const castingRequestMaximumBytes = 65536;
export const slideWordingFields = ['name_or_id', 'age_or_range', 'height_measurements', 'languages_accents',
  'skills_experience', 'city', 'previous_projects_roles', 'classification', 'availability', 'presentation_notes'] as const;
export type SlideWordingField = typeof slideWordingFields[number];
/** Null is a patch instruction to inherit the source again, never a stored fact. */
export type SlideWording = Partial<Record<SlideWordingField, string | null>>;

export interface Assignment {
  id: string; workspace_id: string; slot_id: string; workspace_candidate_id: string;
  position: AssignmentPosition; shortlist_included: boolean; final_included: boolean; presentation_notes: string | null;
  internal_notes: string | null; slide_wording: SlideWording; sort_order: number; row_version: number; archived: boolean;
  /** c19 S8: on list_assignments rows only (UTC ISO time the person was placed on the slide). */
  created_at?: string;
}
export interface AssignmentCreate {
  slot_id: string; workspace_candidate_id: string; expected_slot_row_version: number;
  shortlist_included?: boolean; presentation_notes?: string | null;
  /** m38: place the person even though they do not fit the slot's role (the producer confirmed). */
  override_requirements?: boolean;
}
export interface AssignmentPatch {
  row_version: number; position?: AssignmentPosition; shortlist_included?: boolean;
  /** m69d: in Final (implies shortlist_included). Entering Final keeps a remembered Main/Backup, else Main when the slot has none. */
  final_included?: boolean;
  presentation_notes?: string | null; internal_notes?: string | null; slide_wording?: SlideWording;
  /** All three bind an explicit AI apply inside the canonical assignment transaction. */
  ai_suggestion_id?: string; expected_series_id?: string; expected_input_fingerprint?: string;
}
/** m69d: makes a person in Final a Main; other Mains stay (any number per slot). Null makes every Main a Backup.
 * `move_previous_to_backup` is the historical name and no longer moves anyone. */
export interface SetSlotMain {
  assignment_id: string | null; expected_slot_row_version: number; replacement_behavior: 'move_previous_to_backup' | 'keep_other_mains';
}
export interface MainUndo {
  undo_event_id: string; slot_id: string; expected_slot_row_version: number;
  restore_assignment_positions: { assignment_id: string; position: AssignmentPosition }[];
}
export interface SetSlotMainResult { slot: Slot; affected_assignments: Assignment[]; undo: MainUndo | null }
export interface AssignmentRemove { row_version: number; reason?: string | null }
export interface AssignmentRemovalResult { success: true; affected_ids: string[] }
export interface AssignmentListOptions { output_type?: CastingOutput; cursor?: string; limit?: number }
export interface CastingMutationContext extends MutationContext { idempotencyKey: string }

/** Public service seam; HTTP/MCP call the same authenticated central adapter.
 * Implementations must enforce idempotency and locked optimistic checks in SQL. */
export interface CastingAssignmentOperations {
  listAssignments(actor: Actor, workspaceId: string, options?: AssignmentListOptions): Promise<{ data: Assignment[]; page: Page }>;
  createAssignment(actor: Actor, workspaceId: string, input: AssignmentCreate, context: CastingMutationContext): Promise<Assignment>;
  updateAssignment(actor: Actor, assignmentId: string, input: AssignmentPatch, context: CastingMutationContext): Promise<Assignment>;
  setSlotMain(actor: Actor, slotId: string, input: SetSlotMain, context: CastingMutationContext): Promise<SetSlotMainResult>;
  undoSlotMain(actor: Actor, slotId: string, input: MainUndo, context: CastingMutationContext): Promise<SetSlotMainResult>;
  removeAssignment(actor: Actor, assignmentId: string, input: AssignmentRemove, context: CastingMutationContext): Promise<AssignmentRemovalResult>;
  /** m66: a whole slot (up to 50 people) in one transaction; optional so older compositions still type-check. */
  castSlotBulk?(actor: Actor, workspaceId: string, input: CastSlotBulk, context: CastingMutationContext): Promise<CastSlotBulkResult>;
  /** Cycle 15: up to 30 slots in one call; each group is one castSlotBulk in its own subtransaction. */
  castSlotsBulk?(actor: Actor, workspaceId: string, input: CastSlotsBulk, context: CastingMutationContext): Promise<CastSlotsBulkResult>;
  /** m66: presentation and internal notes for up to 200 casting choices in one transaction. */
  setAssignmentNotesBulk?(actor: Actor, workspaceId: string, input: AssignmentNotesBulk, context: CastingMutationContext): Promise<AssignmentNotesBulkResult>;
}
export interface CastingOperations extends CastingAssignmentOperations {
  reorderWorkspace(actor: Actor, workspaceId: string, input: ReorderWorkspace, context: CastingMutationContext): Promise<Workspace>;
}

/** Internal server-loaded scope. Never accept this object from a request body. */
export interface CastingAuthority {
  principal_id: string; project_id: string; capabilities: readonly string[]; can_read: boolean; can_write: boolean;
}
export interface CastingPoolEntry { id: string; workspace_id: string; candidate_id: string; archived: boolean }
export interface CastingDraft {
  workspace: Pick<Workspace, 'id' | 'project_id' | 'row_version' | 'draft_revision'>;
  roles: Role[]; slots: WorkingSlot[]; workspace_candidates: CastingPoolEntry[]; assignments: Assignment[];
}
/** Private append-only event payload, loaded by event ID under current scope.
 * Resulting revisions fence even note-only edits that did not change the slot. */
export interface MainUndoRecord {
  event_id: string; workspace_id: string; slot_id: string; resulting_slot_row_version: number; consumed: boolean;
  changes: { assignment_id: string; previous_position: AssignmentPosition; resulting_position: AssignmentPosition; resulting_row_version: number }[];
}
/** A deterministic transaction plan, NOT a committed HTTP response or lock.
 * The adapter must apply atomically after locking/rechecking the same revisions. */
export interface CastingTransition<Result> {
  draft: CastingDraft; result: Result; changed: boolean;
  expected_versions: { workspace: number; slots: { id: string; row_version: number }[]; assignments: { id: string; row_version: number }[] };
  undo_record: MainUndoRecord | null; consume_undo_event_id: string | null;
}
