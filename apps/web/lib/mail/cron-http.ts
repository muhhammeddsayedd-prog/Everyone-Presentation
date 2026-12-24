import { createHash, timingSafeEqual } from 'node:crypto';

type Env = Readonly<Record<string, string | undefined>>;
export interface MailTickRuntime {
  tick: () => Promise<{ ok: true; queued: number } | { ok: false; code: string }>;
  drain: (options: { limit: number }) => Promise<{ sent: number; failed: number }>;
}

const NO_STORE = { 'cache-control': 'no-store' };

/** Bearer CRON_SECRET, compared in constant time over fixed-length digests. A missing secret refuses everyone. */
export function cronAuthorised(request: Request, env: Env): boolean {
  const secret = env.CRON_SECRET;
  const header = request.headers.get('authorization');
  if (!secret || secret.length < 16 || !header) return false;
  const digest = (value: string) => createHash('sha256').update(value, 'utf8').digest();
  return timingSafeEqual(digest(header), digest(`Bearer ${secret}`));
}

/** Vercel Cron, once a day: queue "access ends in 3 days" notices, then send what is waiting. */
export async function handleMailTick(request: Request, env: Env, runtime: MailTickRuntime): Promise<Response> {
  if (!cronAuthorised(request, env)) return Response.json({ error: { code: 'UNAUTHORIZED' } }, { status: 401, headers: NO_STORE });
  const tick = await runtime.tick();
  const drained = await runtime.drain({ limit: 50 });
  const body = { queued: tick.ok ? tick.queued : 0, sent: drained.sent, failed: drained.failed, ...(tick.ok ? {} : { tick_error: tick.code }) };
  return Response.json(body, { status: tick.ok ? 200 : 503, headers: NO_STORE });
}
