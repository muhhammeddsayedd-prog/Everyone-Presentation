'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { feedbackSummaryDto, type FeedbackSummary } from '../../../../packages/domain/src/feedback-summary';
import type { FeedbackComment, FeedbackPreference } from '../../../../packages/domain/src/guest-types';
import type { PresentationVersion } from '../../../../packages/domain/src/presentation-types';
import { api, errorMessage } from '../api';
import { Icon } from '../Icon';
import type { StagePage } from '../workspace/stage-pages';
import { useCommands } from './commands';
import type { PersonTarget } from './hit-map';
import type { LayerContext } from './SlideEditor';

const encode = encodeURIComponent;
export interface Feedback { version: PresentationVersion; summary: FeedbackSummary | null; comments: FeedbackComment[]; preferences: FeedbackPreference[] }

async function readFeedback(versionId: string, signal: AbortSignal): Promise<Feedback> {
  const version = (await api<PresentationVersion>(`/api/v1/versions/${encode(versionId)}`, { signal })).data;
  const summary = await api<unknown>(`/api/v1/versions/${encode(versionId)}/feedback/summary`, { signal }).then(result => feedbackSummaryDto(result.data)).catch(() => null);
  const comments: FeedbackComment[] = []; const preferences: FeedbackPreference[] = []; let cursor: string | null = null;
  for (let page = 0; page < 20; page++) {
    type Listed = { comments: FeedbackComment[]; preferences: FeedbackPreference[]; page?: { next_cursor: string | null } };
    const result: { data: Listed; page?: { next_cursor: string | null } } = await api<Listed>(`/api/v1/versions/${encode(versionId)}/feedback?limit=100${cursor ? `&cursor=${encode(cursor)}` : ''}`, { signal });
    comments.push(...result.data.comments); preferences.push(...result.data.preferences); cursor = result.data.page?.next_cursor ?? result.page?.next_cursor ?? null; if (!cursor) break;
  }
  return { version, summary, comments, preferences };
}

/** Guest feedback on the lane's newest ready version: what guests said, on the cards they said it about. Feedback
 * always stays on the version it was given on. */
export interface LaneFeedback { feedback: Feedback | null; error: string; reload: () => void; versionId: string | null }
export function useLaneFeedback(versionId: string | null, enabled: boolean): LaneFeedback {
  const [feedback, setFeedback] = useState<Feedback | null>(null); const [error, setError] = useState(''); const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick(value => value + 1), []);
  useEffect(() => {
    if (!versionId || !enabled) return; const controller = new AbortController();
    readFeedback(versionId, controller.signal).then(value => { setFeedback(value); setError(''); }).catch(reason => { if (!controller.signal.aborted) setError(errorMessage(reason)); });
    return () => controller.abort();
  }, [versionId, enabled, tick]);
  return { feedback: versionId && feedback?.version.id === versionId ? feedback : null, error, reload, versionId };
}
/** The saved slide a person's card corresponds to in the feedback version, if they were in it. */
export function feedbackSlide(feedback: Feedback, person: PersonTarget) {
  return feedback.version.slides.find(slide => slide.assignment_id && slide.assignment_id === person.slide.assignment_id) ?? null;
}
export function commentCount(feedback: Feedback, person: PersonTarget) {
  const slide = feedbackSlide(feedback, person); return slide ? feedback.comments.filter(comment => comment.version_slide_id === slide.id).length : 0;
}
/** Comments per page, for the slide strip badge. */
export function pageComments(feedback: Feedback, page: StagePage) {
  const ids = new Set((page.slides ?? [page.slide]).map(slide => slide?.assignment_id).filter(Boolean));
  return feedback.comments.filter(comment => ids.has(feedback.version.slides.find(slide => slide.id === comment.version_slide_id)?.assignment_id ?? '')).length;
}

/** Guest preferences and comment counts drawn on each card (read-only; the card's toolbar opens the thread). */
export function FeedbackBadges({ layer, feedback }: { layer: LayerContext; feedback: Feedback }) {
  if (!layer.targets) return null;
  return <>{layer.targets.people.map(person => { const slide = feedbackSlide(feedback, person); if (!slide) return null;
    const counts = feedback.summary?.per_slide.find(item => item.version_slide_id === slide.id); const comments = commentCount(feedback, person);
    if (!counts?.preferred && !counts?.maybe && !counts?.not_preferred && !comments) return null;
    return <span key={person.source} className="se-feedback" style={{ left: person.card.x + 6, top: (person.photo ?? person.card).y + (person.photo ? 34 : 6) }} aria-label={`Guest feedback on ${person.slide.fields.name_or_id}`}>
      {counts?.preferred ? <span className="se-fb se-fb-p">Preferred · {counts.preferred}</span> : null}
      {counts?.maybe ? <span className="se-fb se-fb-m">Maybe · {counts.maybe}</span> : null}
      {counts?.not_preferred ? <span className="se-fb se-fb-n">Not preferred · {counts.not_preferred}</span> : null}
      {comments ? <span className="se-fb se-fb-c"><Icon name="comment" />{comments}</span> : null}
    </span>; })}</>;
}

export function Thread({ feedback, slideId, name, onChanged }: { feedback: Feedback; slideId: string; name: string; onChanged: () => void }) {
  const commands = useCommands(); const [body, setBody] = useState(''); const [visibility, setVisibility] = useState<'external' | 'internal'>('internal');
  const comments = feedback.comments.filter(comment => comment.version_slide_id === slideId).sort((a, b) => a.created_at.localeCompare(b.created_at));
  const root = comments.find(comment => comment.visibility === 'external' && !comment.parent_comment_id) ?? null;
  async function submit(event: FormEvent) {
    event.preventDefault(); const text = body.trim(); if (!text) return;
    const ok = await commands.run({ label: visibility === 'internal' ? 'Internal note' : 'Reply to guests', done: visibility === 'internal' ? 'Internal note added. Guests never see it.' : 'Reply sent. Guests with the link can read it.',
      run: async send => { await send('comment', `/api/v1/versions/${encode(feedback.version.id)}/comments`, 'POST', { version_slide_id: slideId, body: text, visibility, ...(visibility === 'external' && root ? { parent_comment_id: root.id } : {}) }); } });
    if (ok) { setBody(''); onChanged(); }
  }
  return <div className="se-pop-body"><h3>{name}</h3><p className="small muted">On version {feedback.version.version_no}. Feedback stays on this version.</p>
    <ul className="se-thread">{comments.map(comment => <li key={comment.id} className={comment.visibility === 'internal' ? 'se-internal' : ''}>
      <b>{comment.author_display_name}{comment.company ? ` · ${comment.company}` : ''}</b><span className="small muted">{comment.visibility === 'internal' ? 'Internal note · Studio only' : 'Visible to guests'}</span><p>{comment.body}</p></li>)}
      {!comments.length && <li className="small muted">No comments on this person yet.</li>}</ul>
    <form className="se-form" onSubmit={submit}>
      <div className="segmented" role="group" aria-label="Who can read it"><button type="button" aria-pressed={visibility === 'internal'} onClick={() => setVisibility('internal')}>Internal note</button><button type="button" aria-pressed={visibility === 'external'} onClick={() => setVisibility('external')}>Reply to guests</button></div>
      <label className="field"><span className="sr-only">Message</span><textarea value={body} onChange={event => setBody(event.target.value)} rows={3} maxLength={2000} placeholder={visibility === 'internal' ? 'Only the Studio team and Claude see this' : 'Guests with the link see this'} /></label>
      <div className="se-pop-actions"><button type="submit" className="button button-primary button-small" disabled={commands.busy || !commands.canWrite || !body.trim()}>{visibility === 'internal' ? 'Add note' : 'Send reply'}</button></div>
    </form></div>;
}
