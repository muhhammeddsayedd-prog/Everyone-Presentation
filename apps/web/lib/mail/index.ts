/**
 * Everyone Studio email. SMTP settings come from the environment only (EPS_SMTP_*, EPS_MAIL_FROM, APP_BASE_URL);
 * the outbox is read through the dedicated eps_mailer login role (EPS_MAILER_DATABASE_URL + CA). Without
 * configuration every call is a quiet no-op that writes one warning code. Nothing here throws to the caller.
 */
import { defaultMailerDependencies, drainMailOutboxWith, kickMailOutboxWith, runMailerTickWith, sendInviteEmailWith } from './mailer.ts';
import type { InviteEmailInput } from './templates.ts';

export type { InviteEmailInput } from './templates.ts';

export async function sendInviteEmail(input: {
  to: string; inviterName: string | null; scopeType: 'project' | 'folder' | 'presentation'; scopeName: string;
  role: 'viewer' | 'editor' | 'manager'; accessEndsAt: string | null; inviteUrl: string; message: string | null;
}): Promise<{ sent: boolean }> {
  try { return await sendInviteEmailWith(input satisfies InviteEmailInput, defaultMailerDependencies()); }
  catch { return { sent: false }; }
}

export async function drainMailOutbox(options?: { limit?: number }): Promise<{ sent: number; failed: number }> {
  try { return await drainMailOutboxWith(options, defaultMailerDependencies()); }
  catch { return { sent: 0, failed: 0 }; }
}

export async function runMailerTick(): Promise<{ ok: true; queued: number } | { ok: false; code: string }> {
  try { return await runMailerTickWith(defaultMailerDependencies()); }
  catch { return { ok: false, code: 'TICK_FAILED' }; }
}

// Loaded on first use, not at the top: importing next/server outside a Next runtime breaks other route tests
// (the same rule as presentation-http's afterResponse).
let nextAfter: Promise<((task: () => Promise<unknown>) => void) | null> | undefined;

/** Fire-and-forget: after the current response, send what is waiting in the outbox. Outside a request: nothing. */
export function kickMailOutbox(): void {
  try {
    const deps = defaultMailerDependencies();
    if (!deps.env.EPS_MAILER_DATABASE_URL?.trim()) return;
    nextAfter ??= import('next/server').then(module => module.after as (task: () => Promise<unknown>) => void, () => null);
    void nextAfter.then(after => {
      if (!after) return;
      kickMailOutboxWith(deps, task => { after(async () => { await task().catch(() => undefined); }); return true; });
    }, () => undefined);
  } catch { /* never affects the request */ }
}
