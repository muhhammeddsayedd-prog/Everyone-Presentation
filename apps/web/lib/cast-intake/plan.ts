// c18 Bring in cast: the automatic decision for each person of a folder (no person checks anything, owner 2026-12-16)
// and what it turns into (the start call and the uploads).
import type { CastIntakeCheckResult, CastIntakePeopleRow, CastIntakeStartPerson, IntakeLabel } from '../../../../packages/domain/src/cast-intake';
import { sha256Hex } from './fingerprint';

export type RowDecision =
  | { action: 'existing'; candidate_id: string }
  | { action: 'new'; name: string; name_ar: string | null; maybe_same: string[] }
  | { action: 'skip' };

export const labelKey = (label: Pick<IntakeLabel, 'kind' | 'value' | 'from'>) => `${label.kind}:${label.value}:${label.from}`;

/** The name a new profile gets: the Latin name, else any name, else where the files came from (the tape scan may name them later). */
export function newPersonName(row: Pick<CastIntakePeopleRow, 'name' | 'name_ar' | 'name_latin' | 'ref'>): string {
  const named = row.name_latin ?? row.name ?? row.name_ar;
  if (named) return named;
  const where = row.ref.replace(/\/#unnamed$/u, '').split('/').slice(-2).join('/').replace(/\.[a-z0-9]{2,4}$/iu, '');
  return `Name not provided (${where})`.slice(0, 200);
}

/** Known people go to their profile; new people are created (linked to the profiles they may also be); skip stays out. */
export function defaultDecision(row: CastIntakePeopleRow): RowDecision {
  if (row.verdict === 'known' && row.candidate_id) return { action: 'existing', candidate_id: row.candidate_id };
  if (row.verdict === 'skip') return { action: 'skip' };
  const name = newPersonName(row);
  return { action: 'new', name, name_ar: row.name_ar && row.name_ar !== name ? row.name_ar : null, maybe_same: row.maybe_same ?? [] };
}
export function defaultDecisions(result: CastIntakeCheckResult): Record<string, RowDecision> {
  return Object.fromEntries(result.people.map(row => [row.ref, defaultDecision(row)]));
}
/** Category labels as the folder suggested them: gender on, country off (owner 2026-12-16). */
export function defaultLabels(result: CastIntakeCheckResult): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const category of result.categories) for (const label of category.labels) out[labelKey(label)] = label.on;
  for (const row of result.people) for (const label of row.labels) out[labelKey(label)] ??= label.on;
  return out;
}

export interface UploadItem { ref: string; path: string; kind: 'tape' | 'photo' }
export interface IntakePlan {
  people: CastIntakeStartPerson[];
  uploads: UploadItem[];
  counts: { people: number; created: number; existing: number; tapes: number; photos: number; skipped_people: number; maybe_same: number };
}

/** The files of a row that go up: new tapes and new photos (already there, repeats and skipped files stay behind). */
export function rowUploads(row: CastIntakePeopleRow): UploadItem[] {
  return row.files.filter(file => file.verdict === 'new_tape' || file.verdict === 'new_photo')
    .map(file => ({ ref: row.ref, path: file.path, kind: file.verdict === 'new_tape' ? 'tape' as const : 'photo' as const }));
}

/** Labels kept on, for a new person: the first gender and the first country. Existing people's facts are never changed. */
function chosenLabels(row: CastIntakePeopleRow, labels: Record<string, boolean>): { gender?: 'male' | 'female'; country?: string } {
  const on = row.labels.filter(label => labels[labelKey(label)]);
  const gender = on.find(label => label.kind === 'gender')?.value as 'male' | 'female' | undefined;
  const country = on.find(label => label.kind === 'country')?.value;
  return { ...(gender ? { gender } : {}), ...(country ? { country } : {}) };
}

/**
 * The start call and the upload list for the decisions. A row with nothing to upload still goes to start when
 * a project is open (a known person is added to it); in the library nothing is sent for them.
 */
export function buildPlan(result: CastIntakeCheckResult, decisions: Record<string, RowDecision>, labels: Record<string, boolean>, options: { tooLong?: ReadonlySet<string> } = {}): IntakePlan {
  const people: CastIntakeStartPerson[] = []; const uploads: UploadItem[] = [];
  let created = 0; let existing = 0; let skipped = 0; let maybeSame = 0;
  for (const row of result.people) {
    const decision = decisions[row.ref] ?? defaultDecision(row);
    if (decision.action === 'skip') { skipped++; continue; }
    // A person chosen as "this person" uploads every file that is not already on that profile or a repeat.
    const files = rowUploads(row).filter(item => !options.tooLong?.has(item.path));
    const hasTapes = files.some(item => item.kind === 'tape');
    if (decision.action === 'existing') {
      existing++;
      people.push({ ref: row.ref, action: 'existing', candidate_id: decision.candidate_id, has_tapes: hasTapes });
    } else {
      created++;
      if (decision.maybe_same.length) maybeSame++;
      people.push({ ref: row.ref, action: 'new', name: decision.name, ...(decision.name_ar ? { name_ar: decision.name_ar } : {}), has_tapes: hasTapes,
        ...(decision.maybe_same.length ? { maybe_same: decision.maybe_same } : {}), ...chosenLabels(row, labels) });
    }
    uploads.push(...files);
  }
  return { people, uploads, counts: { people: people.length, created, existing, tapes: uploads.filter(u => u.kind === 'tape').length,
    photos: uploads.filter(u => u.kind === 'photo').length, skipped_people: skipped, maybe_same: maybeSame } };
}

/** A UUID made from text (sha256, version 8 layout): the same folder in the same project always gets the same batch id. */
export async function stableUuid(text: string): Promise<string> {
  const h = (await sha256Hex(new TextEncoder().encode(text).buffer as ArrayBuffer)).slice(0, 32).split('');
  h[12] = '8'; h[16] = ((parseInt(h[16]!, 16) & 0x3) | 0x8).toString(16);
  const s = h.join('');
  return `${s.slice(0, 8)}-${s.slice(8, 12)}-${s.slice(12, 16)}-${s.slice(16, 20)}-${s.slice(20, 32)}`;
}

/** The batch id: who brings the folder in, where, and exactly which files (path and size). Re-dropping it resumes. */
export function batchIdFor(actorId: string, workspaceId: string | null, files: readonly { path: string; size: number }[]): Promise<string> {
  const listing = [...files].map(f => `${f.path}\u0000${f.size}`).sort().join('\n');
  return stableUuid(`eps-cast-intake-v1\n${actorId}\n${workspaceId ?? 'library'}\n${listing}`);
}

/** An idempotency key for one file step of one batch (16-200 characters). */
export async function fileKey(batchId: string, path: string, step: string): Promise<string> {
  return `cast-intake:${step}:${(await sha256Hex(new TextEncoder().encode(`${batchId}\u0000${path}`).buffer as ArrayBuffer)).slice(0, 40)}`;
}
