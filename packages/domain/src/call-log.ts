import { DomainError, type Actor } from './types.ts';

/* MCP call timing (c19 S8, migration m84). One row per MCP tool call: tool, start, duration, result code, a hash of the
   session and client, an optional agent label and the workspace/project id when the arguments named one. Never
   arguments, names, tokens or other personal data. tool_call_report reads it back per tool and per agent. */

export const CALL_LOG_RETENTION_DAYS = 30;
export const CALL_REPORT_MAX_DAYS = 31;
const AGENT = /^[a-z0-9_-]{1,32}$/u;
const TOOL = /^[a-z][a-z0-9_]{0,63}$/u;
const CODE = /^(ok|[A-Z][A-Z0-9_]{0,63})$/u;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}(?::\d{2})?)$/u;

/** One logged call, as sent to eps_log_mcp_call. */
export interface McpCallLogEntry {
  tool: string; operation: string | null; started_at: string; duration_ms: number; result_code: string;
  session_hash: string | null; client_hash: string | null; agent: string | null; workspace_id: string | null; project_id: string | null;
}

/** The agent label from X-EPS-Agent (or the call's `_meta`). Lower-cased and trimmed; anything outside [a-z0-9_-]{1,32}
 * is dropped (null), never stored partly, so a token or a name pasted there is not kept. */
export function sanitizeAgentLabel(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const label = value.trim().toLowerCase();
  return AGENT.test(label) ? label : null;
}

/** Picks the workspace/project id from a call's arguments (also inside read_operation/run_operation `arguments`). */
export function callScopeIds(args: unknown): { workspace_id: string | null; project_id: string | null; operation: string | null } {
  const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const outer = record(args); const inner = record(outer.arguments);
  const id = (value: unknown) => typeof value === 'string' && UUID.test(value.toLowerCase()) ? value.toLowerCase() : null;
  return {
    workspace_id: id(outer.workspace_id) ?? id(inner.workspace_id),
    project_id: id(outer.project_id) ?? id(inner.project_id),
    operation: typeof outer.name === 'string' && TOOL.test(outer.name) ? outer.name : null,
  };
}

/** Throws on a malformed entry, so a caller bug is caught by tests rather than by the database. */
export function checkCallLogEntry(entry: McpCallLogEntry): McpCallLogEntry {
  const nullable = (value: unknown, pattern: RegExp) => value === null || typeof value === 'string' && pattern.test(value);
  if (!TOOL.test(entry.tool) || !nullable(entry.operation, TOOL) || !STAMP.test(entry.started_at) || !CODE.test(entry.result_code)
    || !Number.isSafeInteger(entry.duration_ms) || entry.duration_ms < 0 || entry.duration_ms > 3_600_000
    || !nullable(entry.session_hash, /^[0-9a-f]{32}$/u) || !nullable(entry.client_hash, /^[0-9a-f]{16}$/u) || !nullable(entry.agent, AGENT)
    || !nullable(entry.workspace_id, UUID) || !nullable(entry.project_id, UUID)) {
    throw new DomainError('VALIDATION_FAILED', 'The call record does not match its contract.', 400);
  }
  return entry;
}

export interface ToolCallStats {
  calls: number; failures: number; failures_by_code: Record<string, number>; p50_ms: number | null; p95_ms: number | null;
  total_ms: number; first_call_at: string | null; last_call_at: string | null;
}
export interface ToolCallReport {
  workspace_id: string; from: string; to: string; retention_days: number; totals: ToolCallStats;
  by_tool: (ToolCallStats & { tool: string })[];
  by_agent: (ToolCallStats & { agent: string })[];
  by_agent_tool: (ToolCallStats & { agent: string; tool: string })[];
}
export interface ToolCallReportQuery { from?: string; to?: string }
export interface CallLogOperations {
  toolCallReport(actor: Actor, workspaceId: string, query: ToolCallReportQuery): Promise<ToolCallReport>;
}

/** from/to are ISO date-times; both optional (default: the last 24 hours). The window is at most 31 days. */
export function parseToolCallReportQuery(value: Record<string, unknown>): ToolCallReportQuery {
  const query: ToolCallReportQuery = {};
  for (const [key, item] of Object.entries(value)) {
    if (key !== 'from' && key !== 'to') throw new DomainError('INVALID_REQUEST', `Unknown query parameter: ${key.slice(0, 40)}.`, 400);
    if (typeof item !== 'string' || !STAMP.test(item) || Number.isNaN(Date.parse(item))) {
      throw new DomainError('VALIDATION_FAILED', `${key} is an ISO date-time such as 2026-12-16T09:00:00Z.`, 400);
    }
    query[key] = item;
  }
  const from = query.from ? Date.parse(query.from) : undefined; const to = query.to ? Date.parse(query.to) : undefined;
  if (from !== undefined && to !== undefined && (to <= from || to - from > CALL_REPORT_MAX_DAYS * 86_400_000)) {
    throw new DomainError('VALIDATION_FAILED', `Choose a window where from is before to, at most ${CALL_REPORT_MAX_DAYS} days long.`, 400);
  }
  return query;
}

function failed(): never { throw new DomainError('CENTRAL_RESPONSE_INVALID', 'The call report did not match its contract.', 503); }
const count = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const stamp = (value: unknown) => value === null || typeof value === 'string' && STAMP.test(value);
function exact(value: unknown, fields: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== fields.length || fields.some(key => !Object.hasOwn(value, key))) failed();
  return value as Record<string, unknown>;
}
const STAT_FIELDS = ['calls', 'failures', 'failures_by_code', 'p50_ms', 'p95_ms', 'total_ms', 'first_call_at', 'last_call_at'] as const;
function stats(value: unknown, extra: readonly string[]): Record<string, unknown> {
  const row = exact(value, [...extra, ...STAT_FIELDS]);
  const codes = row.failures_by_code;
  if (!count(row.calls) || !count(row.failures) || row.failures > row.calls || !count(row.total_ms)
    || !(row.p50_ms === null || count(row.p50_ms)) || !(row.p95_ms === null || count(row.p95_ms)) || !stamp(row.first_call_at) || !stamp(row.last_call_at)
    || !codes || typeof codes !== 'object' || Array.isArray(codes)
    || Object.entries(codes).some(([code, n]) => !CODE.test(code) || code === 'ok' || !count(n) || n < 1)) failed();
  for (const key of extra) if (typeof row[key] !== 'string' || (row[key] as string).length < 1 || (row[key] as string).length > 64) failed();
  return row;
}
/** Strict check of the central answer (the report is also validated against the published contract on MCP). */
export function toolCallReportDto(value: unknown, workspaceId: string): ToolCallReport {
  const row = exact(value, ['workspace_id', 'from', 'to', 'retention_days', 'totals', 'by_tool', 'by_agent', 'by_agent_tool']);
  if (row.workspace_id !== workspaceId.toLowerCase() || !stamp(row.from) || !stamp(row.to) || row.from === null || row.to === null || !count(row.retention_days)
    || !Array.isArray(row.by_tool) || !Array.isArray(row.by_agent) || !Array.isArray(row.by_agent_tool) || row.by_agent_tool.length > 500) failed();
  stats(row.totals, []);
  (row.by_tool as unknown[]).forEach(item => stats(item, ['tool']));
  (row.by_agent as unknown[]).forEach(item => stats(item, ['agent']));
  (row.by_agent_tool as unknown[]).forEach(item => stats(item, ['agent', 'tool']));
  return structuredClone(row) as unknown as ToolCallReport;
}
