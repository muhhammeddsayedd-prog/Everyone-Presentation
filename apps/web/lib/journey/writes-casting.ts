import { invalid, isLane, listAll, listUnpaged, type JourneyContext, type Lane, type NextAction } from './context';
import { object, requireKey, stepKey } from './writes-common';
import { castSlotOnce, laneOf } from './cast-bulk';

interface PoolRow { id: string; candidate_id: string; row_version: number }
interface Slot { id: string; role_id: string; label: string; row_version: number; archived: boolean }
interface Assignment { id: string; slot_id: string; workspace_candidate_id: string; position: 'main' | 'backup' | 'option'; shortlist_included: boolean; row_version: number }
interface Summary { assignment_count: { shortlist: number; selection: number; final: number | null } }
type Position = Assignment['position'];
interface Placement { index: number; candidate_id?: string; workspace_candidate_id?: string; slot_id?: string; role_id?: string; lane?: Lane; position?: Position; override?: boolean }
interface SlotGroup { slot_id: string; people: { key: string; entry: Record<string, unknown>; moves: number[] }[]; removes: { assignment_id: string; move: number }[] }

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
      ...(typeof move.slot_id === 'string' ? { slot_id: move.slot_id } : { role_id: move.role_id as string }) };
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
    const send = async (people: SlotGroup['people'], step: (string | number)[]) => castSlotOnce(ctx, workspaceId, { slot_id: target.slot_id, people: people.map(item => item.entry),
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

interface Photo { id: string; asset_id: string }
interface Media { id: string; source_asset_id: string; available_frames: { asset_id: string; timestamp_ms: number }[] }
interface Job { status: string; error: { message: string } | null }

/** Choose a person's picture for this presentation: a photo, a frame, or a moment in a tape (the frame is extracted first). */
export async function setPicture(ctx: JourneyContext, workspaceId: string, body: Record<string, unknown>, idempotencyKey?: string) {
  const key = requireKey(idempotencyKey);
  if (typeof body.candidate_id !== 'string') invalid('candidate_id is required.');
  const pool = await listAll<PoolRow>(ctx.call, 'list_workspace_candidates', { workspace_id: workspaceId }, 2000);
  const person = pool.find(row => row.candidate_id === body.candidate_id) ?? invalid('That person is not in this presentation; add them first.');
  const choices = ['photo_id', 'frame_asset_id', 'timestamp_ms'].filter(field => body[field] !== undefined);
  if (choices.length !== 1) invalid('Choose one: photo_id, frame_asset_id, or candidate_media_id with timestamp_ms.');
  let asset: { id: string; source: 'photo' | 'frame' };
  if (typeof body.photo_id === 'string') {
    const photo = (await listUnpaged<Photo>(ctx.call, 'list_candidate_photos', { candidate_id: body.candidate_id })).find(row => row.id === body.photo_id) ?? invalid('That photo is not one of this person\'s photos.');
    asset = { id: photo.asset_id, source: 'photo' };
  } else if (typeof body.frame_asset_id === 'string') asset = { id: body.frame_asset_id, source: 'frame' };
  else {
    const at = Number(body.timestamp_ms);
    if (!Number.isInteger(at) || at < 0 || typeof body.candidate_media_id !== 'string') invalid('A moment in a tape needs candidate_media_id and a whole timestamp_ms.');
    const tapes = async () => (await listAll<Media>(ctx.call, 'get_candidate_media', { candidate_id: body.candidate_id })).find(row => row.id === body.candidate_media_id) ?? invalid('That tape is not one of this person\'s tapes.');
    const near = (tape: Media) => tape.available_frames.find(frame => Math.abs(frame.timestamp_ms - at) <= 40);
    let tape = await tapes(); let frame = near(tape);
    if (!frame) {
      const job = (await ctx.call<{ job_id: string }>('extract_candidate_frames', { candidate_media_id: tape.id, idempotency_key: stepKey(key, 'extract', tape.id, at), body: { source_asset_id: tape.source_asset_id, timestamps_ms: [at] } })).data;
      const sleep = ctx.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms))); const now = ctx.now ?? Date.now; const deadline = now() + 40_000;
      let state = (await ctx.call<Job>('get_job', { job_id: job.job_id })).data;
      const ended = (status: string) => ['succeeded', 'failed', 'cancelled', 'waiting_for_input'].includes(status);
      while (!ended(state.status) && now() < deadline) { await sleep(2000); state = (await ctx.call<Job>('get_job', { job_id: job.job_id })).data; }
      if (state.status !== 'succeeded') {
        const stopped = ended(state.status);
        return { summary: stopped ? `The frame could not be extracted (${state.status.replace(/_/g, ' ')}): ${state.error?.message ?? 'no detail given'}.` : 'The frame is still being extracted.', status: stopped ? 'failed' : 'pending',
          job_id: job.job_id, picture: null, next_actions: stopped ? [] : [{ tool: 'wait_for_job', arguments: { job_id: job.job_id }, why: 'Wait for the frame, then call set_picture again with the same arguments and the same idempotency_key.' }] satisfies NextAction[] };
      }
      tape = await tapes(); frame = near(tape) ?? invalid('The extracted frame could not be found at that moment.');
    }
    asset = { id: frame.asset_id, source: 'frame' };
  }
  const crop = body.crop === undefined || body.crop === 'auto' ? null : object(body.crop, 'crop');
  await ctx.call('update_workspace_candidate', { workspace_candidate_id: person.id, idempotency_key: stepKey(key, 'pin', asset.id),
    body: { row_version: person.row_version, portrait_asset_id: asset.id, portrait_source: asset.source, media_selection_state: 'pinned', portrait_crop: crop } });
  return { summary: `The ${asset.source} is now this person's picture in the presentation${crop ? ' with the given framing' : ''}.`, status: 'pinned', job_id: null,
    picture: { kind: asset.source, asset_id: asset.id, crop },
    next_actions: [{ tool: 'view_person', arguments: { candidate_id: body.candidate_id, workspace_id: workspaceId }, why: 'Look at the chosen picture.' }] satisfies NextAction[] };
}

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
