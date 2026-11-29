import type { CandidateUploadRow } from '@eps/domain';

/** A finished upload's copy, from server-recorded outcomes plus current membership only. Nothing is inferred from
 * what this page saw earlier, so the text is the same after a reload. Unknown outcomes (older jobs) claim nothing
 * about what processing did: only "Tape ready" and, when the person is in the project now, "In this project". */
export function uploadOutcomeText(row: Pick<CandidateUploadRow, 'state' | 'candidate_outcome' | 'membership_outcome'> & Partial<Pick<CandidateUploadRow, 'target_candidate_id'>>, member: boolean | null, personName: string | null): string | null {
  if (row.state !== 'ready') return null;
  const person = personName?.trim() || 'an existing person';
  const work = row.candidate_outcome === 'created' ? 'New person saved in Library'
    // A tape added without a chosen person means the server matched someone already in the Library (same video file
    // or the same casting ID) and merged this upload into that profile.
    : row.candidate_outcome === 'tape_added' && isAutoMatched(row) ? `Already in Library: merged into ${person}`
    : row.candidate_outcome === 'tape_added' ? `New tape ready for ${person}`
    : row.candidate_outcome === 'tape_rescanned' ? `Tape processed again for ${person}` : 'Tape ready';
  // "Added" and "Already in" are recorded events (true even if the person was removed later); otherwise only the present is stated.
  const joined = row.candidate_outcome === null ? null : row.membership_outcome;
  const membership = joined === 'added' ? 'Added to this project' : joined === 'already_member' ? 'Already in this project' : member === true ? 'In this project' : null;
  return membership ? `${work} · ${membership}` : work;
}
/** The upload named no person, yet the server added it to an existing one: an automatic merge. */
export function isAutoMatched(row: Pick<CandidateUploadRow, 'candidate_outcome'> & Partial<Pick<CandidateUploadRow, 'target_candidate_id'>>): boolean {
  return row.candidate_outcome === 'tape_added' && row.target_candidate_id === null;
}
