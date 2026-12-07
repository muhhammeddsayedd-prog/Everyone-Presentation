import { DomainError, parseFolderView, parseProjectFolderPatch, parseProjectFolderQuery, parseProjectGroupCreate, parseProjectGroupPatch, parseProjectLabelChange,
  type Actor, type MutationContext, type ProjectFolderOperations } from '@eps/domain';
import { failure, json, readJson, NO_STORE } from './http';

/* Project folders and group folders (m42) under /api/v1. The same handler serves the signed-in HTTP route and MCP.
     GET   /project-folders                list_project_folders   ?q&view&group_id&scope&cursor&limit&label&project_id
     PATCH /projects/{project_id}/folder   update_project_folder  colour, pin, archive, group, reorder
     POST  /projects/{project_id}/labels   set_project_label      m68: add or take off the 'test' label
     GET   /project-groups                 list_project_groups    ?view
     POST  /project-groups                 create_project_group (201)
     PATCH /project-groups/{group_id}      update_project_group   rename, colour, archive, reorder */
export function isProjectFoldersRoute(s: string[]): boolean {
  return s.length === 1 && (s[0] === 'project-folders' || s[0] === 'project-groups')
    || s.length === 2 && s[0] === 'project-groups'
    || s.length === 3 && s[0] === 'projects' && (s[2] === 'folder' || s[2] === 'labels');
}

export async function handleProjectFoldersRequest(request: Request, s: string[], actor: Actor, folders: ProjectFolderOperations, context: MutationContext & { requestId: string }) {
  try {
    if (!isProjectFoldersRoute(s)) throw new DomainError('RESOURCE_NOT_FOUND', 'This folder operation is unavailable.', 404);
    if (s.some(part => !part || part.length > 200)) throw new DomainError('INVALID_REQUEST', 'Use bounded resource identifiers.', 400);
    const method = request.method; const params = new URL(request.url).searchParams;
    const noQuery = () => { if (params.size) throw new DomainError('INVALID_REQUEST', 'This folder operation does not accept query parameters.', 400); };
    if (s[0] === 'project-folders') {
      if (method !== 'GET') throw new DomainError('METHOD_NOT_ALLOWED', 'Use GET to list project folders.', 405);
      const page = await folders.listProjectFolders(actor, parseProjectFolderQuery(params));
      return Response.json({ request_id: context.requestId, ...page }, { headers: NO_STORE });
    }
    if (s[0] === 'projects' && s[2] === 'labels') {
      noQuery();
      if (method !== 'POST') throw new DomainError('METHOD_NOT_ALLOWED', 'Use POST to change a project label.', 405);
      if (!folders.setProjectLabel) throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Project labels are not available yet. Projects are unchanged.', 503);
      return json(await folders.setProjectLabel(actor, s[1], parseProjectLabelChange(await readJson(request)), context), context.requestId);
    }
    if (s[0] === 'projects') {
      noQuery();
      if (method !== 'PATCH') throw new DomainError('METHOD_NOT_ALLOWED', 'Use PATCH to change a project folder.', 405);
      return json(await folders.updateProjectFolder(actor, s[1], parseProjectFolderPatch(await readJson(request), s[1]), context), context.requestId);
    }
    if (s.length === 1) {
      if (method === 'GET') {
        const page = await folders.listProjectGroups(actor, parseFolderView(params));
        return Response.json({ request_id: context.requestId, ...page }, { headers: NO_STORE });
      }
      noQuery();
      if (method === 'POST') return json(await folders.createProjectGroup(actor, parseProjectGroupCreate(await readJson(request)), context), context.requestId, 201);
      throw new DomainError('METHOD_NOT_ALLOWED', 'Use GET or POST for project groups.', 405);
    }
    noQuery();
    if (method === 'PATCH') return json(await folders.updateProjectGroup(actor, s[1], parseProjectGroupPatch(await readJson(request), s[1]), context), context.requestId);
    throw new DomainError('METHOD_NOT_ALLOWED', 'Use PATCH to change a project group.', 405);
  } catch (error) { return failure(error, context.requestId); }
}
