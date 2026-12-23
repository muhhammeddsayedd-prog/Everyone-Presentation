/* c23 (Studio inside Kylon): which sites may show Studio inside their window, from this deployment's own settings.
 *
 * Kylon shows Studio two frames deep: https://app.kylon.io (top) → the window App on its own host → Studio. A browser
 * checks `frame-ancestors` against EVERY ancestor, so both outer addresses must be listed. Each address is an exact
 * origin: never a wildcard (`*.kylon.app` also hosts every other Kylon workspace's apps), never a path.
 *
 * Read at build time by next.config.ts (headers are fixed when the app is built: a new Kylon draft address needs a
 * redeploy) and at run time by the window sign-in routes. Plain module, no app aliases: next.config loads it before
 * workspace transpilation, as it does lib/hosting-pilot.ts.
 *
 *   EPS_EMBED_ENABLED        'true' turns the feature on. Unset, '' or 'false': no site may show Studio (as before).
 *   EPS_FRAME_ANCESTORS      Space-separated exact https origins allowed to show Studio (1–6).
 *   EPS_KYLON_WINDOW_ORIGINS Optional, space-separated: the window App origins (each also in EPS_FRAME_ANCESTORS) that
 *                            receive `studio:location` messages with the page Studio is on.
 */
type Environment = Readonly<Record<string, string | undefined>>;

export interface EmbedConfig {
  enabled: boolean;
  frameAncestors: readonly string[];
  windowOrigins: readonly string[];
}

export const EMBED_DISABLED: EmbedConfig = Object.freeze({ enabled: false, frameAncestors: Object.freeze([]), windowOrigins: Object.freeze([]) });
const MAXIMUM_ORIGINS = 6;
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

function invalid(reason: string): never { throw new Error(`EMBED_CONFIGURATION_INVALID: ${reason}`); }

/** Local test pages may use plain http (Playwright serves fake Kylon pages); hosted deployments never do. */
function insecureAllowed(env: Environment): boolean {
  return env.VERCEL !== '1' && env.EPS_RELEASE_MODE === undefined && env.NODE_ENV !== 'production'
    && (env.APP_ENV === undefined || env.APP_ENV === 'development' || env.APP_ENV === 'test');
}

export function parseExactOrigin(value: string, allowHttp: boolean): string {
  if (value.includes('*')) invalid('wildcards are not allowed; list each exact origin');
  let url: URL;
  try { url = new URL(value); } catch { return invalid(`not an origin: ${value}`); }
  if (url.origin !== value) invalid(`use the bare origin (scheme, host and optional port, no path or slash): ${value}`);
  if (url.username || url.password) invalid('origins cannot carry credentials');
  const host = url.hostname.toLowerCase();
  if (url.protocol === 'https:') return url.origin;
  // Plain http only for local test pages: loopback or a reserved test name (RFC 2606 `.test`).
  if (url.protocol === 'http:' && allowHttp && (LOOPBACK.has(host) || host.endsWith('.test'))) return url.origin;
  return invalid(`use https: ${value}`);
}

function originList(raw: string | undefined, allowHttp: boolean, name: string): string[] {
  const values = (raw ?? '').split(/\s+/u).filter(Boolean);
  const parsed = values.map(value => parseExactOrigin(value, allowHttp));
  if (new Set(parsed).size !== parsed.length) invalid(`${name} lists the same origin twice`);
  if (parsed.length > MAXIMUM_ORIGINS) invalid(`${name} lists more than ${MAXIMUM_ORIGINS} origins`);
  return parsed;
}

export function readEmbedConfig(env: Environment = process.env): EmbedConfig {
  const flag = env.EPS_EMBED_ENABLED;
  if (flag === undefined || flag === '' || flag === 'false') return EMBED_DISABLED;
  if (flag !== 'true') invalid('EPS_EMBED_ENABLED must be true or false');
  const allowHttp = insecureAllowed(env);
  const frameAncestors = originList(env.EPS_FRAME_ANCESTORS, allowHttp, 'EPS_FRAME_ANCESTORS');
  if (!frameAncestors.length) invalid('EPS_FRAME_ANCESTORS must list at least one origin when EPS_EMBED_ENABLED=true');
  const windowOrigins = originList(env.EPS_KYLON_WINDOW_ORIGINS, allowHttp, 'EPS_KYLON_WINDOW_ORIGINS');
  for (const origin of windowOrigins) if (!frameAncestors.includes(origin)) invalid(`EPS_KYLON_WINDOW_ORIGINS has ${origin}, which is not in EPS_FRAME_ANCESTORS`);
  return Object.freeze({ enabled: true, frameAncestors: Object.freeze(frameAncestors), windowOrigins: Object.freeze(windowOrigins) });
}

/** The CSP directive for pages that may be shown in Kylon. Off: nobody (the same as the old X-Frame-Options: DENY). */
export function frameAncestorsDirective(config: EmbedConfig): string {
  return config.enabled ? `frame-ancestors ${config.frameAncestors.join(' ')}` : "frame-ancestors 'none'";
}
