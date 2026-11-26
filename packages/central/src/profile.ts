import type { SupabaseClient } from '@supabase/supabase-js';
import { DomainError, PROFILE_FIELD_KEYS, PROFILE_SOURCES, parseProfileUpdate, validateProfileValue, isProfileDate,
  type Actor, type CandidateProfile, type MutationContext, type ProfileEntry, type ProfileFieldState } from '@eps/domain';
import { verifyCentralUser } from './client.ts';
import { centralRpcError } from './errors.ts';

/** User-JWT-only candidate profile operations (m26). The database derives capability and every state rule; this adapter
 * validates inputs with the shared domain rules and checks the exact shape of what comes back. */
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;
const SOURCES = new Set<string>(PROFILE_SOURCES.map(source => source.key));
const EVIDENCE_KINDS: Record<string, string[]> = {
  transcript: ['kind', 'candidate_media_id', 'segment_index', 'quote'], frame: ['kind', 'asset_id', 'text'], archive: ['kind', 'source_project', 'source_id'],
  observation: ['kind', 'observation_id'], facts: ['kind', 'text'],
};
const invalid = (): never => { throw new DomainError('CENTRAL_RESPONSE_INVALID', 'Central profile data did not match its contract.', 503); };
const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
function exact(value: unknown, keys: string[]): Record<string, unknown> {
  if (!object(value) || Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) invalid();
  return value as Record<string, unknown>;
}
const nullableString = (value: unknown) => value === null || typeof value === 'string';
function entryDto(key: string, value: unknown): ProfileEntry {
  const row = exact(value, ['source', 'value', 'raw', 'as_of', 'evidence', 'set_by', 'set_at']);
  if (!SOURCES.has(String(row.source)) || !nullableString(row.raw) || row.as_of !== null && !isProfileDate(row.as_of) || row.set_by !== null && !(typeof row.set_by === 'string' && UUID.test(row.set_by))
    || typeof row.set_at !== 'string' || Number.isNaN(Date.parse(row.set_at))) invalid();
  if (row.value === null) { if (row.source !== 'staff') invalid(); }
  else { try { validateProfileValue(key, row.value, new Date(8.64e15)); } catch { invalid(); } }
  if (row.evidence !== null) {
    if (!object(row.evidence) || typeof row.evidence.kind !== 'string' || !EVIDENCE_KINDS[row.evidence.kind]) invalid();
    exact(row.evidence, EVIDENCE_KINDS[(row.evidence as { kind: string }).kind]);
  }
  return structuredClone(row) as unknown as ProfileEntry;
}
export function candidateProfileDto(value: unknown, candidateId?: string): CandidateProfile {
  const row = exact(value, ['candidate_id', 'row_version', 'registry_version', 'fields']);
  if (typeof row.candidate_id !== 'string' || !UUID.test(row.candidate_id) || candidateId !== undefined && row.candidate_id !== candidateId
    || !Number.isSafeInteger(row.row_version) || Number(row.row_version) < 1 || typeof row.registry_version !== 'string'
    || !Array.isArray(row.fields) || row.fields.length !== PROFILE_FIELD_KEYS.length) invalid();
  const fields = (row.fields as unknown[]).map((item, index): ProfileFieldState => {
    const field = exact(item, ['key', 'effective', 'entries']);
    if (field.key !== PROFILE_FIELD_KEYS[index] || !Array.isArray(field.entries) || field.entries.length > SOURCES.size) invalid();
    const key = field.key as string; const entries = (field.entries as unknown[]).map(entry => entryDto(key, entry));
    const effective = field.effective === null ? null : entryDto(key, field.effective);
    if (effective && !entries.some(entry => entry.source === effective.source)) invalid();
    return { key, effective, entries };
  });
  return { candidate_id: row.candidate_id as string, row_version: Number(row.row_version), registry_version: row.registry_version as string, fields };
}

export async function createCentralProfile(client: SupabaseClient) {
  const identity = await verifyCentralUser(client);
  function actor(value: Actor) { if (value?.principal_id !== identity.principal_id) throw new DomainError('ACCESS_DENIED', 'The profile actor does not match this verified session.', 403); }
  function key(context?: MutationContext) {
    const value = context?.idempotencyKey; if (typeof value !== 'string' || value.trim().length < 16 || value.length > 200) throw new DomainError('INVALID_REQUEST', 'Provide a stable Idempotency-Key.', 400);
    return value;
  }
  async function rpc(name: string, args: Record<string, unknown>, context?: MutationContext) {
    try {
      let query = client.rpc(name, args);
      if (context?.requestId && /^[A-Za-z0-9._:-]{1,128}$/u.test(context.requestId)) query = query.setHeader('X-EPS-Request-ID', context.requestId);
      const result = await query; if (result.error) throw centralRpcError(result.error); return result.data as unknown;
    } catch (error) { if (error instanceof DomainError) throw error; throw new DomainError('DEPENDENCY_UNAVAILABLE', 'Candidate profiles are temporarily unavailable.', 503, {}, true); }
  }
  const candidate = (value: string) => { if (!UUID.test(value)) throw new DomainError('INVALID_REQUEST', 'Provide a bounded resource identifier.', 400); return value; };
  return {
    async getCandidateProfile(acting: Actor, candidateId: string): Promise<CandidateProfile> {
      actor(acting); const value = exact(await rpc('eps_get_candidate_profile', { p_candidate_id: candidate(candidateId) }), ['data']);
      return candidateProfileDto(value.data, candidateId);
    },
    async updateCandidateProfile(acting: Actor, candidateId: string, input: unknown, context?: MutationContext): Promise<CandidateProfile> {
      actor(acting); const body = parseProfileUpdate(input);
      const value = exact(await rpc('eps_update_candidate_profile', { p_candidate_id: candidate(candidateId), p_input: body, p_idempotency_key: key(context) }, context), ['data', 'changed']);
      if (typeof value.changed !== 'boolean') invalid();
      return candidateProfileDto(value.data, candidateId);
    },
  };
}
export type CentralProfile = Awaited<ReturnType<typeof createCentralProfile>>;
