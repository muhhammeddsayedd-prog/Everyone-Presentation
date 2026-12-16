import { DomainError } from '@eps/domain';
import { failure, json, LARGE_JSON_BYTES, readJson } from './http';
import type { JourneyContext } from './journey/context';
import { findProject, projectStatus, type RosterMode } from './journey/projects';
import { contactSheet, findPeople, findPeopleBrief, findPeopleByNames, findPeopleForRoles, parseDetail, viewPerson } from './journey/people';
import { reviewDigest } from './journey/feedback';
import { waitForJob } from './journey/jobs';
import { addPerson, adjustRoles, startPresentation } from './journey/writes-setup';
import { castPeople, organiseSlides, setPicture } from './journey/writes-casting';
import { setPictures } from './journey/picture';
import { invitePeople, replyToClient, shareWithClient } from './journey/writes-sharing';
import { checkExport, exportPresentation } from './journey/export';
import { bringInFile } from './journey/files';
import { castSlot, setNotes } from './journey/cast-bulk';
import { archiveProject, labelProject } from './journey/lifecycle';
import { bringInCast, castIntakeStatus, checkCastFiles } from './journey/cast-intake';

/** Journey writes: method + path → operation. Each composes existing operations, one idempotency key per step. */
type Write = (context: JourneyContext, id: string, body: Record<string, unknown>, key?: string) => Promise<unknown>;
const WRITES: { method: string; match(s: string[]): boolean; run: Write }[] = [
  { method: 'POST', match: s => s.length === 1 && s[0] === 'presentations', run: (context, _id, body, key) => startPresentation(context, body, key) },
  { method: 'POST', match: s => s.length === 3 && s[0] === 'workspaces' && s[2] === 'role-changes', run: adjustRoles },
  { method: 'POST', match: s => s.length === 3 && s[0] === 'workspaces' && s[2] === 'people', run: addPerson },
  { method: 'POST', match: s => s.length === 3 && s[0] === 'workspaces' && s[2] === 'casting-moves', run: castPeople },
  // Cycle 15 (A1): pictures for many people in one call (body.pictures), or one person as before.
  { method: 'PUT', match: s => s.length === 3 && s[0] === 'workspaces' && s[2] === 'picture', run: (context, id, body, key) => body.pictures !== undefined ? setPictures(context, id, body, key) : setPicture(context, id, body, key) },
  { method: 'POST', match: s => s.length === 3 && s[0] === 'workspaces' && s[2] === 'slide-changes', run: organiseSlides },
  { method: 'POST', match: s => s.length === 3 && s[0] === 'workspaces' && s[2] === 'client-links', run: shareWithClient },
  { method: 'POST', match: s => s.length === 3 && s[0] === 'projects' && s[2] === 'invitation-batches', run: invitePeople },
  { method: 'POST', match: s => s.length === 3 && s[0] === 'presentation-series' && s[2] === 'client-replies', run: replyToClient },
  { method: 'POST', match: s => s.length === 3 && s[0] === 'workspaces' && s[2] === 'exports', run: exportPresentation },
  { method: 'POST', match: s => s.length === 3 && s[0] === 'workspaces' && s[2] === 'files', run: bringInFile },
  // Bulk casting (cycle 14): a whole slot, or many notes, in one call.
  { method: 'POST', match: s => s.length === 3 && s[0] === 'workspaces' && s[2] === 'slot-casting', run: castSlot },
  { method: 'POST', match: s => s.length === 3 && s[0] === 'workspaces' && s[2] === 'notes', run: setNotes },
  // Cycle 14 (m68): archive/restore (Projects page archive) and the 'test' label.
  { method: 'POST', match: s => s.length === 3 && s[0] === 'projects' && s[2] === 'archive', run: archiveProject },
  { method: 'POST', match: s => s.length === 3 && s[0] === 'projects' && s[2] === 'label-changes', run: labelProject },
  // c18 Bring in cast: hand-over ticket, start and finish; the folder check (POST: it reads, but the ticket's result is kept).
  { method: 'POST', match: s => s.length === 3 && s[0] === 'workspaces' && s[2] === 'cast-intake', run: bringInCast },
  { method: 'POST', match: s => s.length === 3 && s[0] === 'cast-intake-tickets' && s[2] === 'check', run: checkCastFiles },
];

/* Journey reads (MCP journey layer phase 3): intent-level reads composed from the existing operations.
 * The same handler serves /api/v1 and MCP; both build the JourneyContext from the shared dispatcher. */
export function isJourneyRoute(s: string[]): boolean {
  return WRITES.some(write => write.match(s)) || s.length === 2 && s[0] === 'journey' && s[1] === 'projects'
    || s.length === 3 && s[0] === 'projects' && s[2] === 'status'
    || s.length === 3 && s[0] === 'workspaces' && (s[2] === 'people' || s[2] === 'review-digest')
    || s.length === 2 && s[0] === 'cast-people'
    || s.length === 1 && s[0] === 'contact-sheets'
    || s.length === 3 && s[0] === 'jobs' && s[2] === 'wait'
    || s.length === 1 && s[0] === 'export-checks'
    || s.length === 2 && s[0] === 'cast-intake-batches';
}

const ID = /^[A-Za-z0-9_-]{1,200}$/u;
function query(url: URL, allowed: string[]) {
  for (const key of url.searchParams.keys()) if (!allowed.includes(key) || url.searchParams.getAll(key).length > 1) throw new DomainError('VALIDATION_FAILED', `Unsupported query parameter: ${key}.`, 400);
  const text = (key: string, max = 200) => { const value = url.searchParams.get(key); if (value === null || value === '') return undefined;
    if (value.length > max) throw new DomainError('VALIDATION_FAILED', `${key} is too long.`, 400); return value; };
  const id = (key: string) => { const value = text(key); if (value !== undefined && !ID.test(value)) throw new DomainError('VALIDATION_FAILED', `${key} is not an id.`, 400); return value; };
  const int = (key: string) => { const value = text(key, 6); if (value === undefined) return undefined; const n = Number(value);
    if (!Number.isInteger(n)) throw new DomainError('VALIDATION_FAILED', `${key} must be a whole number.`, 400); return n; };
  const bool = (key: string) => { const value = text(key, 5); if (value === undefined) return undefined;
    if (value !== 'true' && value !== 'false') throw new DomainError('VALIDATION_FAILED', `${key} must be true or false.`, 400); return value === 'true'; };
  const ids = (key: string) => { const value = text(key, 16 * 40); if (value === undefined) return undefined; const list = value.split(',').map(item => item.trim()).filter(Boolean);
    if (list.some(item => !ID.test(item))) throw new DomainError('VALIDATION_FAILED', `${key} must be a comma-separated list of ids.`, 400); return list; };
  return { text, id, int, bool, ids };
}

export async function handleJourneyRequest(request: Request, s: string[], context: JourneyContext, requestId: string, idempotencyKey?: string): Promise<Response> {
  try {
    if (!isJourneyRoute(s)) throw new DomainError('RESOURCE_NOT_FOUND', 'Journey operation not found.', 404);
    // Reads and writes can share a path (GET/POST /workspaces/{id}/people): match on method and path.
    const write = WRITES.find(row => row.match(s) && row.method === request.method);
    if (!write && request.method !== 'GET') throw new DomainError('METHOD_NOT_ALLOWED', 'This journey operation does not accept that method.', 405);
    if (write) {
      if (new URL(request.url).search) throw new DomainError('VALIDATION_FAILED', 'Journey changes take a JSON body, not query parameters.', 400);
      // A journey body can carry a 60 KB brief; JSON escaping can nearly double it (newlines, quotes).
      const body = await readJson(request, LARGE_JSON_BYTES);
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw new DomainError('VALIDATION_FAILED', 'Send a JSON object.', 400);
      return json(await write.run(context, s[1], body as Record<string, unknown>, idempotencyKey), requestId);
    }
    if (request.method !== 'GET') throw new DomainError('METHOD_NOT_ALLOWED', 'Journey reads use GET.', 405);
    const url = new URL(request.url);
    if (s[0] === 'journey') { const q = query(url, ['q', 'limit', 'archived', 'label']); return json(await findProject(context, { q: q.text('q'), limit: q.int('limit'), archived: q.bool('archived'), label: q.text('label', 20) }), requestId); }
    if (s[0] === 'projects') { const q = query(url, ['roster', 'view']); return json(await projectStatus(context, { project_id: s[1], roster: q.text('roster', 10) as RosterMode | undefined, view: q.text('view', 10) }), requestId); }
    if (s[0] === 'workspaces' && s[2] === 'people') {
      // c17: a list of names (JSON, 1-100) instead of q: one block per name. Only role_id and max_options combine with it.
      if (url.searchParams.has('names')) {
        const q = query(url, ['names', 'role_id', 'max_options', 'detail']);
        let names: unknown;
        try { names = JSON.parse(q.text('names', 100_000) ?? ''); } catch { throw new DomainError('VALIDATION_FAILED', 'names must be a JSON list of names.', 400); }
        return json(await findPeopleByNames(context, { workspace_id: s[1], names, role_id: q.id('role_id'), max_options: q.int('max_options'), detail: parseDetail(q.text('detail', 10)) }), requestId);
      }
      const q = query(url, ['role_id', 'role_ids', 'q', 'fits_role', 'age_or_range', 'exact_age_only', 'limit', 'cursor', 'gender', 'language', 'skill', 'city', 'review_status', 'detail']);
      // Cycle 15: paging, more filters, and several roles in one call (role_ids).
      const input = { workspace_id: s[1], role_id: q.id('role_id'), q: q.text('q'), fits_role: q.bool('fits_role'), age_or_range: q.text('age_or_range', 100),
        exact_age_only: q.bool('exact_age_only'), limit: q.int('limit'), cursor: q.text('cursor', 4000), gender: q.text('gender', 10), language: q.text('language'),
        skill: q.text('skill'), city: q.text('city'), review_status: q.text('review_status', 20), detail: parseDetail(q.text('detail', 10)) };
      const roleIds = q.ids('role_ids');
      return json(await (roleIds?.length ? findPeopleForRoles(context, { ...input, role_ids: roleIds }) : input.detail === 'brief' ? findPeopleBrief(context, input) : findPeople(context, input)), requestId);
    }
    if (s[0] === 'workspaces') { const q = query(url, ['lane', 'since']); return json(await reviewDigest(context, { workspace_id: s[1], lane: q.text('lane'), since: q.text('since', 40) }), requestId); }
    if (s[0] === 'cast-people') { const q = query(url, ['workspace_id']); return json(await viewPerson(context, { candidate_id: s[1], workspace_id: q.id('workspace_id') }), requestId); }
    if (s[0] === 'contact-sheets') {
      const q = query(url, ['workspace_id', 'lane', 'role_id', 'candidate_ids', 'candidate_id']);
      return json(await contactSheet(context, { workspace_id: q.id('workspace_id'), lane: q.text('lane'), role_id: q.id('role_id'), candidate_ids: q.ids('candidate_ids'), candidate_id: q.id('candidate_id') }), requestId);
    }
    if (s[0] === 'export-checks') {
      const q = query(url, ['version_id', 'workspace_id', 'lane', 'pictures']);
      return json(await checkExport(context, { version_id: q.id('version_id'), workspace_id: q.id('workspace_id'), lane: q.text('lane'), pictures: q.bool('pictures') }), requestId);
    }
    if (s[0] === 'cast-intake-batches') { query(url, []); return json(await castIntakeStatus(context, s[1]), requestId); }
    const q = query(url, ['wait_seconds']);
    return json(await waitForJob(context, { job_id: s[1], wait_seconds: q.int('wait_seconds') }), requestId);
  } catch (error) { return failure(error, requestId); }
}
