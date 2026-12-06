import { DomainError } from '@eps/domain';
import { readMcpServerEnvironment } from './mcp-central-session.ts';
import type { OAuthConsentConfig } from './oauth-consent.ts';

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;
const RESOURCE = /^https:\/\/[a-z0-9.-]+\/mcp$/u;

function invalidDelegates(): never {
  throw new DomainError('MCP_AUTH_CONFIGURATION_REQUIRED', 'MCP_CONSENT_DELEGATES must be clientId@https://host/mcp pairs.', 503);
}

/** Other Studio hosts (staging, slides) whose own claude.ai client signs in through this host's consent page: Supabase
 * sends every authorization to one consent URL. Format `clientId@https://host/mcp,...`. Each pair only lets consent be
 * attempted for that resource; the database still accepts it only when the client's single enabled binding in
 * eps.mcp_oauth_resources is that resource and the authorization asked for it. This host's own MCP server does not
 * accept these clients (they are not in MCP_AUTH_CLIENT_IDS, and their tokens carry the other host's audience). */
export function readConsentDelegates(value: string | undefined, ownResource: string, ownClientIds: readonly string[]) {
  const text = value?.trim();
  if (!text) return [] as { clientId: string; resource: string }[];
  const pairs = text.split(',').map(item => {
    const [clientId, resource, extra] = item.trim().split('@');
    if (extra !== undefined || !clientId || !resource || !UUID.test(clientId) || !RESOURCE.test(resource)) return invalidDelegates();
    return { clientId, resource };
  });
  const clients = new Set(pairs.map(pair => pair.clientId)), resources = new Set(pairs.map(pair => pair.resource));
  if (pairs.length > 8 || clients.size !== pairs.length || resources.size !== pairs.length || resources.has(ownResource)
    || pairs.some(pair => ownClientIds.includes(pair.clientId))) return invalidDelegates();
  return pairs;
}

/** Reads the same approved issuer/client configuration as the resource adapter; creates no grant. */
export function readOAuthConsentConfig(env: Record<string, string | undefined> = process.env): OAuthConsentConfig {
  const { config, runtime } = readMcpServerEnvironment(env);
  if (config.mode !== 'oauth') throw new DomainError('OAUTH_AUTHORIZATION_UNAVAILABLE', 'Studio OAuth sign-in has not been configured in this environment.', 503);
  const delegates = readConsentDelegates(env.MCP_CONSENT_DELEGATES, config.resourceUrl, config.approvedClientIds);
  return { baseUrl: runtime.baseUrl, approvedClientIds: [...config.approvedClientIds, ...delegates.map(item => item.clientId)],
    resources: [config.resourceUrl, ...delegates.map(item => item.resource)] };
}
