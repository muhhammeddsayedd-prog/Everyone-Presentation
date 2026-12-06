import { createCentralDisplayPreferences } from '@eps/central';
import type { DisplayPreferencesOperations } from '@eps/domain';
import { getCentralClient } from './central-client';
import { readRuntimeConfig } from './config';
import { createFixtureDisplayPreferences } from './user-preferences';

/** The signed-in user's own display preferences (m57): central SQL in the business connection, a JSON file with synthetic users otherwise.
    Kept apart from the HTTP/MCP mapping so importing the mapping never loads the central client. */
export async function getDisplayPreferencesService(): Promise<DisplayPreferencesOperations> {
  const config = readRuntimeConfig();
  if (config.adapterMode === 'supabase') return createCentralDisplayPreferences(await getCentralClient());
  return createFixtureDisplayPreferences(config.dataDir);
}
