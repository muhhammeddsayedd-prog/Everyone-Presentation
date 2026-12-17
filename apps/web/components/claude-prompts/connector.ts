/** How Claude (claude.ai, Desktop, mobile) connects to the Studio as a custom connector (owner 2026-12-06: testing with
 * individual Claude accounts, so each person adds the connector with the OAuth client ID themselves).
 * See docs/CLAUDE_CONNECTOR_SETUP.md. Nothing here is secret: the client is a public PKCE client. */

/** The public PKCE client bound for claude.ai (redirect https://claude.ai/api/mcp/auth_callback). */
const CLAUDE_AI_CLIENT_ID = 'b5c75c25-bda1-41a4-a0bd-d4d139e26931';

export const CONNECTOR_NAME = 'Everyone Presentation Studio';
export const CONNECTOR_TEST_PROMPT = 'List my Everyone projects.';

/** The one MCP endpoint the claude.ai client is bound to. The consent binding allows exactly one enabled resource per
 * client (eps.mcp_oauth_resources), and preview hosts (slides, staging) are not that resource, so the guide must not
 * hand out the current page's origin: a connector on another host fails at sign-in ("Couldn't register ..."). */
const CLAUDE_AI_CONNECTOR_URL = 'https://everyone-presentation-pilot.vercel.app/mcp';

export function connectorUrl(): string {
  const value = process.env.NEXT_PUBLIC_CLAUDE_CONNECTOR_URL?.trim();
  return value && /^https:\/\/[^/?#@\s]+\/mcp$/u.test(value) ? value : CLAUDE_AI_CONNECTOR_URL;
}

export function connectorClientId(): string {
  const value = process.env.NEXT_PUBLIC_CLAUDE_CONNECTOR_CLIENT_ID?.trim();
  return value && /^[0-9a-f-]{36}$/iu.test(value) ? value : CLAUDE_AI_CLIENT_ID;
}

export type ConnectStep = 'settings' | 'add' | 'approve' | 'try' | 'done';

/** The screen-recorded walkthrough (owner's recording, 2026-12-17): Claude's Settings → Connectors, adding the custom
 * connector, and turning it on in a chat. It lives with the other recordings (components/guides/flow-videos.ts); each
 * step's `at` (seconds) lets the step list seek the video, and the video marks the step it is showing. */
export const CONNECT_VIDEO: { id: string; chapters: { step: ConnectStep; at: number }[] } = {
  id: 'C2-claude-connector',
  chapters: [{ step: 'settings', at: 0 }, { step: 'add', at: 33 }, { step: 'try', at: 56 }],
};
/** Other recordings offered beside it: the Studio's own Claude places, and the Claude prompts library. */
export const CLAUDE_VIDEOS: { id: string; label: string }[] = [
  { id: CONNECT_VIDEO.id, label: 'Connect in Claude' },
  { id: 'C1-studio-claude', label: 'Claude in the Studio' },
  { id: '05-build-with-claude', label: 'Claude prompts' },
];

// c18: whether Claude is connected is read from the Studio (components/claude/useClaudeConnection.ts, m81); the old
// per-browser toggle (localStorage eps.claude-connected) is no longer read or written.

/** Points at the ? in the top bar, where Claude prompts always live, for a moment. */
export function pointAtHelp(): void {
  const button = document.querySelector<HTMLElement>('.help-button');
  if (!button) return;
  button.dataset.coach = 'on';
  window.setTimeout(() => { delete button.dataset.coach; }, 2600);
}
