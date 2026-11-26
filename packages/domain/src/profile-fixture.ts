import { createHash } from 'node:crypto';
import { DomainError, type Actor, type MutationContext } from './types.ts';
import { PROFILE_FIELD_KEYS, PROFILE_REGISTRY_VERSION, effectiveProfileEntry, parseLegacyMeasurements, parseProfileUpdate,
  type CandidateProfile, type ProfileEntry, type ProfileValue } from './profile.ts';

/** In-memory local_fixture adapter for the candidate profile (synthetic people only; no provider or database). Same rules
 * as m26: staff entries only, "Not provided" hides lower sources, clear restores them, optimistic row_version, idempotent
 * replay of the same key and body. Derived sources are seeded for the synthetic people. */
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/u;
interface FixtureProfile { row_version: number; staff: Map<string, ProfileEntry>; derived: ProfileEntry[] }
type DerivedSeed = { key: string; source: ProfileEntry['source']; value: ProfileValue; raw?: string; as_of?: string; evidence: ProfileEntry['evidence'] };
const SEEDED_AT = '2026-11-09T10:00:00.000Z';
function seedEntries(seeds: DerivedSeed[]) {
  return seeds.map(seed => ({ key: seed.key, entry: { source: seed.source, value: seed.value, raw: seed.raw ?? null, as_of: seed.as_of ?? null, evidence: seed.evidence, set_by: null, set_at: SEEDED_AT } }));
}
function legacy(text: string) {
  return Object.entries(parseLegacyMeasurements(text)).map(([key, parsed]) => ({ key, source: 'facts_parse' as const, value: parsed!.value, raw: parsed!.raw, evidence: { kind: 'facts' as const, text } }));
}
const archive = { kind: 'archive' as const, source_project: 'synthetic-archive', source_id: 'syn-1' };
export const PROFILE_FIXTURE_PEOPLE: Record<string, { key: string; entry: ProfileEntry }[]> = {
  // The appearance fixture's synthetic Layla, so profile and appearance views agree in local_fixture mode.
  'a4f00000-0000-4000-8000-000000000001': seedEntries([
    { key: 'name_ar', source: 'archive', value: 'ليلى', evidence: archive },
    { key: 'talent_type', source: 'archive', value: 'talent', evidence: archive },
    { key: 'hair_length', source: 'archive', value: 'long', evidence: archive },
    { key: 'playing_age', source: 'archive', value: ['age_25_34'], evidence: archive },
    { key: 'dialects', source: 'video', value: ['gulf'], as_of: '2026-11-01', evidence: { kind: 'transcript', candidate_media_id: 'a4f00000-0000-4000-8000-0000000000f1', segment_index: 0, quote: 'I speak with a Gulf dialect.' } },
    ...legacy('Height: 168; weight: 55. Units not stated.'),
  ]),
};

export function createProfileFixture() {
  const profiles = new Map<string, FixtureProfile>();
  const replays = new Map<string, { hash: string; response: CandidateProfile }>();
  function profile(candidateId: string): FixtureProfile {
    if (!UUID.test(candidateId)) throw new DomainError('INVALID_REQUEST', 'Provide a bounded resource identifier.', 400);
    let current = profiles.get(candidateId);
    if (!current) {
      current = { row_version: 1, staff: new Map(), derived: (PROFILE_FIXTURE_PEOPLE[candidateId] ?? []).map(({ key, entry }) => ({ ...structuredClone(entry), key } as ProfileEntry & { key: string })) };
      profiles.set(candidateId, current);
    }
    return current;
  }
  function dto(candidateId: string): CandidateProfile {
    const current = profile(candidateId);
    return { candidate_id: candidateId, row_version: current.row_version, registry_version: PROFILE_REGISTRY_VERSION, fields: PROFILE_FIELD_KEYS.map(key => {
      const entries = [...(current.staff.has(key) ? [current.staff.get(key)!] : []),
        ...current.derived.filter(entry => (entry as ProfileEntry & { key: string }).key === key).map(entry => { const rest: Record<string, unknown> = { ...entry }; delete rest.key; return rest as unknown as ProfileEntry; })];
      return { key, effective: effectiveProfileEntry(entries), entries: structuredClone(entries) };
    }) };
  }
  return {
    async getCandidateProfile(_actor: Actor, candidateId: string): Promise<CandidateProfile> { return dto(candidateId); },
    async updateCandidateProfile(actor: Actor, candidateId: string, input: unknown, context?: MutationContext): Promise<CandidateProfile> {
      const body = parseProfileUpdate(input);
      const key = context?.idempotencyKey; if (typeof key !== 'string' || key.trim().length < 16 || key.length > 200) throw new DomainError('INVALID_REQUEST', 'Provide a stable Idempotency-Key.', 400);
      const hash = createHash('sha256').update(JSON.stringify({ candidateId, body })).digest('hex'); const replayKey = `${actor.principal_id}:${key}`;
      const replay = replays.get(replayKey);
      if (replay) { if (replay.hash !== hash) throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'This key was used with different input.', 409); return structuredClone(replay.response); }
      const current = profile(candidateId);
      if (body.row_version !== current.row_version) throw new DomainError('STALE_RESOURCE_VERSION', 'This profile changed. Reload and edit again.', 409, { current_row_version: current.row_version });
      let changed = false; const at = new Date().toISOString();
      for (const change of body.changes) {
        const previous = current.staff.get(change.key);
        if (change.action === 'clear') { changed = current.staff.delete(change.key) || changed; continue; }
        const next: ProfileEntry = { source: 'staff', value: change.action === 'set' ? change.value : null, raw: change.action === 'set' ? change.raw ?? null : null,
          as_of: change.action === 'set' ? change.as_of ?? null : null, evidence: null, set_by: actor.principal_id, set_at: at };
        if (previous && JSON.stringify([previous.value, previous.raw, previous.as_of]) === JSON.stringify([next.value, next.raw, next.as_of])) continue;
        current.staff.set(change.key, next); changed = true;
      }
      if (changed) current.row_version += 1;
      const response = dto(candidateId); replays.set(replayKey, { hash, response: structuredClone(response) });
      return response;
    },
  };
}
export type ProfileFixture = ReturnType<typeof createProfileFixture>;
