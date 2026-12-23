/* c23: the response headers every Studio address gets (next.config.ts `headers()`), kept here so tests can read the
 * exact rules. Plain module, no app aliases (next.config loads it).
 *
 * Order matters: when two rules match a path and set the same header, Next keeps the LAST one. So the general rule
 * comes first and the sensitive rules after it, and a sensitive address always ends with `frame-ancestors 'none'`.
 */
import { frameAncestorsDirective, type EmbedConfig } from './embed-config.ts';

export type HeaderRule = { source: string; headers: { key: string; value: string }[] };

/** Never shown inside any window, Kylon included: Claude's approval page, invitations, guest review links, shared video
 * links, download links, the window sign-in pop-up itself, the API, the MCP endpoint, discovery and development pages. */
export const NEVER_FRAMED_SOURCES = Object.freeze([
  '/oauth/:path*', '/invite', '/invite/:path*', '/r/:path*', '/m/:path*', '/download/:path*',
  '/auth/frame', '/auth/frame/:path*', '/api/:path*', '/mcp', '/mcp/:path*', '/.well-known/:path*', '/dev/:path*',
]);

const NEVER_FRAMED = [
  { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
  { key: 'X-Frame-Options', value: 'DENY' },
];

export function securityHeaderRules(embed: EmbedConfig): HeaderRule[] {
  const general = [
    { key: 'X-Content-Type-Options', value: 'nosniff' },
    { key: 'Referrer-Policy', value: 'no-referrer' },
    { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
    { key: 'Content-Security-Policy', value: frameAncestorsDirective(embed) },
    // Off: the old header stays for browsers that predate frame-ancestors. On: it must go, as it would block Kylon too.
    ...(embed.enabled ? [] : [{ key: 'X-Frame-Options', value: 'DENY' }]),
  ];
  return [
    { source: '/:path*', headers: general },
    ...NEVER_FRAMED_SOURCES.map(source => ({ source, headers: NEVER_FRAMED })),
    // API answers (pictures, videos, files) may only be loaded by Studio's own pages, never embedded by another site
    // (other apps run inside Kylon too, and the window's sign-in cookie travels with requests made under Kylon).
    { source: '/api/:path*', headers: [{ key: 'Cross-Origin-Resource-Policy', value: 'same-origin' }] },
  ];
}

/** Test helper: the headers a path ends up with, matching sources the way Next does for these forms only ('/:path*',
 * '/exact', '/prefix/:path*' which also matches '/prefix'). Later rules replace earlier values of the same header. */
export function headersForPath(pathname: string, rules: HeaderRule[]): Record<string, string> {
  const result: Record<string, string> = {};
  for (const rule of rules) {
    if (!sourceMatches(rule.source, pathname)) continue;
    for (const { key, value } of rule.headers) result[key.toLowerCase()] = value;
  }
  return result;
}

function sourceMatches(source: string, pathname: string): boolean {
  if (source === '/:path*') return true;
  if (source.endsWith('/:path*')) { const prefix = source.slice(0, -'/:path*'.length); return pathname === prefix || pathname.startsWith(`${prefix}/`); }
  if (source.includes(':')) throw new Error(`Unsupported source in test helper: ${source}`);
  return pathname === source;
}
