import { expect, type Page, type Route } from '@playwright/test';
import { livePresentationDto } from '../../packages/domain/src/guest';
import type { LivePresentation } from '../../packages/domain/src/guest-types';
import type { Availability, GuestPerson, PersonComment } from '../../packages/domain/src/person-feedback';

/** A synthetic guest gateway for the live review page (cycle 12): open/session/reviewer/identity, the live
 * presentation, person feedback (reactions, threaded comments, availability) and image bytes. Tests change `state`
 * between steps; every write is recorded. */
export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
export interface GuestMock {
  session: string; live: LivePresentation | null; displayName: string | null; versionId: string | null; download: boolean;
  comments: PersonComment[]; writes: { method: string; path: string; body: unknown; key?: string; context?: string }[]; reviewerClaims: string[];
  /** Answers a route before the defaults (return true when handled). */
  before?: (route: Route, path: string) => Promise<boolean> | boolean;
}
export function guestMock(live: LivePresentation | null, session = '00000000-0000-4000-8000-000000000c01'): GuestMock {
  return { session, live, displayName: null, versionId: null, download: false, comments: [], writes: [], reviewerClaims: [] };
}
const now = () => new Date().toISOString();
export async function routeGuest(page: Page, state: GuestMock) {
  const people = () => state.live?.people ?? [];
  const personOf = (key: string): GuestPerson => {
    const found = people().find(person => person.person_key === key); expect(found, `person ${key}`).toBeTruthy(); return found!;
  };
  const replace = (next: GuestPerson) => { if (state.live) state.live = { ...state.live, people: people().map(person => person.person_key === next.person_key ? next : person) }; return next; };
  await page.route('**/api/**', async route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname, method = request.method();
    const ok = (data: unknown, status = 200) => route.fulfill({ status, json: { data, request_id: 'synthetic-guest-live' } });
    if (state.before && await state.before(route, path)) return;
    const access = () => ({ expires_at: '2026-12-31T00:00:00Z', series_id: state.live?.series_id ?? '60000000-0000-4000-8000-000000000100', version_id: state.versionId,
      download_enabled: state.download, display_name: state.displayName, guest_session_id: state.session });
    if (method !== 'GET') state.writes.push({ method, path, body: request.postData() ? request.postDataJSON() : null, key: request.headers()['idempotency-key'], context: request.headers()['x-review-context'] });
    if (path === '/api/v1/review/open' || path === '/api/v1/review/session' || path === '/api/v1/review/reopen') return ok(access());
    if (path === '/api/v1/review/reviewer') { const secret = request.headers()['x-review-reviewer'] ?? ''; expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/u); state.reviewerClaims.push(secret); return ok(access()); }
    if (path === '/api/v1/review/identity') {
      const body = request.postDataJSON() as { display_name: string };
      if (/^\s*production\s*$/iu.test(body.display_name)) return route.fulfill({ status: 422, json: { error: { code: 'GUEST_NAME_RESERVED', message: 'Choose another name: this one belongs to the Everyone team.' } } });
      state.displayName = body.display_name; return ok(access());
    }
    // The payload goes through the real guest parser first, as the server does: a fixture that drifts from the
    // service contract fails here instead of hiding a 503 (cycle 15, m70).
    if (path === '/api/v1/review/live') return ok(state.live ? livePresentationDto(state.live) : null);
    const feedback = /^\/api\/v1\/review\/snapshots\/([^/]+)\/people-feedback$/u.exec(path);
    if (feedback) return ok({ snapshot_id: feedback[1], comments: state.comments, people: people(), page: { next_cursor: null } });
    const action = /^\/api\/v1\/review\/snapshots\/([^/]+)\/people\/([^/]+)\/(reaction|comments|availability)$/u.exec(path);
    if (action) {
      const [, snapshot, key, kind] = action; expect(snapshot).toBe(state.live?.snapshot_id);
      const person = personOf(key);
      if (kind === 'reaction') {
        const value = (request.postDataJSON() as { value: 'like' | 'dislike' | null }).value;
        const count = (which: 'like' | 'dislike', base: number) => base - (person.my_reaction === which ? 1 : 0) + (value === which ? 1 : 0);
        return ok(replace({ ...person, my_reaction: value, likes: count('like', person.likes), dislikes: count('dislike', person.dislikes) }));
      }
      if (kind === 'availability') {
        const availability: Availability = { status: 'requested', note: null, requested_at: now(), answered_at: null, row_version: 1 };
        replace({ ...person, availability }); return ok({ person_key: key, availability });
      }
      const body = request.postDataJSON() as { body: string; parent_comment_id?: string };
      const comment: PersonComment = { id: `00000000-0000-4000-8000-${String(900 + state.comments.length).padStart(12, '0')}`, person_key: key, snapshot_id: snapshot, parent_comment_id: body.parent_comment_id ?? null,
        author_display_name: state.displayName ?? 'Guest', company: null, from_team: false, own: true, body: body.body, row_version: 1, created_at: now(), updated_at: now() };
      state.comments.push(comment); replace({ ...person, comment_count: person.comment_count + 1 }); return ok(comment, 201);
    }
    const edit = /^\/api\/v1\/review\/person-comments\/([^/]+)$/u.exec(path);
    if (edit && method === 'PATCH') {
      const body = request.postDataJSON() as { body: string; row_version: number }; const index = state.comments.findIndex(item => item.id === edit[1]);
      state.comments[index] = { ...state.comments[index], body: body.body, row_version: body.row_version + 1, updated_at: now() }; return ok(state.comments[index]);
    }
    if (/\/media\/[^/]+\/content$/u.test(path)) return route.fulfill({ contentType: 'image/png', body: PNG });
    return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND', message: 'Synthetic route unavailable' } } });
  });
}
