import { DomainError } from '@eps/domain';
import { failure, json } from './http';
import type { JourneyContext } from './journey/context';
import { findProject, projectStatus } from './journey/projects';
import { contactSheet, findPeople, viewPerson } from './journey/people';
import { reviewDigest } from './journey/feedback';
import { waitForJob } from './journey/jobs';

/* Journey reads (MCP journey layer phase 3): intent-level reads composed from the existing operations.
 * The same handler serves /api/v1 and MCP; both build the JourneyContext from the shared dispatcher. */
export function isJourneyRoute(s: string[]): boolean {
  return s.length === 2 && s[0] === 'journey' && s[1] === 'projects'
    || s.length === 3 && s[0] === 'projects' && s[2] === 'status'
    || s.length === 3 && s[0] === 'workspaces' && (s[2] === 'people' || s[2] === 'review-digest')
    || s.length === 2 && s[0] === 'cast-people'
    || s.length === 1 && s[0] === 'contact-sheets'
    || s.length === 3 && s[0] === 'jobs' && s[2] === 'wait';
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

export async function handleJourneyRequest(request: Request, s: string[], context: JourneyContext, requestId: string): Promise<Response> {
  try {
    if (!isJourneyRoute(s)) throw new DomainError('RESOURCE_NOT_FOUND', 'Journey operation not found.', 404);
    if (request.method !== 'GET') throw new DomainError('METHOD_NOT_ALLOWED', 'Journey reads use GET.', 405);
    const url = new URL(request.url);
    if (s[0] === 'journey') { const q = query(url, ['q', 'limit']); return json(await findProject(context, { q: q.text('q'), limit: q.int('limit') }), requestId); }
    if (s[0] === 'projects') { query(url, []); return json(await projectStatus(context, { project_id: s[1] }), requestId); }
    if (s[0] === 'workspaces' && s[2] === 'people') {
      const q = query(url, ['role_id', 'q', 'fits_role', 'limit']);
      return json(await findPeople(context, { workspace_id: s[1], role_id: q.id('role_id'), q: q.text('q'), fits_role: q.bool('fits_role'), limit: q.int('limit') }), requestId);
    }
    if (s[0] === 'workspaces') { const q = query(url, ['lane', 'since']); return json(await reviewDigest(context, { workspace_id: s[1], lane: q.text('lane'), since: q.text('since', 40) }), requestId); }
    if (s[0] === 'cast-people') { const q = query(url, ['workspace_id']); return json(await viewPerson(context, { candidate_id: s[1], workspace_id: q.id('workspace_id') }), requestId); }
    if (s[0] === 'contact-sheets') {
      const q = query(url, ['workspace_id', 'lane', 'role_id', 'candidate_ids', 'candidate_id']);
      return json(await contactSheet(context, { workspace_id: q.id('workspace_id'), lane: q.text('lane'), role_id: q.id('role_id'), candidate_ids: q.ids('candidate_ids'), candidate_id: q.id('candidate_id') }), requestId);
    }
    const q = query(url, ['wait_seconds']);
    return json(await waitForJob(context, { job_id: s[1], wait_seconds: q.int('wait_seconds') }), requestId);
  } catch (error) { return failure(error, requestId); }
}
