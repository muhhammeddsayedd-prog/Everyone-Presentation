import { DomainError, type CopyOperations } from '@eps/domain';
import { createCentralCopies } from '@eps/central';
import { getCentralClient } from './central-client';
import { readRuntimeConfig } from './config';

/** Request-scoped acting-user adapter. Copies group slots, which exist only in the central business database, so the
 * synthetic development adapter has none (same as casting and review). */
export async function getCopiesService(): Promise<CopyOperations> {
  if (readRuntimeConfig().adapterMode !== 'supabase') {
    throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'Copies require the central business connection.', 503);
  }
  return createCentralCopies(await getCentralClient());
}
