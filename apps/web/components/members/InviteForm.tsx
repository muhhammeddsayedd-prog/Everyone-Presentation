'use client';

import { useState } from 'react';
import type { MemberRole } from '../../../../packages/domain/src/members-types';
import type { GrantScopeType } from '../../../../packages/domain/src/access-scopes';
import { Icon } from '../Icon';
import { ROLE_LABEL, copyText, formatDay } from './member-format';

/* Shared pieces of inviting (m47 + m69g). The invite UI itself is InviteModal (package L). */

/** A project, folder or presentation invite link: the fields the copy row shows. */
export type AnyLink = { invitation: { label: 'team' | 'guest'; role: MemberRole; access_expires_at: string | null }; invite_url: string };
/** Where the invitation gives access (m69g): the project's folder, this workspace, or one presentation (view and comment only). */
export type InviteTarget = { type: 'workspace'; id: string; name?: string } | { type: GrantScopeType; id: string; name: string };
const encode = encodeURIComponent;
export function inviteEndpoint(target: InviteTarget) {
  return target.type === 'workspace' ? `/api/v1/projects/${encode(target.id)}/invitations`
    : target.type === 'folder' ? `/api/v1/folders/${encode(target.id)}/invitations` : `/api/v1/presentation-series/${encode(target.id)}/invitations`;
}
export const SCOPE_HINT = { folder: 'Every workspace in this folder, now and later, and their presentations.', workspace: 'This project and its casting workspace.',
  presentation: 'View and comment on this presentation only. No workspace, library or settings.' } as const;

/** One copy-once invite link: visible now, gone once the dialog closes (only its digest is stored). */
export function InviteLinkRow({ email, link, onCopied }: { email: string; link: AnyLink; onCopied?: () => void }) {
  const [copied, setCopied] = useState<'idle' | 'copied' | 'failed'>('idle');
  return <li className="invite-link-row" data-invite-email={email}>
    <div className="invite-link-who"><strong>{email}</strong>
      <span className={`badge ${link.invitation.label === 'team' ? 'badge-ok' : 'badge-outline'}`}>{link.invitation.label === 'team' ? 'Team' : 'Guest'}</span>
      <span className="small muted">{ROLE_LABEL[link.invitation.role]} · access {link.invitation.access_expires_at ? `until ${formatDay(link.invitation.access_expires_at)}` : 'never ends'}</span></div>
    <div className="invite-link-copy">
      <input className="invite-link-url" readOnly value={link.invite_url} aria-label={`Invite link for ${email}`} onFocus={event => event.currentTarget.select()} />
      <button type="button" className="button button-small button-primary" onClick={async () => { const ok = await copyText(link.invite_url); setCopied(ok ? 'copied' : 'failed'); if (ok) onCopied?.(); }}>
        <Icon name={copied === 'copied' ? 'check' : 'copy'} />{copied === 'copied' ? 'Copied' : 'Copy link'}</button>
    </div>
    {copied === 'failed' && <p className="small muted" role="status">Your browser blocked copying. Select the link and copy it.</p>}
  </li>;
}
