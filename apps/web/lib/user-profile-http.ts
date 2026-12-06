import { DomainError, parseUserProfilePatch, parseUserProfilePhotoInput, type Actor, type MutationContext, type UserProfileOperations } from '@eps/domain';
import { failure, json, readBoundedBody } from './http';
import { fetchGooglePicture, processProfilePhoto } from './user-profile';

/* The signed-in user's own profile (m51). The same handlers serve the signed-in HTTP route and MCP. */
export function isUserProfileRoute(segments: string[]) {
  return segments[0] === 'me' && segments[1] === 'profile' && (segments.length === 2 || segments.length === 3 && segments[2] === 'photo');
}

/** Photo uploads carry the picked image as base64 inside JSON, so the body limit is larger than readJson's. */
async function readPhotoJson(request: Request) {
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') throw new DomainError('VALIDATION_ERROR', 'Use application/json.', 400);
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await readBoundedBody(request, 3 * 1024 * 1024))); }
  catch (e) { if (e instanceof DomainError) throw e; throw new DomainError('VALIDATION_ERROR', 'Malformed JSON body.', 400); }
}
async function readPatchJson(request: Request) {
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') throw new DomainError('VALIDATION_ERROR', 'Use application/json.', 400);
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await readBoundedBody(request, 16 * 1024))); }
  catch (e) { if (e instanceof DomainError) throw e; throw new DomainError('VALIDATION_ERROR', 'Malformed JSON body.', 400); }
}

const IMAGE_HEADERS = { 'Content-Type': 'image/webp', 'Cache-Control': 'private, max-age=300', Vary: 'Cookie', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox" };

export async function handleUserProfileRequest(request: Request, segments: string[], actor: Actor, profiles: UserProfileOperations, context: MutationContext & { requestId: string },
  googlePicture: (url: string) => Promise<Uint8Array | null> = fetchGooglePicture) {
  try {
    if (!isUserProfileRoute(segments)) throw new DomainError('RESOURCE_NOT_FOUND', 'Profile operation not found.', 404);
    const query = new URL(request.url).searchParams;
    if (segments.length === 2) {
      if (query.size) throw new DomainError('INVALID_REQUEST', 'Your profile does not accept query parameters.', 400);
      if (request.method === 'GET') return json(await profiles.getUserProfile(actor), context.requestId);
      if (request.method === 'PATCH') return json(await profiles.updateUserProfile(actor, parseUserProfilePatch(await readPatchJson(request)), context), context.requestId);
      throw new DomainError('METHOD_NOT_ALLOWED', 'Use GET or PATCH for your profile.', 405);
    }
    if (request.method === 'GET') {
      // ?v=<photo_updated_at> only busts the browser cache.
      if ([...query.keys()].some(key => key !== 'v') || (query.get('v')?.length ?? 0) > 64) throw new DomainError('INVALID_REQUEST', 'The profile photo accepts only a version marker.', 400);
      const photo = await profiles.getUserProfilePhoto(actor);
      if (photo) return new Response(Buffer.from(photo.bytes), { headers: IMAGE_HEADERS });
      const profile = await profiles.getUserProfile(actor);
      const google = profile.google_picture_url ? await googlePicture(profile.google_picture_url) : null;
      if (google) return new Response(Buffer.from(google), { headers: IMAGE_HEADERS });
      throw new DomainError('RESOURCE_NOT_FOUND', 'No profile photo is set.', 404);
    }
    if (request.method === 'PUT') {
      if (query.size) throw new DomainError('INVALID_REQUEST', 'The profile photo upload does not accept query parameters.', 400);
      const input = parseUserProfilePhotoInput(await readPhotoJson(request));
      return json(await profiles.setUserProfilePhoto(actor, { row_version: input.row_version, image: await processProfilePhoto(input.image) }, context), context.requestId);
    }
    throw new DomainError('METHOD_NOT_ALLOWED', 'Use GET or PUT for the profile photo.', 405);
  } catch (error) { return failure(error, context.requestId); }
}
