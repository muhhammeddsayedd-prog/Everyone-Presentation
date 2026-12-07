/* Cycle 14 (Breadfast test): a refusal tells Claude exactly what to say to the person. Claude talks to a casting
 * person, not to an administrator, so a permission refusal names who can do it (the project's managers, then editors,
 * read with the caller's own access) and gives a ready sentence. Only fixed, public fields are added: details.can_do
 * (names and project roles), details.say (the sentence) and, for files, details.upload_page. */

export interface RefusalContact { name: string; role: 'manager' | 'editor' }
export interface RefusalScope { projectId?: string; workspaceId?: string }
export type ContactLookup = (scope: RefusalScope) => Promise<RefusalContact[]>;

/** What each capability lets a person do, in plain words. */
const ACTION: Record<string, string> = {
  'projects.read': 'open this project',
  'projects.write': 'change the project (its name, client, archive or labels)',
  'workspaces.read': 'open this presentation',
  'workspaces.write': 'make this change in the presentation',
  'cast.read': 'look people up in the cast library',
  'cast.upload': 'upload files',
  'cast.write': 'change people\'s details',
  'cast.review': 'confirm people\'s facts',
  'presentations.generate': 'export or build the presentation',
  'review_links.manage': 'share links with the client',
  'settings.manage': 'change Studio settings',
  'operations.read': 'see processing jobs',
  'operations.retry': 'retry processing jobs',
};
const ROLE_LABEL = { manager: 'project manager', editor: 'editor' } as const;
const ATOM = /[a-z_]{1,40}\.[a-z_]{1,40}/gu;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}
const isId = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,200}$/u.test(value);

/** Where a refused call pointed: a project or a workspace id in its arguments (or in its body). */
export function refusalScope(input: unknown): RefusalScope {
  const args = record(input); const body = record(args.body);
  const projectId = [args.project_id, body.project_id].find(isId);
  const workspaceId = [args.workspace_id, body.workspace_id].find(isId);
  return { ...(projectId ? { projectId } : {}), ...(workspaceId ? { workspaceId } : {}) };
}

/** The capabilities a refusal names, as atomic grants (expressions such as "a AND b" are split). */
export function refusedCapabilities(details: Record<string, unknown>): string[] {
  const named = [...(Array.isArray(details.capabilities) ? details.capabilities : []), details.capability].filter((item): item is string => typeof item === 'string');
  return [...new Set(named.flatMap(item => item.match(ATOM) ?? []))].filter(item => Object.hasOwn(ACTION, item)).slice(0, 4);
}

function people(contacts: RefusalContact[]): string {
  const named = contacts.slice(0, 3).map(contact => `${contact.name} (${ROLE_LABEL[contact.role]})`);
  return named.length <= 1 ? named.join('') : `${named.slice(0, -1).join(', ')} or ${named[named.length - 1]}`;
}

/** The sentence for the person when the account lacks a capability. */
export function capabilitySentence(capabilities: string[], contacts: RefusalContact[]): string {
  const action = capabilities.length ? capabilities.map(item => ACTION[item]).join(' and ') : 'do this';
  return contacts.length
    ? `Your account can't ${action} here. Ask ${people(contacts)} to do it, or ask the Studio administrator to give your account that access.`
    : `Your account can't ${action} here. Ask a producer or the Studio administrator (the workspace owner) to do it, or to give your account that access.`;
}

/** Ready sentences for the refusals that do not depend on who can act. */
export const SAY: Record<string, string> = {
  CLIENT_NOT_LINKED: 'This project isn\'t linked to a client record yet, so I can\'t set the client name. I can put the logo on the slides now if you share it; '
    + 'for the client name, a producer needs to link the client to the project in the central projects records.',
  CLIENT_WRITE_NOT_GRANTED: 'Your account can\'t edit this client\'s record. Ask the producer who manages this client to change the name or logo, '
    + 'or to give you client edit access. I can still put the logo on the slides of this presentation.',
  CLIENT_LOGO_NOT_READY: 'That logo file hasn\'t finished uploading. Share it as a Google Drive or Dropbox link, or upload it on the Studio page, and I\'ll use it.',
};

const CONTACT_CODES = new Set(['CAPABILITY_REQUIRED']);

/** Adds details.say (and details.can_do for permission refusals) to a failed operation's envelope, and appends the
 * sentence to the message. Never throws: a lookup that fails leaves the generic sentence. */
export async function explainRefusal(envelope: Record<string, unknown>, input: unknown, lookup?: ContactLookup): Promise<Record<string, unknown>> {
  const error = record(envelope.error); const code = typeof error.code === 'string' ? error.code : '';
  const details = record(error.details);
  if (typeof details.say === 'string') return envelope;
  let say: string | undefined; let can_do: RefusalContact[] | undefined;
  if (CONTACT_CODES.has(code)) {
    const scope = { ...refusalScope(input), ...(isId(details.project_id) ? { projectId: details.project_id } : {}) };
    let contacts: RefusalContact[] = [];
    if (lookup && (scope.projectId || scope.workspaceId)) { try { contacts = (await lookup(scope)).slice(0, 3); } catch { contacts = []; } }
    say = capabilitySentence(refusedCapabilities(details), contacts); can_do = contacts;
  } else if (Object.hasOwn(SAY, code)) say = SAY[code];
  if (!say) return envelope;
  const message = typeof error.message === 'string' ? error.message : '';
  return { ...envelope, error: { ...error, message: `${message}${message ? ' ' : ''}Tell the person: "${say}"`,
    details: { ...details, say, ...(can_do ? { can_do } : {}) } } };
}

/** The people who can act on a project: active managers first, then editors, never the caller. */
export function contactsFrom(members: readonly { name: string; role: string; status: string; is_self: boolean }[]): RefusalContact[] {
  const rank = { manager: 0, editor: 1 } as Record<string, number>;
  return members.filter(member => !member.is_self && member.status === 'active' && (member.role === 'manager' || member.role === 'editor')
    && typeof member.name === 'string' && member.name.trim() && member.name !== 'Member')
    .sort((a, b) => rank[a.role] - rank[b.role]).slice(0, 3).map(member => ({ name: member.name.trim().slice(0, 80), role: member.role as RefusalContact['role'] }));
}
