import { DomainError, type Actor, type MutationContext, type Page, type Project } from './types.ts';
import { isMemberId, parseAccessEnd, parseInviteEmail, parseMemberRole, withDefaultAccessEnd } from './members.ts';
import type { InviteDelivery, MemberRole, PersonRef, PrincipalKind, ProjectMembers } from './members-types.ts';
import { parseProjectCreate, type ProjectCreate } from './projects.ts';

/* Private projects (c25; owner decisions 2026-12-17 and 2026-12-24, contract docs/audits/2026-12-24-c25-private-access-spec.md).
   A project belongs to its owner and is seen only by the people on it; four admins see and manage everything.
   This module holds the operations c25 adds besides invitations: the caller's own access, ownership transfer, the bell,
   guest activity, the admin People page and creating a project with its owner and people in one step (Kylon agents).
   Every operation runs as the signed-in person; central SQL applies every rule again (owner/admin checks, team vs guest,
   guest ends, the hidden admin rows). Parsers here are shared by the HTTP route, MCP and the central adapter. */

export interface MyAccess { principal_id: string; kind: PrincipalKind; is_admin: boolean }
/** row_version is the owner row's version from the members list (`owner.row_version`; 0 when the project has none). */
export interface OwnershipTransferInput { principal_id: string; row_version: number }

export const NOTIFICATION_KINDS = ['access_added', 'access_removed', 'ownership_transferred', 'access_ending'] as const;
export type NotificationKind = typeof NOTIFICATION_KINDS[number];
export interface NotificationScope { type: 'project' | 'folder' | 'presentation'; id: string; name: string | null }
/** scope_type and scope_name repeat scope for an access_ending grant notice. */
export interface NotificationDetail { role?: MemberRole; expires_at?: string | null; scope?: NotificationScope; scope_type?: NotificationScope['type']; scope_name?: string | null }
export interface UserNotification {
  id: string; kind: NotificationKind; created_at: string; read_at: string | null;
  project: { id: string; name: string } | null; actor: { name: string | null } | null; detail: NotificationDetail;
}
export interface NotificationPage { data: UserNotification[]; unread_count: number; page: Page }
export interface NotificationListOptions { cursor?: string; limit?: number; unread_only?: boolean }
/** Exactly one of ids (1 to 200) or all: true. */
export interface MarkNotificationsReadInput { ids?: string[]; all?: true }

export type PeopleKind = 'all' | 'team' | 'guest';
export interface AdminPeopleOptions { q?: string; kind?: PeopleKind; cursor?: string; limit?: number }
export interface AdminPerson {
  principal_id: string; name: string | null; email: string; kind: PrincipalKind; is_admin: boolean; last_active_at: string | null;
  project_count: number; owned_count: number;
  /** A guest's earliest access end; null for team or for a guest with nothing ending. */
  guest_ends_at: string | null;
}
export interface PersonAccessRow {
  type: 'project' | 'folder' | 'presentation'; id: string; name: string | null; role: MemberRole;
  /** How it is held: creator, invitation, folder, merge, owner, legacy ... */
  source: string;
  expires_at: string | null; invited_by: PersonRef | null; is_owner: boolean;
}
/** Only guests opening projects are recorded for now (kind project_open); presentation is always null so far. */
export interface PersonActivity { kind: string; at: string; project: { id: string; name: string } | null; presentation: { id: string; title: string } | null }
export interface AdminPersonDetail { person: AdminPerson; access: PersonAccessRow[]; activity: PersonActivity[] }
export interface AdminGuest { principal_id: string; name: string | null; email: string; last_active_at: string | null; access: PersonAccessRow[]; last_opened_at: string | null }
/** transfer_to: who receives the projects the person owns (required when they own any: TRANSFER_TARGET_REQUIRED). */
export interface AdminRemoveInput { transfer_to?: string }
/** Ends the person's access only (the account stays): moved = projects handed over, ended_projects = project
 * memberships ended, ended_grants = folder/presentation grants ended. */
export interface AdminRemoveResult { moved: number; ended_projects: number; ended_grants: number }
export interface AdminTransferInput { to_principal_id: string }

/** One person to add while creating a project. access_expires_at: a guest's end (default 30 days); ignored for team. */
export interface ProjectMemberInvite { email: string; role: MemberRole; access_expires_at?: string }
export interface ProjectCreateWithPeople extends ProjectCreate {
  /** The owner (an existing Studio account). Someone else's address needs an admin caller, who then gets no membership. */
  owner_email?: string;
  members?: ProjectMemberInvite[];
}
export const PROJECT_MEMBERS_LIMIT = 20;
/** One person of a project created with people: added at once (a colleague with an account) or invited with a link. */
export interface ProjectPerson {
  email: string; delivery: InviteDelivery; invitation_id: string | null;
  /** The single-use link, shown once (null when added at once). */
  invite_url: string | null;
  /** For a link: whether the invite email went out from this request. */
  email_sent?: boolean;
}
export interface ProjectWithPeople extends Project { people: ProjectPerson[] }

export interface PrivateAccessOperations {
  getMyAccess(actor: Actor): Promise<MyAccess>;
  transferProjectOwnership(actor: Actor, projectId: string, input: OwnershipTransferInput, context?: MutationContext): Promise<ProjectMembers>;
  listMyNotifications(actor: Actor, options?: NotificationListOptions): Promise<NotificationPage>;
  markNotificationsRead(actor: Actor, input: MarkNotificationsReadInput, context?: MutationContext): Promise<{ unread_count: number }>;
  /** Records a guest opening a project (deduplicated for 10 minutes); a no-op answer for team. */
  noteProjectOpen(actor: Actor, projectId: string, context?: MutationContext): Promise<{ recorded: boolean }>;
  adminListPeople(actor: Actor, options?: AdminPeopleOptions): Promise<{ data: AdminPerson[]; page: Page }>;
  adminGetPerson(actor: Actor, principalId: string): Promise<AdminPersonDetail>;
  adminRemovePerson(actor: Actor, principalId: string, input: AdminRemoveInput, context?: MutationContext): Promise<AdminRemoveResult>;
  adminTransferProjects(actor: Actor, principalId: string, input: AdminTransferInput, context?: MutationContext): Promise<{ moved: number }>;
  adminListGuests(actor: Actor, options?: Pick<AdminPeopleOptions, 'cursor' | 'limit'>): Promise<{ data: AdminGuest[]; page: Page }>;
  createProjectWithPeople(actor: Actor, input: ProjectCreateWithPeople, context?: MutationContext): Promise<ProjectWithPeople>;
}

// Parsers ------------------------------------------------------------------------------------------------------------------
function invalid(message = 'Request does not match the operation contract.'): never { throw new DomainError('VALIDATION_FAILED', message, 400); }
function plain(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
}
function object(value: unknown, allowed: readonly string[], required: readonly string[] = []): Record<string, unknown> {
  if (!plain(value)) invalid();
  const extra = Object.keys(value).filter(key => !allowed.includes(key));
  if (extra.length) invalid(`Unknown field ${JSON.stringify(extra[0].slice(0, 40))}.`);
  const missing = required.find(key => !Object.hasOwn(value, key));
  if (missing) invalid(`${missing} is required.`);
  return value;
}
function uuid(value: unknown, label: string): string { if (!isMemberId(value)) invalid(`${label} is not a valid identifier.`); return value as string; }
/** An unknown or malformed resource id in a path is answered exactly like a missing resource. */
export function parsePrivateAccessId(value: unknown): string {
  if (!isMemberId(value)) throw new DomainError('RESOURCE_NOT_FOUND', 'Not found.', 404);
  return value as string;
}
export function parseOwnershipTransfer(value: unknown): OwnershipTransferInput {
  const row = object(value, ['principal_id', 'row_version'], ['principal_id', 'row_version']);
  if (typeof row.row_version !== 'number' || !Number.isSafeInteger(row.row_version) || row.row_version < 0) invalid('Provide the owner row_version you read (0 when the project has no owner).');
  return { principal_id: uuid(row.principal_id, 'principal_id'), row_version: row.row_version as number };
}
function pageQuery(params: URLSearchParams, allowed: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of params.keys()) if (!allowed.includes(key) || params.getAll(key).length > 1) invalid('Unexpected or repeated query parameter.');
  for (const key of allowed) { const value = params.get(key); if (value !== null && value !== '') out[key] = value; }
  return out;
}
function cursor(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  if (value.length > 500 || /[\p{C}\s]/u.test(value)) invalid('Invalid cursor.');
  return value;
}
function limit(value: string | number | undefined, maximum = 100): number | undefined {
  if (value === undefined) return undefined;
  const number = typeof value === 'number' ? value : /^[1-9][0-9]{0,2}$/u.test(value) ? Number(value) : NaN;
  if (!Number.isSafeInteger(number) || number < 1 || number > maximum) invalid(`Page size is 1 to ${maximum}.`);
  return number;
}
export function parseNotificationQuery(params: URLSearchParams): NotificationListOptions {
  const q = pageQuery(params, ['cursor', 'limit', 'unread_only']);
  if (q.unread_only !== undefined && q.unread_only !== 'true' && q.unread_only !== 'false') invalid('unread_only is true or false.');
  return { ...(q.cursor ? { cursor: cursor(q.cursor) } : {}), ...(q.limit ? { limit: limit(q.limit) } : {}), ...(q.unread_only === 'true' ? { unread_only: true } : {}) };
}
export function parseMarkNotificationsRead(value: unknown): MarkNotificationsReadInput {
  const row = object(value, ['ids', 'all']);
  if (Object.hasOwn(row, 'ids') === Object.hasOwn(row, 'all')) invalid('Send ids (a list) or all: true.');
  if (Object.hasOwn(row, 'all')) { if (row.all !== true) invalid('all is true.'); return { all: true }; }
  if (!Array.isArray(row.ids) || row.ids.length < 1 || row.ids.length > 200) invalid('Send 1 to 200 notification ids.');
  return { ids: [...new Set((row.ids as unknown[]).map(item => uuid(item, 'ids[]')))] };
}
export function parseAdminPeopleQuery(params: URLSearchParams): AdminPeopleOptions {
  const q = pageQuery(params, ['q', 'kind', 'cursor', 'limit']);
  if (q.q !== undefined && (q.q.length > 200 || /\p{Cc}/u.test(q.q))) invalid('Search is up to 200 characters.');
  if (q.kind !== undefined && !['all', 'team', 'guest'].includes(q.kind)) invalid('kind is all, team or guest.');
  return { ...(q.q ? { q: q.q.trim() } : {}), ...(q.kind ? { kind: q.kind as PeopleKind } : {}), ...(q.cursor ? { cursor: cursor(q.cursor) } : {}),
    ...(q.limit ? { limit: limit(q.limit) } : {}) };
}
export function parseAdminGuestsQuery(params: URLSearchParams): Pick<AdminPeopleOptions, 'cursor' | 'limit'> {
  const q = pageQuery(params, ['cursor', 'limit']);
  return { ...(q.cursor ? { cursor: cursor(q.cursor) } : {}), ...(q.limit ? { limit: limit(q.limit) } : {}) };
}
export function parseAdminRemove(value: unknown): AdminRemoveInput {
  const row = object(value ?? {}, ['transfer_to']);
  return Object.hasOwn(row, 'transfer_to') ? { transfer_to: uuid(row.transfer_to, 'transfer_to') } : {};
}
export function parseAdminTransfer(value: unknown): AdminTransferInput {
  const row = object(value, ['to_principal_id'], ['to_principal_id']);
  return { to_principal_id: uuid(row.to_principal_id, 'to_principal_id') };
}
/** True when a project create names an owner or people (POST /projects routes it to eps_create_project_with_people). */
export function hasProjectPeople(value: unknown): boolean {
  return plain(value) && (Object.hasOwn(value, 'owner_email') || Object.hasOwn(value, 'members'));
}
/** The project create keys plus owner_email and up to 20 members. Duplicate addresses are refused; the owner listed
 * again is dropped (the owner is already the manager; the database skips that row too), so each person sent gets exactly
 * one answer row. */
export function parseProjectCreateWithPeople(value: unknown): ProjectCreateWithPeople {
  const row = object(value, ['name', 'presentation_type', 'client_id', 'owner_email', 'members']);
  const { owner_email: ownerEmail, members: list, ...plainCreate } = row;
  const project = parseProjectCreate(plainCreate);
  const owner = Object.hasOwn(row, 'owner_email') ? parseInviteEmail(ownerEmail) : undefined;
  let members: ProjectMemberInvite[] | undefined;
  if (Object.hasOwn(row, 'members')) {
    if (!Array.isArray(list) || list.length > PROJECT_MEMBERS_LIMIT) invalid(`members is a list of up to ${PROJECT_MEMBERS_LIMIT} people.`);
    const seen = new Set<string>();
    members = (list as unknown[]).map((item, index) => {
      const member = object(item, ['email', 'role', 'access_expires_at'], ['email', 'role']);
      const email = parseInviteEmail(member.email);
      if (seen.has(email)) invalid(`members[${index}] repeats ${email}.`);
      seen.add(email);
      const end = Object.hasOwn(member, 'access_expires_at') ? parseAccessEnd(member.access_expires_at) : undefined;
      if (end === null) invalid(`members[${index}].access_expires_at is a date-time (leave it out for 30 days; team access never ends).`);
      return { email, role: parseMemberRole(member.role), ...(end ? { access_expires_at: end } : {}) };
    }).filter(member => member.email !== owner);
  }
  return { ...project, ...(owner ? { owner_email: owner } : {}), ...(members ? { members } : {}) };
}
/** Every member with an access end: a guest without one ends GUEST_DEFAULT_DAYS from the start of this hour (the
 * database stores null for a team address). */
export function membersWithDefaultEnds(members: readonly ProjectMemberInvite[], from = Date.now()): (ProjectMemberInvite & { access_expires_at: string })[] {
  return members.map(member => withDefaultAccessEnd(member, from) as ProjectMemberInvite & { access_expires_at: string });
}

// Strict DTO validators ------------------------------------------------------------------------------------------------------
type Check = (value: unknown) => boolean;
const text: Check = value => typeof value === 'string';
const id: Check = value => typeof value === 'string' && value.length > 0 && value.length <= 200;
const bool: Check = value => typeof value === 'boolean';
const date: Check = value => typeof value === 'string' && !Number.isNaN(Date.parse(value));
const count: Check = value => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const nullable = (check: Check): Check => value => value === null || check(value);
const choice = (...values: unknown[]): Check => value => values.includes(value);
const role = choice('viewer', 'editor', 'manager');
const kind = choice('internal', 'external');
const word: Check = value => typeof value === 'string' && /^[a-z_]{1,64}$/u.test(value);
function bad(): never { throw new DomainError('CENTRAL_RESPONSE_INVALID', 'The central response did not match its published contract. No result was applied.', 503); }
function shape(value: unknown, fields: Record<string, Check>, optional: readonly string[] = []): Record<string, unknown> {
  if (!plain(value)) bad();
  const row = value as Record<string, unknown>;
  if (Object.keys(row).some(key => !Object.hasOwn(fields, key))
    || Object.entries(fields).some(([key, check]) => Object.hasOwn(row, key) ? !check(row[key]) : !optional.includes(key))) bad();
  return row;
}
const is = (fields: Record<string, Check>, optional: readonly string[] = []): Check => value => { try { shape(value, fields, optional); return true; } catch { return false; } };
const list = (check: Check): Check => value => Array.isArray(value) && value.every(check);
const named = is({ id, name: text });
const person = is({ id, name: nullable(text) });
const pageCheck = is({ next_cursor: nullable(text) });

export function myAccessDto(value: unknown): MyAccess { return structuredClone(shape(value, { principal_id: id, kind, is_admin: bool })) as unknown as MyAccess; }
const scopeType = choice('project', 'folder', 'presentation');
const scope = is({ type: scopeType, id, name: nullable(text) });
const detail = is({ role, expires_at: nullable(date), scope, scope_type: scopeType, scope_name: nullable(text) }, ['role', 'expires_at', 'scope', 'scope_type', 'scope_name']);
const notification = is({ id, kind: choice(...NOTIFICATION_KINDS), created_at: date, read_at: nullable(date), project: nullable(named), actor: nullable(is({ name: nullable(text) })), detail });
export function notificationPageDto(value: unknown): NotificationPage {
  return structuredClone(shape(value, { data: list(notification), unread_count: count, page: pageCheck })) as unknown as NotificationPage;
}
export function unreadCountDto(value: unknown): { unread_count: number } { return structuredClone(shape(value, { unread_count: count })) as { unread_count: number }; }
export function projectOpenDto(value: unknown): { recorded: boolean } { return structuredClone(shape(value, { recorded: bool })) as { recorded: boolean }; }
const personFields = { principal_id: id, name: nullable(text), email: text, kind, is_admin: bool, last_active_at: nullable(date), project_count: count,
  owned_count: count, guest_ends_at: nullable(date) };
export function adminPersonDto(value: unknown): AdminPerson { return structuredClone(shape(value, personFields)) as unknown as AdminPerson; }
export function adminPeoplePageDto(value: unknown): { data: AdminPerson[]; page: Page } {
  const row = shape(value, { data: Array.isArray, page: pageCheck });
  return { data: (row.data as unknown[]).map(adminPersonDto), page: structuredClone(row.page) as Page };
}
const accessRow = is({ type: choice('project', 'folder', 'presentation'), id, name: nullable(text), role, source: word, expires_at: nullable(date), invited_by: nullable(person), is_owner: bool });
const activity = is({ kind: word, at: date, project: nullable(named), presentation: nullable(is({ id, title: text })) });
export function adminPersonDetailDto(value: unknown, principalId?: string): AdminPersonDetail {
  const row = shape(value, { person: Boolean, access: list(accessRow), activity: list(activity) });
  const detailed = { person: adminPersonDto(row.person), access: structuredClone(row.access), activity: structuredClone(row.activity) } as AdminPersonDetail;
  if (principalId !== undefined && detailed.person.principal_id !== principalId) bad();
  return detailed;
}
const guest = is({ principal_id: id, name: nullable(text), email: text, last_active_at: nullable(date), access: list(accessRow), last_opened_at: nullable(date) });
export function adminGuestsPageDto(value: unknown): { data: AdminGuest[]; page: Page } {
  return structuredClone(shape(value, { data: list(guest), page: pageCheck })) as unknown as { data: AdminGuest[]; page: Page };
}
export function adminRemoveDto(value: unknown): AdminRemoveResult {
  return structuredClone(shape(value, { moved: count, ended_projects: count, ended_grants: count })) as unknown as AdminRemoveResult;
}
export function movedDto(value: unknown): { moved: number } { return structuredClone(shape(value, { moved: count })) as { moved: number }; }
/** The database's people rows of a project created with people (before the web adds invite_url and email_sent). */
export function projectPeopleRowsDto(value: unknown): { email: string; delivery: InviteDelivery; invitation_id: string | null }[] {
  if (!Array.isArray(value) || value.length > PROJECT_MEMBERS_LIMIT) bad();
  return (value as unknown[]).map(item => structuredClone(shape(item, { email: text, delivery: choice('added', 'link'), invitation_id: nullable(id) })) as
    { email: string; delivery: InviteDelivery; invitation_id: string | null });
}
