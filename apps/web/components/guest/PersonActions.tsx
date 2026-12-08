'use client';

import type { CSSProperties, ReactNode } from 'react';
import type { GuestPerson } from '../../../../packages/domain/src/person-feedback';
import { Icon } from '../Icon';
import { AVAILABILITY_LABELS, type PersonRef } from './live-model';

/** Guest-only glyphs the shared icon set does not have (thumbs, availability, full screen). */
const GLYPHS = {
  like: <path d="M7 10v10H4.5A1.5 1.5 0 0 1 3 18.5v-7A1.5 1.5 0 0 1 4.5 10H7Zm0 0 3.6-6.3a1.6 1.6 0 0 1 2.9 1.1L12.8 9h5.6a2 2 0 0 1 2 2.3l-1.2 7A2 2 0 0 1 17.2 20H7" />,
  dislike: <path d="M17 14V4h2.5A1.5 1.5 0 0 1 21 5.5v7a1.5 1.5 0 0 1-1.5 1.5H17Zm0 0-3.6 6.3a1.6 1.6 0 0 1-2.9-1.1l.7-4.2H5.6a2 2 0 0 1-2-2.3l1.2-7A2 2 0 0 1 6.8 4H17" />,
  calendar: <><rect x="3.5" y="5" width="17" height="15" rx="2" /><path d="M3.5 9.5h17M8 3v4M16 3v4" /></>,
  'calendar-check': <><rect x="3.5" y="5" width="17" height="15" rx="2" /><path d="M3.5 9.5h17M8 3v4M16 3v4M9 14.5l2 2 4-4" /></>,
  'calendar-x': <><rect x="3.5" y="5" width="17" height="15" rx="2" /><path d="M3.5 9.5h17M8 3v4M16 3v4M10 13l4 4M14 13l-4 4" /></>,
  'calendar-clock': <><rect x="3.5" y="5" width="17" height="15" rx="2" /><path d="M3.5 9.5h17M8 3v4M16 3v4M12 12.5V15l1.6 1.2" /></>,
  expand: <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />,
  shrink: <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />,
} as const;
export type GlyphName = keyof typeof GLYPHS;
export function Glyph({ name, filled = false, style }: { name: GlyphName; filled?: boolean; style?: CSSProperties }) {
  return <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} fillOpacity={filled ? 0.9 : undefined} stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" style={style}>{GLYPHS[name]}</svg>;
}

export function availabilityGlyph(status: NonNullable<GuestPerson['availability']>['status'] | undefined): GlyphName {
  return status === 'available' ? 'calendar-check' : status === 'not_available' ? 'calendar-x' : status ? 'calendar-clock' : 'calendar';
}
/** What the availability button says: a question before anyone asked, then the team's answer (with its note). */
export function availabilityText(person: PersonRef, state: GuestPerson | undefined) {
  const availability = state?.availability;
  if (!availability) return { label: `Ask if ${person.name} is available`, tip: 'Ask about availability' };
  const status = AVAILABILITY_LABELS[availability.status];
  // Package K: when the team last answered (the team sets it per project; the note shown here is the dates).
  const when = availability.answered_at ? new Date(availability.answered_at) : null;
  const updated = when && !Number.isNaN(when.getTime()) ? ` · Updated ${when.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}` : '';
  const answer = availability.note ? `${status}: ${availability.note}` : status;
  return { label: `Availability of ${person.name}: ${answer}`, tip: `${answer}${updated}` };
}

export interface PersonActionHandlers {
  react: (person: PersonRef, value: 'like' | 'dislike') => void;
  comment: (person: PersonRef, trigger: HTMLElement) => void;
  availability: (person: PersonRef, trigger: HTMLElement) => void;
  /** Opens the person's introduction video; the button shows only when the person has one. */
  video: (person: PersonRef, trigger: HTMLElement) => void;
}

/** The actions on one person: Like and Dislike (exclusive toggles), Comment (opens their thread), Availability
 * (asks, then shows the team's answer) and, when they have one, Watch video (opens it playing). Every button has a tooltip, a name and a 44 px target. */
export function PersonActions({ person, state, busy, open, handlers, className, children }: { person: PersonRef; state: GuestPerson | undefined; busy: boolean; open: boolean;
  handlers: PersonActionHandlers; className?: string; children?: ReactNode }) {
  const reaction = state?.my_reaction ?? null, comments = state?.comment_count ?? 0, availability = availabilityText(person, state);
  return <div className={`gv-actions${className ? ` ${className}` : ''}`} role="group" aria-label={`Feedback on ${person.name}`} data-person-key={person.key}>
    {children}
    <button type="button" className="gv-action" data-tip={reaction === 'like' ? 'Liked' : 'Like'} aria-label={`Like ${person.name}`} aria-pressed={reaction === 'like'} aria-busy={busy || undefined}
      disabled={busy} onClick={() => handlers.react(person, 'like')}><Glyph name="like" filled={reaction === 'like'} /></button>
    <button type="button" className="gv-action" data-tip={reaction === 'dislike' ? 'Disliked' : 'Dislike'} aria-label={`Dislike ${person.name}`} aria-pressed={reaction === 'dislike'} aria-busy={busy || undefined}
      disabled={busy} onClick={() => handlers.react(person, 'dislike')}><Glyph name="dislike" filled={reaction === 'dislike'} /></button>
    <button type="button" className="gv-action" data-tip={comments ? `${comments} comment${comments === 1 ? '' : 's'}` : 'Comment'} aria-label={`Comments on ${person.name}${comments ? ` (${comments})` : ''}`}
      aria-haspopup="dialog" aria-expanded={open} onClick={event => handlers.comment(person, event.currentTarget)}><Icon name="comment" />{comments > 0 && <span className="gv-action-count" aria-hidden="true">{comments}</span>}</button>
    <button type="button" className="gv-action" data-tip={availability.tip} data-status={state?.availability?.status ?? 'none'} aria-label={availability.label} disabled={busy}
      onClick={event => handlers.availability(person, event.currentTarget)}><Glyph name={availabilityGlyph(state?.availability?.status)} /></button>
    {person.video_asset_id && <button type="button" className="gv-action" data-tip="Watch video" aria-label={`Watch the video of ${person.name}`} aria-haspopup="dialog"
      onClick={event => handlers.video(person, event.currentTarget)}><Icon name="play" /></button>}
  </div>;
}

/** The always-visible marker of a person who already has your reaction, comments or an availability answer. */
export function PersonBadge({ state }: { state: GuestPerson | undefined }) {
  if (!state || !state.my_reaction && !state.comment_count && !state.availability) return null;
  return <span className="gv-badge" aria-hidden="true">
    {state.my_reaction && <Glyph name={state.my_reaction} filled />}
    {state.comment_count > 0 && <span className="gv-badge-item"><Icon name="comment" />{state.comment_count}</span>}
    {state.availability && <span className="gv-badge-item" data-status={state.availability.status}>
      {state.availability.status !== 'requested' && <span className="avail-dot" data-status={state.availability.status} />}<Glyph name={availabilityGlyph(state.availability.status)} /></span>}
  </span>;
}
