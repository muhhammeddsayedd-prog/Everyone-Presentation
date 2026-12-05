import test from 'node:test';
import assert from 'node:assert/strict';
import { handleGuestReviewRequest, handleReviewLinkRequest, guestSessionCookieName } from '../../apps/web/lib/guest-http.ts';
import { livePresentationDto, parseReviewLinkCreate, parseReviewLinkPatch, reviewLinkDto } from '../../packages/domain/src/guest.ts';
import { parsePersonCommentCreate, parseStaffPickSet, personFeedbackPageDto } from '../../packages/domain/src/person-feedback.ts';
import type { GuestReviewOperations, ReviewLinkOperations } from '../../packages/domain/src/guest-types.ts';
import { presentationFixture } from '../fixtures/presentation.ts';

const origin = 'http://127.0.0.1:3000';
const context = { requestId: 'request-1', idempotencyKey: 'stable-request-key-1234', clientType: 'browser' as const };
const sessionId = '11111111-1111-4111-8111-111111111111', snapshot = '33333333-3333-4333-8333-333333333333', series = '44444444-4444-4444-8444-444444444444';
const credential = Buffer.alloc(32, 9).toString('base64url'), reviewer = Buffer.alloc(32, 5).toString('base64url');
const key = 'A'.repeat(32);
const cookieHeader = { Cookie: `${guestSessionCookieName(sessionId)}=${credential}`, 'X-Review-Context': sessionId };
function request(path: string, method = 'GET', headers: Record<string, string> = {}, body?: unknown) {
  return new Request(origin + '/api/v1/' + path, { method, headers: { host: '127.0.0.1:3000', ...(method !== 'GET' ? { Origin: origin } : {}), ...headers,
    ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
}
function service<T extends object>(methods: Partial<T>) { return new Proxy(methods, { get(target, name) { if (name in target) return target[name as keyof typeof target]; return () => { throw new Error(`Unexpected operation ${String(name)}`); }; } }) as T; }
const options = { origin, rateLimit: () => {} };
const person = { person_key: key, my_reaction: 'like', likes: 1, dislikes: 0, comment_count: 0, availability: null };

test('guest person routes reach the live-link operations with parsed input (cycle 12)', async () => {
  const calls: unknown[][] = [];
  const guest = service<GuestReviewOperations>({
    async getLivePresentation(raw) { calls.push(['live', raw]); return null; },
    async claimReviewer(raw, secret) { calls.push(['reviewer', raw, secret]); return { access_token: raw, expires_at: '2026-12-31T00:00:00Z', series_id: series, version_id: null, download_enabled: true, display_name: 'Sam', guest_session_id: sessionId }; },
    async react(raw, id, personKey, value) { calls.push(['react', id, personKey, value]); return person as never; },
    async commentOnPerson(raw, id, personKey, input) { calls.push(['comment', id, personKey, input]); return {} as never; },
    async requestAvailability(raw, id, personKey) { calls.push(['availability', id, personKey]); return {} as never; },
    async listPersonFeedback(raw, id, value) { calls.push(['feedback', id, value]); return {} as never; },
  });
  assert.equal((await (await handleGuestReviewRequest(request('review/live', 'GET', cookieHeader), ['review', 'live'], guest, context, options)).json()).data, null);
  const claimed = await handleGuestReviewRequest(request('review/reviewer', 'POST', { ...cookieHeader, 'X-Review-Reviewer': reviewer }), ['review', 'reviewer'], guest, context, options);
  assert.ok(!JSON.stringify(await claimed.json()).includes(credential), 'the session credential never returns to a cookie browser');
  await handleGuestReviewRequest(request(`review/snapshots/${snapshot}/people/${key}/reaction`, 'PUT', cookieHeader, { value: 'like' }), ['review', 'snapshots', snapshot, 'people', key, 'reaction'], guest, context, options);
  await handleGuestReviewRequest(request(`review/snapshots/${snapshot}/people/${key}/comments`, 'POST', cookieHeader, { body: '  Lovely  ' }), ['review', 'snapshots', snapshot, 'people', key, 'comments'], guest, context, options);
  await handleGuestReviewRequest(request(`review/snapshots/${snapshot}/people/${key}/availability`, 'POST', cookieHeader), ['review', 'snapshots', snapshot, 'people', key, 'availability'], guest, context, options);
  await handleGuestReviewRequest(request(`review/snapshots/${snapshot}/people-feedback?limit=20`, 'GET', cookieHeader), ['review', 'snapshots', snapshot, 'people-feedback'], guest, context, options);
  assert.deepEqual(calls.map(call => call[0]), ['live', 'reviewer', 'react', 'comment', 'availability', 'feedback']);
  assert.equal(calls[1][2], reviewer); assert.deepEqual(calls[2].slice(1), [snapshot, key, 'like']); assert.deepEqual(calls[3][3], { body: 'Lovely' }); assert.deepEqual(calls[5][2], { limit: 20 });
  // Malformed reviewer keys and reactions are refused before any service call.
  await assert.rejects(() => handleGuestReviewRequest(request('review/reviewer', 'POST', { ...cookieHeader, 'X-Review-Reviewer': 'short' }), ['review', 'reviewer'], guest, context, options));
  await assert.rejects(() => handleGuestReviewRequest(request(`review/snapshots/${snapshot}/people/${key}/reaction`, 'PUT', cookieHeader, { value: 'maybe' }), ['review', 'snapshots', snapshot, 'people', key, 'reaction'], guest, context, options));
  assert.equal(calls.length, 6);
});

test('staff person-feedback routes: list, comment (keyed), pick, availability, hold', async () => {
  const calls: string[] = []; const actor = { principal_id: 'p-1' };
  const links = service<ReviewLinkOperations>({
    async listPersonFeedback(_, id, value) { calls.push(`list:${id}:${JSON.stringify(value)}`); return {} as never; },
    async createPersonComment(_, id, input, ctx) { calls.push(`comment:${input.assignment_id}:${ctx.idempotencyKey}`); return {} as never; },
    async setStaffPick(_, id, input) { calls.push(`pick:${input.value}`); return input; },
    async answerAvailability(_, id, input) { calls.push(`answer:${input.status}`); return {} as never; },
    async holdReviewLink(_, id, input) { calls.push(`hold:${id}:${input.held}`); return {} as never; },
  });
  await handleReviewLinkRequest(request(`presentation-series/${series}/person-feedback?assignment_id=${snapshot}`), ['presentation-series', series, 'person-feedback'], actor, links, context);
  await handleReviewLinkRequest(request(`presentation-series/${series}/person-comments`, 'POST', {}, { assignment_id: snapshot, body: 'Checking', visibility: 'internal' }), ['presentation-series', series, 'person-comments'], actor, links, context);
  await handleReviewLinkRequest(request(`presentation-series/${series}/staff-picks`, 'PUT', {}, { assignment_id: snapshot, value: null }), ['presentation-series', series, 'staff-picks'], actor, links, context);
  await handleReviewLinkRequest(request(`presentation-series/${series}/availability`, 'PUT', {}, { assignment_id: snapshot, status: 'available', note: 'March' }), ['presentation-series', series, 'availability'], actor, links, context);
  await handleReviewLinkRequest(request(`review-links/${snapshot}/hold`, 'POST', {}, { held: true, row_version: 3 }), ['review-links', snapshot, 'hold'], actor, links, context);
  assert.deepEqual(calls, [`list:${series}:{"assignment_id":"${snapshot}"}`, `comment:${snapshot}:${context.idempotencyKey}`, 'pick:null', 'answer:available', `hold:${snapshot}:true`]);
  await assert.rejects(() => handleReviewLinkRequest(request(`presentation-series/${series}/availability`, 'PUT', {}, { assignment_id: snapshot, status: 'requested' }), ['presentation-series', series, 'availability'], actor, links, context));
});

test('link settings: Never needs confirmation, visibility is private or shared, the DTO reports never-expiring links', () => {
  assert.deepEqual(parseReviewLinkCreate({ series_id: series, expires_at: null, confirm_never: true }), { series_id: series, expires_at: null, confirm_never: true });
  assert.throws(() => parseReviewLinkCreate({ series_id: series, expires_at: null }));
  assert.throws(() => parseReviewLinkPatch({ row_version: 1, confirm_never: true, expires_at: '2026-12-30T00:00:00Z' }));
  assert.throws(() => parseReviewLinkCreate({ series_id: series, feedback_visibility: 'public' }));
  const dto = reviewLinkDto({ id: snapshot, series_id: series, label: '', expires_at: null, never_expires: true, download_enabled: true, revoked_at: null, latest_ready_version_id: null,
    row_version: 1, created_at: '2026-12-05T00:00:00Z', feedback_visibility: 'private', held: false, held_snapshot_id: null });
  assert.equal(dto.never_expires, true); assert.equal(dto.expires_at, null);
  assert.throws(() => reviewLinkDto({ ...dto, never_expires: false }));
});

test('guest slides never carry internal ids; people must belong to the snapshot', () => {
  // Saved slides from the shared fixture, as a guest receives them: no internal ids, a person key on people.
  const saved = presentationFixture({ frames: 0 }).slides.slice(0, 2);
  const PUBLIC = ['id', 'order', 'kind', 'role_label', 'role_category', 'slot_label', 'position', 'fields', 'requirements', 'frame_asset_ids', 'video_asset_id', 'logo_asset_id'];
  const slide = (n: number, extra: Record<string, unknown> = {}) => { const row = saved[n] as unknown as Record<string, unknown>;
    return { ...Object.fromEntries(PUBLIC.map(name => [name, row[name]])), version_id: snapshot, person_key: row.kind === 'candidate' ? key : null, ...extra }; };
  const live = { id: snapshot, series_id: series, version_no: null, live: true, title: 'Cast Shortlist', output_type: 'shortlist', status: 'ready', created_at: '2026-12-05T00:00:00Z', download_enabled: true,
    cover: { project_name: 'P', client_name: null, title: 'Cast Shortlist', output_type: 'shortlist', logo_asset_id: null, logo_placement: 'cover' }, template_version: '1.1.0', template_content_hash: 'a'.repeat(64),
    slides: [slide(0), slide(1)], snapshot_id: snapshot, held: false, updated_at: '2026-12-05T00:00:00Z', feedback_visibility: 'private', people: [person] };
  let parsed: ReturnType<typeof livePresentationDto> | null = null;
  try { parsed = livePresentationDto(live); } catch (error) { assert.fail(`live DTO rejected: ${(error as Error).message}`); }
  assert.equal(parsed.slides[1].person_key, key); assert.ok(!('assignment_id' in parsed.slides[1]));
  assert.throws(() => livePresentationDto({ ...live, slides: [slide(0), slide(1, { assignment_id: snapshot })] }));
  assert.throws(() => livePresentationDto({ ...live, people: [{ ...person, person_key: 'B'.repeat(32) }] }));
  assert.throws(() => livePresentationDto({ ...live, version_no: 3 }));
});

test('person feedback parsers and page DTO stay strict', () => {
  assert.deepEqual(parsePersonCommentCreate({ body: ' Hi ', parent_comment_id: null }), { body: 'Hi', parent_comment_id: null });
  assert.throws(() => parsePersonCommentCreate({ body: 'x'.repeat(2001) }));
  assert.throws(() => parseStaffPickSet({ assignment_id: series, value: 'maybe' }));
  const page = personFeedbackPageDto({ snapshot_id: snapshot, comments: [{ id: series, person_key: key, snapshot_id: snapshot, parent_comment_id: null, author_display_name: 'Sam', company: null, from_team: false, own: true,
    body: 'Lovely', row_version: 1, created_at: '2026-12-05T00:00:00Z', updated_at: '2026-12-05T00:00:00Z' }], people: [person], page: { next_cursor: null } });
  assert.equal(page.comments[0].own, true);
  assert.throws(() => personFeedbackPageDto({ snapshot_id: snapshot, comments: [{ guest_session_id: sessionId }], people: [], page: { next_cursor: null } }));
});
