import { createCentralClaudeConnection } from '@eps/central';
import type { ClaudeConnectionOperations } from '@eps/domain';
import { getCentralClient } from './central-client';
import { readRuntimeConfig } from './config';
import { createFixtureClaudeConnection } from './claude-connection';

/** Whether the signed-in user's Claude is connected (m81): central SQL in the business connection, a JSON file otherwise.
    Kept apart from the HTTP/MCP mapping so importing the mapping never loads the central client. */
export async function getClaudeConnectionService(): Promise<ClaudeConnectionOperations> {
  const config = readRuntimeConfig();
  if (config.adapterMode === 'supabase') return createCentralClaudeConnection(await getCentralClient());
  return createFixtureClaudeConnection(config.dataDir);
}
