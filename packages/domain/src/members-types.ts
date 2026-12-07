/* Project members and invitations (cycle 12, m47). People join a project through a single-use copy-link invitation
   (the app sends no email). Each membership has a role and an access end date (null = never). "Team" people are
   enrolled through the organisation's email domain; "Guest" people joined only through invitations. */

export type MemberRole = 'viewer' | 'editor' | 'manager';
export type PrincipalKind = 'internal' | 'external';
export type InvitationStatus = 'pending' | 'accepted' | 'revoked' | 'expired';
export const MEMBER_ROLES: readonly MemberRole[] = ['viewer', 'editor', 'manager'];
export const INVITE_MESSAGE_LIMIT = 1000;

export interface PersonRef { id: string; name: string }

export interface ProjectInvitation {
  id: string;
  project_id: string;
  email: string;
  /** team = an address at the organisation's domain; guest = anyone else. */
  label: 'team' | 'guest';
  role: MemberRole;
  /** When the invitee's access will end; null = never. */
  access_expires_at: string | null;
  /** When this link stops working (14 days after creation or the last resend). */
  invite_expires_at: string;
  status: InvitationStatus;
  message: string | null;
  invited_by: PersonRef;
  created_at: string;
  accepted_at: string | null;
  row_version: number;
}
/** Create and resend answer with the invitation and the raw link, shown once (only its digest is stored). */
export interface InvitationLink { invitation: ProjectInvitation; invite_url: string }

export interface ProjectMember {
  principal_id: string;
  name: string;
  /** Visible to managers and to the member themselves; null otherwise. */
  email: string | null;
  kind: PrincipalKind;
  role: MemberRole;
  expires_at: string | null;
  status: 'active' | 'expired';
  /** folder = access that flows down from a folder grant (m69g); it is changed on the folder, not here. */
  source: 'domain' | 'invitation' | 'legacy' | 'creator' | 'folder';
  /** The folder a folder-sourced membership comes from. */
  via_folder?: { id: string; name: string } | null;
  invited_by: PersonRef | null;
  last_active_at: string | null;
  row_version: number;
  is_self: boolean;
  can_change_role: boolean;
  can_change_expiry: boolean;
  can_revoke: boolean;
}
export interface ProjectMembers {
  project_id: string;
  can_manage: boolean;
  members: ProjectMember[];
  /** Pending invitations (all of them for managers; the caller's own otherwise). */
  invitations: ProjectInvitation[];
}

export interface InviteCreate { email: string; role: MemberRole; access_expires_at: string | null; message?: string | null }
export interface MemberPatch { row_version: number; role?: MemberRole; expires_at?: string | null }
export interface MemberVersionInput { row_version: number }

/** What the accept page shows to anyone holding the link (signed in or not). */
export interface InvitationPreview {
  project: { id: string; name: string };
  inviter_name: string;
  role: MemberRole;
  label: 'team' | 'guest';
  email_hint: string;
  access_expires_at: string | null;
  invite_expires_at: string;
  status: InvitationStatus;
  message: string | null;
  signed_in: boolean;
  /** null when nobody is signed in. */
  email_matches: boolean | null;
}
export interface InvitationAccepted { project_id: string; role: MemberRole; expires_at: string | null; kind: PrincipalKind; invitation_id: string }

/** The caller's own access to one project, for the "your access ended" screen. */
export interface MyProjectAccess {
  project_id: string;
  status: 'active' | 'expired' | 'revoked' | 'none';
  project_name?: string;
  role?: MemberRole;
  expires_at?: string | null;
  inviter?: PersonRef | null;
}
