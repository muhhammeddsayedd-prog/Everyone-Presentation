import { DomainError, parseCopyCreate, parseCopyPatch, parseCopySlotsSet, parseCopyUngroup, parseSlidesHiddenSet, type Actor, type CopyOperations,
  type MutationContext } from '@eps/domain';
import { failure, json, readJson } from './http';

/* Presentation copies (m41) under /api/v1. The same handler serves the signed-in HTTP route and MCP. Every write sends
   the WORKSPACE row_version and an Idempotency-Key; every answer carries the full active copy list.
     GET   /workspaces/{workspace_id}/copies   list_copies
     POST  /workspaces/{workspace_id}/copies   create_copy (201)
     PATCH /copies/{copy_id}                   update_copy
     PUT   /copies/{copy_id}/slots             set_copy_slots
     POST  /copies/{copy_id}/ungroup           ungroup_copy
   Hidden slides (m49), same service and fence:
     POST  /workspaces/{workspace_id}/slides/hidden   set_slides_hidden */
export function isCopiesRoute(s: string[]): boolean {
  return s[0] === 'workspaces' && s.length === 3 && s[2] === 'copies'
    || s[0] === 'workspaces' && s.length === 4 && s[2] === 'slides' && s[3] === 'hidden'
    || s[0] === 'copies' && (s.length === 2 || s.length === 3 && ['slots', 'ungroup'].includes(s[2]));
}

export async function handleCopiesRequest(request: Request, s: string[], actor: Actor, copies: CopyOperations, context: MutationContext & { requestId: string }) {
  try {
    if (!isCopiesRoute(s)) throw new DomainError('RESOURCE_NOT_FOUND', 'This copy operation is unavailable.', 404);
    if (s.some(part => !part || part.length > 200)) throw new DomainError('INVALID_REQUEST', 'Use bounded resource identifiers.', 400);
    if (new URL(request.url).search) throw new DomainError('INVALID_REQUEST', 'Copy operations do not accept query parameters.', 400);
    const method = request.method; const id = s[1];
    if (s[0] === 'workspaces' && s[2] === 'slides') {
      if (method === 'POST') return json(await copies.setSlidesHidden(actor, id, parseSlidesHiddenSet(await readJson(request)), context), context.requestId);
      throw new DomainError('METHOD_NOT_ALLOWED', 'Use POST to hide or show slides.', 405);
    }
    if (s[0] === 'workspaces') {
      if (method === 'GET') return json(await copies.listCopies(actor, id), context.requestId);
      if (method === 'POST') return json(await copies.createCopy(actor, id, parseCopyCreate(await readJson(request)), context), context.requestId, 201);
      throw new DomainError('METHOD_NOT_ALLOWED', 'Use GET or POST for a workspace\'s copies.', 405);
    }
    if (s.length === 2 && method === 'PATCH') return json(await copies.updateCopy(actor, id, parseCopyPatch(await readJson(request)), context), context.requestId);
    if (s[2] === 'slots' && method === 'PUT') return json(await copies.setCopySlots(actor, id, parseCopySlotsSet(await readJson(request)), context), context.requestId);
    if (s[2] === 'ungroup' && method === 'POST') return json(await copies.ungroupCopy(actor, id, parseCopyUngroup(await readJson(request)), context), context.requestId);
    throw new DomainError('METHOD_NOT_ALLOWED', 'This method is not supported for copies.', 405);
  } catch (error) { return failure(error, context.requestId); }
}
