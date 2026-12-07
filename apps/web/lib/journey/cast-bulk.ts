import { DomainError } from '@eps/domain';
import { invalid, laneCounts, laneLine, type JourneyContext, type LaneCounts, type NextAction } from './context';
import { object, requireKey, stepKey } from './writes-common';

/**
 * Bulk casting journeys (cycle 14, m66): a whole slot, or notes for many casting choices, in one database transaction
 * through the cast_slot_bulk / set_assignment_notes_bulk operations. Nothing is applied in part: a refusal leaves the
 * presentation exactly as it was, and repeating the call with the same idempotency_key returns the same result.
 */

export interface SlotPerson { index: number; candidate_id: string; workspace_candidate_id: string; assignment_id: string; outcome: 'created' | 'updated' | 'unchanged'; added_to_presentation: boolean }
interface BulkAssignment { id: string; slot_id: string; workspace_candidate_id: string; position: 'main' | 'backup' | 'option'; shortlist_included: boolean; final_included: boolean; presentation_notes: string | null; internal_notes: string | null; row_version: number }
export interface SlotResult { slot: { id: string; role_id: string; label: string; row_version: number }; changed: boolean; people: SlotPerson[]; removed_assignment_ids: string[]; demoted_assignment_ids: string[]; assignments: BulkAssignment[] }
interface Summary { assignment_count: LaneCounts }

/** The narrowest lane a casting choice is in, as Claude names it (m69d: pool = Selection ⊇ picked = Shortlist ⊇ final). */
export const laneOf = (row: { shortlist_included: boolean; final_included: boolean }) => row.final_included ? 'final' : row.shortlist_included ? 'picked' : 'pool';

/** One slot through the bulk operation; a requirements refusal comes back as the indexes of the people who do not fit. */
export async function castSlotOnce(ctx: JourneyContext, workspaceId: string, body: Record<string, unknown>, key: string):
  Promise<{ ok: true; result: SlotResult } | { ok: false; unfit: number[]; reason: string }> {
  try {
    return { ok: true, result: (await ctx.call<SlotResult>('cast_slot_bulk', { workspace_id: workspaceId, idempotency_key: key, body })).data };
  } catch (error) {
    if (!(error instanceof DomainError) || error.code !== 'ROLE_REQUIREMENTS_NOT_MET') throw error;
    const people = Array.isArray(error.details?.people) ? (error.details.people as unknown[]).filter((item): item is number => Number.isSafeInteger(item)) : [];
    return { ok: false, unfit: people, reason: error.message };
  }
}

const lanesLine = (summary: Summary) => laneLine(summary.assignment_count);

/** cast_slot: a whole slot (or the role's best slot) with up to 50 people, notes included, in one call. */
export async function castSlot(ctx: JourneyContext, workspaceId: string, body: Record<string, unknown>, idempotencyKey?: string) {
  const key = requireKey(idempotencyKey);
  if (typeof body.slot_id !== 'string' && typeof body.role_id !== 'string') invalid('Give slot_id (from project_status) or role_id.');
  const people = body.people === undefined ? [] : Array.isArray(body.people) ? body.people.map((person, index) => object(person, `people[${index}]`)) : invalid('people must be a list.');
  if (people.length > 50) invalid('Send at most 50 people per slot; split a bigger role over its slots.');
  await ctx.require?.(['cast_slot_bulk', 'get_workspace_summary']);
  const outcome = await castSlotOnce(ctx, workspaceId, body, stepKey(key, 'cast-slot'));
  if (!outcome.ok) {
    const flagged = people.map((person, index) => outcome.unfit.includes(index) ? { ...person, override_requirements: true } : person);
    return { summary: `Nothing was changed. ${outcome.reason}`, status: 'needs_confirmation', unfit_people: outcome.unfit, slot: null, people: [], lanes: null,
      next_actions: [{ tool: 'cast_slot', arguments: { workspace_id: workspaceId, body: { ...body, people: flagged } },
        why: 'Only if the person agrees to cast them anyway: the same slot with override_requirements on those people (use a new idempotency_key).' }] satisfies NextAction[] };
  }
  const result = outcome.result;
  const summary = (await ctx.call<Summary>('get_workspace_summary', { workspace_id: workspaceId })).data;
  const by = (kind: SlotPerson['outcome']) => result.people.filter(row => row.outcome === kind).length;
  const parts = [by('created') && `${by('created')} placed`, by('updated') && `${by('updated')} updated`, by('unchanged') && `${by('unchanged')} already as asked`,
    result.removed_assignment_ids.length && `${result.removed_assignment_ids.length} taken out`].filter(Boolean);
  const placed = result.people.map(row => { const a = result.assignments.find(item => item.id === row.assignment_id);
    // Main/Backup only mean something in Final (m69d); a person is on a slide once, so a listed person already there is updated.
    return { ...row, already_on_slide: row.outcome !== 'created', position: a?.final_included ? a.position : null, lane: a ? laneOf(a) : null }; });
  return { summary: `${result.slot.label}: ${parts.length ? parts.join(', ') : 'nothing to change'}. ${lanesLine(summary)}`, status: 'applied',
    slot: { id: result.slot.id, role_id: result.slot.role_id, label: result.slot.label }, people: placed, removed_assignment_ids: result.removed_assignment_ids,
    lanes: laneCounts(summary.assignment_count),
    next_actions: [{ tool: 'contact_sheet', arguments: { workspace_id: workspaceId, role_id: result.slot.role_id }, why: 'See this role now.' }] satisfies NextAction[] };
}

/** set_notes: presentation and internal notes for up to 200 casting choices, in one call. */
export async function setNotes(ctx: JourneyContext, workspaceId: string, body: Record<string, unknown>, idempotencyKey?: string) {
  const key = requireKey(idempotencyKey);
  const notes = Array.isArray(body.notes) ? body.notes.map((note, index) => object(note, `notes[${index}]`)) : invalid('notes must be a list of { assignment_id, presentation_notes?, internal_notes? }.');
  if (!notes.length || notes.length > 200) invalid('Send 1 to 200 notes.');
  await ctx.require?.(['set_assignment_notes_bulk']);
  const result = (await ctx.call<{ changed_count: number; assignments: BulkAssignment[] }>('set_assignment_notes_bulk', { workspace_id: workspaceId, idempotency_key: stepKey(key, 'notes'), body: { notes } })).data;
  return { summary: `Notes saved: ${result.changed_count} of ${notes.length} casting choice${notes.length === 1 ? '' : 's'} changed${result.changed_count < notes.length ? ' (the rest already had those notes)' : ''}.`,
    status: 'applied', changed_count: result.changed_count,
    assignments: result.assignments.map(row => ({ assignment_id: row.id, slot_id: row.slot_id, presentation_notes: row.presentation_notes, internal_notes: row.internal_notes, row_version: row.row_version })),
    next_actions: [] as NextAction[] };
}
