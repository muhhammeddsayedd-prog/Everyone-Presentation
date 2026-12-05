'use client';

import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import type { AvailabilityStatus, StaffPerson, StaffPersonComment, StaffPersonFeedback } from '../../../../packages/domain/src/person-feedback';
import { api, errorMessage } from '../api';
import { Icon } from '../Icon';
import type { StagePage } from '../workspace/stage-pages';
import { useCommands } from './commands';
import type { PersonTarget } from './hit-map';
import type { LayerContext } from './SlideEditor';

const encode = encodeURIComponent;
/** The lane's guest feedback, per person (cycle 12): reactions, comment counts, availability and the team's picks.
 * Feedback is anchored to people, so it carries across snapshots of the live link. */
export interface Feedback { seriesId: string; people: Map<string, StaffPerson>; latestSnapshotId: string | null }
export interface LaneFeedback { feedback: Feedback | null; error: string; reload: () => void; seriesId: string | null }

async function readPeople(seriesId: string, signal: AbortSignal): Promise<Feedback> {
  // People are not paginated (one row per person with feedback); comments are read per person in the thread.
  const result = (await api<StaffPersonFeedback>(`/api/v1/presentation-series/${encode(seriesId)}/person-feedback?limit=1`, { signal })).data;
  return { seriesId, people: new Map(result.people.map(person => [person.assignment_id, person])), latestSnapshotId: result.latest_snapshot_id };
}
export function useLaneFeedback(seriesId: string | null, enabled: boolean): LaneFeedback {
  const [feedback, setFeedback] = useState<Feedback | null>(null); const [error, setError] = useState(''); const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick(value => value + 1), []);
  useEffect(() => {
    if (!seriesId || !enabled) return; const controller = new AbortController();
    readPeople(seriesId, controller.signal).then(value => { setFeedback(value); setError(''); }).catch(reason => { if (!controller.signal.aborted) setError(errorMessage(reason)); });
    // Guests can react at any time on a live link: refresh quietly every minute while the switch is on.
    const timer = setInterval(() => setTick(value => value + 1), 60000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [seriesId, enabled, tick]);
  return { feedback: seriesId && feedback?.seriesId === seriesId ? feedback : null, error, reload, seriesId };
}
export function personFeedback(feedback: Feedback, person: PersonTarget): StaffPerson | null {
  return person.slide.assignment_id ? feedback.people.get(person.slide.assignment_id) ?? null : null;
}
export function commentCount(feedback: Feedback, person: PersonTarget) { return personFeedback(feedback, person)?.comment_count ?? 0; }
/** Comments on the people of a page, for the slide strip badge. */
export function pageComments(feedback: Feedback, page: StagePage) {
  const ids = new Set((page.slides ?? [page.slide]).map(slide => slide?.assignment_id).filter(Boolean) as string[]);
  return [...ids].reduce((total, id) => total + (feedback.people.get(id)?.comment_count ?? 0), 0);
}
export const AVAILABILITY_LABEL: Record<AvailabilityStatus, string> = { requested: 'Availability asked', available: 'Available', not_available: 'Not available', checking: 'Checking' };

/** Guest reactions, comments and availability drawn on each card (read-only; the card toolbar opens the thread). */
export function FeedbackBadges({ layer, feedback }: { layer: LayerContext; feedback: Feedback }) {
  if (!layer.targets) return null;
  return <>{layer.targets.people.map(person => { const item = personFeedback(feedback, person); if (!item) return null;
    if (!item.likes && !item.dislikes && !item.comment_count && !item.availability) return null;
    return <span key={person.source} className="se-feedback" style={{ left: person.card.x + 6, top: (person.photo ?? person.card).y + (person.photo ? 34 : 6) }} aria-label={`Guest feedback on ${person.slide.fields.name_or_id}`}>
      {item.likes ? <span className="se-fb se-fb-p">Like · {item.likes}</span> : null}
      {item.dislikes ? <span className="se-fb se-fb-n">Dislike · {item.dislikes}</span> : null}
      {item.comment_count ? <span className="se-fb se-fb-c"><Icon name="comment" />{item.comment_count}</span> : null}
      {item.availability ? <span className={`se-fb se-fb-a se-fb-a-${item.availability.status}`}><Icon name="clock" />{AVAILABILITY_LABEL[item.availability.status]}</span> : null}
    </span>; })}</>;
}

/** One person's feedback for the team: the thread (reply to any comment, resolve), availability and the team's pick. */
export function Thread({ feedback, assignmentId, name, onChanged }: { feedback: Feedback; assignmentId: string; name: string; onChanged: () => void }) {
  const commands = useCommands(); const person = feedback.people.get(assignmentId) ?? null;
  const [comments, setComments] = useState<StaffPersonComment[] | null>(null); const [error, setError] = useState(''); const [tick, setTick] = useState(0);
  const [cursor, setCursor] = useState<string | null>(null); const [more, setMore] = useState<string | null>(null);
  const [body, setBody] = useState(''); const [visibility, setVisibility] = useState<'external' | 'internal'>('internal'); const [replyTo, setReplyTo] = useState<StaffPersonComment | null>(null);
  const [note, setNote] = useState(person?.availability?.note ?? '');
  useEffect(() => {
    const controller = new AbortController();
    api<StaffPersonFeedback>(`/api/v1/presentation-series/${encode(feedback.seriesId)}/person-feedback?assignment_id=${encode(assignmentId)}&limit=100${cursor ? `&cursor=${encode(cursor)}` : ''}`, { signal: controller.signal })
      .then(result => { setComments(previous => cursor && previous ? [...previous, ...result.data.comments.filter(row => !previous.some(item => item.id === row.id))] : result.data.comments); setMore(result.data.page.next_cursor); setError(''); })
      .catch(reason => { if (!controller.signal.aborted) setError(errorMessage(reason)); });
    return () => controller.abort();
  }, [feedback.seriesId, assignmentId, cursor, tick]);
  const refresh = () => { setCursor(null); setTick(value => value + 1); onChanged(); };
  async function submit(event: FormEvent) {
    event.preventDefault(); const text = body.trim(); if (!text) return;
    const external = replyTo ? replyTo.visibility === 'external' : visibility === 'external';
    const ok = await commands.run({ label: external ? 'Reply to guests' : 'Internal note', done: external ? 'Sent. Guests with the link can read it.' : 'Internal note added. Guests never see it.',
      run: async send => { await send('comment', `/api/v1/presentation-series/${encode(feedback.seriesId)}/person-comments`, 'POST',
        { assignment_id: assignmentId, body: text, ...(replyTo ? { parent_comment_id: replyTo.id } : { visibility }) }); } });
    if (ok) { setBody(''); setReplyTo(null); refresh(); }
  }
  async function resolve(comment: StaffPersonComment) {
    const ok = await commands.run({ label: comment.resolved ? 'Reopen comment' : 'Resolve comment', done: comment.resolved ? 'Comment reopened.' : 'Comment resolved.',
      run: async send => { await send('comment', `/api/v1/comments/${encode(comment.id)}`, 'PATCH', { row_version: comment.row_version, resolved: !comment.resolved }); } });
    if (ok) refresh();
  }
  async function answer(status: Exclude<AvailabilityStatus, 'requested'>) {
    const ok = await commands.run({ label: 'Answer availability', done: `Guests now see “${AVAILABILITY_LABEL[status]}”.`,
      run: async send => { await send('availability', `/api/v1/presentation-series/${encode(feedback.seriesId)}/availability`, 'PUT', { assignment_id: assignmentId, status, note: note.trim() || null }); } });
    if (ok) refresh();
  }
  async function pick(value: 'like' | 'dislike') {
    const next = person?.my_pick === value ? null : value;
    const ok = await commands.run({ label: 'Team pick', done: next ? `Your pick: ${next === 'like' ? 'Like' : 'Dislike'} (the team only).` : 'Pick cleared.',
      run: async send => { await send('pick', `/api/v1/presentation-series/${encode(feedback.seriesId)}/staff-picks`, 'PUT', { assignment_id: assignmentId, value: next }); } });
    if (ok) onChanged();
  }
  const all = comments ?? [];
  const roots = all.filter(item => !item.parent_comment_id || !all.some(other => other.id === item.parent_comment_id));
  const replies = (id: string) => all.filter(item => item.parent_comment_id === id);
  const render = (comment: StaffPersonComment, depth: number): ReactNode => <li key={comment.id} className={`${comment.visibility === 'internal' ? 'se-internal' : ''}${comment.resolved ? ' se-resolved' : ''}`} style={{ marginInlineStart: Math.min(depth, 3) * 14 }}>
    <b dir="auto">{comment.author_display_name}{comment.company ? ` · ${comment.company}` : ''}</b>
    <span className="small muted">{comment.visibility === 'internal' ? 'Internal note · Studio only' : comment.from_team ? 'Team · visible to guests' : `Guest${comment.link_label ? ` · ${comment.link_label}` : ''}`}{comment.from_earlier_snapshot ? ' · from an earlier version' : ''}{comment.resolved ? ' · resolved' : ''}</span>
    <p dir="auto">{comment.body}</p>
    <span className="se-thread-actions">
      <button type="button" className="text-button small" onClick={() => { setReplyTo(comment); setBody(''); }}>Reply</button>
      {!comment.from_team && <button type="button" className="text-button small" disabled={commands.busy || !commands.canWrite} onClick={() => void resolve(comment)}>{comment.resolved ? 'Reopen' : 'Resolve'}</button>}
    </span>
    {replies(comment.id).length > 0 && <ul className="se-thread">{replies(comment.id).map(item => render(item, depth + 1))}</ul>}
  </li>;
  return <div className="se-pop-body"><h3 dir="auto">{name}</h3>
    {person && <p className="small muted">{person.likes} like{person.likes === 1 ? '' : 's'} · {person.dislikes} dislike{person.dislikes === 1 ? '' : 's'}{person.old_maybe ? ` · ${person.old_maybe} Maybe (old)` : ''}</p>}
    <div className="segmented" role="group" aria-label="Your team pick (guests never see it)">
      <button type="button" aria-pressed={person?.my_pick === 'like'} disabled={commands.busy || !commands.canWrite} onClick={() => void pick('like')}>Like</button>
      <button type="button" aria-pressed={person?.my_pick === 'dislike'} disabled={commands.busy || !commands.canWrite} onClick={() => void pick('dislike')}>Dislike</button>
    </div>
    <section className="se-availability" aria-label="Availability">
      <p className="small"><b>Availability:</b> {person?.availability ? `${AVAILABILITY_LABEL[person.availability.status]}${person.availability.status === 'requested' ? ` · asked ${person.availability.request_count}×` : person.availability.answered_by ? ` · by ${person.availability.answered_by}` : ''}` : 'Not asked yet'}</p>
      <label className="field"><span className="sr-only">Note for guests</span><input value={note} maxLength={1000} placeholder="Optional note guests will see (e.g. Free from 12 March)" onChange={event => setNote(event.target.value)} /></label>
      <div className="se-pop-actions">{(['available', 'not_available', 'checking'] as const).map(status => <button key={status} type="button" className="button button-small" aria-pressed={person?.availability?.status === status}
        disabled={commands.busy || !commands.canWrite} onClick={() => void answer(status)}>{AVAILABILITY_LABEL[status]}</button>)}</div>
    </section>
    {error && <p className="small error" role="alert">{error}</p>}
    <ul className="se-thread">{roots.map(item => render(item, 0))}{comments && !comments.length && <li className="small muted">No comments on this person yet.</li>}{!comments && !error && <li className="small muted">Opening comments…</li>}</ul>
    {more && <button type="button" className="text-button small" onClick={() => setCursor(more)}>Load more comments</button>}
    <form className="se-form" onSubmit={submit}>
      {replyTo ? <p className="small">Replying to {replyTo.author_display_name} · {replyTo.visibility === 'external' ? 'guests can read the reply' : 'internal'} <button type="button" className="text-button small" onClick={() => setReplyTo(null)}>Cancel</button></p>
        : <div className="segmented" role="group" aria-label="Who can read it"><button type="button" aria-pressed={visibility === 'internal'} onClick={() => setVisibility('internal')}>Internal note</button><button type="button" aria-pressed={visibility === 'external'} onClick={() => setVisibility('external')}>To guests</button></div>}
      <label className="field"><span className="sr-only">Message</span><textarea value={body} onChange={event => setBody(event.target.value)} rows={3} maxLength={2000} placeholder={replyTo ? 'Your reply' : visibility === 'internal' ? 'Only the Studio team and Claude see this' : 'Guests with the link see this'} /></label>
      <div className="se-pop-actions"><button type="submit" className="button button-primary button-small" disabled={commands.busy || !commands.canWrite || !body.trim()}>{replyTo ? 'Send reply' : visibility === 'internal' ? 'Add note' : 'Send to guests'}</button></div>
    </form></div>;
}
