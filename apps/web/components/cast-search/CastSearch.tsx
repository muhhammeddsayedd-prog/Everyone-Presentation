'use client';

/** Package F: the pieces every cast search result list shares (Cast Library page, Library inside a project, slide
 * add-cast picker). The ranking itself is the database's (public.eps_search_candidates); this file shows why a row
 * matched with the same rules (@eps/domain name-search) and gives other packages one place to add to each result. */
import { createContext, useContext, useMemo, type ReactNode } from 'react';
// The name-search module directly: the @eps/domain index also exports server storage (node:fs), which a client bundle cannot load.
import { explainNameMatch, type NameMatchExplanation } from '../../../../packages/domain/src/name-search';
import type { Envelope } from '../api';
import { createSearchCache } from '../../lib/cast-search-cache';

/** Typing pause before a cast search runs (other search boxes keep LIVE_SEARCH_DELAY_MS). */
export const CAST_SEARCH_DELAY_MS = 120;

/** First pages of recent cast searches, shared by every cast search box in the tab. */
export const castSearchCache = createSearchCache<Envelope<unknown[]>>();

const TermContext = createContext('');

/** The search term the results on screen were found with (the settled term, not what is being typed). */
export function CastSearchTerm({ term, children }: { term: string; children: ReactNode }) {
  return <TermContext.Provider value={term}>{children}</TermContext.Provider>;
}

export type CastSearchPerson = { name: string | null; name_ar?: string | null; casting_id?: string | null };

/** Why `person` matched the current term (null without a term, or when only other profile text matched). */
export function useCastSearchMatch(person: CastSearchPerson): NameMatchExplanation | null {
  const term = useContext(TermContext);
  return useMemo(() => term ? explainNameMatch(term, person) : null, [term, person.name, person.name_ar, person.casting_id]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** `text` with the matched part marked, when this field is the one that matched. */
export function MatchedText({ text, field, match }: { text: string; field: NameMatchExplanation['field']; match: NameMatchExplanation | null }) {
  if (!match || match.field !== field || !match.ranges.length) return <>{text}</>;
  const parts: ReactNode[] = []; let at = 0;
  for (const [start, end] of [...match.ranges].sort((a, b) => a[0] - b[0])) {
    if (start < at) continue;
    if (start > at) parts.push(text.slice(at, start));
    parts.push(<mark key={start} className="cast-search-hit">{text.slice(start, end)}</mark>);
    at = end;
  }
  if (at < text.length) parts.push(text.slice(at));
  return <>{parts}</>;
}

/** A quiet note for matches the user may not recognise at a glance: by sound, by a near spelling, by the Arabic name
 * or by casting ID. Exact and starts-with matches are already obvious from the highlight. */
export function MatchReason({ match, person }: { match: NameMatchExplanation | null; person: CastSearchPerson }) {
  if (!match) return null;
  const shown = match.field === 'name_ar' ? person.name_ar : match.field === 'casting_id' ? person.casting_id : null;
  if (match.tier < 3 && !shown) return null;
  const text = match.tier >= 3 ? `${match.label}${shown ? ` · ${shown}` : ''}` : `Matched ${match.field === 'casting_id' ? 'casting ID' : 'Arabic name'} · ${shown}`;
  return <span className="cast-search-reason small muted" dir="auto" title={text}>{text}</span>;
}

/** Extension point for package D (and later ones): render something on every cast search result, for example
 * "In this presentation · slides 3, 7". Wrap a result list in <CastSearchBadgeProvider render={…}>; each result
 * renders <CastSearchBadge candidateId=…/>, which shows nothing without a provider. */
export type CastSearchBadgeRenderer = (person: { candidateId: string }) => ReactNode;
const BadgeContext = createContext<CastSearchBadgeRenderer | null>(null);

export function CastSearchBadgeProvider({ render, children }: { render: CastSearchBadgeRenderer; children: ReactNode }) {
  return <BadgeContext.Provider value={render}>{children}</BadgeContext.Provider>;
}

export function CastSearchBadge({ candidateId }: { candidateId: string }) {
  const render = useContext(BadgeContext);
  return render ? <>{render({ candidateId })}</> : null;
}
