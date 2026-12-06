import { DomainError, type Actor } from './types.ts';

/* Project teams on the Projects page folders and other people's profiles, view only (cycle 13, m53).
   A team is the project's creator plus the people invited to it; accounts enrolled through the organisation's email
   domain are left out, because every one of them is on every project. A profile is readable when the caller shares an
   active project with that person, or both are organisation members. Display only; nothing here grants anything. */

export const TEAM_PROJECT_LIMIT = 100;
export const TEAM_MEMBER_LIMIT = 50;
const ID = /^[A-Za-z0-9._:-]{1,200}$/u;
const VERSION = /^(?:google|\d{20})$/u;
const GOOGLE_PICTURE = /^https:\/\/[a-z0-9-]+\.googleusercontent\.com\/[A-Za-z0-9._~/=+%-]{1,1500}$/u;

export interface TeamPerson {
  principal_id: string;
  name: string;
  /** True when the person's photo URL returns an image (their own photo or their Google picture). */
  has_photo: boolean;
  /** Changes when the photo changes (pass as ?v=); null when there is no photo. */
  photo_version: string | null;
}
export interface ProjectTeam {
  project_id: string;
  /** null for projects older than creator tracking. */
  creator: TeamPerson | null;
  /** The creator first, then by name; at most 50. */
  members: TeamPerson[];
  total: number;
}
export interface PersonProfile {
  principal_id: string;
  is_self: boolean;
  display_name: string | null;
  full_name: string | null;
  job_title: string | null;
  department: string | null;
  phone: string | null;
  location: string | null;
  bio: string | null;
  email: string | null;
  has_photo: boolean;
  photo_version: string | null;
  google_picture_url: string | null;
}
export interface PersonProfilePhoto { bytes: Uint8Array; photo_updated_at: string }

export interface ProjectTeamOperations {
  listProjectTeams(actor: Actor, projectIds: readonly string[]): Promise<ProjectTeam[]>;
  getPersonProfile(actor: Actor, principalId: string): Promise<PersonProfile>;
  /** The person's own stored photo; null when they have none (the Google picture is fetched by the web layer). */
  getPersonProfilePhoto(actor: Actor, principalId: string): Promise<PersonProfilePhoto | null>;
}

function bad(): never { throw new DomainError('CENTRAL_RESPONSE_INVALID', 'Project teams did not match their published contract.', 503); }
function plain(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
}
function exact(value: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!plain(value) || Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) bad();
  return value;
}
function id(value: unknown): string { if (typeof value !== 'string' || !ID.test(value)) bad(); return value; }
function text(value: unknown, max: number): string | null {
  if (value === null) return null;
  if (typeof value !== 'string' || value.length < 1 || value.length > max) bad();
  return value;
}
function version(value: unknown, hasPhoto: boolean): string | null {
  if (value === null) { if (hasPhoto) bad(); return null; }
  if (typeof value !== 'string' || !VERSION.test(value) || !hasPhoto) bad();
  return value;
}

export function isPersonId(value: string): boolean { return ID.test(value); }

/** Parses `?project_ids=a,b,c` (1 to 100 distinct ids). */
export function parseTeamProjectIds(value: string | null): string[] {
  const ids = (value ?? '').split(',').map(item => item.trim()).filter(Boolean);
  if (!ids.length || ids.length > TEAM_PROJECT_LIMIT || ids.some(item => !ID.test(item))) {
    throw new DomainError('INVALID_REQUEST', `Send project_ids as 1 to ${TEAM_PROJECT_LIMIT} comma-separated project ids.`, 400);
  }
  return [...new Set(ids)];
}

export function teamPersonDto(value: unknown): TeamPerson {
  const row = exact(value, ['principal_id', 'name', 'has_photo', 'photo_version']);
  if (typeof row.has_photo !== 'boolean') bad();
  const name = text(row.name, 120); if (name === null) bad();
  return { principal_id: id(row.principal_id), name, has_photo: row.has_photo, photo_version: version(row.photo_version, row.has_photo) };
}

export function projectTeamDto(value: unknown): ProjectTeam {
  const row = exact(value, ['project_id', 'creator', 'members', 'total']);
  if (!Array.isArray(row.members) || row.members.length > TEAM_MEMBER_LIMIT || !Number.isSafeInteger(row.total) || (row.total as number) < row.members.length) bad();
  const members = row.members.map(teamPersonDto);
  const creator = row.creator === null ? null : teamPersonDto(row.creator);
  if (creator && members[0]?.principal_id !== creator.principal_id) bad();
  return { project_id: id(row.project_id), creator, members, total: row.total as number };
}

export function projectTeamsDto(value: unknown, requested: readonly string[]): ProjectTeam[] {
  if (!Array.isArray(value)) bad();
  const asked = new Set(requested);
  const teams = value.map(projectTeamDto);
  if (teams.some(team => !asked.has(team.project_id)) || new Set(teams.map(team => team.project_id)).size !== teams.length) bad();
  return teams;
}

const PROFILE_KEYS = ['principal_id', 'is_self', 'display_name', 'full_name', 'job_title', 'department', 'phone', 'location', 'bio', 'email',
  'has_photo', 'photo_version', 'google_picture_url'] as const;
export function personProfileDto(value: unknown, principalId?: string): PersonProfile {
  const row = exact(value, PROFILE_KEYS);
  if (typeof row.is_self !== 'boolean' || typeof row.has_photo !== 'boolean') bad();
  const picture = row.google_picture_url;
  if (picture !== null && (typeof picture !== 'string' || !GOOGLE_PICTURE.test(picture))) bad();
  const result: PersonProfile = {
    principal_id: id(row.principal_id), is_self: row.is_self,
    display_name: text(row.display_name, 80), full_name: text(row.full_name, 120), job_title: text(row.job_title, 80), department: text(row.department, 80),
    phone: text(row.phone, 40), location: text(row.location, 80), bio: text(row.bio, 600), email: text(row.email, 320),
    has_photo: row.has_photo, photo_version: version(row.photo_version, row.has_photo), google_picture_url: picture as string | null,
  };
  if (principalId !== undefined && result.principal_id !== principalId) bad();
  return result;
}

/** The name to show for a profile: display name, then full name, then the email's local part. */
export function personDisplayName(profile: Pick<PersonProfile, 'display_name' | 'full_name' | 'email'>): string {
  return profile.display_name ?? profile.full_name ?? profile.email?.split('@')[0] ?? 'Member';
}

/** Up to two initials for a name (the avatar fallback). */
export function personInitials(name: string): string {
  const words = name.trim().split(/\s+/u).filter(Boolean);
  const letters = (words.length > 1 ? [words[0], words[words.length - 1]] : words).map(word => [...word][0] ?? '');
  return letters.join('').toLocaleUpperCase() || '?';
}

/** What the folder front draws: every person when there are two or fewer; otherwise the creator and a "+N" for the rest. */
export function teamFaces(team: ProjectTeam): { faces: TeamPerson[]; more: TeamPerson[]; moreCount: number } {
  if (team.total <= 2) return { faces: team.members.slice(0, 2), more: [], moreCount: 0 };
  const lead = team.creator ?? team.members[0];
  if (!lead) return { faces: [], more: [], moreCount: 0 };
  return { faces: [lead], more: team.members.filter(person => person.principal_id !== lead.principal_id), moreCount: team.total - 1 };
}
