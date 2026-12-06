/** The Kylon channel where Claude builds presentations with the team (owner 2026-12-06: the link is supplied later).
 * Set NEXT_PUBLIC_CLAUDE_CHANNEL_URL at build time; only https links are used. */
export function claudeChannelUrl(): string | null {
  const value = process.env.NEXT_PUBLIC_CLAUDE_CHANNEL_URL?.trim();
  if (!value) return null;
  try { const url = new URL(value); return url.protocol === 'https:' ? url.toString() : null; } catch { return null; }
}
