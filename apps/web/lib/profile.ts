import { createProfileFixture, type Actor, type CandidateProfile, type MutationContext } from '@eps/domain';
import { createCentralProfile } from '@eps/central';
import { getCentralClient } from './central-client';
import { readRuntimeConfig } from './config';

export interface ProfileOperations {
  getCandidateProfile(actor: Actor, candidateId: string): Promise<CandidateProfile>;
  updateCandidateProfile(actor: Actor, candidateId: string, input: unknown, context?: MutationContext): Promise<CandidateProfile>;
}
// local_fixture keeps one synthetic in-memory store per server process (never a provider or database).
let fixture: ReturnType<typeof createProfileFixture> | undefined;
export async function getProfileService(): Promise<ProfileOperations> {
  if (readRuntimeConfig().adapterMode !== 'supabase') return fixture ??= createProfileFixture();
  return createCentralProfile(await getCentralClient());
}
