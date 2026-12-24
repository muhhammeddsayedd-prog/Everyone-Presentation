/**
 * Calls every MCP tool through the official SDK client over an in-memory transport,
 * with recording stand-in services. A tool passes when its call reaches a service
 * method (or is one of the few answered by the handler itself). This proves the
 * dispatch, not the business behaviour: a listed tool with no route fails here.
 *
 * Used by tests/server/mcp-every-tool.test.ts, tools/mcp-route-probe-cli.mts and tools/check_m07_parity.py.
 */
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { DomainError, type Actor } from '@eps/domain';
import { createStudioMcpServer, implementedMcpTools, type McpServices } from '../apps/web/lib/mcp.ts';
import { syntheticMcpStudio } from '../tests/fixtures/mcp-capabilities.ts';
import { exampleFor } from './mcp-schema-example.ts';

export const PROBE_CODE = 'PROBE_SERVICE_REACHED';
const SERVICE_NAMES = ['specs', 'jobs', 'candidates', 'casting', 'review', 'presentation', 'sharing', 'settings', 'scenes', 'appearance',
  'profile', 'home', 'onboarding', 'userProfile', 'preferences', 'claudeConnection', 'promptMemory', 'copies', 'availability', 'callLog', 'members', 'privateAccess', 'folders', 'teams'] as const;

/** Tools whose handler answers from static data without calling a service. */
export const ANSWERED_WITHOUT_SERVICE = new Set(['list_candidate_profile_fields', 'get_capabilities']);

/** Inputs the generic schema example cannot produce (formats the handler re-parses). */
const ID = '20000000-0000-4000-8000-000000000001';
const OTHER_ID = '20000000-0000-4000-8000-000000000002';
/** A valid 1x1 PNG, enough for the photo handler to decode. */
const PNG_1X1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
export const INPUT_OVERRIDES: Record<string, Record<string, unknown>> = {
  contact_sheet: { candidate_ids: [ID] },
  check_export: { version_id: ID },
  start_presentation: { body: { name: 'Synthetic project' }, idempotency_key: 'k'.repeat(20) },
  organise_slides: { workspace_id: ID, body: { hide_slot_ids: [OTHER_ID] }, idempotency_key: 'k'.repeat(20) },
  share_with_client: { workspace_id: ID, body: { lane: 'selection' }, idempotency_key: 'k'.repeat(20) },
  invite_people: { project_id: ID, body: { emails: ['person@example.com'], role: 'viewer', access_days: 30 }, idempotency_key: 'k'.repeat(20) },
  reply_to_client: { series_id: ID, body: { assignment_id: OTHER_ID, staff_pick: 'like' }, idempotency_key: 'k'.repeat(20) },
  invite_to_project: { body: { email: 'person@example.com', role: 'viewer', access_expires_at: null } },
  // Invite scopes (cycle 14, m69g). A presentation invite is viewer only.
  invite_to_folder: { body: { email: 'person@example.com', role: 'editor', access_expires_at: null } },
  invite_to_presentation: { body: { email: 'person@example.com', role: 'viewer', access_expires_at: null } },
  // Private projects (c25).
  transfer_project_ownership: { body: { principal_id: OTHER_ID, row_version: 1 } },
  mark_notifications_read: { body: { all: true } },
  admin_remove_person: { body: { transfer_to: OTHER_ID } },
  admin_transfer_projects: { body: { to_principal_id: OTHER_ID } },
  set_my_profile_photo: { body: { row_version: 1, image_base64: PNG_1X1 } },
  undo_slot_main: { body: { undo_event_id: OTHER_ID, slot_id: ID, expected_slot_row_version: 1, restore_assignment_positions: [{ assignment_id: OTHER_ID, position: 'main' }] } },
  update_comment: { body: { row_version: 1, body: 'Thanks, noted.' } },
  // Bulk casting (cycle 14, m66). cast_people checks every move before its first read.
  cast_people: { workspace_id: ID, body: { moves: [{ candidate_id: ID, slot_id: OTHER_ID, lane: 'selection' }] }, idempotency_key: 'k'.repeat(20) },
  cast_slot_bulk: { body: { slot_id: OTHER_ID, people: [{ candidate_id: ID, position: 'main', presentation_notes: 'Note' }] } },
  cast_slots_bulk: { body: { groups: [{ body: { slot_id: OTHER_ID, people: [{ candidate_id: ID, position: 'main' }] }, idempotency_key: 'probe-slot-key-0001' }] } },
  set_assignment_notes_bulk: { body: { notes: [{ assignment_id: OTHER_ID, presentation_notes: 'Note' }] } },
  cast_slot: { workspace_id: ID, body: { slot_id: OTHER_ID, people: [{ candidate_id: ID, position: 'main' }] }, idempotency_key: 'k'.repeat(20) },
  set_notes: { workspace_id: ID, body: { notes: [{ assignment_id: OTHER_ID, internal_notes: 'Team note' }] }, idempotency_key: 'k'.repeat(20) },
  update_assignment: { body: { row_version: 1, position: 'backup' } },
  create_upload_session: { body: { purpose: 'specs', workspace_id: ID, filename: 'brief.pdf', mime_type: 'application/pdf', size_bytes: 1000 } },
  resolve_duplicate: { body: { row_version: 1, action: 'keep_new' } },
  review_candidate_observation: { body: { row_version: 1, action: 'confirm' } },
  create_ai_suggestion: { body: { workspace_id: ID, capability: 'slide_shorten', target_type: 'assignment', target_id: OTHER_ID, target_row_version: 1,
    instruction: 'Shorten this.', field: 'skills_experience' } },
};

export interface ProbeRow { tool: string; outcome: 'reached' | 'answered' | 'unreached'; service?: string; method?: string; code?: string; message?: string }

function recorder(name: string, calls: { service: string; method: string }[]) {
  return new Proxy({}, { get(_target, property) {
    if (property === 'then' || typeof property === 'symbol') return undefined;
    return async () => { calls.push({ service: name, method: String(property) }); throw new DomainError(PROBE_CODE, `Reached ${name}.${String(property)}.`, 418); };
  } });
}

export async function probeAllTools(): Promise<ProbeRow[]> {
  const actor: Actor = { principal_id: '10000000-0000-4000-8000-0000000000aa' };
  const calls: { service: string; method: string }[] = [];
  const synthetic = syntheticMcpStudio(actor.principal_id);
  const studio = new Proxy(synthetic as Record<string, unknown>, { get(target, property) {
    if (property in target) return target[property as string];
    if (property === 'then' || typeof property === 'symbol') return undefined;
    return async () => { calls.push({ service: 'studio', method: String(property) }); throw new DomainError(PROBE_CODE, `Reached studio.${String(property)}.`, 418); };
  } });
  const services = Object.fromEntries([['studio', studio], ...SERVICE_NAMES.map(name => [name, recorder(name, calls)])]) as unknown as McpServices;
  // Invite scopes (m69g): a bundle of handlers, not one service object.
  const access = recorder('access', calls) as Record<string, never>;
  services.access = { scopes: access as never, members: services.members!, openSharedPresentation: access.openSharedPresentation, origin: 'http://127.0.0.1:3000' };
  const server = createStudioMcpServer(actor, services);
  const client = new Client({ name: 'eps-route-probe', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport); await client.connect(clientTransport);
  const rows: ProbeRow[] = [];
  try {
    const listed = (await client.listTools()).tools.map(tool => tool.name);
    const expected = implementedMcpTools({ allServices: true });
    for (const tool of expected) {
      if (!listed.includes(tool.name)) { rows.push({ tool: tool.name, outcome: 'unreached', message: 'Not listed by tools/list.' }); continue; }
      const args = { ...(exampleFor(tool.inputSchema as Record<string, unknown>) as Record<string, unknown>), ...(INPUT_OVERRIDES[tool.name] ?? {}) };
      const before = calls.length;
      const result = await client.callTool({ name: tool.name, arguments: args });
      const content = (result.structuredContent ?? {}) as { error?: { code?: string; message?: string } };
      // The recorded call is the proof. (The error code can be generic: a script loaded as ESM
      // and the CommonJS-compiled app may hold separate DomainError classes.)
      const reached = calls.slice(before)[0];
      if (reached) rows.push({ tool: tool.name, outcome: 'reached', service: reached.service, method: reached.method });
      else if (!result.isError && ANSWERED_WITHOUT_SERVICE.has(tool.name)) rows.push({ tool: tool.name, outcome: 'answered' });
      else rows.push({ tool: tool.name, outcome: 'unreached', code: content.error?.code, message: content.error?.message });
    }
  } finally { await client.close(); await server.close(); }
  return rows;
}

