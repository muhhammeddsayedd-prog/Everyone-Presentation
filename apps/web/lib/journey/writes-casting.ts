import { invalid, isLane, listAll, listUnpaged, type JourneyContext, type Lane, type NextAction } from './context';
import { object, requireKey, stepKey } from './writes-common';
import { castSlotOnce, laneOf } from './cast-bulk';

interface PoolRow { id: string; candidate_id: string; row_version: number }
interface Slot { id: string; role_id: string; label: string; row_version: number; archived: boolean }
interface Assignment { id: string; slot_id: string; workspace_candidate_id: string; position: 'main' | 'backup' | 'option'; shortlist_included: boolean; row_version: number }
interface Summary { assignment_count: { shortlist: number; selection: number; final: number | null } }
type Position = Assignment['position'];
interface Placement { index: number; candidate_id?: string; workspace_candidate_id?: string; slot_id?: string; role_id?: string; lane?: Lane; position?: Position; override?: boolean }
interface SlotGroup { slot_id: string; role_id?: string; people: { key: string; entry: Record<string, unknown>; moves: number[] }[]; removes: { assignment_id: string; move: number }[] }

/**
 * Casting moves, the server-side form of the slide editor's place/move/bring-into-lane steps:
 * put a person in a role or slot, in a lane (Shortlist ⊇ Selection ⊇ Final), as Main, Backup or Option, or take them out.
 * Since cycle 14 the batch reads the presentation once, groups the moves by slot and writes each slot with one
 * cast_slot_bulk call (one transaction per slot) instead of 6-12 single operations per move.
 */
export async function castPeople(ctx: JourneyContext, workspaceId: string, body: Record<string, unknown>, idempotencyKey?: string) {
  const key = requireKey(idempotencyKey);
  const moves = Array.isArray(body.moves) ? body.moves.map((move, index) => object(move, `moves[${index}]`)) : invalid('moves must be a list.');
  if (!moves.length || moves.length > 30) invalid('Send 1 to 30 moves.');
  // Every move is checked before anything is read or written.
  const plans = moves.map((move, index): Placement | { index: number; remove: string } => {
    if (move.remove === true) return { index, remove: typeof move.assignment_id === 'string' ? move.assignment_id : invalid(`moves[${index}]: remove needs assignment_id.`) };
    const lane: Lane | undefined = move.lane === undefined ? undefined : isLane(move.lane) ? move.lane : invalid(`moves[${index}].lane is shortlist, selection or final.`);
    const position = move.position === undefined ? undefined : ['main', 'backup', 'option'].includes(move.position as string) ? move.position as Position : invalid(`moves[${index}].position is main, backup or option.`);
    // Final holds only the picked Main and Backup of each slot: an Option there would silently stay out of Final.
    if (lane === 'final' && position === 'option') invalid(`moves[${index}]: Final holds only Main and Backup. Use lane selection for an Option, or position main or backup.`);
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
  const placed = assignments.map(row => ({ slot_id: row.slot_id, person: row.workspace_candidate_id, position: row.position }));
  const groups = new Map<string, SlotGroup>();
  const group = (slotId: string) => { let found = groups.get(slotId); if (!found) groups.set(slotId, found = { slot_id: slotId, people: [], removes: [] }); return found; };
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
      const withoutMain = (row: Slot) => !placed.some(item => item.slot_id === row.id && item.position === 'main');
      const empty = (row: Slot) => !placed.some(item => item.slot_id === row.id);
      const chosen = slots.find(row => placed.some(item => item.person === person && item.slot_id === row.id))
        ?? (plan.position === 'main' ? slots.find(withoutMain) : slots.find(empty) ?? slots.find(withoutMain)) ?? slots[0];
      slotId = chosen?.id ?? invalid(`moves[${plan.index}]: no active slot found; raise the role's headcount with adjust_roles first.`);
    }
    // Keep the local picture current, so later moves choose as if the earlier ones were already applied.
    if (plan.position === 'main') for (const item of placed) if (item.slot_id === slotId && item.position === 'main' && item.person !== person) item.position = 'backup';
    const here = placed.find(item => item.slot_id === slotId && item.person === person);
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
    if (plan.position) {
      // A new Main replaces an earlier Main of this batch in the same slot, who becomes Backup (as the slot's Main rule does).
      if (plan.position === 'main') for (const other of target.people) if (other !== entry && other.entry.position === 'main') other.entry.position = 'backup';
      entry.entry.position = plan.position;
    }
    if (plan.override) entry.entry.override_requirements = true;
    entry.moves.push(plan.index);
  }
  const results: Record<string, unknown>[] = [];
  const confirm = (moveIndexes: number[], reason: string) => { for (const move of moveIndexes) results.push({ move, status: 'needs_confirmation', reason }); };
  for (const target of groups.values()) {
    const send = async (people: SlotGroup['people'], step: (string | number)[]) => castSlotOnce(ctx, workspaceId, { slot_id: target.slot_id, ...(target.role_id ? { role_id: target.role_id } : {}), people: people.map(item => item.entry),
      ...(target.removes.length ? { remove_assignment_ids: target.removes.map(item => item.assignment_id) } : {}) }, stepKey(key, 'slot', target.slot_id, ...step));
    let people = target.people;
    let outcome = await send(people, []);
    if (!outcome.ok) {
      // The people who do not fit wait for a confirmation; the rest of the slot is still applied, in one call.
      const reason = `${outcome.reason} Send override_requirements: true on this move to cast them anyway.`;
      const unfit = new Set(outcome.unfit.length ? outcome.unfit : people.map((_, index) => index));
      confirm(people.filter((_, index) => unfit.has(index)).flatMap(item => item.moves), reason);
      people = people.filter((_, index) => !unfit.has(index));
      if (!people.length && !target.removes.length) continue;
      outcome = await send(people, ['without', ...[...unfit].sort((a, b) => a - b)]);
      if (!outcome.ok) { confirm(people.flatMap(item => item.moves), `${outcome.reason} Send override_requirements: true on this move to cast them anyway.`); continue; }
    }
    const result = outcome.result;
    for (const [index, item] of people.entries()) {
      const row = result.people.find(entry => entry.index === index);
      const assignment = result.assignments.find(entry => entry.id === row?.assignment_id);
      for (const move of item.moves) results.push({ move, status: 'placed', assignment_id: row?.assignment_id ?? null, slot_id: result.slot.id, slot: result.slot.label,
        lane: assignment ? laneOf(assignment) : null, position: assignment?.position ?? null });
    }
    for (const removal of target.removes) results.push({ move: removal.move, status: 'removed', assignment_id: removal.assignment_id });
  }
  results.sort((a, b) => (a.move as number) - (b.move as number));
  const summary = (await ctx.call<Summary>('get_workspace_summary', { workspace_id: workspaceId })).data;
  const done = results.filter(row => row.status !== 'needs_confirmation').length;
  const next_actions: NextAction[] = [{ tool: 'contact_sheet', arguments: { workspace_id: workspaceId, lane: 'selection' }, why: 'See the Selection now.' }];
  return { summary: `${done} of ${moves.length} move${moves.length === 1 ? '' : 's'} applied in ${groups.size} slot${groups.size === 1 ? '' : 's'}. Shortlist ${summary.assignment_count.shortlist}, Selection ${summary.assignment_count.selection}, Final ${summary.assignment_count.final ?? 0}.`,
    results, lanes: summary.assignment_count, next_actions };
}

// set_picture lives in ./picture (cycle 14: crop presets and zoom); re-exported so existing imports keep working.
export { setPicture } from './picture';

/** Hide or show slides and reorder the roles. */
export async function organiseSlides(ctx: JourneyContext, workspaceId: string, body: Record<string, unknown>, idempotencyKey?: string) {
  const key = requireKey(idempotencyKey);
  const ids = (field: string) => body[field] === undefined ? [] : Array.isArray(body[field]) && (body[field] as unknown[]).every(item => typeof item === 'string') ? body[field] as string[] : invalid(`${field} must be a list of ids.`);
  const hide = ids('hide_slot_ids'); const show = ids('show_slot_ids'); const order = ids('role_order');
  if (!hide.length && !show.length && !order.length) invalid('Give hide_slot_ids, show_slot_ids or role_order.');
  const done: string[] = [];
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
  return { summary: `Done: ${done.join(', ')}.`, applied: done, next_actions: [] as NextAction[] };
}
