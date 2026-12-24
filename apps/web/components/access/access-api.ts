'use client';

import { useEffect, useState } from 'react';
import type { ProjectMembers } from '../../../../packages/domain/src/members-types';
import type { AdminGuest, AdminPerson, AdminPersonDetail, MyAccess, PersonAccessRow, PersonActivity, UserNotification } from '../../../../packages/domain/src/private-access';
import type { ProjectFolderAccess } from '../../../../packages/domain/src/project-folders';
import { api, ApiError, mutation, type Envelope } from '../api';

/* c25 private access (docs/audits/2026-12-24-c25-private-access-spec.md): every new REST path the screens call, in one
   place so they are easy to align with the server routes. Answers are the spec's RPC shapes inside the usual
   { request_id, data, page? } envelope. A server without c25 answers 404 / FEATURE_NOT_IMPLEMENTED on GET /me/access;
   the screens then keep their earlier behaviour (team-shared folders, copy-link invites, job-only bell). */

const encode = encodeURIComponent;
export const ACCESS_PATHS = {
  me: '/api/v1/me/access',
  owner: (projectId: string) => `/api/v1/projects/${encode(projectId)}/owner`,
  opened: (projectId: string) => `/api/v1/projects/${encode(projectId)}/opened`,
  notifications: '/api/v1/notifications',
  notificationsRead: '/api/v1/notifications/read',
  adminPeople: '/api/v1/admin/people',
  adminPerson: (principalId: string) => `/api/v1/admin/people/${encode(principalId)}`,
  adminRemove: (principalId: string) => `/api/v1/admin/people/${encode(principalId)}/remove`,
  adminTransfer: (principalId: string) => `/api/v1/admin/people/${encode(principalId)}/transfer-projects`,
  adminGuests: '/api/v1/admin/guests',
} as const;

/** The organisation's own domain: those addresses are Team, every other address is a Guest. */
export const TEAM_DOMAIN = 'everyone.film';
export const isTeamEmail = (email: string) => email.trim().toLowerCase().endsWith(`@${TEAM_DOMAIN}`);

/* ---------- Types (client-side mirrors of the c25 answers) ---------- */

export type { MyAccess } from '../../../../packages/domain/src/private-access';
/** The caller's access to one project, on each folder of GET /project-folders (c25). */
export type FolderAccess = ProjectFolderAccess;
export type { FolderFilter, FolderSort } from '../../../../packages/domain/src/project-folders';
/** c25 member fields on top of the m47 members DTO. */
export type MembersWithOwner = ProjectMembers;
export type NoticeKind = UserNotification['kind'];
export type ServerNotice = Omit<UserNotification, 'kind' | 'detail'> & { kind: NoticeKind | string; detail: UserNotification['detail'] | null };
export interface NoticePage { data: ServerNotice[]; unread_count: number; next_cursor: string | null }
export type PersonKind = 'team' | 'guest';
export type AdminAccessRow = PersonAccessRow;
export type AdminActivity = PersonActivity;
export type { AdminGuest, AdminPerson, AdminPersonDetail };
/** A person's shown name: their name, else their email. */
export const personName = (person: { name: string | null; email?: string | null }) => person.name || person.email || 'Unnamed person';

export const isTeamKind = (kind: AdminPerson['kind'] | PersonKind) => kind === 'team' || kind === 'internal';

/** Server refusals that mean "this server has no c25 route yet". */
export function isUnsupported(reason: unknown): boolean {
  return reason instanceof ApiError && (reason.code === 'FEATURE_NOT_IMPLEMENTED' || reason.status === 404 || reason.status === 405);
}

/* ---------- Who am I (admin / c25 capability probe) ---------- */

let mine: { owner: string; read: Promise<MyAccess | null> } | null = null;
/** GET /me/access, shared by every caller in the tab (per signed-in person). null = the server has no c25 yet, or the
 * answer could not be read (the screens then show the earlier behaviour and nothing admin-only). */
export function loadMyAccess(owner: string): Promise<MyAccess | null> {
  if (mine?.owner === owner) return mine.read;
  const read = api<MyAccess>(ACCESS_PATHS.me).then(result => result.data, () => null);
  mine = { owner, read };
  return read;
}
export type MyAccessState = { status: 'loading' } | { status: 'ready'; access: MyAccess } | { status: 'absent' };
/** Reads GET /me/access for `owner` (the signed-in person). Mounted once by MyAccessProvider; screens use useMyAccess. */
export function useMyAccessRead(owner: string | null | undefined): MyAccessState {
  const [state, setState] = useState<{ owner: string; value: MyAccess | null } | null>(null);
  useEffect(() => {
    if (!owner) return;
    let current = true;
    void loadMyAccess(owner).then(value => { if (current) setState({ owner, value }); });
    return () => { current = false; };
  }, [owner]);
  if (!owner || state?.owner !== owner) return { status: owner ? 'loading' : 'absent' };
  return state.value ? { status: 'ready', access: state.value } : { status: 'absent' };
}

/* ---------- Ownership ---------- */

export async function transferOwnership(projectId: string, input: { principal_id: string; row_version: number }): Promise<MembersWithOwner> {
  return (await api<MembersWithOwner>(ACCESS_PATHS.owner(projectId), mutation('POST', input))).data;
}

/* ---------- Guest opened a project (fire-and-forget, once per visit; the server dedupes 10 minutes) ---------- */

const noted = new Map<string, number>();
export function noteProjectOpened(projectId: string, now = Date.now()) {
  const last = noted.get(projectId);
  if (last !== undefined && now - last < 10 * 60_000) return;
  noted.set(projectId, now);
  void fetch(ACCESS_PATHS.opened(projectId), { method: 'POST', cache: 'no-store', keepalive: true,
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() }, body: '{}' }).catch(() => undefined);
}

/* ---------- Notifications ---------- */

export async function listNotices(options: { unreadOnly?: boolean; cursor?: string | null; signal?: AbortSignal } = {}): Promise<NoticePage> {
  const params = new URLSearchParams();
  if (options.unreadOnly) params.set('unread_only', 'true');
  if (options.cursor) params.set('cursor', options.cursor);
  const query = params.toString();
  const result = await api<ServerNotice[]>(`${ACCESS_PATHS.notifications}${query ? `?${query}` : ''}`, { signal: options.signal }) as Envelope<ServerNotice[]> & { unread_count?: number; data: ServerNotice[] | (NoticePage & { page?: { next_cursor: string | null } }) };
  // The RPC answers { data, unread_count, page }; the route may pass it through as `data` or spread it on the envelope.
  if (Array.isArray(result.data)) return { data: result.data, unread_count: result.unread_count ?? result.data.filter(item => !item.read_at).length, next_cursor: result.page?.next_cursor ?? null };
  const inner = result.data as NoticePage & { page?: { next_cursor: string | null } };
  return { data: inner.data ?? [], unread_count: inner.unread_count ?? 0, next_cursor: inner.page?.next_cursor ?? inner.next_cursor ?? null };
}
export async function markNoticesRead(input: { ids: string[] } | { all: true }): Promise<number | null> {
  const result = (await api<{ unread_count: number }>(ACCESS_PATHS.notificationsRead, mutation('POST', input))).data;
  return typeof result?.unread_count === 'number' ? result.unread_count : null;
}

/* ---------- Admin: People and Guests ---------- */

export async function listAdminPeople(options: { q?: string; kind?: 'all' | PersonKind; cursor?: string | null; limit?: number }, signal?: AbortSignal): Promise<Envelope<AdminPerson[]>> {
  const params = new URLSearchParams();
  if (options.q) params.set('q', options.q);
  if (options.kind && options.kind !== 'all') params.set('kind', options.kind);
  if (options.cursor) params.set('cursor', options.cursor);
  if (options.limit) params.set('limit', String(options.limit));
  const query = params.toString();
  return api<AdminPerson[]>(`${ACCESS_PATHS.adminPeople}${query ? `?${query}` : ''}`, { signal });
}
export async function getAdminPerson(principalId: string, signal?: AbortSignal): Promise<AdminPersonDetail> {
  return (await api<AdminPersonDetail>(ACCESS_PATHS.adminPerson(principalId), { signal })).data;
}
export async function removePerson(principalId: string, transferTo: string | null): Promise<{ moved?: number; ended_projects?: number; ended_grants?: number }> {
  return (await api<{ moved?: number; ended_projects?: number; ended_grants?: number }>(ACCESS_PATHS.adminRemove(principalId), mutation('POST', transferTo ? { transfer_to: transferTo } : {}))).data;
}
export async function transferPersonProjects(principalId: string, to: string): Promise<{ moved: number }> {
  return (await api<{ moved: number }>(ACCESS_PATHS.adminTransfer(principalId), mutation('POST', { to_principal_id: to }))).data;
}
export async function listAdminGuests(cursor: string | null, signal?: AbortSignal): Promise<Envelope<AdminGuest[]>> {
  return api<AdminGuest[]>(`${ACCESS_PATHS.adminGuests}${cursor ? `?cursor=${encode(cursor)}` : ''}`, { signal });
}

/* ---------- Messages for the c25 refusals ---------- */

const MESSAGES: Record<string, string> = {
  OWNER_LOCKED: "The owner's access can't be changed. Transfer ownership first.",
  OWNER_REQUIRED: 'Only the owner (or an admin) can do this.',
  OWNER_TARGET_INVALID: 'Ownership can only move to a team member who is already on this project.',
  GUEST_END_REQUIRED: 'Guests need an end date for their access.',
  GUEST_ROLE_LIMIT: 'Guests can be Viewer or Editor, not Manager.',
  PROJECT_MANAGER_REQUIRED: 'Only the owner or a Manager of this project can move it in or out of a group.',
  GROUP_MANAGER_REQUIRED: 'You need to manage both the project and the group to do this. Ask their owner or a Manager.',
  ADMIN_REQUIRED: 'Only admins can do this.',
  ADMIN_TARGET_FORBIDDEN: "Admins (and you) can't be removed or emptied here.",
  TRANSFER_TARGET_REQUIRED: 'They own projects. Choose who receives them first.',
  ALREADY_MEMBER: 'Already has access. Change their role in Manage access.',
};
/** A readable message for a c25 refusal code, or null for any other error. */
export function accessMessage(reason: unknown): string | null {
  return reason instanceof ApiError ? MESSAGES[reason.code] ?? null : null;
}
