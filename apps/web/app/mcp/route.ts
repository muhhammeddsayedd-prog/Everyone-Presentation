import { createHash, randomUUID } from 'node:crypto';
import { createMcpHttpHandler, mcpProjectReadReceipt } from '../../lib/mcp-http';
import { observeMcpAuthorizationStage, mcpAuthorizationErrorCode, type McpAuthorizationTraceOptions, type McpIdentity } from '../../lib/mcp-auth';
import { cachedMcpSessionCheck, createMcpCentralSessionCheck, readMcpServerEnvironment } from '../../lib/mcp-central-session';
import { currentActor } from '../../lib/session';
import type { McpToolFailed } from '../../lib/mcp';
import { composeServices } from '../../lib/compose-services';
import { createRateLimiter } from '../../lib/rate-limit';
import { failure } from '../../lib/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Exports wait for a render and link imports download a file; 180 s stays inside a connector's 240 s tool timeout.
export const maxDuration = 180;

function principalHash(identity: McpIdentity | null) {
  return identity ? createHash('sha256').update(identity.principalId, 'utf8').digest('hex').slice(0, 16) : null;
}

type Handler = ReturnType<typeof createMcpHttpHandler>;
let handler: Handler | undefined;
const traces = new WeakMap<Request, string>();
const traceOf = (request: Request) => traces.get(request) ?? 'unavailable';
/** Built once per process so the resource gate's JWKS cache survives between requests.
 * If configuration is invalid nothing is cached and the next request reads it again. */
function mcpHandler(): Handler {
  if (handler) return handler;
  const { config, central, runtime: runtimeConfig } = readMcpServerEnvironment();
  handler = createMcpHttpHandler({ config, runtime: runtimeConfig, rateLimit: createRateLimiter({ perMinute: 300, label: 'Claude connector' }),
    verifiedTokenLog: value => console.info('EPS MCP verified token', JSON.stringify(value)),
    // c19 (S5): a successful session check is remembered for 60 s per token (revocation reaches this instance within 60 s).
    ...(config.mode === 'oauth' && central ? { checkSession: cachedMcpSessionCheck(createMcpCentralSessionCheck(central, config.resourceUrl)) } : {}),
    localContext: async request => ({ actor: (await currentActor())!, services: await composeServices(traceOf(request)) }),
    // OAuth never invokes currentActor or obtains identity through a browser fallback.
    oauthContext: async request => composeServices(traceOf(request)),
    onToolCompleted: (identity, event) => {
      const receipt = mcpProjectReadReceipt(identity, event);
      if (receipt) console.info('EPS MCP read receipt', JSON.stringify(receipt));
    },
    onToolFailed: (identity: McpIdentity | null, event: McpToolFailed) => {
      console.error('EPS MCP tool failed', JSON.stringify({ event: 'eps.mcp.tool_failed', ...event,
        principal_sha256_16: principalHash(identity), client_id: identity?.clientId ?? null }));
    },
  });
  return handler;
}

async function handle(request: Request) {
  const traceId = randomUUID();
  traces.set(request, traceId);
  const authorizationTrace: McpAuthorizationTraceOptions = { traceId, log: value => console.info('EPS MCP auth trace', JSON.stringify(value)) };
  try {
    return await mcpHandler()(request, { authorizationTrace });
  } catch (error) {
    observeMcpAuthorizationStage(authorizationTrace, { stage: 'boundary', result: 'unavailable', status: 503,
      reason: 'configuration_unavailable', code: mcpAuthorizationErrorCode(error) });
    return failure(error);
  }
}
export { handle as POST, handle as GET, handle as DELETE };
