import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import sharp from 'sharp';
import { applyUserProfilePatch, DomainError, PROFILE_PHOTO_MAX_STORED_BYTES, PROFILE_PHOTO_SIZE, parseUserProfilePatch, seededUserProfile, userProfileDto,
  type Actor, type MutationContext, type UserProfile, type UserProfileOperations, type UserProfilePhoto, type UserProfileSeed } from '@eps/domain';

/** Decodes a picked image (PNG, JPEG or WebP, one frame), honours its orientation, crops it to a centred square and
    re-encodes it as a metadata-free WebP. Only this derivative is stored. */
export async function processProfilePhoto(bytes: Uint8Array, size = PROFILE_PHOTO_SIZE): Promise<Uint8Array> {
  const unreadable = () => new DomainError('VALIDATION_FAILED', 'Choose a PNG, JPEG or WebP image.', 400);
  let format: string | undefined;
  try {
    const meta = await sharp(bytes, { limitInputPixels: 40_000_000, animated: false, failOn: 'warning' }).metadata();
    if ((meta.pages ?? 1) !== 1) throw unreadable();
    format = meta.format;
  } catch (error) { if (error instanceof DomainError) throw error; throw unreadable(); }
  if (!['png', 'jpeg', 'webp'].includes(format ?? '')) throw unreadable();
  try {
    for (const quality of [82, 70, 55]) {
      const out = await sharp(bytes, { limitInputPixels: 40_000_000, animated: false, failOn: 'warning' }).rotate().resize(size, size, { fit: 'cover', position: 'attention' })
        .webp({ quality }).toBuffer();
      if (out.length <= PROFILE_PHOTO_MAX_STORED_BYTES) return Uint8Array.from(out);
    }
  } catch { throw unreadable(); }
  throw new DomainError('VALIDATION_FAILED', 'This image is too detailed to use as a profile photo. Try another one.', 400);
}

/* The Google profile picture is fetched by the server (only from googleusercontent.com, bounded, re-encoded), so the
   browser never calls Google and the page keeps its strict content policy. Small in-memory cache per URL. */
const GOOGLE_PICTURE = /^https:\/\/[a-z0-9-]+\.googleusercontent\.com\/[A-Za-z0-9._~/=+%-]{1,1500}$/u;
const pictureCache = new Map<string, { bytes: Uint8Array; at: number }>();
export async function fetchGooglePicture(url: string, fetcher: typeof fetch = fetch): Promise<Uint8Array | null> {
  if (!GOOGLE_PICTURE.test(url)) return null;
  const cached = pictureCache.get(url);
  if (cached && Date.now() - cached.at < 60 * 60 * 1000) return cached.bytes;
  try {
    const response = await fetcher(url, { redirect: 'error', signal: AbortSignal.timeout(5000), headers: { accept: 'image/webp,image/png,image/jpeg' } });
    if (!response.ok || !response.body) return null;
    const advertised = Number(response.headers.get('content-length') ?? 0);
    if (advertised > 2 * 1024 * 1024) return null;
    const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let length = 0;
    while (true) {
      const part = await reader.read(); if (part.done) break;
      length += part.value.byteLength; if (length > 2 * 1024 * 1024) { await reader.cancel(); return null; }
      chunks.push(part.value);
    }
    const bytes = await processProfilePhoto(Buffer.concat(chunks), 256);
    if (pictureCache.size > 200) pictureCache.delete(pictureCache.keys().next().value!);
    pictureCache.set(url, { bytes, at: Date.now() });
    return bytes;
  } catch { return null; }
}

type FixtureUser = { profile: UserProfile; photo: string | null };
type FixtureFile = { users: Record<string, FixtureUser>; replies: Record<string, { input: string; reply: UserProfile }> };
const REPLY_LIMIT = 200;

/** Development (synthetic records) only: one JSON file beside the fixture store. Same rules as central SQL (m51). */
export function createFixtureUserProfile(dataDir: string, seed: (actor: Actor) => UserProfileSeed, now: () => Date = () => new Date()): UserProfileOperations {
  const file = path.join(dataDir, 'user-profiles.json');
  let queue: Promise<unknown> = Promise.resolve();
  async function load(): Promise<FixtureFile> {
    try { const value = JSON.parse(await readFile(file, 'utf8')) as FixtureFile; return { users: value.users ?? {}, replies: value.replies ?? {} }; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { users: {}, replies: {} }; throw error; }
  }
  async function save(value: FixtureFile) {
    await mkdir(dataDir, { recursive: true });
    const temporary = `${file}.${randomBytes(8).toString('hex')}.tmp`;
    await writeFile(temporary, JSON.stringify(value), 'utf8'); await rename(temporary, file);
  }
  function serial<T>(work: () => Promise<T>): Promise<T> { const next = queue.then(work, work); queue = next.catch(() => undefined); return next; }
  const current = (state: FixtureFile, actor: Actor) => state.users[actor.principal_id]?.profile ?? seededUserProfile(seed(actor));
  function keyOf(context?: MutationContext) {
    const key = context?.idempotencyKey;
    if (typeof key !== 'string' || key.length < 16 || key.length > 200) throw new DomainError('IDEMPOTENCY_KEY_REQUIRED', 'Provide a stable Idempotency-Key between 16 and 200 characters.', 400);
    return key;
  }
  async function mutate(actor: Actor, operation: string, body: string, context: MutationContext | undefined, change: (state: FixtureFile) => { profile: UserProfile; photo: string | null }) {
    const key = keyOf(context);
    return serial(async () => {
      const state = await load(); const replyKey = `${actor.principal_id}:${operation}:${key}`;
      const replay = state.replies[replyKey];
      if (replay) { if (replay.input !== body) throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'This key was used with different input.', 409); return replay.reply; }
      const next = change(state); const saved = userProfileDto(next.profile);
      state.users[actor.principal_id] = { profile: saved, photo: next.photo }; state.replies[replyKey] = { input: body, reply: saved };
      const keys = Object.keys(state.replies); for (const old of keys.slice(0, Math.max(0, keys.length - REPLY_LIMIT))) delete state.replies[old];
      await save(state);
      return saved;
    });
  }
  return {
    async getUserProfile(actor) { return userProfileDto(current(await load(), actor)); },
    updateUserProfile(actor, input, context) {
      const patch = parseUserProfilePatch(input);
      return mutate(actor, 'update', JSON.stringify(patch), context, state => {
        const next = applyUserProfilePatch(current(state, actor), patch, now().toISOString());
        return { profile: next, photo: patch.remove_photo ? null : state.users[actor.principal_id]?.photo ?? null };
      });
    },
    setUserProfilePhoto(actor, input, context) {
      if (!(input.image instanceof Uint8Array) || !input.image.length || input.image.length > PROFILE_PHOTO_MAX_STORED_BYTES) throw new DomainError('VALIDATION_FAILED', 'The processed profile photo is too large.', 400);
      const encoded = Buffer.from(input.image).toString('base64');
      return mutate(actor, 'photo', JSON.stringify({ row_version: input.row_version, image_sha256: createHash('sha256').update(encoded).digest('hex') }), context, state => {
        const at = now().toISOString(); const base = current(state, actor);
        if (input.row_version !== base.row_version) throw new DomainError('STALE_RESOURCE_VERSION', 'Your profile changed in another tab. Reload and try again.', 409, { current_row_version: base.row_version });
        return { profile: { ...base, has_photo: true, photo_updated_at: at, is_prefilled: false, row_version: base.row_version + 1, updated_at: at }, photo: encoded };
      });
    },
    async getUserProfilePhoto(actor): Promise<UserProfilePhoto | null> {
      const user = (await load()).users[actor.principal_id];
      if (!user?.photo || !user.profile.photo_updated_at) return null;
      return { bytes: Uint8Array.from(Buffer.from(user.photo, 'base64')), photo_updated_at: user.profile.photo_updated_at };
    },
  };
}
