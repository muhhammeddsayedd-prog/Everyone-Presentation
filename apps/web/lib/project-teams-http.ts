import { DomainError, parseTeamProjectIds, type Actor, type ProjectTeamOperations } from '@eps/domain';
import { failure, json } from './http';
import { fetchGooglePicture } from './user-profile';

/* Project teams on the Projects page folders and other people's profiles, view only (m53). The same handlers serve the
   signed-in HTTP route and MCP.
     GET /project-teams?project_ids=a,b,c          list_project_teams
     GET /people/{principal_id}/profile            get_person_profile
     GET /people/{principal_id}/profile/photo?v=   the photo image (display only, not a tool) */
export function isProjectTeamsRoute(segments: string[]) {
  return (segments.length === 1 && segments[0] === 'project-teams')
    || (segments[0] === 'people' && segments[2] === 'profile' && (segments.length === 3 || (segments.length === 4 && segments[3] === 'photo')));
}

const IMAGE_HEADERS = { 'Content-Type': 'image/webp', 'Cache-Control': 'private, max-age=300', Vary: 'Cookie', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" };

export async function handleProjectTeamsRequest(request: Request, segments: string[], actor: Actor, teams: ProjectTeamOperations, context: { requestId: string },
  googlePicture: (url: string) => Promise<Uint8Array | null> = fetchGooglePicture) {
  try {
    if (!isProjectTeamsRoute(segments)) throw new DomainError('RESOURCE_NOT_FOUND', 'Team operation not found.', 404);
    if (request.method !== 'GET') throw new DomainError('METHOD_NOT_ALLOWED', 'Teams and profiles are read only; use GET.', 405);
    const query = new URL(request.url).searchParams;
    if (segments[0] === 'project-teams') {
      if ([...query.keys()].some(key => key !== 'project_ids') || query.getAll('project_ids').length !== 1) throw new DomainError('INVALID_REQUEST', 'Send only project_ids.', 400);
      return json(await teams.listProjectTeams(actor, parseTeamProjectIds(query.get('project_ids'))), context.requestId);
    }
    const principalId = segments[1]!;
    if (segments.length === 3) {
      if (query.size) throw new DomainError('INVALID_REQUEST', 'A profile does not accept query parameters.', 400);
      return json(await teams.getPersonProfile(actor, principalId), context.requestId);
    }
    // ?v=<photo_version> only busts the browser cache.
    if ([...query.keys()].some(key => key !== 'v') || (query.get('v')?.length ?? 0) > 64) throw new DomainError('INVALID_REQUEST', 'The profile photo accepts only a version marker.', 400);
    const photo = await teams.getPersonProfilePhoto(actor, principalId);
    if (photo) return new Response(Buffer.from(photo.bytes), { headers: IMAGE_HEADERS });
    const profile = await teams.getPersonProfile(actor, principalId);
    const google = profile.google_picture_url ? await googlePicture(profile.google_picture_url) : null;
    if (google) return new Response(Buffer.from(google), { headers: IMAGE_HEADERS });
    throw new DomainError('RESOURCE_NOT_FOUND', 'No profile photo is set.', 404);
  } catch (error) { return failure(error, context.requestId); }
}
