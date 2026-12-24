import type { PresentationSeries } from '@eps/domain';
import { laneSeries } from '../../components/workspace/lanes';
import { GUEST_DEFAULT_DAYS } from '@eps/domain';
import { invalid, LANE_NAME, laneId, listAll, mapLimit, parseLane, type JourneyContext, type Lane, type NextAction } from './context';
import { failedWith, requireKey, stepKey } from './writes-common';

interface Link { id: string; series_id: string; label: string | null; expires_at: string | null; revoked_at: string | null; row_version: number; held?: boolean }
interface Preset { id: string; label: string; scope: string; archived: boolean }
const DAY = 86_400_000; const HOUR = 3_600_000;

/** The lane's shareable series: the existing one (external audience preferred, as the editor picks it), or a new one. */
async function shareableSeries(ctx: JourneyContext, workspaceId: string, lane: Lane, key: string): Promise<PresentationSeries> {
  const series = await listAll<PresentationSeries>(ctx.call, 'list_presentation_series', { workspace_id: workspaceId });
  const chosen = laneSeries(series, lane);
  if (chosen?.audience_snapshot?.scope === 'external') return chosen;
  // A client link needs an external audience: use the first external preset, else the Settings default.
  const presets = await listAll<Preset>(ctx.call, 'list_audience_presets', {}).catch(() => [] as Preset[]);
  const external = presets.find(preset => preset.scope === 'external' && !preset.archived);
  try {
    return (await ctx.call<PresentationSeries>('create_presentation_series', { idempotency_key: stepKey(key, 'series', lane, external?.id ?? 'default'),
      body: { workspace_id: workspaceId, output_type: lane, ...(external ? { audience_preset_id: external.id } : {}) } })).data;
  } catch (error) {
    if (failedWith(error, 'AUDIENCE_DEFAULT_REQUIRED')) invalid('No client audience is set up. Ask a Studio admin to add an external audience preset in Settings.');
    throw error;
  }
}

/** Live client links for a lane: create one (default 30 days, up to 180, or never), or hold, release, rotate or revoke one. */
export async function shareWithClient(ctx: JourneyContext, workspaceId: string, body: Record<string, unknown>, idempotencyKey?: string) {
  const key = requireKey(idempotencyKey);
  const action = body.action ?? 'create';
  if (action === 'create') {
    const lane: Lane = parseLane(body.lane);
    const never = body.never_expires === true;
    const days = body.expires_in_days === undefined ? 30 : Number(body.expires_in_days);
    if (!never && (!Number.isInteger(days) || days < 1 || days > 180)) invalid('expires_in_days is 1 to 180 (or never_expires: true).');
    // A missing series is created first (presentations.generate); that refusal happens before anything is written.
    await ctx.require?.(['list_presentation_series', 'create_review_link']);
    const series = await shareableSeries(ctx, workspaceId, lane, key);
    // Cycle 15 (N2): the database's replay check hashes the body, so the body must be the same on a retry. The default
    // 30 days is left to the database (no expires_at); another span starts at the current hour, and a retry in the next
    // hour tries the previous hour once.
    const hour = Math.floor(Date.now() / HOUR) * HOUR;
    const create = (from: number) => ctx.call<{ link: Link; url: string }>('create_review_link', { idempotency_key: stepKey(key, 'link', series.id), body: { series_id: series.id,
      ...(typeof body.label === 'string' ? { label: body.label } : {}), ...(never ? { expires_at: null, confirm_never: true } : days === 30 ? {} : { expires_at: new Date(from + days * DAY).toISOString() }),
      download_enabled: body.downloads === true, feedback_visibility: body.feedback_visibility === 'shared' ? 'shared' : 'private' } });
    const created = (await create(hour).catch(error => {
      if (!never && days !== 30 && failedWith(error, 'IDEMPOTENCY_KEY_REUSED')) return create(hour - HOUR);
      throw error;
    })).data;
    return { summary: `Live ${LANE_NAME[lane]} link ready${never ? ', never expires' : `, expires in ${days} days`}. Send it to the client.`, url: created.url,
      link: { id: created.link.id, series_id: series.id, label: created.link.label, expires_at: created.link.expires_at },
      next_actions: [{ tool: 'review_digest', arguments: { workspace_id: workspaceId, lane: laneId(lane) }, why: 'Read the client\'s likes, comments and availability later.' }] satisfies NextAction[] };
  }
  if (!['hold', 'release', 'rotate', 'revoke'].includes(action as string)) invalid('action is create, hold, release, rotate or revoke.');
  if (typeof body.link_id !== 'string') invalid('link_id is required for this action.');
  await ctx.require?.(['list_review_links', action === 'hold' || action === 'release' ? 'hold_review_link' : action === 'rotate' ? 'rotate_review_link' : 'revoke_review_link']);
  const link = (await listAll<Link>(ctx.call, 'list_review_links', { workspace_id: workspaceId })).find(row => row.id === body.link_id) ?? invalid('That link is not one of this presentation\'s links.');
  if (action === 'hold' || action === 'release') {
    await ctx.call('hold_review_link', { review_link_id: link.id, body: { held: action === 'hold', row_version: link.row_version } });
    return { summary: action === 'hold' ? 'The link now shows the presentation as it is; your later edits stay private until you release it.' : 'The link shows the live presentation again.',
      url: null, link: { id: link.id, series_id: link.series_id, label: link.label, expires_at: link.expires_at }, next_actions: [] as NextAction[] };
  }
  const result = (await ctx.call<{ url?: string }>(action === 'rotate' ? 'rotate_review_link' : 'revoke_review_link', { review_link_id: link.id, idempotency_key: stepKey(key, String(action), link.id),
    body: { row_version: link.row_version, ...(typeof body.reason === 'string' ? { reason: body.reason } : {}) } })).data;
  return { summary: action === 'rotate' ? 'The old address stopped working; send the new one.' : 'The link no longer opens.', url: action === 'rotate' ? result.url ?? null : null,
    link: { id: link.id, series_id: link.series_id, label: link.label, expires_at: link.expires_at }, next_actions: [] as NextAction[] };
}

/** Invite several people to a project at once, with the same role. c25: a colleague with a Studio account is added at
 * once (no link, they get a notice); anyone else gets a single-use link, emailed by the server. Team access never ends;
 * a guest's always does: access_days (default 30) sets it, access_never_expires applies to team only (a guest is then
 * refused with GUEST_END_REQUIRED). A guest can be a viewer or an editor (GUEST_ROLE_LIMIT for manager). */
export async function invitePeople(ctx: JourneyContext, projectId: string, body: Record<string, unknown>, idempotencyKey?: string) {
  const key = requireKey(idempotencyKey);
  const emails = Array.isArray(body.emails) ? [...new Set(body.emails.map(value => String(value).trim().toLowerCase()).filter(Boolean))] : invalid('emails must be a list.');
  if (!emails.length || emails.length > 20) invalid('Invite 1 to 20 email addresses at a time.');
  const role = ['viewer', 'editor', 'manager'].includes(body.role as string) ? body.role : invalid('role is viewer, editor or manager.');
  const never = body.access_never_expires === true;
  if (never && body.access_days !== undefined) invalid('Give access_days or access_never_expires, not both.');
  const days = never ? null : body.access_days === undefined ? GUEST_DEFAULT_DAYS : Number(body.access_days);
  if (!never && (days === null || !Number.isInteger(days) || days < 1 || days > 1825)) invalid('access_days is 1 to 1825 (default 30), or access_never_expires: true for team members.');
  // Cycle 15 (N2): the access end starts at the current hour, so a retry sends the same body (the replay check hashes it).
  const hour = Math.floor(Date.now() / HOUR) * HOUR;
  const accessEnd = (from: number) => never ? null : new Date(from + days! * DAY).toISOString();
  type Row = { email: string; status: 'added' | 'invited' | 'not_invited'; invite_url?: string | null; invitation_id?: string | null; email_sent?: boolean; code?: string; detail?: string };
  // Cycle 15 (A11): up to 4 invitations at a time, each with its own key; the answer keeps the order given.
  const results: Row[] = await mapLimit(emails, 4, async (email): Promise<Row> => {
    try {
      const send = (from: number) => ctx.call<{ invitation?: { id?: string }; invite_url?: string | null; delivery?: 'added' | 'link'; email_sent?: boolean }>('invite_to_project', {
        project_id: projectId, idempotency_key: stepKey(key, 'invite', email),
        body: { email, role, access_expires_at: accessEnd(from), ...(typeof body.message === 'string' ? { message: body.message } : {}) } });
      const created = (await send(hour).catch(error => { if (!never && failedWith(error, 'IDEMPOTENCY_KEY_REUSED')) return send(hour - HOUR); throw error; })).data;
      if (created?.delivery === 'added') return { email, status: 'added', invite_url: null, invitation_id: created.invitation?.id ?? null };
      return { email, status: 'invited', invite_url: created?.invite_url ?? null, invitation_id: created?.invitation?.id ?? null, email_sent: created?.email_sent === true };
    } catch (error) {
      const code = (error as { code?: unknown } | null)?.code;
      return { email, status: 'not_invited', ...(typeof code === 'string' ? { code } : {}), detail: error instanceof Error ? error.message : 'Unknown error' };
    }
  });
  const added = results.filter(row => row.status === 'added').length;
  const invited = results.filter(row => row.status === 'invited');
  const unsent = invited.filter(row => !row.email_sent).length;
  const failed = results.length - added - invited.length;
  const parts = [added ? `${added} colleague(s) added at once as ${String(role)} (team access never ends; they get a notice)` : '',
    invited.length ? `${invited.length} invited with a link${never ? '' : `, access for ${days} days`}${unsent ? `; ${unsent} invite email(s) could not be sent: give each of those people their own invite_url (single use, valid for 14 days; it is not shown again)` : ', sent by email'}` : '',
    failed ? `${failed} not invited (see results)` : ''].filter(Boolean);
  return { summary: `${parts.join('. ')}.`, results, next_actions: [] as NextAction[] };
}

/** Answer a client: reply to a comment (or add a note), set a staff pick, or answer availability for a person on a lane's links. */
export async function replyToClient(ctx: JourneyContext, seriesId: string, body: Record<string, unknown>, idempotencyKey?: string) {
  if (typeof body.assignment_id !== 'string') invalid('assignment_id is required.');
  const done: string[] = [];
  if (typeof body.comment === 'string') {
    const key = requireKey(idempotencyKey);
    await ctx.call('create_person_comment', { series_id: seriesId, idempotency_key: stepKey(key, 'comment'), body: { assignment_id: body.assignment_id, body: body.comment,
      ...(typeof body.reply_to === 'string' ? { parent_comment_id: body.reply_to } : {}), ...(body.visibility === 'external' || body.visibility === 'internal' ? { visibility: body.visibility } : {}) } });
    done.push(body.reply_to ? 'replied' : 'added a note');
  }
  if (body.staff_pick !== undefined) {
    if (!(body.staff_pick === null || body.staff_pick === 'like' || body.staff_pick === 'dislike')) invalid('staff_pick is like, dislike or null.');
    await ctx.call('set_staff_pick', { series_id: seriesId, body: { assignment_id: body.assignment_id, value: body.staff_pick } });
    done.push(body.staff_pick ? `marked a staff ${body.staff_pick}` : 'cleared the staff pick');
  }
  if (body.availability !== undefined) {
    if (!['available', 'not_available', 'checking'].includes(body.availability as string)) invalid('availability is available, not_available or checking.');
    await ctx.call('answer_availability', { series_id: seriesId, body: { assignment_id: body.assignment_id, status: body.availability, ...(typeof body.note === 'string' ? { note: body.note } : {}),
      ...(typeof body.row_version === 'number' ? { row_version: body.row_version } : {}) } });
    done.push(`answered availability: ${String(body.availability).replace('_', ' ')}`);
  }
  if (!done.length) invalid('Give comment, staff_pick or availability.');
  return { summary: `Done: ${done.join(', ')}.`, applied: done, next_actions: [] as NextAction[] };
}
