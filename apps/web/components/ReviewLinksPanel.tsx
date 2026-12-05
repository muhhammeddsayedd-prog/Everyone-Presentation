'use client';

import { useEffect, useRef, useState } from 'react';
import type { ReviewLink, ReviewLinkCreated } from '../../../packages/domain/src/guest-types';
import { api, type Actor, type Envelope } from './api';
import { ErrorNotice, Loading } from './Feedback';
import { reviewError, sameOriginReviewUrl, useReviewMutation } from './review-client';
import { reviewLinkLocalExpiry } from './review-link-expiry';
import { Icon } from './Icon';
import { useConfirm } from './ui/Confirm';
import { StudioDateTime } from './StudioTimeZone';

interface Props { seriesId: string; workspaceId: string; actor: Actor; onDirtyChange: (value: boolean) => void }
type Duration = 'keep' | '7' | '30' | '90' | '180' | 'custom' | 'never';
const DAY = 86400000, MAX_DAYS = 180;
/** The chosen end: an ISO date, null for Never, or undefined when the custom date is missing or out of range. */
function linkExpiry(duration: Duration, custom: string): string | null | undefined {
  if (duration === 'never') return null;
  if (duration === 'keep') return '';
  if (duration === 'custom') { const at = custom ? new Date(custom).getTime() : NaN; return Number.isFinite(at) && at <= Date.now() + MAX_DAYS * DAY ? new Date(at).toISOString() : undefined; }
  return new Date(Date.now() + Number(duration) * DAY).toISOString();
}
function stateOf(link: ReviewLink, now: number): 'revoked' | 'expired' | 'active' {
  return link.revoked_at ? 'revoked' : link.expires_at && new Date(link.expires_at).getTime() <= now ? 'expired' : 'active';
}
export function ReviewLinksPanel(props: Props) { return <LinksScope key={`${props.actor.id}:${props.seriesId}`} {...props} />; }
function LinksScope({ seriesId, workspaceId, actor, onDirtyChange }: Props) {
  const [links, setLinks] = useState<ReviewLink[]>([]), [loading, setLoading] = useState(true), [error, setError] = useState('');
  const [label, setLabel] = useState(''), [expiry, setExpiry] = useState(''), [downloads, setDownloads] = useState(true);
  // Cycle 12: how long the link lasts (default 30 days; at most 180, or Never once confirmed) and whose feedback guests see.
  // Date picker upper bound, fixed when the panel opens (180 days ahead); the server also refuses past dates.
  const [bounds] = useState(() => ({ max: reviewLinkLocalExpiry(new Date(Date.now() + MAX_DAYS * DAY).toISOString()) }));
  const [duration, setDuration] = useState<Duration>('30'), [visibility, setVisibility] = useState<'private' | 'shared'>('private');
  const [editing, setEditing] = useState<ReviewLink | null>(null), [created, setCreated] = useState<{ id: string; url: string } | null>(null);
  const [notice, setNotice] = useState(''), [refresh, setRefresh] = useState(0), [copied, setCopied] = useState(0);
  const [observedNow, setObservedNow] = useState(0);
  const [confirmation, setConfirmation] = useState<{ link: ReviewLink; action: 'rotate' | 'revoke' } | null>(null);
  const confirmationCancel = useRef<HTMLButtonElement>(null), confirmationTrigger = useRef<HTMLButtonElement | null>(null);
  const panelHeading = useRef<HTMLHeadingElement>(null), restoreFocus = useRef(false);
  const pendingAction = useRef(''), write = useReviewMutation(); const confirm = useConfirm();
  const locked = write.locked || confirmation !== null;
  const canManage = actor.capabilities?.includes('review_links.manage');
  useEffect(() => { const timer = setInterval(() => setObservedNow(Date.now()), 30000); return () => clearInterval(timer); }, []);
  // The copy confirmation shows on the button for a moment (the status line keeps the lasting message).
  useEffect(() => { if (!copied) return; const timer = setTimeout(() => setCopied(0), 1800); return () => clearTimeout(timer); }, [copied]);
  useEffect(() => { onDirtyChange(locked); return () => onDirtyChange(false); }, [onDirtyChange, locked]);
  useEffect(() => {
    if (confirmation) confirmationCancel.current?.focus();
    else if (restoreFocus.current && !write.locked) {
      restoreFocus.current = false;
      if (confirmationTrigger.current?.isConnected && !confirmationTrigger.current.disabled) confirmationTrigger.current.focus();
      else panelHeading.current?.focus();
    }
  }, [confirmation, write.locked]);
  useEffect(() => {
    if (!canManage) return;
    let current = true; const controller = new AbortController();
    const load = async () => {
      try {
        const collected: ReviewLink[] = [], seen = new Set<string>(); let cursor: string | null = null;
        for (let n = 0; n < 100; n++) {
          const page: Envelope<ReviewLink[]> = await api(`/api/v1/review-links?workspace_id=${workspaceId}&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]) });
          collected.push(...page.data.filter(row => row.series_id === seriesId)); cursor = page.page?.next_cursor ?? null;
          if (!cursor) break; if (seen.has(cursor) || n === 99) throw new Error('The link list repeated. Refresh links to continue.'); seen.add(cursor);
        }
        if (current) { setLinks([...new Map(collected.map(row => [row.id, row])).values()]); setObservedNow(Date.now()); setError(''); }
      } catch (reason) { if (current) setError(reviewError(reason)); } finally { if (current) setLoading(false); }
    }; void load(); return () => { current = false; controller.abort(); };
  }, [seriesId, workspaceId, canManage, refresh]);
  function accepted(value: ReviewLinkCreated | ReviewLink | undefined) {
    if (!value) return;
    const link = 'link' in value ? value.link : value;
    if (link.series_id !== seriesId) { setError('The link response could not be confirmed for this series.'); return; }
    if ('url' in value) {
      const url = sameOriginReviewUrl(value.url, '/r/');
      setCreated({ id: link.id, url: window.location.origin + url }); setNotice('Copy this URL now. It is not stored in the link list.');
    } else { if (created?.id === link.id && (link.revoked_at || pendingAction.current === 'rotate')) setCreated(null); setNotice('Review link updated.'); }
    setLinks(rows => [link, ...rows.filter(row => row.id !== link.id)]); reset();
  }
  async function createOrSave() {
    if (locked) return;
    setNotice(''); pendingAction.current = editing ? 'update' : 'create';
    const ends = linkExpiry(duration, expiry);
    if (ends === undefined) { setError('Choose an end date up to 180 days from now.'); return; }
    if (ends === null && !(editing?.never_expires) && !await confirm({ title: 'Make this link never expire?', description: 'Anyone with the link can view this presentation until you revoke it.', confirmLabel: 'Never expire', cancelLabel: 'Choose a date' })) return;
    const unchanged = editing && (ends === null ? editing.never_expires : duration === 'keep');
    const input = { ...(editing ? { row_version: editing.row_version } : { series_id: seriesId }), label: label.trim(), download_enabled: downloads, ...(!editing || visibility !== (editing.feedback_visibility ?? 'shared') ? { feedback_visibility: visibility } : {}),
      ...(unchanged || duration === 'keep' || !editing && duration === '30' ? {} : ends === null ? { expires_at: null, confirm_never: true as const } : { expires_at: ends }) };
    accepted(await write.send<ReviewLinkCreated | ReviewLink>(editing ? `/api/v1/review-links/${editing.id}` : '/api/v1/review-links', editing ? 'PATCH' : 'POST', input));
  }
  function reset() { setEditing(null); setLabel(''); setExpiry(''); setDownloads(true); setDuration('30'); setVisibility('private'); }
  async function hold(link: ReviewLink) {
    if (locked || link.revoked_at) return; setNotice(''); pendingAction.current = 'hold';
    const result = await write.send<ReviewLink>(`/api/v1/review-links/${link.id}/hold`, 'POST', { held: !link.held, row_version: link.row_version });
    if (result) { accepted(result); setNotice(result.held ? 'Link held: guests keep seeing this moment until you release it.' : 'Link released: guests see the presentation as you build it.'); }
  }
  function requestLifecycle(link: ReviewLink, action: 'revoke' | 'rotate', trigger: HTMLButtonElement) {
    if (locked || link.revoked_at) return;
    confirmationTrigger.current = trigger; setConfirmation({ link, action });
  }
  function cancelLifecycle() { restoreFocus.current = true; setConfirmation(null); }
  async function confirmLifecycle() {
    if (!confirmation || write.locked) return;
    const { link, action } = confirmation;
    restoreFocus.current = true; setConfirmation(null); pendingAction.current = action; setNotice('');
    accepted(await write.send<ReviewLinkCreated | ReviewLink>(`/api/v1/review-links/${link.id}/${action}`, 'POST', { row_version: link.row_version }));
  }
  if (!canManage) return <p className="small muted">Your account cannot manage review links.</p>;
  return <section className="review-links-panel" aria-label="Review links"><header className="section-heading"><div><h2 ref={panelHeading} tabIndex={-1}>Review links</h2><p>Anyone with an active URL can view this series until its expiry.</p></div><button className="button" disabled={locked || loading} onClick={() => { setLoading(true); setRefresh(value => value + 1); }}>Refresh links</button></header>
    <p className="small muted">A link shows this presentation live, as you build it. Hold a link to freeze what guests see. Links last 30 days unless you choose otherwise (at most 180 days, or never).</p>
    {error && <ErrorNotice message={error} />}{write.error && <ErrorNotice message={write.error} />}
    {write.uncertain && <button className="button button-primary" disabled={write.busy} onClick={async () => accepted(await write.send<ReviewLinkCreated | ReviewLink>())}>Confirm link request</button>}
    {notice && <p role="status">{notice}</p>}
    {created && <div className="review-link-created"><label>New review URL<input readOnly value={created.url} autoComplete="off" spellCheck={false} onFocus={event => event.target.select()} /></label><div className="button-row"><button className="button button-primary review-link-copy" data-copied={copied ? '' : undefined} onClick={async () => { try { await navigator.clipboard.writeText(created.url); setNotice('Review URL copied.'); setCopied(Date.now()); } catch { setNotice('Select and copy the URL from the field.'); } }}><Icon name={copied ? 'check' : 'copy'} />Copy review URL</button><a className="button" href={created.url} target="_blank" rel="noreferrer">Open guest review</a><button className="button" disabled={locked} onClick={() => setCreated(null)}>Hide URL</button></div><p className="small">Save the URL privately. Later access requires your saved copy or an explicit rotation.</p></div>}
    <form className="review-link-create" onSubmit={event => { event.preventDefault(); void createOrSave(); }}><label>Link label<input maxLength={120} value={label} disabled={locked} onChange={event => setLabel(event.target.value)} placeholder="Client / agency" /></label><label>Access<select aria-label="Access" value={duration} disabled={locked} onChange={event => setDuration(event.target.value as Duration)}>{editing && <option value="keep">Keep the current end date</option>}<option value="7">7 days</option><option value="30">30 days</option><option value="90">90 days</option><option value="180">180 days</option><option value="custom">Until a date…</option><option value="never">Never expires</option></select></label>
      {duration === 'custom' && <label>Access ends (your local time)<input type="datetime-local" value={expiry} disabled={locked} max={bounds.max} onChange={event => setExpiry(event.target.value)} /></label>}
      {duration === 'never' && <p className="small notice">Never-expiring links keep working until you revoke them. You will be asked to confirm.</p>}
      <fieldset className="review-link-visibility"><legend>Guest feedback</legend>
        <label className="review-link-checkbox"><input type="radio" name="feedback-visibility" checked={visibility === 'private'} disabled={locked} onChange={() => setVisibility('private')} />Private — guests on this link see only their own link’s feedback</label>
        <label className="review-link-checkbox"><input type="radio" name="feedback-visibility" checked={visibility === 'shared'} disabled={locked} onChange={() => setVisibility('shared')} />Shared — guests see feedback from every link of this presentation</label></fieldset><label className="review-link-checkbox"><input type="checkbox" checked={downloads} disabled={locked} onChange={event => setDownloads(event.target.checked)} />Allow PDF downloads</label><div className="button-row"><button className="button button-primary" disabled={locked}>{editing ? 'Save review link' : 'Create review link'}</button>{editing && <button type="button" className="button" disabled={locked} onClick={reset}>Cancel editing</button>}</div></form>
    <p className="small muted">Expiry edits use your browser’s local time. Saved expiry dates use the Studio timezone.</p>
    <p className="small muted">Disabling downloads stops new PDF downloads. Previously downloaded PDFs remain saved; their videos follow the link’s viewing access.</p>
    {loading && !links.length ? <Loading label="Opening review links…" /> : !links.length ? <p>No review links in this series.</p> : <ul className="review-link-list">{links.map(link => <li key={link.id} data-state={stateOf(link, observedNow)}><header className="section-heading"><div><h3 dir="auto"><Icon name="link" />{link.label || 'Review link'}</h3><p className="small">{({ revoked: 'Revoked', expired: 'Expired', active: 'Active' })[stateOf(link, observedNow)]} · PDF downloads {link.download_enabled ? 'enabled' : 'disabled'} · {link.feedback_visibility === 'shared' ? 'Shared feedback' : 'Private feedback'}</p></div><span className={`badge${link.held ? ' badge-warn' : ' badge-follow'}`}>{link.held ? 'Held' : 'Live'}</span></header><p>{link.expires_at ? <>Anyone with this link can view until <StudioDateTime value={link.expires_at} />.</> : 'Anyone with this link can view until you revoke it (never expires).'}</p><div className="button-row"><button className="button" disabled={locked || !!link.revoked_at} onClick={() => { setEditing(link); setLabel(link.label); setDuration(link.never_expires ? 'never' : 'keep'); setExpiry(link.expires_at ? reviewLinkLocalExpiry(link.expires_at) : ''); setDownloads(link.download_enabled); setVisibility(link.feedback_visibility ?? 'shared'); }}>Edit access</button><button className="button" disabled={locked || !!link.revoked_at} onClick={() => void hold(link)}><Icon name={link.held ? 'play' : 'lock'} />{link.held ? 'Release (show live)' : 'Hold this moment'}</button><button className="button" disabled={locked || !!link.revoked_at} onClick={event => requestLifecycle(link, 'rotate', event.currentTarget)}><Icon name="refresh" />Rotate URL</button><button className="button review-link-revoke" disabled={locked || !!link.revoked_at} onClick={event => requestLifecycle(link, 'revoke', event.currentTarget)}>Revoke link</button></div>{confirmation?.link.id === link.id && <div className={`notice review-link-confirm${confirmation.action === 'revoke' ? ' notice-error' : ''}`} role="group" aria-label={confirmation.action === 'rotate' ? 'Confirm URL rotation' : 'Confirm link revocation'} aria-describedby={`review-link-confirm-${link.id}`}>
      <p id={`review-link-confirm-${link.id}`}>{confirmation.action === 'rotate' ? 'Replace this review URL? The old URL, sessions and PDF video links will stop working.' : 'Revoke this review link? Future viewing and PDF video requests will be denied.'}</p>
      <div className="button-row"><button ref={confirmationCancel} type="button" className="button" disabled={write.locked} onClick={cancelLifecycle}>Cancel</button><button type="button" className="button button-primary" disabled={write.locked} onClick={() => void confirmLifecycle()}>Confirm {confirmation.action}</button></div>
    </div>}</li>)}</ul>}
  </section>;
}
