import { invalid, isLane, listAll, listUnpaged, type JourneyContext, type Lane, type NextAction } from './context';
import { failedWith, object, requireKey, stepKey } from './writes-common';

interface PoolRow { id: string; candidate_id: string; row_version: number }
interface Slot { id: string; role_id: string; label: string; row_version: number; archived: boolean }
interface Assignment { id: string; slot_id: string; workspace_candidate_id: string; position: 'main' | 'backup' | 'option'; shortlist_included: boolean; row_version: number }
async function findSlot(ctx: JourneyContext, workspaceId: string, slotId: string, roleId?: string): Promise<Slot | undefined> {
  const roles = roleId ? [{ id: roleId, archived: false }] : await listAll<{ id: string; archived: boolean }>(ctx.call, 'list_roles', { workspace_id: workspaceId });
  for (const role of roles.filter(row => !row.archived)) {
    const found = (await listAll<Slot>(ctx.call, 'list_slots', { role_id: role.id })).find(row => row.id === slotId && !row.archived);
    if (found) return found;
  }
  return undefined;
}
interface Summary { assignment_count: { shortlist: number; selection: number; final: number | null } }

/**
 * Casting moves, the server-side form of the slide editor's place/move/bring-into-lane steps:
 * put a person in a role or slot, in a lane (Shortlist ⊇ Selection ⊇ Final), as Main, Backup or Option, or take them out.
 */
export async function castPeople(ctx: JourneyContext, workspaceId: string, body: Record<string, unknown>, idempotencyKey?: string) {
  const key = requireKey(idempotencyKey);
  const moves = Array.isArray(body.moves) ? body.moves.map((move, index) => object(move, `moves[${index}]`)) : invalid('moves must be a list.');
  if (!moves.length || moves.length > 30) invalid('Send 1 to 30 moves.');
  const results: Record<string, unknown>[] = [];
  for (const [index, move] of moves.entries()) {
    const k = (step: string) => stepKey(key, index, step);
    const assignments = await listAll<Assignment>(ctx.call, 'list_assignments', { workspace_id: workspaceId, output_type: 'shortlist' }, 2000);
    if (move.remove === true) {
      const row = assignments.find(item => item.id === move.assignment_id) ?? invalid(`moves[${index}]: assignment ${String(move.assignment_id)} is not active.`);
      await ctx.call('remove_assignment', { assignment_id: row.id, idempotency_key: k('remove'), body: { row_version: row.row_version } });
      results.push({ move: index, status: 'removed', assignment_id: row.id }); continue;
    }
    const lane: Lane | undefined = move.lane === undefined ? undefined : isLane(move.lane) ? move.lane : invalid(`moves[${index}].lane is shortlist, selection or final.`);
    const position = move.position === undefined ? (lane === 'final' ? 'backup' : undefined) : ['main', 'backup', 'option'].includes(move.position as string) ? move.position as Assignment['position'] : invalid(`moves[${index}].position is main, backup or option.`);
    // Final holds only the picked Main and Backup of each slot: an Option there would silently stay out of Final.
    if (lane === 'final' && position === 'option') invalid(`moves[${index}]: Final holds only Main and Backup. Use lane selection for an Option, or position main or backup.`);
    // The person in this project.
    let pool = await listAll<PoolRow>(ctx.call, 'list_workspace_candidates', { workspace_id: workspaceId }, 2000);
    let person = typeof move.workspace_candidate_id === 'string' ? pool.find(row => row.id === move.workspace_candidate_id)
      : typeof move.candidate_id === 'string' ? pool.find(row => row.candidate_id === move.candidate_id) : invalid(`moves[${index}] needs candidate_id or workspace_candidate_id.`);
    if (!person) {
      if (typeof move.candidate_id !== 'string') invalid(`moves[${index}]: that person is not in this presentation.`);
      await ctx.call('add_workspace_candidate', { workspace_id: workspaceId, idempotency_key: k('add'), body: { candidate_id: move.candidate_id, ...(move.override_requirements === true ? { override_requirements: true } : {}) } });
      pool = await listAll<PoolRow>(ctx.call, 'list_workspace_candidates', { workspace_id: workspaceId }, 2000);
      person = pool.find(row => row.candidate_id === move.candidate_id) ?? invalid(`moves[${index}]: the person could not be added.`);
    }
    // The slot: given (found in its role), or chosen in the role: this person's existing place first, then a slot without a Main
    // when Main is asked, then an empty slot, then a slot without a Main, and only then the first slot.
    const mine = assignments.filter(row => row.workspace_candidate_id === person!.id);
    let slot: Slot | undefined;
    if (typeof move.slot_id === 'string') slot = await findSlot(ctx, workspaceId, move.slot_id, typeof move.role_id === 'string' ? move.role_id : undefined);
    else if (typeof move.role_id === 'string') {
      const slots = (await listAll<Slot>(ctx.call, 'list_slots', { role_id: move.role_id })).filter(row => !row.archived);
      const withoutMain = (row: Slot) => !assignments.some(a => a.slot_id === row.id && a.position === 'main');
      const empty = (row: Slot) => !assignments.some(a => a.slot_id === row.id);
      slot = slots.find(row => mine.some(a => a.slot_id === row.id))
        ?? (position === 'main' ? slots.find(withoutMain) : slots.find(empty) ?? slots.find(withoutMain)) ?? slots[0];
    } else invalid(`moves[${index}] needs role_id or slot_id.`);
    if (!slot) invalid(`moves[${index}]: no active slot found; raise the role's headcount with adjust_roles first.`);
    const target: Slot = slot;
    let assignment = assignments.find(row => row.slot_id === target.id && row.workspace_candidate_id === person!.id);
    if (!assignment) {
      try {
        await ctx.call('create_assignment', { workspace_id: workspaceId, idempotency_key: k('create'), body: { slot_id: target.id, workspace_candidate_id: person.id,
          expected_slot_row_version: target.row_version, shortlist_included: lane !== undefined && lane !== 'shortlist',
          ...(move.override_requirements === true ? { override_requirements: true } : {}) } });
      } catch (error) {
        if (!failedWith(error, 'ROLE_REQUIREMENTS_NOT_MET')) throw error;
        results.push({ move: index, status: 'needs_confirmation', reason: 'The person does not meet the role requirements. Send override_requirements: true to cast them anyway.' });
        continue;
      }
      assignment = (await listAll<Assignment>(ctx.call, 'list_assignments', { workspace_id: workspaceId, output_type: 'shortlist' }, 2000))
        .find(row => row.slot_id === target.id && row.workspace_candidate_id === person!.id) ?? invalid(`moves[${index}]: the new casting choice could not be read back.`);
    }
    // A Main changes position only through the slot's Main operation: clearing it moves the Main to Backup,
    // and an Option is then one ordinary position change away.
    if (position && position !== 'main' && assignment.position === 'main') {
      const fresh = (await listAll<Slot>(ctx.call, 'list_slots', { role_id: target.role_id })).find(row => row.id === target.id) ?? target;
      await ctx.call('set_slot_main', { slot_id: target.id, idempotency_key: k('clear-main'), body: { assignment_id: null, expected_slot_row_version: fresh.row_version, replacement_behavior: 'move_previous_to_backup' } });
      assignment = (await listAll<Assignment>(ctx.call, 'list_assignments', { workspace_id: workspaceId, output_type: 'shortlist' }, 2000)).find(row => row.id === assignment!.id)
        ?? invalid(`moves[${index}]: the casting choice could not be read back after clearing the Main.`);
    }
    const picked = lane === undefined ? assignment.shortlist_included : lane !== 'shortlist';
    if (picked !== assignment.shortlist_included || position && position !== 'main' && position !== assignment.position) {
      assignment = (await ctx.call<Assignment>('update_assignment', { assignment_id: assignment.id, idempotency_key: k('update'), body: { row_version: assignment.row_version,
        ...(picked !== assignment.shortlist_included ? { shortlist_included: picked } : {}), ...(position && position !== 'main' && position !== assignment.position ? { position } : {}) } })).data;
    }
    if (position === 'main' && assignment.position !== 'main') {
      const fresh = (await listAll<Slot>(ctx.call, 'list_slots', { role_id: target.role_id })).find(row => row.id === target.id) ?? target;
      await ctx.call('set_slot_main', { slot_id: target.id, idempotency_key: k('main'), body: { assignment_id: assignment.id, expected_slot_row_version: fresh.row_version, replacement_behavior: 'move_previous_to_backup' } });
    }
    results.push({ move: index, status: 'placed', assignment_id: assignment.id, slot_id: target.id, slot: target.label, lane: lane ?? (picked ? 'selection' : 'shortlist'), position: position ?? assignment.position });
  }
  const summary = (await ctx.call<Summary>('get_workspace_summary', { workspace_id: workspaceId })).data;
  const done = results.filter(row => row.status !== 'needs_confirmation').length;
  const next_actions: NextAction[] = [{ tool: 'contact_sheet', arguments: { workspace_id: workspaceId, lane: 'selection' }, why: 'See the Selection now.' }];
  return { summary: `${done} of ${moves.length} move${moves.length === 1 ? '' : 's'} applied. Shortlist ${summary.assignment_count.shortlist}, Selection ${summary.assignment_count.selection}, Final ${summary.assignment_count.final ?? 0}.`,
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
