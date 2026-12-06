import { DomainError, type ProjectTeamOperations } from '@eps/domain';
import { createCentralProjectTeams } from '@eps/central';
import { getCentralClient } from './central-client';
import { readRuntimeConfig } from './config';

/** Request-scoped acting-user adapter for project teams and other people's profiles (m53). Memberships live only in the
 * central business database, so the synthetic development adapter has none (same as project members). Kept apart from
 * the HTTP/MCP mapping so importing the mapping never loads the central client. */
export async function getProjectTeamsService(): Promise<ProjectTeamOperations> {
  const config = readRuntimeConfig();
  if (config.adapterMode !== 'supabase') throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Project teams require the central business connection.', 503);
  return createCentralProjectTeams(await getCentralClient());
}
