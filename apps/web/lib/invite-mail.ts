import { defaultGuestEnd, type AccessScopeOperations, type Actor, type InvitationLink, type InviteResult, type MemberOperations, type MemberRole,
  type PrivateAccessOperations, type ProjectWithPeople, type ScopeInviteResult } from '@eps/domain';

/* c25: invite emails and the notice outbox, around the shared member, scope and private-access operations. The raw invite
   link exists only in the web request that made it, so this layer emails it (sendInviteEmail never throws; a refusal
   or a missing mail setup answers email_sent: false and the link is still shown once). Every change that can notify
   someone (added at once, access removed, ownership moved, admin remove/transfer, a project created with people) kicks
   the outbox after the response. HTTP and MCP use the same decorated services, so both behave alike. */

export interface InviteEmail {
  to: string; inviterName: string | null; scopeType: 'project' | 'folder' | 'presentation'; scopeName: string;
  role: MemberRole; accessEndsAt: string | null; inviteUrl: string; message: string | null;
}
export interface InviteMailer {
  sendInviteEmail(input: InviteEmail): Promise<{ sent: boolean }>;
  kickMailOutbox(): void;
}
export interface InviteMailContext {
  mailer: InviteMailer;
  /** The project's name for the email (read as the acting person); a failure falls back to a neutral name. */
  projectName(actor: Actor, projectId: string): Promise<string>;
}

async function sent(mailer: InviteMailer, input: InviteEmail): Promise<boolean> {
  try { return (await mailer.sendInviteEmail(input)).sent === true; } catch { return false; }
}
function kick(mailer: InviteMailer) { try { mailer.kickMailOutbox(); } catch { /* never affects the answer */ } }
async function nameOf(context: InviteMailContext, actor: Actor, projectId: string): Promise<string> {
  try { const name = await context.projectName(actor, projectId); return typeof name === 'string' && name.trim() ? name : 'a project'; }
  catch { return 'a project'; }
}

export function withMemberMail(members: MemberOperations, context: InviteMailContext): MemberOperations {
  return {
    ...members,
    async inviteToProject(actor, projectId, input, mutation): Promise<InviteResult> {
      const result = await members.inviteToProject(actor, projectId, input, mutation);
      if (result.delivery === 'added' || !result.invite_url) { kick(context.mailer); return result; }
      const invitation = result.invitation;
      const emailSent = await sent(context.mailer, { to: invitation.email, inviterName: invitation.invited_by?.name ?? null, scopeType: 'project',
        scopeName: await nameOf(context, actor, projectId), role: invitation.role, accessEndsAt: invitation.access_expires_at, inviteUrl: result.invite_url,
        message: invitation.message });
      return { ...result, email_sent: emailSent };
    },
    async resendInvitation(actor, invitationId, input, mutation): Promise<InvitationLink> {
      const result = await members.resendInvitation(actor, invitationId, input, mutation);
      const invitation = result.invitation;
      const emailSent = await sent(context.mailer, { to: invitation.email, inviterName: invitation.invited_by?.name ?? null, scopeType: 'project',
        scopeName: await nameOf(context, actor, invitation.project_id), role: invitation.role, accessEndsAt: invitation.access_expires_at,
        inviteUrl: result.invite_url, message: invitation.message });
      return { ...result, email_sent: emailSent };
    },
    async revokeProjectMember(actor, projectId, principalId, input, mutation) {
      const result = await members.revokeProjectMember(actor, projectId, principalId, input, mutation);
      kick(context.mailer);
      return result;
    },
  };
}

export function withScopeMail(scopes: AccessScopeOperations, context: InviteMailContext): AccessScopeOperations {
  return {
    ...scopes,
    async inviteToScope(actor, type, id, input, mutation): Promise<ScopeInviteResult> {
      const result = await scopes.inviteToScope(actor, type, id, input, mutation);
      if (result.delivery === 'added' || !result.invite_url) { kick(context.mailer); return result; }
      const invitation = result.invitation;
      const emailSent = await sent(context.mailer, { to: invitation.email, inviterName: invitation.invited_by?.name ?? null, scopeType: invitation.scope.type,
        scopeName: invitation.scope.name, role: invitation.role, accessEndsAt: invitation.access_expires_at, inviteUrl: result.invite_url, message: invitation.message });
      return { ...result, email_sent: emailSent };
    },
    async revokeAccessGrant(actor, grantId, input, mutation) {
      const result = await scopes.revokeAccessGrant(actor, grantId, input, mutation);
      kick(context.mailer);
      return result;
    },
  };
}

export function withPrivateAccessMail(access: PrivateAccessOperations, context: InviteMailContext & {
  /** The owner's name for a project created with people (the person the invitees know). */
  ownerName?(actor: Actor, projectId: string): Promise<string | null>;
}): PrivateAccessOperations {
  return {
    ...access,
    async transferProjectOwnership(actor, projectId, input, mutation) {
      const result = await access.transferProjectOwnership(actor, projectId, input, mutation); kick(context.mailer); return result;
    },
    async adminRemovePerson(actor, principalId, input, mutation) {
      const result = await access.adminRemovePerson(actor, principalId, input, mutation); kick(context.mailer); return result;
    },
    async adminTransferProjects(actor, principalId, input, mutation) {
      const result = await access.adminTransferProjects(actor, principalId, input, mutation); kick(context.mailer); return result;
    },
    async createProjectWithPeople(actor, input, mutation): Promise<ProjectWithPeople> {
      const project = await access.createProjectWithPeople(actor, input, mutation);
      kick(context.mailer);
      const links = project.people.filter(row => row.delivery === 'link' && row.invite_url);
      if (!links.length) return project;
      let inviter: string | null = null;
      try { inviter = await context.ownerName?.(actor, project.id) ?? null; } catch { inviter = null; }
      const requested = new Map((input.members ?? []).map(member => [member.email.trim().toLowerCase(), member]));
      const people = await Promise.all(project.people.map(async row => {
        if (row.delivery !== 'link' || !row.invite_url) return row;
        const member = requested.get(row.email);
        const emailSent = await sent(context.mailer, { to: row.email, inviterName: inviter, scopeType: 'project', scopeName: project.name,
          // A link goes to a guest (or a colleague without an account yet, whose access will not end): the end the server
          // sent is the one asked for, else the 30-day guest default of this hour.
          role: member?.role ?? 'viewer', accessEndsAt: member?.access_expires_at ?? defaultGuestEnd(), inviteUrl: row.invite_url, message: null });
        return { ...row, email_sent: emailSent };
      }));
      return { ...project, people };
    },
  };
}
