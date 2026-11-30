'use client';

import { useEffect, useMemo, useState } from 'react';
import type { Candidate, CandidateFacts, WorkspaceCandidate } from '../../../../packages/domain/src/candidate-types';
import type { RoleRequirements } from '../../../../packages/domain/src/specs-types';
import { api } from '../api';

/** How a person's Cast Library facts meet a role's stated requirements. Only requirements the brief gives are counted,
 * and a fact that was not provided is "unknown", never a match or a miss. Nothing is inferred from appearance. */
export interface Fit { met: number; total: number; unknown: number; missed: string[] }
const lower = (value: string | null | undefined) => (value ?? '').trim().toLowerCase();
const numbers = (value: string | null | undefined) => [...(value ?? '').matchAll(/\d{1,3}/gu)].map(match => Number(match[0]));
export function requirementFit(requirements: RoleRequirements | null | undefined, facts: CandidateFacts | null | undefined): Fit {
  const fit: Fit = { met: 0, total: 0, unknown: 0, missed: [] };
  if (!requirements) return fit;
  const check = (label: string, required: boolean, known: boolean, ok: boolean) => { if (!required) return; fit.total++; if (!known) fit.unknown++; else if (ok) fit.met++; else fit.missed.push(label); };
  const gender = lower(requirements.gender_requirement);
  if (gender && !/\b(any|either|all)\b/u.test(gender)) {
    const stated = lower(facts?.stated_gender); const wantsFemale = /\b(female|woman|women|girl)\b/u.test(gender); const wantsMale = /\b(male|man|men|boy)\b/u.test(gender) && !wantsFemale;
    const isFemale = /\b(female|woman|girl)\b/u.test(stated); const isMale = /\b(male|man|boy)\b/u.test(stated) && !isFemale;
    check('gender', wantsFemale || wantsMale, isFemale || isMale, wantsFemale ? isFemale : isMale);
  }
  const range = numbers(requirements.age_range);
  if (range.length) {
    const [low, high] = range.length === 1 ? [range[0], range[0]] : [Math.min(range[0], range[1]), Math.max(range[0], range[1])];
    const ages = numbers(facts?.age_or_range); const from = ages.length ? Math.min(...ages.slice(0, 2)) : null; const to = ages.length ? Math.max(...ages.slice(0, 2)) : null;
    check('age', true, from !== null, from !== null && to !== null && from <= high && to >= low);
  }
  const languages = requirements.languages.map(lower).filter(Boolean);
  if (languages.length) {
    const spoken = (facts?.languages ?? []).map(lower);
    check('language', true, spoken.length > 0, languages.every(language => spoken.some(item => item.includes(language) || language.includes(item))));
  }
  return fit;
}
export const fitLabel = (fit: Fit) => fit.total === 0 ? null : fit.met === fit.total ? `Fits all ${fit.total}` : `Fits ${fit.met} of ${fit.total}${fit.unknown ? ` · ${fit.unknown} unknown` : ''}`;

/** Library profiles of project people, read 8 at a time when first needed and kept for the session. */
export function usePoolProfiles(pool: readonly WorkspaceCandidate[], known: Record<string, Candidate>) {
  const [profiles, setProfiles] = useState<Record<string, Candidate>>(() => ({ ...known }));
  const merged = useMemo(() => ({ ...profiles, ...known }), [profiles, known]);
  const missing = useMemo(() => pool.filter(item => !merged[item.candidate_id]).map(item => item.candidate_id), [pool, merged]);
  useEffect(() => {
    if (!missing.length) return; let live = true;
    void (async () => { for (let n = 0; n < missing.length && live; n += 8) {
      const batch = missing.slice(n, n + 8); const found = await Promise.allSettled(batch.map(id => api<Candidate>(`/api/v1/candidates/${encodeURIComponent(id)}`)));
      if (!live) return; const add: Record<string, Candidate> = {}; found.forEach((result, at) => { if (result.status === 'fulfilled') add[batch[at]] = result.value.data; });
      setProfiles(current => ({ ...current, ...add }));
    } })();
    return () => { live = false; };
  }, [missing]);
  return merged;
}
/** The picture to show for a project person: their pinned project picture, else their first chosen frame. */
export const poolPicture = (item: WorkspaceCandidate) => item.portrait_source === 'frame' && item.portrait_asset_id ? item.portrait_asset_id : item.selected_frame_asset_ids[0] ?? null;
