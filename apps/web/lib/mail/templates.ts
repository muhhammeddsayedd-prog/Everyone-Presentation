import { cleanMessage, cleanText, escapeHtml, headerSafe, isUuid, readableDate, relativeDays, safeLink } from './text.ts';

export interface RenderedMail { subject: string; text: string; html: string }
export type OutboxKind = 'access_added' | 'access_removed' | 'ownership_transferred' | 'access_ending';
export const OUTBOX_KINDS: readonly OutboxKind[] = ['access_added', 'access_removed', 'ownership_transferred', 'access_ending'];
export type ScopeType = 'project' | 'folder' | 'presentation';
export type MemberRole = 'viewer' | 'editor' | 'manager';

export interface InviteEmailInput {
  to: string; inviterName: string | null; scopeType: ScopeType; scopeName: string; role: MemberRole;
  accessEndsAt: string | null; inviteUrl: string; message: string | null;
}

const ROLE: Record<MemberRole, string> = { viewer: 'a Viewer', editor: 'an Editor', manager: 'a Manager' };
const ABOUT = 'Everyone Studio is where the Everyone team builds and shares casting presentations.';

/** One paragraph is a list of parts: plain text or a link. Both renderings are built from the same parts. */
type Part = string | { link: string; label: string };
type Paragraph = Part[];

function toText(paragraphs: Paragraph[]): string {
  return `${paragraphs.map(p => p.map(part => typeof part === 'string' ? part : `${part.label}: ${part.link}`).join('')).join('\n\n')}\n`;
}
function toHtml(paragraphs: Paragraph[], preheader: string): string {
  const body = paragraphs.map(p => `<p style="margin:0 0 16px">${p.map(part => typeof part === 'string'
    ? escapeHtml(part).replace(/\n/gu, '<br>')
    : `<a href="${escapeHtml(part.link)}" style="color:#111;font-weight:600">${escapeHtml(part.label)}</a>`).join('')}</p>`).join('\n');
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(preheader)}</title></head>
<body style="margin:0;padding:24px;background:#f6f6f4;font-family:-apple-system,'Segoe UI',Helvetica,Arial,sans-serif;font-size:15px;line-height:1.5;color:#111">
<div style="max-width:560px;margin:0 auto;background:#fff;border-radius:12px;padding:28px">
${body}
</div>
</body></html>
`;
}
function render(subject: string, paragraphs: Paragraph[]): RenderedMail {
  const safeSubject = headerSafe(subject);
  return { subject: safeSubject, text: toText(paragraphs), html: toHtml(paragraphs, safeSubject) };
}

function quoted(name: string): string { return `“${name}”`; }
function scopePhrase(type: ScopeType | null, name: string): string {
  if (type === 'folder') return `the folder ${quoted(name)}`;
  if (type === 'presentation') return `the presentation ${quoted(name)}`;
  return quoted(name);
}
function role(value: unknown): string | null {
  return typeof value === 'string' && Object.hasOwn(ROLE, value) ? ROLE[value as MemberRole] : null;
}
function scopeType(value: unknown): ScopeType | null {
  return value === 'project' || value === 'folder' || value === 'presentation' ? value : null;
}

export function renderInviteEmail(input: InviteEmailInput): RenderedMail | null {
  const link = safeLink(input.inviteUrl);
  const name = cleanText(input.scopeName);
  const type = scopeType(input.scopeType);
  const as = role(input.role);
  if (!link || !name || !type || !as) return null;
  const inviter = cleanText(input.inviterName) || 'Someone at Everyone';
  const ends = readableDate(input.accessEndsAt);
  const message = cleanMessage(input.message);
  const paragraphs: Paragraph[] = [[`${inviter} invited you to ${scopePhrase(type, name)} as ${as}.`]];
  if (message) paragraphs.push([`Their message:\n${message}`]);
  if (ends) paragraphs.push([`Your access ends on ${ends}.`]);
  paragraphs.push([{ link, label: 'Accept the invitation' }]);
  paragraphs.push([`${ABOUT} Sign in with this email address (${cleanText(input.to, 254)}) to open it. The link is for you only.`]);
  return render(`${inviter} invited you to ${quoted(name)}`, paragraphs);
}

interface OutboxPayload { project_id?: unknown; project_name?: unknown; actor_name?: unknown; role?: unknown; expires_at?: unknown;
  scope?: unknown; scope_type?: unknown; scope_name?: unknown }

/** Payload is untrusted database data: it only fills in wording and links, never recipients. */
export function renderOutboxEmail(kind: unknown, payload: unknown, appBaseUrl: string, now: Date = new Date()): RenderedMail | null {
  if (typeof kind !== 'string' || !(OUTBOX_KINDS as readonly string[]).includes(kind)) return null;
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const p = payload as OutboxPayload;
  const scope = p.scope !== null && typeof p.scope === 'object' && !Array.isArray(p.scope) ? p.scope as Record<string, unknown> : {};
  const type = scopeType(scope.type ?? p.scope_type) ?? 'project';
  const named = cleanText(type === 'project' ? p.project_name ?? scope.name ?? p.scope_name : scope.name ?? p.scope_name ?? p.project_name);
  const what = named ? scopePhrase(type, named) : `a ${type}`;
  const title = named ? quoted(named) : `a ${type}`;
  const actor = cleanText(p.actor_name) || 'Someone at Everyone';
  const as = role(p.role);
  const base = appBaseUrl.replace(/\/+$/u, '');
  const openLink = type !== 'folder' && isUuid(p.project_id) ? `${base}/projects/${p.project_id.toLowerCase()}` : `${base}/projects`;
  const openLabel = type === 'project' ? 'Open the project' : 'Open Everyone Studio';
  const ends = readableDate(p.expires_at);
  switch (kind as OutboxKind) {
    case 'access_added': {
      const paragraphs: Paragraph[] = [[`${actor} added you to ${what}${as ? ` as ${as}` : ''}.`]];
      if (ends) paragraphs.push([`Your access ends on ${ends}.`]);
      paragraphs.push([{ link: openLink, label: openLabel }]);
      paragraphs.push([`${ABOUT} Sign in with this email address to open it.`]);
      return render(`${actor} added you to ${title}`, paragraphs);
    }
    case 'access_removed':
      return render(`Your access to ${title} has been removed`, [
        [`${actor} removed your access to ${what}.`],
        ['You can no longer open it in Everyone Studio. If you think this is a mistake, ask them directly.'],
      ]);
    case 'ownership_transferred':
      return render(`You are now the owner of ${title}`, [
        [`${actor} made you the owner of ${what}.`],
        ['You can now decide who has access and pass ownership on later.'],
        [{ link: openLink, label: openLabel }],
      ]);
    case 'access_ending': {
      const when = relativeDays(p.expires_at, now);
      const paragraphs: Paragraph[] = [[ends
        ? `Your access to ${what} ends on ${ends}${when ? ` (${when})` : ''}.`
        : `Your access to ${what} ends soon.`]];
      paragraphs.push(['If you still need it, ask the person who invited you to extend it.']);
      paragraphs.push([{ link: openLink, label: openLabel }]);
      return render(`Your access to ${title} ends ${when ?? 'soon'}`, paragraphs);
    }
  }
}
