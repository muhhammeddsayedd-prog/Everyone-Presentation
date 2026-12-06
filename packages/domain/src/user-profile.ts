import { DomainError, type Actor, type MutationContext } from './types.ts';

/* The signed-in user's own profile (cycle 13, m51): the names and work details they choose to show and a small photo.
   Before the first save it reads as the Google sign-in details, so the Profile page is filled automatically; every
   field stays editable. Read and changed only by that user through the UI, the API or MCP. It never grants anything.
   (Talent profiles are a different thing: see profile.ts.) */

export const USER_PROFILE_TEXT_FIELDS = { display_name: 80, full_name: 120, job_title: 80, department: 80, phone: 40, location: 80, bio: 600 } as const;
export type UserProfileTextField = keyof typeof USER_PROFILE_TEXT_FIELDS;
const PHONE = /^[+0-9 ()./-]{3,40}$/u;
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}(?::\d{2})?)$/u;
const GOOGLE_PICTURE = /^https:\/\/[a-z0-9-]+\.googleusercontent\.com\/[A-Za-z0-9._~/=+%-]{1,1500}$/u;
/** The stored photo: the server-made WebP derivative. */
export const PROFILE_PHOTO_SIZE = 512;
export const PROFILE_PHOTO_MAX_STORED_BYTES = 400_000;
/** The largest image a person may pick (it is decoded and re-encoded before it is stored). */
export const PROFILE_PHOTO_MAX_UPLOAD_BYTES = 2 * 1024 * 1024;

export interface UserProfile {
  display_name: string | null;
  full_name: string | null;
  job_title: string | null;
  department: string | null;
  phone: string | null;
  location: string | null;
  bio: string | null;
  /** From the sign-in account; read-only here. */
  email: string | null;
  provider: string | null;
  last_sign_in_at: string | null;
  /** The Google profile picture, shown (through the app) until the user sets their own photo. */
  google_picture_url: string | null;
  has_photo: boolean;
  photo_updated_at: string | null;
  /** True until the first save: the names come from the Google sign-in. */
  is_prefilled: boolean;
  /** 0 before the first save. */
  row_version: number;
  updated_at: string | null;
}
export type UserProfilePatch = { row_version: number; remove_photo?: true } & Partial<Record<UserProfileTextField, string | null>>;
export interface UserProfilePhotoInput { row_version: number; image: Uint8Array }
export interface UserProfilePhoto { bytes: Uint8Array; photo_updated_at: string }
export interface UserProfileOperations {
  getUserProfile(actor: Actor): Promise<UserProfile>;
  updateUserProfile(actor: Actor, input: UserProfilePatch, context?: MutationContext): Promise<UserProfile>;
  /** `image` is the processed WebP derivative (see the web layer's profile photo processing). */
  setUserProfilePhoto(actor: Actor, input: UserProfilePhotoInput, context?: MutationContext): Promise<UserProfile>;
  getUserProfilePhoto(actor: Actor): Promise<UserProfilePhoto | null>;
}

function invalid(message = 'Profile changes do not match the operation contract.'): never { throw new DomainError('INVALID_REQUEST', message, 400); }
function plain(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
}
const LABEL: Record<UserProfileTextField, string> = { display_name: 'the display name', full_name: 'the full name', job_title: 'the job title', department: 'the department', phone: 'the phone number', location: 'the location', bio: 'the bio' };

/** Trims a text field; blank becomes null (cleared). The bio may hold line breaks; other fields are one line. */
export function cleanProfileText(field: UserProfileTextField, value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== 'string') invalid(`Use text for ${LABEL[field]}.`);
  const text = value.trim();
  if (!text) return null;
  if ([...text].length > USER_PROFILE_TEXT_FIELDS[field]) invalid(`Keep ${LABEL[field]} to ${USER_PROFILE_TEXT_FIELDS[field]} characters.`);
  // eslint-disable-next-line no-control-regex
  if (field === 'bio' ? /[\u0001-\u0009\u000b-\u001f\u007f]/u.test(text) : /[\u0000-\u001f\u007f]/u.test(text)) invalid(`Remove control characters from ${LABEL[field]}.`);
  if (field === 'phone' && !PHONE.test(text)) invalid('Use digits, spaces and + ( ) . / - for the phone number.');
  return text;
}

export function parseUserProfilePatch(value: unknown): UserProfilePatch {
  const fields = Object.keys(USER_PROFILE_TEXT_FIELDS) as UserProfileTextField[];
  if (!plain(value) || Object.keys(value).some(key => key !== 'row_version' && key !== 'remove_photo' && !fields.includes(key as UserProfileTextField))) invalid();
  if (!Number.isSafeInteger(value.row_version) || (value.row_version as number) < 0) invalid('Provide the profile row_version you read (0 before the first save).');
  if (Object.keys(value).length < 2) invalid('Say what changed.');
  const patch: UserProfilePatch = { row_version: value.row_version as number };
  for (const field of fields) if (Object.hasOwn(value, field)) patch[field] = cleanProfileText(field, value[field]);
  if (Object.hasOwn(value, 'remove_photo')) { if (value.remove_photo !== true) invalid('Use remove_photo: true to remove the photo.'); patch.remove_photo = true; }
  return patch;
}

/** The JSON body of a photo upload (HTTP and MCP): the image as base64 and the row_version read. */
export function parseUserProfilePhotoInput(value: unknown): UserProfilePhotoInput {
  if (!plain(value) || Object.keys(value).some(key => key !== 'row_version' && key !== 'image_base64')) invalid('Send row_version and image_base64.');
  if (!Number.isSafeInteger(value.row_version) || (value.row_version as number) < 0) invalid('Provide the profile row_version you read (0 before the first save).');
  const encoded = value.image_base64;
  if (typeof encoded !== 'string' || !encoded || encoded.length > Math.ceil(PROFILE_PHOTO_MAX_UPLOAD_BYTES / 3) * 4 + 4 || !/^[A-Za-z0-9+/]+={0,2}$/u.test(encoded)) {
    throw new DomainError('VALIDATION_FAILED', 'Choose a PNG, JPEG or WebP image up to 2 MB.', 400);
  }
  const image = Uint8Array.from(Buffer.from(encoded, 'base64'));
  if (!image.length || image.length > PROFILE_PHOTO_MAX_UPLOAD_BYTES) throw new DomainError('VALIDATION_FAILED', 'Choose a PNG, JPEG or WebP image up to 2 MB.', 400);
  return { row_version: value.row_version as number, image };
}

const bad = (): never => { throw new DomainError('CENTRAL_RESPONSE_INVALID', 'The profile did not match its published contract.', 503); };
function stamp(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' || !STAMP.test(value) || !Number.isFinite(Date.parse(value))) bad();
  return value as string;
}
function text(value: unknown, max: number): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string' || !value || [...value].length > max) bad();
  return value as string;
}

const DTO_KEYS = ['display_name', 'full_name', 'job_title', 'department', 'phone', 'location', 'bio', 'email', 'provider', 'last_sign_in_at', 'google_picture_url', 'has_photo', 'photo_updated_at', 'is_prefilled', 'row_version', 'updated_at'];
/** Strict projection of the stored record (central RPC or fixture file). */
export function userProfileDto(value: unknown): UserProfile {
  if (!plain(value) || Object.keys(value).length !== DTO_KEYS.length || DTO_KEYS.some(key => !Object.hasOwn(value, key))) bad();
  const row = value as Record<string, unknown>;
  if (typeof row.has_photo !== 'boolean' || typeof row.is_prefilled !== 'boolean' || !Number.isSafeInteger(row.row_version) || (row.row_version as number) < 0
    || row.is_prefilled !== (row.row_version === 0)) bad();
  const picture = row.google_picture_url;
  if (picture !== null && (typeof picture !== 'string' || !GOOGLE_PICTURE.test(picture))) bad();
  const photoAt = stamp(row.photo_updated_at);
  if ((photoAt !== null) !== row.has_photo) bad();
  return {
    display_name: text(row.display_name, 80), full_name: text(row.full_name, 120), job_title: text(row.job_title, 80), department: text(row.department, 80),
    phone: text(row.phone, 40), location: text(row.location, 80), bio: text(row.bio, 600), email: text(row.email, 320), provider: text(row.provider, 40),
    last_sign_in_at: stamp(row.last_sign_in_at), google_picture_url: picture as string | null, has_photo: row.has_photo as boolean, photo_updated_at: photoAt,
    is_prefilled: row.is_prefilled as boolean, row_version: row.row_version as number, updated_at: stamp(row.updated_at),
  };
}

/** The sign-in details a fresh profile starts from (central SQL reads them from the auth account). */
export interface UserProfileSeed { name: string | null; email: string | null; provider: string | null; picture: string | null; last_sign_in_at: string | null }
export function seededUserProfile(seed: UserProfileSeed): UserProfile {
  return { display_name: seed.name, full_name: seed.name, job_title: null, department: null, phone: null, location: null, bio: null, email: seed.email,
    provider: seed.provider, last_sign_in_at: seed.last_sign_in_at, google_picture_url: seed.picture, has_photo: false, photo_updated_at: null,
    is_prefilled: true, row_version: 0, updated_at: null };
}

/** Applies a parsed patch (fixture store and tests; central SQL mirrors these rules). */
export function applyUserProfilePatch(current: UserProfile, patch: UserProfilePatch, at: string): UserProfile {
  if (patch.row_version !== current.row_version) throw new DomainError('STALE_RESOURCE_VERSION', 'Your profile changed in another tab. Reload and try again.', 409, { current_row_version: current.row_version });
  const next: UserProfile = { ...current, is_prefilled: false, row_version: current.row_version + 1, updated_at: at };
  for (const field of Object.keys(USER_PROFILE_TEXT_FIELDS) as UserProfileTextField[]) if (Object.hasOwn(patch, field)) next[field] = patch[field] ?? null;
  if (patch.remove_photo && current.row_version > 0) { next.has_photo = false; next.photo_updated_at = null; }
  return next;
}
