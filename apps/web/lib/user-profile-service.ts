import { createCentralUserProfile } from '@eps/central';
import type { UserProfileOperations } from '@eps/domain';
import { getCentralClient } from './central-client';
import { readRuntimeConfig } from './config';
import { getStudio } from './studio';
import { createFixtureUserProfile } from './user-profile';

/** The signed-in user's own profile (m51): central SQL in the business connection, a JSON file with synthetic users otherwise.
    Kept apart from the HTTP/MCP mapping so importing the mapping never loads the central client. */
export async function getUserProfileService(): Promise<UserProfileOperations> {
  const config = readRuntimeConfig();
  if (config.adapterMode === 'supabase') return createCentralUserProfile(await getCentralClient());
  const studio = await getStudio();
  return createFixtureUserProfile(config.dataDir, actor => {
    const name = studio.fixtureActors().find(item => item.id === actor.principal_id)?.display_name ?? null;
    return { name, email: null, provider: 'development', picture: null, last_sign_in_at: null };
  });
}

