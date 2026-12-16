import { createHash } from 'node:crypto';
import { createMcpHandler, type AuthInfo } from '@modelcontextprotocol/server';
import { DomainError, sanitizeAgentLabel, type Actor, type McpCallLogEntry } from '@eps/domain';
import { createStudioMcpServer, defaultToolset, requireLocalMcpRequest, type McpServices, type McpToolCall, type McpToolCompleted, type McpToolFailed } from './mcp.ts';
import { createMcpResourceGate, loadMcpAuthorizationMetadata, mcpMetadataResponse, verifiedMcpIdentity,
  observeMcpAuthorizationStage, mcpAuthorizationErrorCode, type McpAuthorizationTraceOptions, type McpIdentity, type McpSessionCheck, type McpVerifiedTokenLog } from './mcp-auth.ts';
import type { McpAuthConfig } from './mcp-auth-config.ts';
import { failure, NO_STORE } from './http.ts';
import type { RateLimiter } from './rate-limit.ts';

interface Runtime { adapterMode: string; environment: string; baseUrl: string }
export interface McpHttpDependencies {
  config: McpAuthConfig;
  runtime: Runtime;
  fetch?: typeof fetch;
  checkSession?: McpSessionCheck;
  authorizationTrace?: McpAuthorizationTraceOptions;
  verifiedTokenLog?: McpVerifiedTokenLog;
  localContext(request: Request): Promise<{ actor: Actor; services: McpServices }>;
  oauthContext(request: Request, identity: McpIdentity): Promise<McpServices>;
  onToolCompleted?(identity: McpIdentity, event: McpToolCompleted): void | Promise<void>;
  /** identity is null for the local development transport. */
  onToolFailed?(identity: McpIdentity | null, event: McpToolFailed): void | Promise<void>;
  /** Per-account message limit (after authentication, before any business call). */
  rateLimit?: RateLimiter;
  /** c19 S8: one call record per tools/call (eps.mcp_call_log). Called without waiting; must return quickly and never
   * throw into the call (failures are swallowed). identity is null for the local development transport. */
  onToolCall?(entry: McpCallLogEntry, identity: McpIdentity | null, request: Request): void | Promise<void>;
}
/** The agent label header the Kylon kit sets (X-EPS-Agent: matcher). Without it the session hash separates agents. */
export const MCP_AGENT_HEADER = 'x-eps-agent';
const hex = (value: string, length: number) => createHash('sha256').update(value, 'utf8').digest('hex').slice(0, length);
/** The stored record: hashes of the session and client (never the raw ids or tokens), the agent from the header first. */
export function mcpCallLogEntry(event: McpToolCall, identity: Pick<McpIdentity, 'sessionId' | 'clientId'> | null, headerAgent: string | null): McpCallLogEntry {
  return { tool: event.tool, operation: event.operation, started_at: event.started_at, duration_ms: event.duration_ms, result_code: event.result_code,
    session_hash: identity?.sessionId ? hex(identity.sessionId, 32) : null, client_hash: identity?.clientId ? hex(identity.clientId, 16) : null,
    agent: sanitizeAgentLabel(headerAgent) ?? event.agent, workspace_id: event.workspace_id, project_id: event.project_id };
}
/** Per-exchange observability; the handler itself is built once per process. */
export interface McpExchangeOptions { authorizationTrace?: McpAuthorizationTraceOptions }
/** Largest JSON-RPC body the transport parses. Each operation then applies its own,
 * usually 64 KB, limit; only the 2 MB profile photo (as base64) needs more. */
export const MCP_MAX_REQUEST_BYTES = 3 * 1024 * 1024 + 64 * 1024;
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;
export interface McpProjectReadReceipt { event: 'eps.mcp.project_read_succeeded'; entry_point: 'mcp_http';
  operation: 'get_project' | 'list_projects'; success: true; request_id: string; principal_id: string; client_id: string; project_ids: string[] }
/** Project only bounded UUIDs from a completed, contract-validated project read. */
export function mcpProjectReadReceipt(identity: Pick<McpIdentity, 'principalId' | 'clientId'>, event: McpToolCompleted): McpProjectReadReceipt | null {
  if (!['get_project', 'list_projects'].includes(event.operation) || typeof identity.principalId !== 'string' || !UUID.test(identity.principalId)
    || typeof identity.clientId !== 'string' || !UUID.test(identity.clientId)
    || typeof event.result.request_id !== 'string' || !UUID.test(event.result.request_id)) return null;
  const rows = event.operation === 'list_projects' ? event.result.data : [event.result.data];
  if (!Array.isArray(rows)) return null;
  const ids: string[] = [];
  for (const row of rows.slice(0, 100)) {
    if (!row || typeof row !== 'object' || !('id' in row) || typeof row.id !== 'string' || !UUID.test(row.id)) return null;
    ids.push(row.id);
  }
  return { event: 'eps.mcp.project_read_succeeded', entry_point: 'mcp_http', operation: event.operation as 'get_project' | 'list_projects',
    success: true, request_id: event.result.request_id, principal_id: identity.principalId, client_id: identity.clientId, project_ids: [...new Set(ids)] };
}
function privateResponse(response: Response) {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(NO_STORE)) headers.set(name, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

/** Keep an SSE exchange alive until consumed/cancelled; release per-request SDK resources afterward. */
async function closeWithBody(response: Response, close: () => Promise<void>): Promise<Response> {
  if (!response.body) { await close(); return response; }
  const reader = response.body.getReader();
  let closed = false;
  const finish = async () => { if (!closed) { closed = true; await close(); } };
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const result = await reader.read();
        if (result.done) { controller.close(); await finish(); }
        else controller.enqueue(result.value);
      } catch (error) { controller.error(error); await finish(); }
    },
    async cancel(reason) { try { await reader.cancel(reason); } finally { await finish(); } },
  });
  return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
}

/** One fresh actor/service/server composition per HTTP exchange, on either supported protocol era. */
export function createMcpHttpHandler(dependencies: McpHttpDependencies) {
  const gate = dependencies.config.mode === 'oauth' ? createMcpResourceGate(dependencies.config, dependencies) : undefined;
  return async (request: Request, exchange: McpExchangeOptions = {}): Promise<Response> => {
    const authorizationTrace = exchange.authorizationTrace ?? dependencies.authorizationTrace;
    const observeBusinessFailure = (error: unknown) => {
      if (dependencies.config.mode !== 'oauth') return;
      const status = error instanceof DomainError ? error.status : 503;
      observeMcpAuthorizationStage(authorizationTrace, { stage: 'business_context', result: status === 401 || status === 403 ? 'denied' : 'unavailable',
        status, reason: 'business_context_unavailable', code: mcpAuthorizationErrorCode(error) });
    };
    try {
      let actor: Actor;
      let services: McpServices;
      let authInfo: AuthInfo | undefined;
      let allowedCapabilities: readonly string[] | undefined;
      let onToolCompleted: ((event: McpToolCompleted) => void | Promise<void>) | undefined;
      let identity: McpIdentity | null = null;
      if (dependencies.config.mode === 'disabled') throw new DomainError('MCP_AUTH_CONFIGURATION_REQUIRED', 'Studio MCP access is not configured in this environment.', 503);
      if (dependencies.config.mode === 'local') {
        requireLocalMcpRequest(request, dependencies.runtime);
        ({ actor, services } = await dependencies.localContext(request));
      } else {
        const result = await gate!(request, authorizationTrace);
        if (result instanceof Response) return privateResponse(result);
        authInfo = result;
        const verified = verifiedMcpIdentity(result); identity = verified;
        actor = { principal_id: verified.principalId };
        allowedCapabilities = verified.capabilities;
        try { services = await dependencies.oauthContext(request, verified); }
        catch (error) { observeBusinessFailure(error); throw error; }
        if (dependencies.onToolCompleted) onToolCompleted = event => dependencies.onToolCompleted!(verified, event);
      }
      dependencies.rateLimit?.(actor.principal_id);
      // Every composition must be bound to this same central principal before even protocol discovery.
      let current;
      try { current = await services.studio.getCapabilities(actor); }
      catch (error) { observeBusinessFailure(error); throw error; }
      if (current.principal_id !== actor.principal_id) {
        if (dependencies.config.mode === 'oauth') observeMcpAuthorizationStage(authorizationTrace, { stage: 'business_context', result: 'denied',
          status: 403, reason: 'business_principal_mismatch', code: 'ACCESS_DENIED' });
        throw new DomainError('ACCESS_DENIED', 'The business session does not match this delegated identity.', 403);
      }
      if (dependencies.config.mode === 'oauth') {
        observeMcpAuthorizationStage(authorizationTrace, { stage: 'business_context', result: 'accepted', status: null });
        observeMcpAuthorizationStage(authorizationTrace, { stage: 'authorized', result: 'accepted', status: null });
      }
      const handler = createMcpHandler(context => {
        if (authInfo && context.authInfo !== authInfo) throw new DomainError('AUTH_REQUIRED', 'The request delegation was not preserved.', 401);
        return createStudioMcpServer(actor, services, { ...(allowedCapabilities ? { allowedCapabilities } : {}), currentCapabilities: current,
          // Claude Code and power users can ask for every tool; claude.ai gets the small default.
          toolset: request.headers.get('x-eps-toolset')?.toLowerCase() === 'full' ? 'full' : defaultToolset(),
          ...(onToolCompleted ? { onToolCompleted } : {}),
          ...(dependencies.onToolCall ? { onToolCall: (event: McpToolCall) => dependencies.onToolCall!(mcpCallLogEntry(event, identity, request.headers.get(MCP_AGENT_HEADER)), identity, request) } : {}),
          ...(dependencies.onToolFailed ? { onToolFailed: (event: McpToolFailed) => dependencies.onToolFailed!(identity, { ...event, trace_id: authorizationTrace?.traceId ?? null }) } : {}) });
      }, { legacy: 'stateless', responseMode: 'auto', maxRequestBodySize: MCP_MAX_REQUEST_BYTES,
        onerror: () => { /* Generic transport logs must not serialize private errors or credentials. */ } });
      try { return privateResponse(await closeWithBody(await handler.fetch(request, authInfo ? { authInfo } : undefined), () => handler.close())); }
      catch (error) { await handler.close(); throw error; }
    } catch (error) {
      const response = failure(error);
      if (error instanceof DomainError && error.status === 429) response.headers.set('Retry-After', '60');
      return response;
    }
  };
}

/** Discovery is public and does not construct a user/business client. */
export async function handleMcpMetadata(request: Request, dependencies: { config: McpAuthConfig; fetch?: typeof fetch }): Promise<Response> {
  try {
    if (dependencies.config.mode !== 'oauth') return Response.json({ error: 'not_found' }, { status: 404, headers: NO_STORE });
    const metadata = await loadMcpAuthorizationMetadata(dependencies.config, dependencies);
    return mcpMetadataResponse(request, dependencies.config, metadata) ?? Response.json({ error: 'not_found' }, { status: 404, headers: NO_STORE });
  } catch (error) { return failure(error); }
}
