import { DomainError, type Actor, type MutationContext } from './types.ts';
import { invitationPreviewDto, isMemberId, parseInviteCreate, parseInviteToken, parseMemberVersion, type InviteCreate } from './members.ts';
import { MEMBER_ROLES, type InvitationPreview, type InvitationStatus, type InviteDelivery, type MemberRole, type MemberVersionInput, type PersonRef,
  type PrincipalKind } from './members-types.ts';

/* Invite scopes (work package G, m69g). Access is granted on a folder, a workspace or a single presentation and flows
   down only:
     folder        a group folder on the Projects page: every workspace filed in it and their presentations.
     workspace     a project and its casting workspace: the m47 project invitation, unchanged (MemberOperations).
     presentation  one client-facing presentation only. The person views it and gives feedback through a review session
                   opened for them; they get no project, library, jobs or settings access.
   This module holds the folder and presentation operations, their parsers and their strict response validators. Central
   SQL applies every rule again (manager checks, email match, single use, expiry, audience). */

export type GrantScopeType = 'folder' | 'presentation';
export type InviteScopeType = GrantScopeType | 'workspace';
export const GRANT_SCOPE_TYPES: readonly GrantScopeType[] = ['folder', 'presentation'];

export interface ScopeRef { type: GrantScopeType; id: string; name: string }

export interface ScopeInvitation {
  id: string;
  scope: ScopeRef;
  email: string;
  label: 'team' | 'guest';
  role: MemberRole;
  access_expires_at: string | null;
  invite_expires_at: string;
  status: InvitationStatus;
  message: string | null;
  invited_by: PersonRef;
  created_at: string;
  accepted_at: string | null;
  row_version: number;
}
/** Create answers with the invitation and the raw single-use link, shown once (only its digest is stored). */
export interface ScopeInvitationLink { invitation: ScopeInvitation; invite_url: string }
/** c25: the folder or presentation invite answer. A colleague with an account is given folder access at once (delivery
 * 'added', invite_url null); otherwise a single-use link, shown once. `email_sent` is set for a link. */
export interface ScopeInviteResult { invitation: ScopeInvitation; invite_url: string | null; delivery: InviteDelivery; email_sent?: boolean }

export interface ScopePerson {
  grant_id: string;
  principal_id: string;
  name: string;
  email: string | null;
  kind: PrincipalKind;
  role: MemberRole;
  expires_at: string | null;
  status: 'active' | 'expired';
  invited_by: PersonRef | null;
  row_version: number;
  is_self: boolean;
  can_revoke: boolean;
}
export interface ScopeAccess { scope: ScopeRef; can_manage: boolean; people: ScopePerson[]; invitations: ScopeInvitation[] }

/** What the accept page shows for a folder or presentation invitation. A presentation names only itself. */
export interface ScopeInvitationPreview extends Omit<InvitationPreview, 'project'> { scope: ScopeRef }
export interface ScopeInvitationAccepted { scope: ScopeRef; grant_id: string; role: MemberRole; expires_at: string | null; kind: PrincipalKind; invitation_id: string }

/** The scopes the invite form offers from inside a project. */
export interface InviteScopes {
  folder: { id: string; name: string; can_invite: boolean } | null;
  workspace: { id: string; name: string; can_invite: boolean };
  presentations: { id: string; title: string; can_invite: boolean }[];
}
export interface SharedPresentation { id: string; title: string; expires_at: string | null; inviter_name: string | null; has_version: boolean }

export interface AccessScopeOperations {
  inviteToScope(actor: Actor, type: GrantScopeType, id: string, input: InviteCreate, context?: MutationContext): Promise<ScopeInviteResult>;
  listScopeAccess(actor: Actor, type: GrantScopeType, id: string): Promise<ScopeAccess>;
  revokeAccessGrant(actor: Actor, grantId: string, input: MemberVersionInput, context?: MutationContext): Promise<ScopeAccess>;
  revokeScopeInvitation(actor: Actor, invitationId: string, input: MemberVersionInput, context?: MutationContext): Promise<ScopeInvitation>;
  acceptScopeInvitation(actor: Actor, token: string, context?: MutationContext): Promise<ScopeInvitationAccepted>;
  listInviteScopes(actor: Actor, projectId: string): Promise<InviteScopes>;
  listSharedPresentations(actor: Actor): Promise<{ presentations: SharedPresentation[] }>;
}
/** The accept page reads a folder or presentation invitation before anyone signs in. */
export interface ScopeInvitationLookup { lookupScopeInvitation(token: string): Promise<ScopeInvitationPreview> }

function invalid(message: string): never { throw new DomainError('VALIDATION_FAILED', message, 400); }
function notFound(): never { throw new DomainError('RESOURCE_NOT_FOUND', 'Not found.', 404); }

/** The URL segment naming a scope: folders/{id} or presentation-series/{id}. Anything else is not a scope route. */
export function scopeTypeFromSegment(segment: string): GrantScopeType | null {
  return segment === 'folders' ? 'folder' : segment === 'presentation-series' ? 'presentation' : null;
}
export function parseGrantScopeType(value: unknown): GrantScopeType {
  if (typeof value !== 'string' || !GRANT_SCOPE_TYPES.includes(value as GrantScopeType)) invalid('Scope is folder or presentation.');
  return value as GrantScopeType;
}
/** An unknown or malformed id is answered exactly like a missing resource. */
export function parseScopeId(value: unknown): string { if (!isMemberId(value)) notFound(); return value as string; }
/** Same body as a project invitation. A presentation invite is always view-and-comment (role viewer). */
export function parseScopeInviteCreate(type: GrantScopeType, value: unknown): InviteCreate {
  const body = parseInviteCreate(value);
  if (type === 'presentation' && body.role !== 'viewer') invalid('A presentation invite lets someone view and comment on that presentation only. Invite them to the workspace to let them edit.');
  return body;
}
export { parseInviteToken as parseScopeInviteToken, parseMemberVersion as parseGrantVersion };

// Strict DTO validators -------------------------------------------------------------------------------------------------
type Check = (value: unknown) => boolean;
function plain(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
}
const text: Check = value => typeof value === 'string';
const id: Check = value => typeof value === 'string' && value.length > 0 && value.length <= 200;
const version: Check = value => typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
const bool: Check = value => typeof value === 'boolean';
const date: Check = value => typeof value === 'string' && !Number.isNaN(Date.parse(value));
const nullable = (check: Check): Check => value => value === null || check(value);
const choice = (...values: unknown[]): Check => value => values.includes(value);
const person: Check = value => plain(value) && Object.keys(value).length === 2 && id(value.id) && text(value.name);
const role = choice(...MEMBER_ROLES);
const scopeRef: Check = value => plain(value) && Object.keys(value).length === 3 && choice(...GRANT_SCOPE_TYPES)(value.type) && id(value.id) && text(value.name);
function bad(): never { throw new DomainError('CENTRAL_RESPONSE_INVALID', 'The central response did not match its published contract. No result was applied.', 503); }
function shape(value: unknown, fields: Record<string, Check>): Record<string, unknown> {
  if (!plain(value)) bad();
  const row = value as Record<string, unknown>;
  if (Object.keys(row).some(key => !Object.hasOwn(fields, key)) || Object.entries(fields).some(([key, check]) => !Object.hasOwn(row, key) || !check(row[key]))) bad();
  return row;
}
const invitationFields = { id, scope: scopeRef, email: text, label: choice('team', 'guest'), role, access_expires_at: nullable(date), invite_expires_at: date,
  status: choice('pending', 'accepted', 'revoked', 'expired'), message: nullable(text), invited_by: person, created_at: date, accepted_at: nullable(date), row_version: version };
export function scopeInvitationDto(value: unknown): ScopeInvitation { return structuredClone(shape(value, invitationFields)) as unknown as ScopeInvitation; }
/** c25: the invitation plus delivery ('added' | 'link'); before c25 (no delivery key) every invite was a link. */
export function scopeInviteAnswerDto(value: unknown): { invitation: ScopeInvitation; delivery: InviteDelivery } {
  if (!plain(value)) bad();
  const { delivery, ...rest } = value as Record<string, unknown>;
  if (Object.hasOwn(value, 'delivery') && delivery !== 'added' && delivery !== 'link') bad();
  const invitation = scopeInvitationDto(rest);
  if (delivery === 'added' && (invitation.status !== 'accepted' || invitation.scope.type !== 'folder')) bad();
  return { invitation, delivery: (delivery ?? 'link') as InviteDelivery };
}
const personFields = { grant_id: id, principal_id: id, name: text, email: nullable(text), kind: choice('internal', 'external'), role, expires_at: nullable(date),
  status: choice('active', 'expired'), invited_by: nullable(person), row_version: version, is_self: bool, can_revoke: bool };
export function scopeAccessDto(value: unknown, type?: GrantScopeType, scopeId?: string): ScopeAccess {
  const row = shape(value, { scope: scopeRef, can_manage: bool, people: Array.isArray, invitations: Array.isArray });
  const scope = row.scope as ScopeRef;
  if (type !== undefined && scope.type !== type || scopeId !== undefined && scope.id !== scopeId) bad();
  return { scope: structuredClone(scope), can_manage: row.can_manage as boolean,
    people: (row.people as unknown[]).map(item => structuredClone(shape(item, personFields)) as unknown as ScopePerson),
    invitations: (row.invitations as unknown[]).map(scopeInvitationDto) };
}
export function scopeInvitationPreviewDto(value: unknown): ScopeInvitationPreview {
  if (!plain(value) || !scopeRef(value.scope)) bad();
  const { scope, ...rest } = value as Record<string, unknown>;
  // The remaining keys are exactly the project preview's, minus `project`.
  const preview = invitationPreviewDto({ ...rest, project: { id: (scope as ScopeRef).id, name: (scope as ScopeRef).name } });
  const { project: _, ...shared } = preview; void _;
  return { ...shared, scope: structuredClone(scope as ScopeRef) };
}
export function scopeInvitationAcceptedDto(value: unknown): ScopeInvitationAccepted {
  return structuredClone(shape(value, { scope: scopeRef, grant_id: id, role, expires_at: nullable(date), kind: choice('internal', 'external'), invitation_id: id })) as unknown as ScopeInvitationAccepted;
}
export function inviteScopesDto(value: unknown, projectId: string): InviteScopes {
  const option = (fields: Record<string, Check>): Check => item => { try { shape(item, fields); return true; } catch { return false; } };
  const row = shape(value, { folder: nullable(option({ id, name: text, can_invite: bool })), workspace: option({ id, name: text, can_invite: bool }),
    presentations: item => Array.isArray(item) && item.every(option({ id, title: text, can_invite: bool })) });
  if ((row.workspace as { id: string }).id !== projectId) bad();
  return structuredClone(row) as unknown as InviteScopes;
}
export function sharedPresentationsDto(value: unknown): { presentations: SharedPresentation[] } {
  const entry = (item: unknown) => { try { shape(item, { id, title: text, expires_at: nullable(date), inviter_name: nullable(text), has_version: bool }); return true; } catch { return false; } };
  const row = shape(value, { presentations: item => Array.isArray(item) && item.every(entry) });
  return structuredClone(row) as unknown as { presentations: SharedPresentation[] };
}
