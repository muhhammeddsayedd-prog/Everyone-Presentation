import { DomainError, type Actor } from '@eps/domain';
import { json, NO_STORE, readBoundedBody, readJson } from './http';

export interface MediaPlaybackOperations {
  playMedia(actor: Actor, assetId: string): Promise<unknown>;
}

export function isMediaPlaybackRoute(segments: string[]) {
  return segments.length === 3 && segments[0] === 'media' && segments[2] === 'playback';
}

/** The caller supplies its verified actor. Playback accepts only the resource ID;
 * neither a fetch destination nor an alternative principal is client input. */
export async function handleMediaPlaybackRequest(request: Request, segments: string[], actor: Actor,
  service: MediaPlaybackOperations, requestId: string) {
  if (!isMediaPlaybackRoute(segments) || request.method !== 'POST') {
    throw new DomainError('RESOURCE_NOT_FOUND', 'No matching media playback operation.', 404);
  }
  const assetId = segments[1];
  if (!assetId || assetId.length > 200 || /[\\/\p{C}?#%]/u.test(assetId) || ['.', '..'].includes(assetId)) {
    throw new DomainError('INVALID_REQUEST', 'Provide a bounded resource identifier.', 400);
  }
  if (new URL(request.url).searchParams.size) {
    throw new DomainError('INVALID_REQUEST', 'Media playback does not accept query parameters.', 400);
  }
  // The published operation has no requestBody. A zero-byte bound also rejects
  // an unadvertised or misleading Content-Length without buffering its payload.
  await readBoundedBody(request, 0);
  return json(await service.playMedia(actor, assetId), requestId);
}

/** c17 (C6): POST /api/v1/media/sign {frames?: id[], photos?: id[]} (1-100 in all) -> short-lived signed Storage links,
 * so a page's pictures load straight from Storage. Each id is authorized as the caller (cast.read); ids the caller
 * cannot see come back under `missing`. Links are never cached here (no-store); they expire after 6 hours. */
export interface MediaSignOperations {
  frames(actor: Actor, ids: readonly string[]): Promise<{ data: { asset_id: string; url: string; expires_at: string }[]; missing: string[] }>;
  photos(actor: Actor, ids: readonly string[]): Promise<{ data: { asset_id: string; url: string; expires_at: string }[]; missing: string[] }>;
}
export function isMediaSignRoute(segments: string[]) { return segments.length === 2 && segments[0] === 'media' && segments[1] === 'sign'; }
const SIGN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
export async function handleMediaSignRequest(request: Request, actor: Actor, service: MediaSignOperations, requestId: string) {
  if (request.method !== 'POST') throw new DomainError('METHOD_NOT_ALLOWED', 'Use POST to sign pictures.', 405);
  if (new URL(request.url).searchParams.size) throw new DomainError('INVALID_REQUEST', 'Picture signing does not accept query parameters.', 400);
  const body = await readJson(request, 16 * 1024) as unknown;
  const invalid = (): never => { throw new DomainError('INVALID_REQUEST', 'Send {frames, photos}: 1-100 picture ids in all.', 400); };
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(key => !['frames', 'photos'].includes(key))) invalid();
  const list = (value: unknown) => value === undefined ? [] : Array.isArray(value) && value.every(item => typeof item === 'string' && SIGN_ID.test(item)) ? value as string[] : invalid();
  const frames = [...new Set(list((body as Record<string, unknown>).frames))]; const photos = [...new Set(list((body as Record<string, unknown>).photos))];
  if (frames.length + photos.length < 1 || frames.length + photos.length > 100) invalid();
  const [signedFrames, signedPhotos] = await Promise.all([frames.length ? service.frames(actor, frames) : { data: [], missing: [] }, photos.length ? service.photos(actor, photos) : { data: [], missing: [] }]);
  return Response.json({ request_id: requestId, data: [...signedFrames.data.map(row => ({ kind: 'frame', ...row })), ...signedPhotos.data.map(row => ({ kind: 'photo', ...row }))],
    missing: [...signedFrames.missing.map(asset_id => ({ kind: 'frame', asset_id })), ...signedPhotos.missing.map(asset_id => ({ kind: 'photo', asset_id }))] }, { headers: NO_STORE });
}
