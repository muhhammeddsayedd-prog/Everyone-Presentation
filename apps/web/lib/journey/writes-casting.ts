import { createHash } from 'node:crypto';
import { DomainError } from '@eps/domain';
import type { Role as RoleRow, Slot as SlotRow } from '../../../../packages/domain/src/specs-types';
import { planSlideDeletion } from '../../components/slide-editor/slide-plans';
import { invalid, laneCounts, laneLine, listAll, mapLimit, parseLane, type JourneyContext, type Lane, type LaneCounts, type NextAction } from './context';
import { object, requireKey, stepKey } from './writes-common';
import { castSlotOnce, laneOf } from './cast-bulk';
import { duplicateSlide } from './slide-duplicate';

interface PoolRow { id: string; candidate_id: string; row_version: number }
interface Slot { id: string; role_id: string; label: string; row_version: number; archived: boolean }
interface Assignment { id: string; slot_id: string; workspace_candidate_id: string; position: 'main' | 'backup' | 'option'; shortlist_included: boolean; final_included: boolean; row_version: number }
interface Summary { assignment_count: LaneCounts }
type SlotResult = Extract<Awaited<ReturnType<typeof castSlotOnce>>, { ok: true }>['result'];
interface SlotsResult { groups: { index: number; status: 'ok' | 'error' | 'skipped'; result?: SlotResult; error?: { code: string; message: string; status: number; details: Record<string, unknown> } }[] }
type Position = Assignment['position'];
interface Placement { index: number; candidate_id?: string; workspace_candidate_id?: string; slot_id?: string; role_id?: string; lane?: Lane; position?: Position; override?: boolean }
interface SlotGroup { slot_id: string; role_id?: string; people: { key: string; entry: Record<string, unknown>; moves: number[] }[]; removes: { assignment_id: string; move: number }[] }

/**
 * Casting moves, the server-side form of the slide editor's place/move/bring-into-lane steps:
 * put a person in a role or slot, in a lane (pool = Selection ⊇ picked = Shortlist ⊇ final), as Main or Backup (only in Final), or take them out.
 * A slot may have any number of Mains (m69d); nobody is moved to Backup.
 * Since cycle 14 the batch reads the presentation once, groups the moves by slot and writes each slot with one
 * cast_slot_bulk call (one transaction per slot) instead of 6-12 single operations per move.
 */
export async function castPeople(ctx: JourneyContext, workspaceId: string, body: Record<string, unknown>, idempotencyKey?: string) {
  const key = requireKey(idempotencyKey);
  const moves = Array.isArray(body.moves) ? body.moves.map((move, index) => object(move, `moves[${index}]`)) : invalid('moves must be a list.');
  if (!moves.length || moves.length > 30) invalid('Send 1 to 30 moves.');
  // Package I (Add to role): add_only places people only where they are not yet. Someone already on the target slide is
  // reported as already_on_slide and left exactly as they are (m69d: a person is on a slide once), and a slot that
  // cannot be written is reported on its own moves (status failed) while the other slots are still written.
  if (body.add_only !== undefined && typeof body.add_only !== 'boolean') invalid('add_only must be true or false.');
  const addOnly = body.add_only === true;
  // Every move is checked before anything is read or written.
  const plans = moves.map((move, index): Placement | { index: number; remove: string } => {
    if (move.remove === true && addOnly) invalid(`moves[${index}]: add_only places people; send removals in a separate call.`);
    if (move.remove === true) return { index, remove: typeof move.assignment_id === 'string' ? move.assignment_id : invalid(`moves[${index}]: remove needs assignment_id.`) };
    const lane: Lane | undefined = move.lane === undefined ? undefined : parseLane(move.lane, `moves[${index}].lane`);
    const position = move.position === undefined ? undefined : ['main', 'backup', 'option'].includes(move.position as string) ? move.position as Position : invalid(`moves[${index}].position is main, backup or option.`);
    // Final holds only Main and Backup; Main and Backup exist only in Final (m69d).
    if (lane === 'final' && position === 'option') invalid(`moves[${index}]: Final holds only Main and Backup. Use lane picked to keep them on the Shortlist, or position main or backup.`);
    if (lane === 'shortlist' && (position === 'main' || position === 'backup')) invalid(`moves[${index}]: Main and Backup are only in Final. Use lane final.`);
    if (typeof move.workspace_candidate_id !== 'string' && typeof move.candidate_id !== 'string') invalid(`moves[${index}] needs candidate_id or workspace_candidate_id.`);
    if (typeof move.slot_id !== 'string' && typeof move.role_id !== 'string') invalid(`moves[${index}] needs role_id or slot_id.`);
    return { index, lane, position, override: move.override_requirements === true,
      ...(typeof move.workspace_candidate_id === 'string' ? { workspace_candidate_id: move.workspace_candidate_id } : { candidate_id: move.candidate_id as string }),
      // Both given: the role travels with the slot, and the bulk call refuses a slot of another role.
      ...(typeof move.slot_id === 'string' ? { slot_id: move.slot_id } : {}), ...(typeof move.role_id === 'string' ? { role_id: move.role_id } : {}) };
  });
  const roleIds = [...new Set(plans.flatMap(plan => 'role_id' in plan && plan.role_id && !plan.slot_id ? [plan.role_id] : []))];
  await ctx.require?.(['list_assignments', 'list_workspace_candidates', ...(roleIds.length ? ['list_slots'] : []), 'cast_slot_bulk', 'get_workspace_summary']);
  // One read of the presentation, then the slots are chosen on that picture (as the editor would, move by move).
  const [assignments, pool, roleSlots] = await Promise.all([
    listAll<Assignment>(ctx.call, 'list_assignments', { workspace_id: workspaceId, output_type: 'shortlist' }, 2000),
    listAll<PoolRow>(ctx.call, 'list_workspace_candidates', { workspace_id: workspaceId }, 2000),
    Promise.all(roleIds.map(async roleId => [roleId, (await listAll<Slot>(ctx.call, 'list_slots', { role_id: roleId })).filter(row => !row.archived)] as const))]);
  const slotsOf = new Map(roleSlots);
  const poolOf = new Map(pool.map(row => [row.candidate_id, row.id]));
  // Only Mains in Final count (m69d: a kept Main outside Final is hidden).
  const placed = assignments.map(row => ({ slot_id: row.slot_id, person: row.workspace_candidate_id, position: row.final_included ? row.position : 'option' }));
  const groups = new Map<string, SlotGroup>();
  const group = (slotId: string) => { let found = groups.get(slotId); if (!found) groups.set(slotId, found = { slot_id: slotId, people: [], removes: [] }); return found; };
  const results: Record<string, unknown>[] = [];
  for (const plan of plans) {
    if ('remove' in plan) {
      const row = assignments.find(item => item.id === plan.remove) ?? invalid(`moves[${plan.index}]: assignment ${plan.remove} is not active.`);
      group(row.slot_id).removes.push({ assignment_id: row.id, move: plan.index }); continue;
    }
    const person = plan.workspace_candidate_id ?? poolOf.get(plan.candidate_id!) ?? `candidate:${plan.candidate_id}`;
    // The slot: given, or chosen in the role: this person's existing place first, then a slot without a Main when Main is
    // asked, then an empty slot, then a slot without a Main, and only then the first slot.
    let slotId = plan.slot_id;
    if (!slotId) {
      const slots = slotsOf.get(plan.role_id!) ?? [];
      // add_only with only a role (cycle 15, A9): someone already on any slide of that role is already in it. Choosing
      // another slide here made a retry of the same request (after a committed slot) land on a second slide under a new
      // step key; a second slide of the same role is asked for with its slot_id.
      const inRole = addOnly ? slots.find(row => placed.some(item => item.person === person && item.slot_id === row.id)) : undefined;
      if (inRole) { results.push({ move: plan.index, status: 'already_on_slide', slot_id: inRole.id, slot: inRole.label, reason: 'Already on a slide of this role. Send slot_id to add them to another slide of it.' }); continue; }
      const withoutMain = (row: Slot) => !placed.some(item => item.slot_id === row.id && item.position === 'main');
      const empty = (row: Slot) => !placed.some(item => item.slot_id === row.id);
      const chosen = slots.find(row => placed.some(item => item.person === person && item.slot_id === row.id))
        ?? (plan.position === 'main' ? slots.find(withoutMain) : slots.find(empty) ?? slots.find(withoutMain)) ?? slots[0];
      slotId = chosen?.id ?? invalid(`moves[${plan.index}]: no active slot found; raise the role's headcount with adjust_roles first.`);
    }
    // Keep the local picture current, so later moves choose as if the earlier ones were already applied (several Mains may share a slot).
    const here = placed.find(item => item.slot_id === slotId && item.person === person);
    if (addOnly && (here || groups.get(slotId)?.people.some(item => item.key === person))) {
      // Already on this slide (or listed twice for it in this batch): reported, never changed.
      results.push({ move: plan.index, status: 'already_on_slide', slot_id: slotId, reason: 'Already on this slide.' }); continue;
    }
    if (here) here.position = plan.position ?? here.position; else placed.push({ slot_id: slotId, person, position: plan.position ?? (plan.lane === 'final' ? 'backup' : 'option') });
    // One entry per person per slot: later moves for the same person add to (and override) the earlier ones.
    const target = group(slotId);
    if (plan.slot_id && plan.role_id) {
      if (target.role_id && target.role_id !== plan.role_id) invalid(`moves[${plan.index}]: slot ${plan.slot_id} was given with two different role_id values in this batch. Send the slot's own role, or leave role_id out.`);
      target.role_id = plan.role_id;
    }
    let entry = target.people.find(item => item.key === person);
    if (!entry) target.people.push(entry = { key: person, entry: plan.workspace_candidate_id ? { workspace_candidate_id: plan.workspace_candidate_id } : { candidate_id: plan.candidate_id }, moves: [] });
    if (plan.lane) entry.entry.lane = plan.lane;
    if (plan.position) entry.entry.position = plan.position;
    if (plan.override) entry.entry.override_requirements = true;
    entry.moves.push(plan.index);
  }
  const confirm = (moveIndexes: number[], reason: string) => { for (const move of moveIndexes) results.push({ move, status: 'needs_confirmation', reason }); };
  // Cycle 15: every slot of a round goes in ONE call (cast_slots_bulk: each slot still its own transaction and step key,
  // so a retry replays slot by slot exactly as before). Round 1 sends every slot; round 2 sends again, without the
  // people who do not fit, the slots that came back with a requirements refusal. Before the database has
  // cast_slots_bulk (FEATURE_NOT_IMPLEMENTED) the slots go one call each, as in cycle 14.
  type Send = { target: SlotGroup; people: SlotGroup['people']; step: (string | number)[] };
  type Outcome = Awaited<ReturnType<typeof castSlotOnce>> | { skipped: true } | { error: unknown };
  const bodyOf = (send: Send) => ({ slot_id: send.target.slot_id, ...(send.target.role_id ? { role_id: send.target.role_id } : {}), people: send.people.map(item => item.entry),
    ...(send.target.removes.length ? { remove_assignment_ids: send.target.removes.map(item => item.assignment_id) } : {}) });
  const slotKey = (send: Send) => stepKey(key, 'slot', send.target.slot_id, ...send.step);
  let together = true; let rounds = 0;
  const round = async (sends: Send[]): Promise<Outcome[]> => {
    if (!sends.length) return [];
    rounds++;
    if (together) {
      try {
        const answer = (await ctx.call<SlotsResult>('cast_slots_bulk', { workspace_id: workspaceId, idempotency_key: stepKey(key, 'slots', rounds),
          body: { stop_on_error: !addOnly, groups: sends.map(send => ({ body: bodyOf(send), idempotency_key: slotKey(send) })) } })).data;
        return answer.groups.map((group): Outcome => {
          if (group.status === 'ok' && group.result) return { ok: true, result: group.result };
          if (group.status === 'skipped' || !group.error) return { skipped: true };
          if (group.error.code === 'ROLE_REQUIREMENTS_NOT_MET') {
            const people = Array.isArray(group.error.details?.people) ? (group.error.details.people as unknown[]).filter((item): item is number => Number.isSafeInteger(item)) : [];
            return { ok: false, unfit: people, reason: group.error.message };
          }
          return { error: new DomainError(group.error.code, group.error.message, group.error.status, group.error.details) };
        });
      } catch (error) {
        if (!(error instanceof DomainError && error.code === 'FEATURE_NOT_IMPLEMENTED')) throw error;
        together = false;
      }
    }
    const outcomes: Outcome[] = [];
    for (const send of sends) {
      try { outcomes.push(await castSlotOnce(ctx, workspaceId, bodyOf(send), slotKey(send))); }
      catch (error) { if (!addOnly) throw error; outcomes.push({ error }); }
    }
    return outcomes;
  };
  const failSlot = (people: SlotGroup['people'], slotId: string, error: unknown) => {
    // add_only: this slot's people are reported as failed (nothing of this slot was written: one transaction per
    // slot) and the other slots go ahead. Without add_only the error ends the call as before.
    const code = error instanceof DomainError ? error.code : 'DEPENDENCY_UNAVAILABLE';
    const reason = error instanceof DomainError ? error.message : 'This slide could not be saved. Try again.';
    for (const move of people.flatMap(item => item.moves)) results.push({ move, status: 'failed', slot_id: slotId, code, reason });
  };
  const record = (people: SlotGroup['people'], target: SlotGroup, result: SlotResult) => {
    for (const [index, item] of people.entries()) {
      const row = result.people.find(entry => entry.index === index);
      const assignment = result.assignments.find(entry => entry.id === row?.assignment_id);
      // add_only: someone who reached this slide between the read and the write is reported as already on it, not as placed.
      const already = row ? row.outcome !== 'created' : null;
      for (const move of item.moves) results.push(addOnly && already
        ? { move, status: 'already_on_slide', slot_id: result.slot.id, slot: result.slot.label, assignment_id: row?.assignment_id ?? null, reason: 'Already on this slide.' }
        : { move, status: 'placed', assignment_id: row?.assignment_id ?? null, slot_id: result.slot.id, slot: result.slot.label,
          already_on_slide: already, lane: assignment ? laneOf(assignment) : null, position: assignment?.final_included ? assignment.position : null });
    }
    for (const removal of target.removes) results.push({ move: removal.move, status: 'removed', assignment_id: removal.assignment_id });
  };
  const first: Send[] = [...groups.values()].filter(target => target.people.length || target.removes.length).map(target => ({ target, people: target.people, step: [] }));
  const again: Send[] = []; let stopped: unknown;
  for (const [index, outcome] of (await round(first)).entries()) {
    const send = first[index];
    if ('skipped' in outcome) continue;
    if ('error' in outcome) { if (!addOnly) { stopped ??= outcome.error; continue; } failSlot(send.people, send.target.slot_id, outcome.error); continue; }
    if (outcome.ok) { record(send.people, send.target, outcome.result); continue; }
    // The people who do not fit wait for a confirmation; the rest of the slot is still applied.
    const reason = `${outcome.reason} Send override_requirements: true on this move to cast them anyway.`;
    const unfit = new Set(outcome.unfit.length ? outcome.unfit : send.people.map((_, at) => at));
    confirm(send.people.filter((_, at) => unfit.has(at)).flatMap(item => item.moves), reason);
    const rest = send.people.filter((_, at) => !unfit.has(at));
    if (rest.length || send.target.removes.length) again.push({ target: send.target, people: rest, step: ['without', ...[...unfit].sort((a, b) => a - b)] });
  }
  for (const [index, outcome] of (await round(again)).entries()) {
    const send = again[index];
    if ('skipped' in outcome) continue;
    if ('error' in outcome) { if (!addOnly) { stopped ??= outcome.error; continue; } failSlot(send.people, send.target.slot_id, outcome.error); continue; }
    if (outcome.ok) record(send.people, send.target, outcome.result);
    else confirm(send.people.flatMap(item => item.moves), `${outcome.reason} Send override_requirements: true on this move to cast them anyway.`);
  }
  if (stopped !== undefined) throw stopped;
  results.sort((a, b) => (a.move as number) - (b.move as number));
  const summary = (await ctx.call<Summary>('get_workspace_summary', { workspace_id: workspaceId })).data;
  const done = results.filter(row => row.status === 'placed' || row.status === 'removed').length;
  const count = (status: string) => results.filter(row => row.status === status).length;
  const written = new Set(results.filter(row => row.status === 'placed' || row.status === 'removed').map(row => row.slot_id ?? row.assignment_id)).size;
  const extra = [count('already_on_slide') && `${count('already_on_slide')} already on that slide`, count('failed') && `${count('failed')} failed (retry them)`].filter(Boolean);
  const next_actions: NextAction[] = [{ tool: 'contact_sheet', arguments: { workspace_id: workspaceId, lane: 'picked' }, why: 'See the Shortlist now.' }];
  return { summary: `${done} of ${moves.length} move${moves.length === 1 ? '' : 's'} applied in ${addOnly ? written : groups.size} slot${(addOnly ? written : groups.size) === 1 ? '' : 's'}${extra.length ? ` (${extra.join(', ')})` : ''}. ${laneLine(summary.assignment_count)}`,
    results, lanes: laneCounts(summary.assignment_count), next_actions };
}

// set_picture lives in ./picture (cycle 14: crop presets and zoom); re-exported so existing imports keep working.
export { setPicture } from './picture';

/** Hide or show slides, reorder the roles, delete slides (with a preview to confirm) and undo a deletion: the slide
 * editor's slide actions. Deleting uses the editor's own plan (slide-plans.ts planSlideDeletion): one saved removal per
 * role, which the server records so `restore_role_ids` can put it back. People stay in the project and the library. */
export async function organiseSlides(ctx: JourneyContext, workspaceId: string, body: Record<string, unknown>, idempotencyKey?: string) {
  const key = requireKey(idempotencyKey);
  // Package M: a new slide above or below one, optionally carrying some of its cast over (its own step list).
  if (body.duplicate_slot_id !== undefined || body.duplicate_position !== undefined || body.carry_assignment_ids !== undefined) return duplicateSlide(ctx, workspaceId, body, key);
  const ids = (field: string) => body[field] === undefined ? [] : Array.isArray(body[field]) && (body[field] as unknown[]).every(item => typeof item === 'string') ? body[field] as string[] : invalid(`${field} must be a list of ids.`);
  const hide = ids('hide_slot_ids'); const show = ids('show_slot_ids'); const order = ids('role_order'); const remove = ids('delete_slot_ids'); const restore = ids('restore_role_ids');
  if (!hide.length && !show.length && !order.length && !remove.length && !restore.length) invalid('Give hide_slot_ids, show_slot_ids, role_order, delete_slot_ids or restore_role_ids.');
  if (body.delete_empty_roles !== undefined && typeof body.delete_empty_roles !== 'boolean') invalid('delete_empty_roles must be true or false.');
  const done: string[] = []; const deletedRoles: string[] = [];
  if (remove.length) {
    const roles = (await listAll<RoleRow>(ctx.call, 'list_roles', { workspace_id: workspaceId })).filter(role => !role.archived);
    const slots = (await mapLimit(roles, 2, role => listAll<SlotRow>(ctx.call, 'list_slots', { role_id: role.id }))).flat();
    const assignments = (await listAll<Assignment & { archived?: boolean }>(ctx.call, 'list_assignments', { workspace_id: workspaceId, output_type: 'shortlist' }, 2000)).map(row => ({ ...row, archived: row.archived ?? false }));
    const removeEmpty = body.delete_empty_roles as boolean | undefined;
    const plan = planSlideDeletion(roles, slots, assignments, remove, removeEmpty ?? true);
    if ('kind' in plan) invalid(plan.reason);
    const unknown = remove.filter(id => !slots.some(slot => slot.id === id && !slot.archived));
    if (unknown.length) invalid(`These slot ids are not active slides of this workspace: ${unknown.join(', ')}.`);
    const affected = assignments.filter(row => !row.archived && plan.steps.some(step => step.retire.includes(row.slot_id))).map(row => row.id).sort();
    const expected = 'confirm-' + createHash('sha256').update(JSON.stringify([workspaceId, [...remove].sort(), removeEmpty ?? null, plan.steps.map(step => [step.kind, step.role.id, step.role.row_version, step.retire]), affected])).digest('hex').slice(0, 32);
    const askRoles = plan.emptied.length > 0 && removeEmpty === undefined;
    if (askRoles || body.confirm_token !== expected) {
      const emptied = plan.emptied.map(role => role.name || 'Unnamed role');
      return { summary: `Deleting ${plan.slides} slide${plan.slides === 1 ? '' : 's'} removes ${plan.choices} casting choice${plan.choices === 1 ? '' : 's'} from ${plan.slides === 1 ? 'it' : 'them'}. People stay in the cast library.`
        + (askRoles ? ` ${emptied.join(', ')} would lose ${plan.emptied.length === 1 ? 'its' : 'their'} last slide: ask whether to delete ${plan.emptied.length === 1 ? 'that role' : 'those roles'} too (delete_empty_roles: true) or keep ${plan.emptied.length === 1 ? 'it' : 'each'} with ${plan.emptied.length === 1 ? 'its' : 'their'} first slide (false).` : ' Confirm to apply.'),
        status: 'needs_confirmation', applied: [] as string[],
        preview: { slides: plan.slides, casting_choices: plan.choices, people: plan.people, roles_left_without_slides: emptied, roles_kept_with_first_slide: removeEmpty === false ? plan.kept : 0 },
        confirm_token: askRoles ? null : expected,
        next_actions: askRoles ? [] : [{ tool: 'organise_slides', arguments: { workspace_id: workspaceId, body: { ...body, confirm_token: expected } }, why: 'Only after the person agrees: send the same body with this confirm_token and the same idempotency_key.' }] satisfies NextAction[] };
    }
    for (const [n, step] of plan.steps.entries()) {
      const k = stepKey(key, 'delete', n);
      if (step.kind === 'role') await ctx.call('archive_role', { role_id: step.role.id, idempotency_key: k, body: { row_version: step.role.row_version, reason: null } });
      else await ctx.call('resize_role_slots', { role_id: step.role.id, idempotency_key: k, body: { row_version: step.role.row_version, desired_count: step.remaining, retire_slot_ids: step.retire } });
      deletedRoles.push(step.role.id);
    }
    done.push(`deleted ${plan.slides} slide${plan.slides === 1 ? '' : 's'}${removeEmpty && plan.emptied.length ? ` and ${plan.emptied.length} role${plan.emptied.length === 1 ? '' : 's'}` : ''}`);
  }
  for (const [n, roleId] of [...restore].reverse().entries()) {
    const choice = (await ctx.call<{ undo_event_id: string; expected_workspace_row_version: number; can_undo: boolean; unavailable_reason: string | null }>('get_casting_retirement', { workspace_id: workspaceId, resource_id: roleId })).data;
    if (!choice.can_undo) invalid(`The deletion for role ${roleId} cannot be undone: ${choice.unavailable_reason ?? 'it changed since'}.`);
    await ctx.call('undo_casting_retirement', { workspace_id: workspaceId, event_id: choice.undo_event_id, idempotency_key: stepKey(key, 'restore', n), body: { expected_workspace_row_version: choice.expected_workspace_row_version } });
    done.push(`restored the deleted slides of role ${roleId}`);
  }
  for (const [field, slotIds, hidden] of [['hide', hide, true], ['show', show, false]] as const) {
    if (!slotIds.length) continue;
    const workspace = (await ctx.call<{ row_version: number }>('get_workspace', { workspace_id: workspaceId })).data;
    await ctx.call('set_slides_hidden', { workspace_id: workspaceId, idempotency_key: stepKey(key, field), body: { row_version: workspace.row_version, slot_ids: slotIds, hidden } });
    done.push(`${hidden ? 'hid' : 'showed'} ${slotIds.length} slide${slotIds.length === 1 ? '' : 's'}`);
  }
  if (order.length) {
    const workspace = (await ctx.call<{ row_version: number }>('get_workspace', { workspace_id: workspaceId })).data;
    await ctx.call('reorder_workspace', { workspace_id: workspaceId, idempotency_key: stepKey(key, 'order'), body: { row_version: workspace.row_version, role_ids: order } });
    done.push('reordered the roles');
  }
  return { summary: `Done: ${done.join(', ')}.`, status: 'applied', applied: done, deleted_role_ids: deletedRoles,
    next_actions: deletedRoles.length ? [{ tool: 'organise_slides', arguments: { workspace_id: workspaceId, body: { restore_role_ids: deletedRoles } }, why: 'Undo the deletion if the person changes their mind (new idempotency_key).' }] satisfies NextAction[] : [] as NextAction[] };
}
