import { DomainError } from '@eps/domain';
import { assertOperationInput } from './journey-contract.ts';

type Handler = (input: Record<string, unknown>) => unknown;

/**
 * Stands in for public.eps_cast_slots_bulk (cycle 15) in the journey test fakes: every group is one call of the fake's
 * own cast_slot_bulk handler (checked against that operation's schema), a refusal is answered on its group, and with
 * stop_on_error the first refusal other than ROLE_REQUIREMENTS_NOT_MET skips the later groups, as the database does.
 * `record` sees each slot exactly as a cast_slot_bulk call would have carried it (tests read the slot bodies there).
 */
export function slotsBulkFrom(slotHandler: Handler, record: (single: Record<string, unknown>) => void = () => {}): Handler {
  return input => {
    const workspaceId = input.workspace_id as string;
    const body = input.body as { stop_on_error?: boolean; groups: { body: Record<string, unknown>; idempotency_key: string }[] };
    const stop = body.stop_on_error ?? true; let halted = false;
    const groups = body.groups.map((group, index) => {
      if (halted) return { index, status: 'skipped' };
      const single = { workspace_id: workspaceId, idempotency_key: group.idempotency_key, body: group.body };
      assertOperationInput('cast_slot_bulk', single);
      record(single);
      try {
        const value = slotHandler(single) as { data?: unknown };
        return { index, status: 'ok', result: value && typeof value === 'object' && 'data' in value ? value.data : value };
      } catch (error) {
        if (!(error instanceof DomainError)) throw error;
        if (stop && error.code !== 'ROLE_REQUIREMENTS_NOT_MET') halted = true;
        return { index, status: 'error', error: { code: error.code, message: error.message, status: error.status, details: error.details } };
      }
    });
    return { workspace_id: workspaceId, groups };
  };
}
