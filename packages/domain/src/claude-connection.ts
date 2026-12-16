import { DomainError, type Actor } from './types.ts';

/* Whether the signed-in user's Claude is connected to the Studio (c18, m81). Connected means the user has at least one
   live sign-in session made through an enabled Studio connector client (claude.ai on production, staging or the slides
   preview). It is read from the sign-in records, never typed in by the user, and only for the user asking.
   Guidance only: it never grants anything. Disconnecting in Claude does not always end the session at once, so a
   connector removed in Claude can still read as connected until that session expires. */

export const CLAUDE_CONNECTION_SESSION_LIMIT = 99;
export interface ClaudeConnection {
  connected: boolean;
  /** Claude connector sessions of this user seen calling the Studio in the last 60 days (m81 notes), capped at 99. */
  sessions: number;
}
export interface ClaudeConnectionOperations {
  getClaudeConnection(actor: Actor): Promise<ClaudeConnection>;
}
export const NOT_CONNECTED: Readonly<ClaudeConnection> = Object.freeze({ connected: false, sessions: 0 });

function plain(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
}

/** Strict projection of the stored answer (central RPC or fixture file). */
export function claudeConnectionDto(value: unknown): ClaudeConnection {
  const bad = (): never => { throw new DomainError('CENTRAL_RESPONSE_INVALID', 'The Claude connection did not match its published contract.', 503); };
  if (!plain(value) || Object.keys(value).length !== 2 || !Object.hasOwn(value, 'connected') || !Object.hasOwn(value, 'sessions')) bad();
  const row = value as Record<string, unknown>;
  if (typeof row.connected !== 'boolean' || !Number.isSafeInteger(row.sessions)) bad();
  const sessions = row.sessions as number;
  if (sessions < 0 || sessions > CLAUDE_CONNECTION_SESSION_LIMIT || row.connected !== (sessions > 0)) bad();
  return { connected: row.connected as boolean, sessions };
}
