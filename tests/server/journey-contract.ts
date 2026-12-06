import assert from 'node:assert/strict';
import { validateOperationInput } from '../../apps/web/lib/mcp.ts';

/** Contract guard for journey unit tests (EPS-02): the fake dispatchers call this for every internal operation call, so a
 * journey step that sends an argument its operation's schema rejects (e.g. limit to list_candidate_photos) fails the
 * test instead of failing in production with VALIDATION_FAILED. */
export function assertOperationInput(name: string, input: Record<string, unknown>) {
  const result = validateOperationInput(name, input);
  // Test fixtures use readable ids ("workspace-1"), so id formats are not checked; keys, required fields and types are.
  const real = result.fields.filter(field => !['pattern', 'format'].includes(field.keyword));
  assert.ok(result.ok || (result.known && result.fields.length > 0 && real.length === 0), `journey call ${name} does not match its schema: ${result.message} ${JSON.stringify(real)}`);
}
