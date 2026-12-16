import type { SupabaseClient } from '@supabase/supabase-js';
import { DomainError, type Actor } from '../../domain/src/types.ts';
import { claudeConnectionDto, type ClaudeConnectionOperations } from '../../domain/src/claude-connection.ts';
import { verifyCentralUser } from './client.ts';
import { centralRpcError } from './errors.ts';

/** Whether the acting user's Claude is connected (m81). Central SQL reads only auth.uid()'s own notes, left by each Claude connector call (eps_note_claude_use). */
export async function createCentralClaudeConnection(client: SupabaseClient): Promise<ClaudeConnectionOperations> {
  const identity = await verifyCentralUser(client);
  return {
    async getClaudeConnection(actor: Actor) {
      if (actor?.principal_id !== identity.principal_id) throw new DomainError('ACCESS_DENIED', 'The Claude connection belongs to the verified session user.', 403);
      try {
        const { data, error } = await client.rpc('eps_get_my_claude_connection', {});
        if (error) throw centralRpcError(error);
        return claudeConnectionDto(data);
      } catch (error) {
        if (error instanceof DomainError) throw error;
        throw new DomainError('DEPENDENCY_UNAVAILABLE', 'Your Claude connection is temporarily unavailable.', 503, {}, true);
      }
    },
  };
}
