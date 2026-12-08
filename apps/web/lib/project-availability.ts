import { DomainError, type ProjectAvailabilityOperations } from '@eps/domain';
import { createCentralProjectAvailability } from '@eps/central';
import { getCentralClient } from './central-client';
import { readRuntimeConfig } from './config';

/** Request-scoped acting-user adapter for project availability (package K). Project people exist only in the central
 * business database, so the synthetic development adapter has none (same as casting and copies). */
export async function getProjectAvailabilityService(): Promise<ProjectAvailabilityOperations> {
  if (readRuntimeConfig().adapterMode !== 'supabase') {
    throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Availability requires the central business connection.', 503);
  }
  return createCentralProjectAvailability(await getCentralClient());
}
