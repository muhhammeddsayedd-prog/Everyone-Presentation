/** Any other /.well-known path (root protected-resource fallback, openid-configuration, path-suffixed AS metadata, ...)
 * is a JSON 404, not the HTML app page with 200: OAuth clients probing fallbacks must not parse an HTML page as metadata.
 * The real documents stay on their own routes: /.well-known/oauth-protected-resource/mcp and
 * /.well-known/oauth-authorization-server. */
export const dynamic = 'force-dynamic';

function notFound(): Response {
  return Response.json({ error: 'not_found' }, { status: 404, headers: { 'cache-control': 'no-store' } });
}
export { notFound as GET, notFound as OPTIONS };
