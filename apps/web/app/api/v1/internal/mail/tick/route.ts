import { handleMailTick } from '../../../../../../lib/mail/cron-http';
import { drainMailOutbox, runMailerTick } from '../../../../../../lib/mail';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request: Request) {
  return await handleMailTick(request, process.env, { tick: runMailerTick, drain: drainMailOutbox });
}
