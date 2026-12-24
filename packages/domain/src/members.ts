import { DomainError, type Actor, type MutationContext } from './types.ts';
import { INVITE_MESSAGE_LIMIT, MEMBER_ROLES, type InvitationAccepted, type InvitationLink, type InvitationPreview, type InviteCreate, type InviteDelivery,
  type InviteResult, type MemberPatch, type MemberRole, type MyProjectAccess, type PrincipalKind, type ProjectInvitation, type ProjectMember,
  type ProjectMembers, type MemberVersionInput } from './members-types.ts';

export * from './members-types.ts';

/* Project members and invitations (cycle 12, m47): parsers, strict DTO validators and the operations contract shared by
   the HTTP route, MCP and the central adapter. Central SQL applies the same rules again (manager/inviter checks, email
   match, single use, expiry). The raw invite token never reaches the database: only its sha256 digest does. */

export interface MemberOperations {
  /** c25: a colleague with an account is added at once (delivery 'added', invite_url null); otherwise a link. */
  inviteToProject(actor: Actor, projectId: string, input: InviteCreate, context?: MutationContext): Promise<InviteResult>;
  listProjectMembers(actor: Actor, projectId: string): Promise<ProjectMembers>;
  updateProjectMember(actor: Actor, projectId: string, principalId: string, patch: MemberPatch, context?: MutationContext): Promise<ProjectMembers>;
  revokeProjectMember(actor: Actor, projectId: string, principalId: string, input: MemberVersionInput, context?: MutationContext): Promise<ProjectMembers>;
  revokeInvitation(actor: Actor, invitationId: string, input: MemberVersionInput, context?: MutationContext): Promise<ProjectInvitation>;
  resendInvitation(actor: Actor, invitationId: string, input: MemberVersionInput, context?: MutationContext): Promise<InvitationLink>;
  acceptInvitation(actor: Actor, token: string, context?: MutationContext): Promise<InvitationAccepted>;
  getMyProjectAccess(actor: Actor, projectId: string): Promise<MyProjectAccess>;
}
/** The accept page reads the invitation before anyone signs in. */
export interface InvitationLookup { lookupInvitation(token: string): Promise<InvitationPreview> }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const TOKEN = /^[A-Za-z0-9_-]{43}$/u;
const DAY = 86_400_000;

function invalid(message = 'Request does not match the member operation contract.'): never { throw new DomainError('VALIDATION_FAILED', message, 400); }
function plain(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
}
function object(value: unknown, allowed: readonly string[], required: readonly string[]): Record<string, unknown> {
  if (!plain(value) || Object.keys(value).some(key => !allowed.includes(key)) || required.some(key => !Object.hasOwn(value, key))) invalid();
  return value as Record<string, unknown>;
}
function revision(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) invalid('Provide the row_version you read.');
  return value as number;
}
export function parseMemberRole(value: unknown): MemberRole {
  if (typeof value !== 'string' || !MEMBER_ROLES.includes(value as MemberRole)) invalid('Role is viewer, editor or manager.');
  return value as MemberRole;
}
/** Access end: null = never; otherwise an ISO instant in the future and within five years. */
export function parseAccessEnd(value: unknown, now = Date.now()): string | null {
  if (value === null) return null;
  if (typeof value !== 'string' || value.length > 40 || Number.isNaN(Date.parse(value))) invalid('Access end is an ISO date-time, or null for never.');
  const at = Date.parse(value as string);
  if (at <= now || at > now + 5 * 366 * DAY) invalid('Access end must be in the future and within five years.');
  return new Date(at).toISOString();
}
export function parseInviteEmail(value: unknown): string {
  if (typeof value !== 'string') invalid('Enter a valid email address.');
  const email = (value as string).trim().toLowerCase();
  if (email.length < 3 || email.length > 254 || !EMAIL.test(email)) invalid('Enter a valid email address.');
  return email;
}
function message(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== 'string') invalid('The message is text.');
  const text = (value as string).trim();
  // New lines are kept; every other control character is refused.
  if ([...text].length > INVITE_MESSAGE_LIMIT || [...text].some(char => { const cp = char.codePointAt(0)!; return cp < 32 && cp !== 10 || cp === 127; })) invalid(`Keep the message to ${INVITE_MESSAGE_LIMIT} characters.`);
  return text || null;
}
/** c25: access_expires_at may be left out; the server then gives a guest GUEST_DEFAULT_DAYS (team access never ends). */
export function parseInviteCreate(value: unknown): InviteCreate {
  const row = object(value, ['email', 'role', 'access_expires_at', 'message'], ['email', 'role']);
  return { email: parseInviteEmail(row.email), role: parseMemberRole(row.role),
    ...(Object.hasOwn(row, 'access_expires_at') ? { access_expires_at: parseAccessEnd(row.access_expires_at) } : {}),
    ...(Object.hasOwn(row, 'message') ? { message: message(row.message) } : {}) };
}
/** c25: a guest's access always ends; when none is given it ends this many days after the invite. */
export const GUEST_DEFAULT_DAYS = 30;
const HOUR = 3_600_000;
/** The default guest end, counted from the start of the hour `from` falls in, so a retry within the hour sends the same
 * body (the database's replay check hashes it). The database stores null for a team address whatever is sent. */
export function defaultGuestEnd(from = Date.now()): string { return new Date(Math.floor(from / HOUR) * HOUR + GUEST_DEFAULT_DAYS * DAY).toISOString(); }
/** The invite with its access end filled in (`from` as for defaultGuestEnd). An explicit end, or null, is kept. */
export function withDefaultAccessEnd<T extends { access_expires_at?: string | null }>(input: T, from = Date.now()): T & { access_expires_at: string | null } {
  return { ...input, access_expires_at: Object.hasOwn(input, 'access_expires_at') && input.access_expires_at !== undefined ? input.access_expires_at : defaultGuestEnd(from) };
}
export function parseMemberPatch(value: unknown): MemberPatch {
  const row = object(value, ['row_version', 'role', 'expires_at'], ['row_version']);
  if (!Object.hasOwn(row, 'role') && !Object.hasOwn(row, 'expires_at')) invalid('Change the role or the access end.');
  return { row_version: revision(row.row_version), ...(Object.hasOwn(row, 'role') ? { role: parseMemberRole(row.role) } : {}),
    ...(Object.hasOwn(row, 'expires_at') ? { expires_at: parseAccessEnd(row.expires_at) } : {}) };
}
export function parseMemberVersion(value: unknown): MemberVersionInput {
  const row = object(value, ['row_version'], ['row_version']);
  return { row_version: revision(row.row_version) };
}
/** A raw invite token: 32 random bytes in base64url. Anything else is treated as an unknown invitation. */
export function parseInviteToken(value: unknown): string {
  if (typeof value !== 'string' || !TOKEN.test(value)) throw new DomainError('INVITATION_NOT_FOUND', 'This invitation link is not valid. Ask for a new one.', 404);
  return value;
}
export function parseAcceptInput(value: unknown): { token: string } {
  const row = object(value, ['token'], ['token']);
  return { token: parseInviteToken(row.token) };
}

// Strict DTO validators -------------------------------------------------------------------------------------------------
type Check = (value: unknown) => boolean;
const text: Check = value => typeof value === 'string';
const id: Check = value => typeof value === 'string' && value.length > 0 && value.length <= 200;
const version: Check = value => typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
const bool: Check = value => typeof value === 'boolean';
const date: Check = value => typeof value === 'string' && !Number.isNaN(Date.parse(value));
const nullable = (check: Check): Check => value => value === null || check(value);
const choice = (...values: unknown[]): Check => value => values.includes(value);
const person: Check = value => plain(value) && Object.keys(value).length === 2 && id(value.id) && text(value.name);
function bad(): never { throw new DomainError('CENTRAL_RESPONSE_INVALID', 'The central response did not match its published contract. No result was applied.', 503); }
function shape(value: unknown, fields: Record<string, Check>, optional: readonly string[] = []): Record<string, unknown> {
  if (!plain(value)) bad();
  const row = value as Record<string, unknown>;
  if (Object.keys(row).some(key => !Object.hasOwn(fields, key))
    || Object.entries(fields).some(([key, check]) => Object.hasOwn(row, key) ? !check(row[key]) : !optional.includes(key))) bad();
  return row;
}
const role = choice(...MEMBER_ROLES);
const kind = choice('internal', 'external');
const invitationFields = { id, project_id: id, email: text, label: choice('team', 'guest'), role, access_expires_at: nullable(date), invite_expires_at: date,
  status: choice('pending', 'accepted', 'revoked', 'expired'), message: nullable(text), invited_by: person, created_at: date, accepted_at: nullable(date), row_version: version };
export function invitationDto(value: unknown): ProjectInvitation { return structuredClone(shape(value, invitationFields)) as unknown as ProjectInvitation; }
const folderRef: Check = value => value === null || plain(value) && Object.keys(value).length === 2 && id(value.id) && text(value.name);
const memberFields = { principal_id: id, name: text, email: nullable(text), kind, role, expires_at: nullable(date), status: choice('active', 'expired'),
  source: choice('domain', 'invitation', 'legacy', 'creator', 'folder'), invited_by: nullable(person), last_active_at: nullable(date), row_version: version,
  is_self: bool, can_change_role: bool, can_change_expiry: bool, can_revoke: bool, via_folder: folderRef,
  // c25 (contract 2026-12-cycle25): the owner and whether the caller may hand ownership to this person.
  is_owner: bool, can_transfer: bool };
const MEMBER_OPTIONAL = ['via_folder', 'is_owner', 'can_transfer'];
export function projectMemberDto(value: unknown): ProjectMember { return structuredClone(shape(value, memberFields, MEMBER_OPTIONAL)) as unknown as ProjectMember; }
const ownerRef: Check = value => value === null || plain(value) && Object.keys(value).length === 3 && nullable(id)(value.principal_id) && nullable(text)(value.name)
  && typeof value.row_version === 'number' && Number.isSafeInteger(value.row_version) && value.row_version >= 1;
export function projectMembersDto(value: unknown, projectId?: string): ProjectMembers {
  const row = shape(value, { project_id: id, can_manage: bool, members: Array.isArray, invitations: Array.isArray, owner: ownerRef }, ['owner']);
  if (projectId !== undefined && row.project_id !== projectId) bad();
  return { project_id: row.project_id as string, can_manage: row.can_manage as boolean,
    members: (row.members as unknown[]).map(projectMemberDto),
    invitations: (row.invitations as unknown[]).map(invitationDto),
    // An owner row whose account was deleted (principal_id null) is no owner.
    ...(Object.hasOwn(row, 'owner') ? { owner: row.owner === null || (row.owner as { principal_id: unknown }).principal_id === null ? null
      : structuredClone(row.owner) as ProjectMembers['owner'] } : {}) };
}
/** c25: the invite answer is the invitation plus delivery ('added' | 'link') and, when added, the member row. Before c25
 * (no delivery key) every invite was a link. The invite_url is added by the caller (only it holds the raw token). */
export function inviteAnswerDto(value: unknown): { invitation: ProjectInvitation; delivery: InviteDelivery; member: ProjectMember | null } {
  if (!plain(value)) bad();
  const { delivery, member, ...rest } = value as Record<string, unknown>;
  const c25 = Object.hasOwn(value, 'delivery');
  if (c25 && delivery !== 'added' && delivery !== 'link') bad();
  if (!c25 && Object.hasOwn(value, 'member')) bad();
  const invitation = invitationDto(rest);
  const row = member === undefined || member === null ? null : projectMemberDto(member);
  if (delivery === 'added' && invitation.status !== 'accepted' || delivery === 'link' && row !== null) bad();
  return { invitation, delivery: (delivery ?? 'link') as InviteDelivery, member: row };
}
export function invitationPreviewDto(value: unknown): InvitationPreview {
  const row = shape(value, { project: item => plain(item) && Object.keys(item).length === 2 && id(item.id) && text(item.name), inviter_name: text, role,
    label: choice('team', 'guest'), email_hint: text, access_expires_at: nullable(date), invite_expires_at: date,
    status: choice('pending', 'accepted', 'revoked', 'expired'), message: nullable(text), signed_in: bool, email_matches: nullable(bool) });
  return structuredClone(row) as unknown as InvitationPreview;
}
export function invitationAcceptedDto(value: unknown): InvitationAccepted {
  return structuredClone(shape(value, { project_id: id, role, expires_at: nullable(date), kind, invitation_id: id })) as unknown as InvitationAccepted;
}
export function myProjectAccessDto(value: unknown, projectId: string): MyProjectAccess {
  const row = shape(value, { project_id: id, status: choice('active', 'expired', 'revoked', 'none'), project_name: text, role, expires_at: nullable(date),
    inviter: nullable(person) }, ['project_name', 'role', 'expires_at', 'inviter']);
  if (row.project_id !== projectId) bad();
  return structuredClone(row) as unknown as MyProjectAccess;
}
export function principalKindDto(value: unknown): { principal_id: string; principal_kind: PrincipalKind } {
  return structuredClone(shape(value, { principal_id: id, principal_kind: kind })) as unknown as { principal_id: string; principal_kind: PrincipalKind };
}
export function isMemberId(value: unknown): value is string { return typeof value === 'string' && UUID.test(value); }
