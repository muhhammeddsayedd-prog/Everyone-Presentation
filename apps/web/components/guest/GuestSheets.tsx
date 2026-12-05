'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { GuestBrowserAccess, LivePresentation } from '../../../../packages/domain/src/guest-types';
import type { GuestPerson, PersonComment, PersonFeedbackPage } from '../../../../packages/domain/src/person-feedback';
import type { VersionMediaPlayback, VersionTranscriptCompanion } from '@eps/domain';
import { SourceTranscript } from '../SourceTranscript';
import { ApiError, mutation } from '../api';
import { ErrorNotice } from '../Feedback';
import { Icon } from '../Icon';
import { reviewError, reviewRequest, sameOriginReviewUrl, useReviewMutation } from '../review-client';
import { useFocusTrap } from '../ui/Overlay';
import { AVAILABILITY_LABELS, mergeComments, personThread, readDraft, writeDraft, type PersonRef, type ThreadNode } from './live-model';
import { availabilityGlyph, Glyph } from './PersonActions';

const session = () => { try { return window.sessionStorage; } catch { return null; } };
const LABEL_KEY = 'eps-review-label';
export function savedLabel(): { display_name: string; company: string } | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(LABEL_KEY) ?? 'null');
    if (value && typeof value === 'object' && typeof (value as { display_name?: unknown }).display_name === 'string') {
      const row = value as { display_name: string; company?: unknown };
      return { display_name: row.display_name.slice(0, 120), company: typeof row.company === 'string' ? row.company.slice(0, 160) : '' };
    }
  } catch { /* the label is a convenience only */ }
  return null;
}
export function rememberLabel(label: { display_name: string; company: string }) { try { localStorage.setItem(LABEL_KEY, JSON.stringify(label)); } catch { /* convenience only */ } }
/** Sends the guest's self-declared name. A reserved (team-like) name is refused by the server with its own message. */
export async function sendIdentity(context: string, label: { display_name: string; company: string }) {
  const result = (await reviewRequest<GuestBrowserAccess>('/api/v1/review/identity', context, { ...mutation('PUT', { display_name: label.display_name.trim(), company: label.company.trim() || null }), signal: AbortSignal.timeout(30000) })).data;
  if (result.guest_session_id !== context || !result.display_name) throw new Error('The reviewer name could not be confirmed.');
  rememberLabel({ display_name: label.display_name.trim(), company: label.company.trim() });
  return result;
}

export const visibilityCopy = (visibility: LivePresentation['feedback_visibility']) => visibility === 'shared'
  ? 'Your reactions and comments are visible to the Everyone team and to everyone reviewing this presentation.'
  : 'Your reactions and comments are visible only to the Everyone team and to reviewers using this link.';

/** Asked once, before the first reaction, comment or availability request. The name is a label, never a login. */
export function IdentitySheet({ context, visibility, initialError, onDone, onCancel }: { context: string; visibility: LivePresentation['feedback_visibility']; initialError?: string;
  onDone: (access: GuestBrowserAccess) => void; onCancel: () => void }) {
  const saved = savedLabel(); const ref = useRef<HTMLFormElement>(null), first = useRef<HTMLInputElement>(null); const titleId = useId(), noteId = useId();
  const [name, setName] = useState(saved?.display_name ?? ''), [company, setCompany] = useState(saved?.company ?? ''), [busy, setBusy] = useState(false), [error, setError] = useState(initialError ?? '');
  useFocusTrap(ref, busy ? undefined : onCancel, first);
  async function submit(event: React.FormEvent) {
    event.preventDefault(); if (!name.trim() || busy) return; setBusy(true); setError('');
    try { onDone(await sendIdentity(context, { display_name: name, company })); }
    catch (reason) { setError(reason instanceof ApiError && reason.code === 'GUEST_NAME_RESERVED' ? reason.message : reviewError(reason)); }
    finally { setBusy(false); }
  }
  return <div className="gv-sheet-layer"><div className="gv-scrim" aria-hidden="true" onClick={busy ? undefined : onCancel} />
    <form ref={ref} className="gv-sheet gv-identity" role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={noteId} tabIndex={-1} onSubmit={submit}>
      <h2 id={titleId}>Before you give feedback</h2>
      <p id={noteId} className="gv-sheet-note">Tell the team who is reacting. {visibilityCopy(visibility)}</p>
      <label>Your name<input ref={first} value={name} maxLength={120} required autoComplete="name" dir="auto" onChange={event => setName(event.target.value)} /></label>
      <label>Company (optional)<input value={company} maxLength={160} autoComplete="organization" dir="auto" onChange={event => setCompany(event.target.value)} /></label>
      {error && <ErrorNotice message={error} />}
      <div className="gv-sheet-buttons"><button type="button" className="button button-quiet" disabled={busy} onClick={onCancel}>Cancel</button>
        <button type="submit" className="button button-primary" disabled={busy || !name.trim()}>{busy ? 'Saving…' : 'Continue to feedback'}</button></div>
    </form></div>;
}

/** One person's comments (popover on desktop, bottom sheet on phones): the thread across snapshots, replies to any
 * comment, editing your own, the composer (its unsent text is kept for the tab) and the original video. */
export function PersonThread({ live, person, state, access, ensureIdentity, onPerson, onPeople, onLock, onClose }: {
  live: LivePresentation; person: PersonRef; state: GuestPerson | undefined; access: GuestBrowserAccess; ensureIdentity: () => Promise<boolean>;
  onPerson: (person: GuestPerson) => void; onPeople: (people: GuestPerson[]) => void; onLock: (locked: boolean) => void; onClose: () => void }) {
  const context = access.guest_session_id, snapshot = live.snapshot_id, series = live.series_id;
  const ref = useRef<HTMLDivElement>(null), composer = useRef<HTMLTextAreaElement>(null); const titleId = useId(), noteId = useId();
  const [comments, setComments] = useState<PersonComment[]>([]), [loading, setLoading] = useState(true), [loadError, setLoadError] = useState(''), [reload, setReload] = useState(0);
  const [draft, setDraft] = useState(() => readDraft(session(), series, person.key)), [replyTo, setReplyTo] = useState<PersonComment | null>(null);
  const [editing, setEditing] = useState<{ id: string; body: string } | null>(null);
  const write = useReviewMutation(context), edit = useReviewMutation(context);
  useFocusTrap(ref, write.locked || edit.locked ? undefined : onClose, composer);
  useEffect(() => { onLock(write.locked || edit.locked); }, [onLock, write.locked, edit.locked]);
  useEffect(() => () => onLock(false), [onLock]);
  const keep = useCallback((value: string) => { setDraft(value); writeDraft(session(), series, person.key, value); }, [series, person.key]);
  useEffect(() => {
    let current = true; const controller = new AbortController();
    (async () => {
      try {
        let cursor: string | null = null, gathered: PersonComment[] = [];
        // Cursor pages of the lane's comments; the person's thread is filtered here. Bounded so a huge lane cannot stall the sheet.
        for (let page = 0; page < 10; page++) {
          const query: string = `?limit=200${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
          const result: PersonFeedbackPage = (await reviewRequest<PersonFeedbackPage>(`/api/v1/review/snapshots/${snapshot}/people-feedback${query}`, context, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]) })).data;
          if (result.snapshot_id !== snapshot) throw new Error('The feedback response could not be confirmed for this presentation.');
          gathered = mergeComments(gathered, result.comments); if (page === 0 && result.people.length) onPeople(result.people);
          cursor = result.page.next_cursor; if (!cursor) break;
        }
        if (current) { setComments(gathered); setLoadError(''); }
      } catch (reason) { if (current) setLoadError(reviewError(reason)); }
      finally { if (current) setLoading(false); }
    })();
    return () => { current = false; controller.abort(); };
  }, [snapshot, context, reload, onPeople]);
  async function post() {
    const body = draft.trim(); if (!body || write.locked) return;
    if (!await ensureIdentity()) return;
    const created = await write.send<PersonComment>(`/api/v1/review/snapshots/${snapshot}/people/${person.key}/comments`, 'POST', { body, ...replyTo ? { parent_comment_id: replyTo.id } : {} });
    if (created) acknowledge(created);
  }
  async function confirm() { const created = await write.send<PersonComment>(); if (created) acknowledge(created); }
  function acknowledge(created: PersonComment) {
    if (created.person_key !== person.key) return;
    setComments(current => mergeComments(current, [created])); keep(''); setReplyTo(null);
    if (state) onPerson({ ...state, comment_count: state.comment_count + 1 });
  }
  async function saveEdit(comment: PersonComment) {
    if (!editing || !editing.body.trim()) return;
    const saved = await edit.send<PersonComment>(`/api/v1/review/person-comments/${comment.id}`, 'PATCH', { body: editing.body.trim(), row_version: comment.row_version });
    if (saved) { setComments(current => mergeComments(current, [saved])); setEditing(null); }
  }
  const thread = personThread(comments, person.key), availability = state?.availability;
  const render = (node: ThreadNode, depth: number) => {
    const comment = node.comment, own = comment.own, isEditing = editing?.id === comment.id;
    return <li key={comment.id} className={depth ? 'gv-reply' : undefined}>
      <header><strong dir="auto">{comment.author_display_name}</strong>{comment.from_team ? <span className="gv-tag">Everyone team</span> : comment.company ? <span className="gv-muted" dir="auto">{comment.company}</span> : null}
        <time dateTime={comment.created_at}>{new Date(comment.created_at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</time></header>
      {isEditing ? <div className="gv-edit"><label>Edit comment<textarea value={editing.body} maxLength={2000} dir="auto" disabled={edit.locked} onChange={event => setEditing({ id: comment.id, body: event.target.value })} /></label>
        <div className="gv-sheet-buttons"><button type="button" className="button button-quiet" disabled={edit.busy} onClick={() => setEditing(null)}>Cancel</button><button type="button" className="button button-primary" disabled={edit.locked || !editing.body.trim()} onClick={() => void saveEdit(comment)}>Save comment</button></div>
        {edit.error && <ErrorNotice message={edit.error} />}{edit.uncertain && <button type="button" className="button" disabled={edit.busy} onClick={async () => { const saved = await edit.send<PersonComment>(); if (saved) { setComments(current => mergeComments(current, [saved])); setEditing(null); } }}>Confirm edit request</button>}</div>
        : <p dir="auto">{comment.body}</p>}
      {!isEditing && <div className="gv-comment-actions"><button type="button" className="button button-quiet button-small" aria-label={`Reply to ${comment.author_display_name}`} disabled={write.locked} onClick={() => { setReplyTo(comment); composer.current?.focus(); }}><Icon name="reply" />Reply</button>
        {own && <button type="button" className="button button-quiet button-small" aria-label="Edit your comment" disabled={edit.locked} onClick={() => setEditing({ id: comment.id, body: comment.body })}><Icon name="edit" />Edit</button>}</div>}
      {node.replies.length > 0 && <ol className="gv-thread">{node.replies.map(child => render(child, depth + 1))}</ol>}
    </li>;
  };
  return <div className="gv-sheet-layer gv-thread-layer"><div className="gv-scrim" aria-hidden="true" onClick={write.locked || edit.locked ? undefined : onClose} />
    <div ref={ref} className="gv-sheet gv-thread-sheet" role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={noteId} tabIndex={-1}>
      <header className="gv-sheet-head"><div><p className="gv-eyebrow">Comments</p><h2 id={titleId} dir="auto">{person.name}</h2></div>
        <button type="button" className="gv-icon-button" aria-label="Close comments" disabled={write.locked || edit.locked} onClick={onClose}><Icon name="close" /></button></header>
      <div className="gv-sheet-body" aria-busy={loading || undefined} aria-label={`Comments on ${person.name}`} role="region">
        {availability && <p className="gv-availability" data-status={availability.status}><Glyph name={availabilityGlyph(availability.status)} /><span><strong>{AVAILABILITY_LABELS[availability.status]}</strong>{availability.note ? <span dir="auto"> · {availability.note}</span> : null}</span></p>}
        {person.video_asset_id && <PersonVideo key={`${live.snapshot_id}:${person.video_asset_id}`} live={live} assetId={person.video_asset_id} context={context} />}
        {loadError ? <ErrorNotice message={loadError} retry={() => { setLoading(true); setLoadError(''); setReload(value => value + 1); }} /> : loading && !comments.length ? <p className="gv-muted" role="status">Opening comments…</p>
          : thread.length ? <ol className="gv-thread">{thread.map(node => render(node, 0))}</ol> : <p className="gv-muted">No comments yet. Be the first to say what you think.</p>}
      </div>
      <form className="gv-composer" onSubmit={event => { event.preventDefault(); void post(); }}>
        {replyTo && <p className="gv-replying"><span>Replying to <strong dir="auto">{replyTo.author_display_name}</strong></span><button type="button" className="button button-quiet button-small" disabled={write.locked} onClick={() => setReplyTo(null)}>Cancel reply</button></p>}
        <label className="sr-only" htmlFor={`${titleId}-composer`}>Comment</label>
        <textarea ref={composer} id={`${titleId}-composer`} value={draft} maxLength={2000} rows={3} dir="auto" placeholder={replyTo ? 'Write a reply…' : `What do you think of ${person.name}?`} disabled={write.locked}
          onChange={event => keep(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void post(); } }} />
        {write.error && <ErrorNotice message={write.error} />}
        <div className="gv-sheet-buttons">{write.uncertain ? <button type="button" className="button" disabled={write.busy} onClick={() => void confirm()}>Confirm feedback request</button> : null}
          <button type="submit" className="button button-primary" disabled={write.locked || !draft.trim()}>{write.busy ? 'Posting…' : replyTo ? 'Post reply' : 'Post comment'}</button></div>
        <p id={noteId} className="gv-sheet-note"><Icon name="lock" />{visibilityCopy(live.feedback_visibility)}</p>
      </form>
    </div></div>;
}

/** The person's original introduction video, opened through the guest session's playback grant (with the saved
 * source transcript when the snapshot carries one). A refused refresh removes the video and its transcript. */
function PersonVideo({ live, assetId, context }: { live: LivePresentation; assetId: string; context: string }) {
  const [url, setUrl] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [transcript, setTranscript] = useState<VersionTranscriptCompanion>();
  async function play() {
    setBusy(true); setError(''); setUrl(''); setTranscript(undefined);
    try {
      const result = (await reviewRequest<VersionMediaPlayback>(`/api/v1/review/versions/${live.snapshot_id}/media/${assetId}`, context, { method: 'POST', signal: AbortSignal.timeout(30000) })).data;
      if (result.source_version_id !== live.snapshot_id || result.asset_id !== assetId) throw new Error('Original video identity could not be confirmed.');
      setUrl(sameOriginReviewUrl(result.url, `/api/v1/review/versions/${live.snapshot_id}/media/${assetId}/content`, context)); setTranscript(result.transcript);
    } catch (reason) { setError(reviewError(reason)); } finally { setBusy(false); }
  }
  return <div className="gv-video">
    <button type="button" className="button" disabled={busy} onClick={() => void play()}><Icon name="play" />{busy ? 'Opening original video…' : url ? 'Refresh video access' : 'Watch original introduction'}</button>
    {url && <video src={url} controls playsInline preload="metadata" onError={() => { setUrl(''); setTranscript(undefined); setError('Video access is no longer available. Try opening the video again.'); }} />}
    {url && <SourceTranscript versionId={live.snapshot_id} assetId={assetId} transcript={transcript} />}
    {error && <ErrorNotice message={error} />}
  </div>;
}
