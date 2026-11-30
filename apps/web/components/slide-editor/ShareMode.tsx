'use client';

import { useCallback, useEffect, useState, type CSSProperties, type FormEvent } from 'react';
import { feedbackSummaryDto, type FeedbackSummary } from '../../../../packages/domain/src/feedback-summary';
import type { FeedbackComment, FeedbackPreference } from '../../../../packages/domain/src/guest-types';
import type { PresentationVersion } from '../../../../packages/domain/src/presentation-types';
import { api, errorMessage, type Actor } from '../api';
import { Icon } from '../Icon';
import { ShareWorkspace } from '../share/ShareWorkspace';
import { useWorkspaceDraft } from '../workspace/WorkspaceDraftProvider';
import { useCommands } from './commands';
import type { PersonTarget, Rect } from './hit-map';
import { Popover } from './Popover';
import { SideSheet } from './SideSheet';
import { SlideEditor, type LayerContext } from './SlideEditor';

const encode = encodeURIComponent;
const box = (rect: Rect): CSSProperties => ({ left: rect.x, top: rect.y, width: rect.w, height: rect.h });
interface Feedback { version: PresentationVersion; summary: FeedbackSummary | null; comments: FeedbackComment[]; preferences: FeedbackPreference[] }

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

/** Share mode: what guests said, on the cards they said it about (the version they saw), with private internal notes;
 * links open beside the deck. Feedback always stays on the version it was given on. */
export function ShareMode({ workspaceId, actor, requestedSeriesId, onSeriesChanged }: { workspaceId: string; actor: Actor; requestedSeriesId: string | null; onSeriesChanged: (id: string) => void }) {
  const draft = useWorkspaceDraft(); const [sheet, setSheet] = useState(false);
  const series = (draft?.series ?? []).filter(row => row.output_type === draft?.output && !row.archived);
  const chosen = series.find(row => row.id === requestedSeriesId) ?? series.find(row => row.latest_ready_version_id) ?? null;
  const versionId = chosen?.latest_ready_version_id ?? null;
  const [feedback, setFeedback] = useState<Feedback | null>(null); const [error, setError] = useState(''); const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick(value => value + 1), []);
  useEffect(() => {
    if (!versionId) return; const controller = new AbortController();
    readFeedback(versionId, controller.signal).then(value => { setFeedback(value); setError(''); }).catch(reason => { if (!controller.signal.aborted) setError(errorMessage(reason)); });
    return () => controller.abort();
  }, [versionId, tick]);
  const current = versionId && feedback?.version.id === versionId ? feedback : null;
  const hint = !chosen ? 'No saved version yet: generate one in Presentation, then share it' : !current ? (error ? `Feedback could not be read. ${error}` : 'Reading feedback…')
    : `Feedback on version ${current.version.version_no}, as guests saw it · ${current.summary?.totals.comment_count ?? current.comments.length} comments`;
  return <>
    <SlideEditor modeLabel="Share" hint={hint}
      badge={page => { if (!current) return undefined; const ids = new Set((page.slides ?? [page.slide]).map(slide => slide?.assignment_id).filter(Boolean)); const count = current.comments.filter(comment => ids.has(current.version.slides.find(slide => slide.id === comment.version_slide_id)?.assignment_id ?? '')).length; return count ? `${count} comment${count === 1 ? '' : 's'}` : undefined; }}
      railFooter={<button type="button" className="se-rail-action se-rail-primary" onClick={() => setSheet(true)}><Icon name="share" />Links &amp; sharing</button>}
      layer={layer => current ? <ShareLayer key={layer.page.key} layer={layer} feedback={current} onChanged={reload} /> : null} />
    {sheet && <SideSheet mode="Share" icon="share" title="Links & sharing" description="Review links follow the newest ready version of the same series and audience. They expire after 30 days unless you choose otherwise." onClose={() => { setSheet(false); reload(); draft?.refresh(); }}>
      <ShareWorkspace workspaceId={workspaceId} requestedSeriesId={requestedSeriesId} onSeriesChanged={onSeriesChanged} actor={actor} onDirtyChange={() => undefined} />
    </SideSheet>}
  </>;
}

function ShareLayer({ layer, feedback, onChanged }: { layer: LayerContext; feedback: Feedback; onChanged: () => void }) {
  const [open, setOpen] = useState<PersonTarget | null>(null);
  if (!layer.targets) return null;
  const slideOf = (person: PersonTarget) => feedback.version.slides.find(slide => slide.assignment_id && slide.assignment_id === person.slide.assignment_id) ?? null;
  return <>
    {layer.targets.people.map(person => { const slide = slideOf(person); if (!slide) return null;
      const counts = feedback.summary?.per_slide.find(item => item.version_slide_id === slide.id); const comments = feedback.comments.filter(comment => comment.version_slide_id === slide.id).length;
      const name = person.slide.fields.name_or_id;
      return <span key={person.source} className="se-person-layer">
        <button type="button" className="se-hit" style={box(person.card)} aria-label={`Feedback on ${name}: ${comments} comments. Open`} onClick={() => setOpen(person)} />
        <span className="se-feedback" style={{ left: person.card.x + 6, top: (person.photo ?? person.card).y + 6 }}>
          {counts?.preferred ? <span className="se-fb se-fb-p">Preferred · {counts.preferred}</span> : null}
          {counts?.maybe ? <span className="se-fb se-fb-m">Maybe · {counts.maybe}</span> : null}
          {counts?.not_preferred ? <span className="se-fb se-fb-n">Not preferred · {counts.not_preferred}</span> : null}
          {comments ? <span className="se-fb se-fb-c"><Icon name="comment" />{comments}</span> : null}
        </span></span>; })}
    {open && slideOf(open) && <Popover anchor={open.card} bounds={layer.stage} label={`Feedback on ${open.slide.fields.name_or_id}`} onClose={() => setOpen(null)} width={400}>
      <Thread feedback={feedback} slideId={slideOf(open)!.id} name={open.slide.fields.name_or_id} onChanged={onChanged} /></Popover>}
  </>;
}

function Thread({ feedback, slideId, name, onChanged }: { feedback: Feedback; slideId: string; name: string; onChanged: () => void }) {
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
