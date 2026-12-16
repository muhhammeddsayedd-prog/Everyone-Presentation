import type { SupabaseClient } from '@supabase/supabase-js';
import { DomainError, type Actor } from '../../domain/src/types.ts';
import { checkCallLogEntry, parseToolCallReportQuery, toolCallReportDto, type CallLogOperations, type McpCallLogEntry } from '../../domain/src/call-log.ts';
import { verifyCentralUser } from './client.ts';
import { centralRpcError } from './errors.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

/** Verified-user read of the MCP call log (c19 S8, migration m84, owner eps_review_owner): tool_call_report. Central SQL
 * checks workspaces.read on the workspace (else 404) and the window (at most 31 days). */
export async function createCentralCallLog(client: SupabaseClient): Promise<CallLogOperations> {
  const identity = await verifyCentralUser(client);
  return {
    async toolCallReport(actor: Actor, workspaceId: string, supplied) {
      if (actor?.principal_id !== identity.principal_id) throw new DomainError('ACCESS_DENIED', 'The report actor does not match the verified session.', 403);
      if (typeof workspaceId !== 'string' || !UUID.test(workspaceId)) throw new DomainError('RESOURCE_NOT_FOUND', 'Workspace not found.', 404);
      const query = parseToolCallReportQuery({ ...supplied });
      let data: unknown;
      try {
        const answer = await client.rpc('eps_mcp_call_report', { p_workspace_id: workspaceId, p_from: query.from ?? null, p_to: query.to ?? null });
        if (answer.error) {
          if (answer.error.code === 'PGRST202') throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'The call report is not available yet (migration m84).', 503);
          throw centralRpcError(answer.error);
        }
        data = answer.data;
      } catch (error) {
        if (error instanceof DomainError) throw error;
        throw new DomainError('DEPENDENCY_UNAVAILABLE', 'The call report is temporarily unavailable.', 503, {}, true);
      }
      return toolCallReportDto(data, workspaceId);
    },
  };
}

/** Writes one call record as the acting user (eps_log_mcp_call). Never throws: logging must not change a tool result. */
export async function recordMcpCall(client: Pick<SupabaseClient, 'rpc'>, entry: McpCallLogEntry): Promise<boolean> {
  try {
    const { error } = await client.rpc('eps_log_mcp_call', { p_entry: checkCallLogEntry(entry) });
    return !error;
  } catch { return false; }
}
