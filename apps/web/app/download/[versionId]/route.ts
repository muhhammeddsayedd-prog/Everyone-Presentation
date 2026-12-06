import { currentActor } from '../../../lib/session';
import { readRuntimeConfig } from '../../../lib/config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const PRIVATE = { 'Cache-Control': 'private, no-store, max-age=0', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };

/** A download link Claude gives the person: no secret in it. Signed in (to Studio, in this browser) → the file's own
 * access-checked content route. Otherwise a short page asks them to sign in first. Nobody without access gets the file. */
export async function GET(request: Request, { params }: { params: Promise<{ versionId: string }> }) {
  const { versionId } = await params;
  const format = new URL(request.url).searchParams.get('format') ?? 'pdf';
  if (!UUID.test(versionId) || !['pdf', 'pptx', 'keynote'].includes(format)) return new Response('This download link is not valid.', { status: 400, headers: PRIVATE });
  const origin = new URL(readRuntimeConfig().baseUrl).origin;
  const actor = await currentActor(false).catch(() => null);
  if (actor) {
    const path = `/api/v1/versions/${versionId}/${format === 'pdf' ? 'pdf' : 'pptx'}/content${format === 'keynote' ? '?variant=keynote' : ''}`;
    return new Response(null, { status: 302, headers: { ...PRIVATE, Location: `${origin}${path}` } });
  }
  const page = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sign in to download</title>
<style>body{font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1.5rem;color:#111}a{color:#111}</style></head>
<body><h1>Sign in to download</h1><p>This file belongs to an Everyone Presentation Studio project. <a href="${origin}/">Sign in to Studio</a> in this browser, then open the download link again.</p></body></html>`;
  return new Response(page, { status: 401, headers: { ...PRIVATE, 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'" } });
}
