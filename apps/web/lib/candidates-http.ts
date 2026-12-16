import { CANDIDATE_BATCH_MAX, DomainError, type Actor, type CandidateBatchSearch, type CandidateCreate, type CandidatePatch, type CandidateConfirmation,
  type CandidateSearch, type DuplicateResolution, type FrameSelection, type MutationContext, type NameAliasCreate,
  type MediaRepairApply, type WorkspaceCandidateCreate, type WorkspaceCandidatePatch } from '@eps/domain';
import type { getCandidatesService } from './candidates';
import { json, NO_STORE, readJson } from './http';
import { validateContract } from './validation';
import type { FrameExtractionInput,CandidateSupportArchive } from '@eps/domain';

export type CandidatesOperations = Awaited<ReturnType<typeof getCandidatesService>>;
export function isCandidatesRoute(s: string[]) {
  return s[0] === 'candidates' || s[0] === 'candidate-media' && s.length === 3 && s[2] === 'frames' || s[0] === 'candidate-media' && s.length === 1
    || s[0] === 'workspace-candidates' || s[0] === 'workspaces' && s.length === 3 && ['candidates', 'candidate-uploads', 'media-repairs', 'role-fits'].includes(s[2])
    || s[0] === 'cast-filter-options' && s.length === 1
    || s[0] === 'cast-intake' && s.length === 2
    || s[0] === 'candidate-photo-uploads' && (s.length === 1 || s.length === 2 || s.length === 3 && ['complete', 'cancel'].includes(s[2]))
    || s[0] === 'roles' && s.length === 3 && s[2] === 'candidate-filters'
    || s[0] === 'candidate-support' && s.length === 3 && s[2] === 'archive'
    || s[0] === 'candidate-photos' && s.length === 3 && s[2] === 'content'
    || s[0] === 'candidate-media' && s.length === 4 && s[2] === 'frames' && s[3] === 'extract';
}
const invalid = (field?: string, hint?: string): never => { throw new DomainError('INVALID_REQUEST', field ? `${field}: ${hint ?? 'is not a supported candidate filter or is too long.'}` : 'Provide supported candidate filters and bounded resource identifiers.', 400,
  field ? { fields: [{ path: '/' + field, keyword: 'format', message: hint ?? 'is not a supported candidate filter or is too long.' }] } : {}); };
const FACETS_HINT = 'facets must be a JSON object of value lists using get_candidate_facets keys, e.g. {"playing_age":["age_35_44"],"stated_gender":["male"]}. age_or_range is its own filter, not a facet.';
function search(url: URL, candidates: boolean): CandidateSearch {
  const result: Record<string, unknown> = {};
  const text = ['cursor', ...(candidates ? ['q','workspace_id','role_id','age_or_range','stated_gender','height_measurements','language','accent','skill','city','previous_project_role','classification'] : [])];
  for (const [key, value] of url.searchParams) {
    if (url.searchParams.getAll(key).length !== 1 || value.length > (key === 'cursor' || key === 'facets' ? 4000 : 500)) invalid(key, 'is given more than once or is too long.');
    // A4: facet filters arrive as one JSON object {facet:[values]}; the domain parser validates keys and values.
    if (candidates && key === 'facets') { try { result.facets = JSON.parse(value); } catch { invalid('facets', FACETS_HINT); } continue; }
    if (text.includes(key)) result[key] = value;
    else if (key === 'limit' && /^[1-9][0-9]*$/u.test(value) && Number(value) <= 100) result.limit = Number(value);
    else if (candidates && key === 'include_unknown' && ['true','false'].includes(value)) result.include_unknown = value === 'true';
    else if (candidates && key === 'review_status' && ['reviewed','unreviewed'].includes(value)) result.review_status = value;
    else if (candidates && key === 'facet_include_unknown' && ['true','false'].includes(value)) result.facet_include_unknown = value === 'true';
    else if (candidates && (key === 'fits_any_role' || key === 'show_all' || key === 'exact_age_only' || key === 'age_reliability') && ['true','false'].includes(value)) result[key] = value === 'true';
    else invalid(key);
  }
  return result as CandidateSearch;
}
export async function handleCandidatesRequest(request: Request, s: string[], actor: Actor, service: CandidatesOperations, context: MutationContext & { requestId: string }) {
  if (!isCandidatesRoute(s) || s.some(part => !part || part.length > 200)) invalid();
  const method = request.method; const url = new URL(request.url);
  const body = async <T,>(schema: string) => validateContract<T>(schema, await readJson(request));
  const paged = (value: { data: unknown; page: unknown }) => Response.json({ request_id: context.requestId, ...value }, { headers: NO_STORE });
  // c17 (m79): a list of up to 100 names in one call; more is 413 (split the list), before the schema check. POST takes a JSON
  // body; GET /candidates?names=<JSON list> is the same search (MCP search_candidates / find_people names travel that way).
  const batch = async (raw: unknown) => {
    const names = raw && typeof raw === 'object' ? (raw as { names?: unknown }).names : undefined;
    if (Array.isArray(names) && names.length > CANDIDATE_BATCH_MAX)
      throw new DomainError('PAYLOAD_TOO_LARGE', `At most ${CANDIDATE_BATCH_MAX} names per call. Split the list.`, 413, { maximum: CANDIDATE_BATCH_MAX, received: names.length });
    const result = await service.searchCandidatesBatch(actor, validateContract<CandidateBatchSearch>('CandidateBatchSearch', raw));
    return Response.json({ request_id: context.requestId, ...result }, { headers: NO_STORE });
  };
  // c18 Bring in cast: a dropped folder's listing (paths, sizes, fingerprints; up to 5000 files) checked against the
  // library before anything uploads. Read only; the domain parser validates the body.
  if (s[0] === 'cast-intake' && s[1] === 'check' && method === 'POST') {
    if (url.search) invalid();
    return Response.json({ request_id: context.requestId, data: await service.checkCastIntake(actor, await readJson(request, 4 * 1024 * 1024)) }, { headers: NO_STORE });
  }
  // c18: after the sorting screen, create the new people and add people without tapes to the project (repeatable with
  // the same batch_id); then each photo is reserved, PUT straight to Storage and completed; a batch's uploads by id.
  if (s[0] === 'cast-intake' && s[1] === 'start' && method === 'POST') {
    if (url.search) invalid();
    return Response.json({ request_id: context.requestId, data: await service.startCastIntake(actor, await readJson(request, 1024 * 1024), context) }, { headers: NO_STORE });
  }
  // c18 upload speed: the caller's own expired photo reservations and their files removed; library photos of the people
  // a folder names fingerprinted by the browser (targets, then the hashes; never overwrites one).
  if (s[0] === 'cast-intake' && s[1] === 'clean-leftovers' && method === 'POST') {
    if (url.search) invalid();
    return json(await service.cleanPhotoLeftovers(actor), context.requestId);
  }
  if (s[0] === 'cast-intake' && s[1] === 'fingerprint-targets' && method === 'POST') {
    if (url.search) invalid();
    return json(await service.photoFingerprintTargets(actor, await readJson(request, 64 * 1024)), context.requestId);
  }
  if (s[0] === 'cast-intake' && s[1] === 'photo-fingerprints' && method === 'POST') {
    if (url.search) invalid();
    return json(await service.setPhotoFingerprints(actor, await readJson(request, 128 * 1024)), context.requestId);
  }
  if (s[0] === 'cast-intake' && !['check', 'start', 'clean-leftovers', 'fingerprint-targets', 'photo-fingerprints'].includes(s[1]) && method === 'GET') {
    if (url.search) invalid();
    return json(await service.castIntakeStatus(actor, s[1]), context.requestId);
  }
  if (s[0] === 'candidate-photo-uploads') {
    if (url.search) invalid();
    if (s.length === 1 && method === 'POST') return json(await service.reservePhotoUpload(actor, await readJson(request), context), context.requestId, 201);
    // c18 upload speed: up to 100 reservations or completions per call, each with its own idempotency_key; per-item results.
    if (s.length === 2 && s[1] === 'batch' && method === 'POST') return json((await service.reservePhotoUploads(actor, await readJson(request, 512 * 1024), context)).data, context.requestId);
    if (s.length === 2 && s[1] === 'complete-batch' && method === 'POST') return json((await service.completePhotoUploads(actor, await readJson(request, 64 * 1024), context)).data, context.requestId);
    if (s.length === 2 && method === 'GET') return json(await service.getPhotoUpload(actor, s[1]), context.requestId);
    if (s.length === 3 && s[2] === 'complete' && method === 'POST') return json(await service.completePhotoUpload(actor, s[1], context), context.requestId);
    if (s.length === 3 && s[2] === 'cancel' && method === 'POST') return json(await service.cancelPhotoUpload(actor, s[1], context), context.requestId);
  }
  if (s[0] === 'candidates' && s.length === 2 && s[1] === 'search-batch' && method === 'POST') {
    if (url.search) invalid();
    return batch(await readJson(request, 256 * 1024));
  }
  if (s[0] === 'candidates' && s.length === 1 && method === 'GET' && url.searchParams.has('names')) return batch(batchQuery(url));
  // c17 (m80): many profiles, or their videos, in one call (?ids= / ?candidate_ids=, up to 100, comma-separated).
  if (s[0] === 'candidates' && s.length === 1 && method === 'GET' && url.searchParams.has('ids')) {
    const result = await service.getCandidates(actor, idList(url, 'ids'));
    return Response.json({ request_id: context.requestId, data: result.data, page: { next_cursor: null }, missing: result.missing }, { headers: NO_STORE });
  }
  if (s[0] === 'candidate-media' && s.length === 1 && method === 'GET') {
    const result = await service.getCandidatesMedia(actor, idList(url, 'candidate_ids'));
    return Response.json({ request_id: context.requestId, ...result }, { headers: NO_STORE });
  }
  if (s[0] === 'candidates' && s.length === 1 && method === 'GET') return paged(await service.searchCandidates(actor, search(url, true)));
  // m38: how up to 100 people fit every open role of a project (?candidate_ids=a,b,…).
  if (s[0] === 'workspaces' && s[2] === 'role-fits' && method === 'GET') {
    const raw = url.searchParams.getAll('candidate_ids');
    if (raw.length !== 1 || [...url.searchParams.keys()].some(key => key !== 'candidate_ids')) invalid();
    const ids = raw[0].split(',').map(item => item.trim()).filter(Boolean);
    if (ids.length < 1 || ids.length > 100 || ids.some(item => item.length > 200)) invalid();
    return json(await service.candidateRoleFits(actor, s[1], ids), context.requestId);
  }
  if (s[0] === 'workspaces' && s[2] === 'candidates' && method === 'GET') return paged(await service.listWorkspaceCandidates(actor, s[1], search(url, false)));
  if (s[0] === 'workspaces' && s[2] === 'candidate-uploads' && method === 'GET') return paged(await service.listWorkspaceUploads(actor, s[1], search(url, false)));
  if (s[0] === 'candidates' && s.length === 3 && s[2] === 'supporting-files' && method === 'GET') return paged(await service.listCandidateSupport(actor,s[1],search(url,false)));
  if (s[0] === 'candidates' && s.length === 3 && s[2] === 'media' && method === 'GET') return paged(await service.getCandidateMedia(actor, s[1], search(url, false)));
  if (s[0] === 'candidates' && s.length === 3 && s[2] === 'duplicates' && method === 'GET') return paged(await service.findCandidateDuplicates(actor, s[1], search(url, false)));
  if (url.search) invalid();
  if (s[0] === 'cast-filter-options' && method === 'GET') return json(await service.castFilterOptions(actor), context.requestId);
  if (s[0] === 'workspaces' && s[2] === 'media-repairs' && method === 'GET') { const result = await service.suggestMediaRepairs(actor, s[1]); return Response.json({ request_id: context.requestId, ...result }, { headers: NO_STORE }); }
  if (s[0] === 'workspaces' && s[2] === 'media-repairs' && method === 'POST') return json(await service.applyMediaRepairs(actor, s[1], await body<MediaRepairApply>('MediaRepairApply'), context), context.requestId);
  if (s[0] === 'candidates' && s.length === 3 && s[2] === 'photos' && method === 'GET') return paged(await service.listCandidatePhotos(actor, s[1]));
  // Archive photos never change once stored, so a viewer's browser may keep them for a day.
  if (s[0] === 'candidate-photos' && method === 'GET') { const photo = await service.getCandidatePhotoContent(actor, s[1]); return new Response(new Uint8Array(photo.bytes), { headers: { 'Cache-Control': 'private, max-age=31536000, immutable', 'Content-Type': photo.mimeType, 'X-Content-Type-Options': 'nosniff' } }); }
  if (s[0] === 'roles' && method === 'GET') return json(await service.suggestCandidateFilters(actor, s[1]), context.requestId);
  if (s[0] === 'candidate-support' && method === 'POST') return json(await service.archiveCandidateSupport(actor,s[1],await body<CandidateSupportArchive>('CandidateSupportArchive'),context),context.requestId);
  // Package J: start (or read) the background auto-frames run for each of this person's tapes. Idempotent, no body.
  if (s[0] === 'candidates' && s.length === 3 && s[2] === 'auto-frames' && method === 'POST') return json(await service.requestAutoFrames(actor, s[1], context), context.requestId);
  if (s[0] === 'candidate-media' && s.length === 4 && method === 'POST') return json(await service.extractCandidateFrames(actor,s[1],await body<FrameExtractionInput>('FrameExtraction'),context),context.requestId,202);
  if (s[0] === 'candidates') {
    if (s.length === 1 && method === 'POST') return json(await service.createCandidate(actor, await body<CandidateCreate>('CandidateCreate'), context), context.requestId, 201);
    if (s.length === 2 && method === 'GET') return json(await service.getCandidate(actor, s[1]), context.requestId);
    if (s.length === 2 && method === 'PATCH') return json(await service.updateCandidate(actor, s[1], await body<CandidatePatch>('CandidatePatch'), context), context.requestId);
    if (s.length === 3 && s[2] === 'reviewed' && method === 'POST') return json(await service.confirmCandidateReviewed(actor, s[1], await body<CandidateConfirmation>('ConfirmReviewed'), context), context.requestId);
    if (s.length === 3 && s[2] === 'archive' && method === 'POST') return json(await service.archiveCandidate(actor, s[1], await body<{row_version:number}>('ArchiveRequest'), context), context.requestId);
    // c19 (S7): another spelling of the person's name; 201 when stored, 200 when it was already listed or is the own name.
    if (s.length === 3 && s[2] === 'name-aliases' && method === 'POST') { const added = await service.addNameAlias(actor, s[1], await body<NameAliasCreate>('NameAliasCreate'), context); return json(added, context.requestId, added.outcome === 'added' ? 201 : 200); }
    if (s.length === 4 && s[2] === 'duplicates' && s[3] === 'resolve' && method === 'POST') return json(await service.resolveCandidateDuplicate(actor, s[1], await body<DuplicateResolution>('DuplicateResolution'), context), context.requestId);
  }
  if (s[0] === 'candidate-media' && s.length === 3 && method === 'PUT') return json(await service.updateCandidateFrames(actor, s[1], await body<FrameSelection>('FrameSelection'), context), context.requestId);
  // Adding someone already in the project returns that membership (200, already_member) rather than a conflict.
  if (s[0] === 'workspaces' && s[2] === 'candidates' && method === 'POST') { const added = await service.addWorkspaceCandidate(actor, s[1], await body<WorkspaceCandidateCreate>('WorkspaceCandidateCreate'), context); return json(added, context.requestId, added.already_member ? 200 : 201); }
  if (s[0] === 'workspace-candidates') {
    if (s.length === 2 && method === 'PATCH') return json(await service.updateWorkspaceCandidate(actor, s[1], await body<WorkspaceCandidatePatch>('WorkspaceCandidatePatch'), context), context.requestId);
    if (s.length === 3 && s[2] === 'remove' && method === 'POST') return json(await service.removeWorkspaceCandidate(actor, s[1], await body<{row_version:number}>('ArchiveRequest'), context), context.requestId);
  }
  throw new DomainError('RESOURCE_NOT_FOUND', 'This candidate operation is unavailable.', 404);
}

/** c17: GET /candidates?names=<JSON list>&workspace_id&role_id&max_options as the list search body (nothing else may be combined). */
function batchQuery(url: URL): Record<string, unknown> {
  const keys = [...url.searchParams.keys()];
  if (keys.length !== new Set(keys).size || keys.some(key => !['names', 'workspace_id', 'role_id', 'max_options'].includes(key))) invalid();
  const text = url.searchParams.get('names') ?? '';
  if (text.length > 100_000) invalid();
  let names: unknown;
  try { names = JSON.parse(text); } catch { invalid(); }
  const raw: Record<string, unknown> = { names };
  for (const key of ['workspace_id', 'role_id'] as const) { const value = url.searchParams.get(key); if (value) raw[key] = value; }
  const most = url.searchParams.get('max_options');
  if (most) { if (!/^[0-9]{1,2}$/u.test(most)) invalid(); raw.max_options = Number(most); }
  return raw;
}

/** c17 (m80): ?key=a,b,c (1-100 ids) and nothing else. */
function idList(url: URL, key: string): string[] {
  const keys = [...url.searchParams.keys()];
  if (keys.length !== 1 || keys[0] !== key) invalid();
  const ids = (url.searchParams.get(key) ?? '').split(',').map(item => item.trim()).filter(Boolean);
  if (ids.length < 1 || ids.length > 100 || ids.some(item => item.length > 64)) invalid(key, 'give 1 to 100 comma-separated profile ids.');
  return ids;
}
