import { DomainError, type CallLogOperations } from '@eps/domain';
import { createCentralCallLog } from '@eps/central';
import { getCentralClient } from './central-client';
import { readRuntimeConfig } from './config';

/** Request-scoped acting-user adapter for tool_call_report (c19 S8, m84). The call log lives only in the central
 * business database, so the synthetic development adapter has none. */
export async function getCallLogService(): Promise<CallLogOperations> {
  if (readRuntimeConfig().adapterMode !== 'supabase') {
    throw new DomainError('FEATURE_NOT_IMPLEMENTED', 'The call report requires the central business connection.', 503);
  }
  return createCentralCallLog(await getCentralClient());
}
