'use client';

import type { CandidateFacts, LibraryCandidate } from '@eps/domain';
import { AnimatePresence, m as motion, useReducedMotion } from 'motion/react';
import { cardAge, cardCastingId, cardLines, TALENT_TYPE } from '../candidate-card';
import { factLabels } from '../CandidateFactsEditor';
import { Icon } from '../Icon';
import { settle } from '../motion/presets';
import { useSheets, useSheetState } from '../slide-editor/sheets/WorkspaceSheets';
import { sheetKey } from '../slide-editor/sheets/sheet-store';
import { CardVideo } from './CardVideo';
import { ProfileToggle } from './ProfileToggle';
import { CastSearchBadge, MatchedText, MatchReason, useCastSearchMatch } from '../cast-search/CastSearch';
import type { ListDensity } from './cast-view-prefs';

/** Facts shown as label/value pairs in the Large (4) and Showcase (5) rows. Missing ones read "Not provided". */
const LARGE_FACTS = ['age_or_range', 'stated_gender', 'height_measurements', 'languages', 'accents', 'city'] as const satisfies readonly (keyof CandidateFacts)[];
const SHOWCASE_FACTS = [...LARGE_FACTS, 'skills_experience', 'previous_projects_roles', 'classification'] as const;

function factText(facts: CandidateFacts, key: keyof CandidateFacts): string | null {
  const value = facts[key];
  if (Array.isArray(value)) return value.filter(Boolean).join(', ') || null;
  if (key === 'age_or_range') return cardAge(value);
  return value?.trim() || null;
}

/** A row of the Cast Library list (owner 2026-12-05). Five templates, from one line (Compact) to a big playable
 * picture with every supplied fact (Showcase). Each block is laid out by `data-density` and slides to its new place
 * and size when the template changes; blocks that appear or go fade and rise. A click on the text opens the profile
 * panel; the "+ / −" docks or closes it, as on the cards. */
export function ListRow({ candidate, density }: { candidate: LibraryCandidate; density: ListDensity }) {
  const sheets = useSheets()!; const state = useSheetState(sheets.store); const reduced = useReducedMotion() === true;
  const request = { kind: 'profile' as const, id: candidate.id, label: candidate.facts.name ?? undefined };
  const key = sheetKey(request); const on = Boolean(state.entries[key]);
  const open = () => sheets.open(request);
  const facts = candidate.facts; const name = facts.name ?? 'Name not provided';
  const lines = cardLines(facts); const castingId = cardCastingId(facts.casting_id);
  const person = { id: candidate.id, name: facts.name, name_ar: candidate.name_ar, casting_id: facts.casting_id, match: candidate.match, other_profiles: candidate.other_profiles }; const match = useCastSearchMatch(person);
  const reviewed = candidate.review_status === 'reviewed';
  const detailLine = [facts.classification?.trim(), facts.height_measurements?.trim()].filter(Boolean).join(' · ');
  const big = density >= 4;
  const layout = reduced ? false : true; const position = reduced ? false : 'position' as const;
  const appear = reduced ? {} : { initial: { opacity: 0, y: 6 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0, y: -4, transition: { duration: 0.12 } } };
  const tapes = typeof candidate.tape_count === 'number' && <p className="small muted cast-card-tapes"><Icon name="film" />{candidate.tape_count === 0 ? 'No tapes yet' : `${candidate.tape_count} ${candidate.tape_count === 1 ? 'tape' : 'tapes'}`}{candidate.processing ? ' · new tape processing' : ''}</p>;
  const shownFacts = density === 5 ? SHOWCASE_FACTS : LARGE_FACTS;
  return <>
    <motion.div layout={layout} transition={settle} className="cast-card-portrait lr-thumb">
      <CardVideo candidateId={candidate.id} name={facts.name} tapeCount={candidate.tape_count} compact={!big} size={density === 5 ? 'large' : 'thumb'}
        hint={'portrait_photo' in candidate ? { photo: candidate.portrait_photo, frameAssetId: candidate.portrait_frame_asset_id } : undefined}>
        {big && reviewed && <span className="cast-card-reviewed"><Icon name="check" />Reviewed</span>}
      </CardVideo>
    </motion.div>
    <motion.div layout={position} transition={settle} className="cast-result-details cast-card-open-area lr-identity" onClick={open}>
      <AnimatePresence initial={false} mode="popLayout">
        {big && candidate.talent_type && <motion.span key="type" {...appear} className="cast-card-type small muted">{TALENT_TYPE[candidate.talent_type] ?? candidate.talent_type}</motion.span>}
      </AnimatePresence>
      <motion.h3 layout={position} transition={settle} dir="auto" className="lr-name">
        <button type="button" className="cast-card-name" aria-label={`Open profile: ${name}`} onClick={event => { event.stopPropagation(); open(); }}><MatchedText text={name} field="name" match={match} /></button>
        {reviewed && !big && <span className="reviewed-mark" title="Reviewed facts"><Icon name="check" /></span>}
        {density === 1 && lines.primary && <span className="lr-inline small muted" dir="auto">{lines.primary}</span>}
      </motion.h3>
      <MatchReason match={match} person={person} quiet /><CastSearchBadge candidateId={candidate.id} />
      <AnimatePresence initial={false} mode="popLayout">
        {density >= 3 && candidate.name_ar && <motion.p key="ar" {...appear} className="cast-card-name-ar" dir="rtl" lang="ar"><MatchedText text={candidate.name_ar} field="name_ar" match={match} /></motion.p>}
        {(density === 2 || density === 3) && (lines.primary || (density === 3 && castingId)) && <motion.p key="primary" {...appear} className="small muted cast-card-facts" dir="auto">{[lines.primary, density === 3 ? castingId : null].filter(Boolean).join(' · ')}</motion.p>}
        {/* Languages show as chips here, so the second line leaves them out. */}
        {density === 3 && detailLine && <motion.p key="secondary" {...appear} className="small cast-card-facts" dir="auto">{detailLine}</motion.p>}
        {density === 3 && facts.languages.length > 0 && <motion.p key="langs" {...appear} className="lr-chips">{facts.languages.filter(Boolean).map(language => <span key={language} className="lr-chip" dir="auto">{language}</span>)}</motion.p>}
        {density === 3 && reviewed && <motion.span key="reviewed" {...appear} className="lr-badge"><Icon name="check" />Reviewed</motion.span>}
        {big && lines.primary && <motion.p key="sub" {...appear} className="lr-sub" dir="auto">{lines.primary}</motion.p>}
        {big && castingId && <motion.p key="id" {...appear} className="small muted lr-id" dir="auto">{castingId}</motion.p>}
        {density >= 2 && <motion.div key="tapes" {...appear}>{tapes}</motion.div>}
        {!!candidate.search_match?.unknown_filter_fields.length && density >= 2 && <motion.p key="unknown" {...appear} className="small text-warn">Unknown: {candidate.search_match.unknown_filter_fields.join(', ')}</motion.p>}
      </AnimatePresence>
      <span className="sr-only">{reviewed ? 'Reviewed' : 'Unreviewed'}</span>
    </motion.div>
    <AnimatePresence initial={false} mode="popLayout">
      {big && <motion.dl key={`facts-${density}`} {...appear} layout={position} transition={settle} className="lr-facts" data-count={shownFacts.length} onClick={open}>
        {shownFacts.map(fact => { const text = factText(facts, fact);
          return <div key={fact} className={text ? undefined : 'is-missing'}><dt>{factLabels[fact]}</dt><dd dir="auto">{text ?? 'Not provided'}</dd></div>; })}
      </motion.dl>}
    </AnimatePresence>
    <motion.div layout={position} transition={settle} className="cast-card-actions lr-actions">
      <ProfileToggle name={facts.name ?? 'this person'} on={on} onToggle={() => on ? sheets.close([key]) : sheets.dock(request)} />
      {big && <button type="button" className="text-button small lr-open" onClick={open}>Open profile<Icon name="arrow" /></button>}
    </motion.div>
  </>;
}
