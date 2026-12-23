'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { ReviewLink, ReviewLinkCreated } from '../../../packages/domain/src/guest-types';
import { api, type Actor, type Envelope } from './api';
import { ErrorNotice, Loading } from './Feedback';
import { reviewError, sameOriginReviewUrl, useReviewMutation } from './review-client';
import { reviewLinkLocalExpiry } from './review-link-expiry';
import { Icon } from './Icon';
import { useConfirm } from './ui/Confirm';
import { StudioDateTime } from './StudioTimeZone';
import { InfoTip } from './ui/InfoTip';
import { copyText } from './members/member-format';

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
      setCreated({ id: link.id, url: window.location.origin + url }); setNotice('Link created. Copy it now: the URL is shown once.');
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
    if (result) { accepted(result); setNotice(result.held ? 'Held: guests see this moment until you release it.' : 'Released: guests see it live again.'); }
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
  const live = links.filter(link => stateOf(link, observedNow) === 'active').length;
  return <section className="review-links-panel rl" aria-label="Review links">
    <header className="rl-head">
      <div className="rl-title"><h2 ref={panelHeading} tabIndex={-1}>Review links</h2>
        <InfoTip size="small" label="About review links" title="Review links" body="Guests see this presentation live, as you build it. Hold a link to freeze what they see. Links last 30 days unless you choose otherwise." />
        {live > 0 && <span className="rl-count"><span className="rl-dot" aria-hidden="true" />{live} active</span>}</div>
      <button type="button" className="rl-icon-button" aria-label="Refresh links" title="Refresh links" data-spinning={loading || undefined} disabled={locked || loading} onClick={() => { setLoading(true); setRefresh(value => value + 1); }}><Icon name="refresh" /></button>
    </header>
    {error && <ErrorNotice message={error} />}{write.error && <ErrorNotice message={write.error} />}
    {write.uncertain && <button className="button button-primary" disabled={write.busy} onClick={async () => accepted(await write.send<ReviewLinkCreated | ReviewLink>())}>Confirm link request</button>}
    {notice && <p className={created ? 'sr-only' : 'rl-notice'} role="status">{notice}</p>}
    {created && <div className="review-link-created rl-created">
      <div className="rl-created-head"><span className="rl-created-mark" aria-hidden="true"><Icon name="check" /></span><strong>Link ready</strong>
        <InfoTip size="small" label="About the new URL" title="Shown once" body="Save the URL privately. The list does not keep it; to share again later, use your saved copy or rotate the URL." /></div>
      <label className="rl-url"><span className="sr-only">New review URL</span><input readOnly value={created.url} autoComplete="off" spellCheck={false} onFocus={event => event.target.select()} /></label>
      <div className="rl-created-actions">
        <button type="button" className="button rl-copy review-link-copy" aria-label="Copy review URL" data-copied={copied ? '' : undefined} onClick={async () => { if (await copyText(created.url)) { setNotice('Review URL copied.'); setCopied(Date.now()); } else setNotice('Select and copy the URL from the field.'); }}><Icon name={copied ? 'check' : 'copy'} />{copied ? 'Copied' : 'Copy'}</button>
        <a className="rl-icon-button" href={created.url} target="_blank" rel="noreferrer" aria-label="Open guest review" title="Open guest review"><Icon name="external" /></a>
        <button type="button" className="rl-icon-button" aria-label="Hide URL" title="Hide URL" disabled={locked} onClick={() => setCreated(null)}><Icon name="close" /></button>
      </div>
    </div>}
    <form className="review-link-create rl-create" data-editing={editing ? '' : undefined} onSubmit={event => { event.preventDefault(); void createOrSave(); }}>
      {editing && <p className="rl-editing"><Icon name="edit" /><span>Editing <strong dir="auto">{editing.label || 'Review link'}</strong></span></p>}
      <div className="rl-fields">
        <label className="rl-field"><span className="rl-field-label">Link label</span><input maxLength={120} value={label} disabled={locked} onChange={event => setLabel(event.target.value)} placeholder="Client / agency" /></label>
        <div className="rl-field"><span className="rl-field-label"><label htmlFor={`${seriesId}-access`}>Access</label>
          <InfoTip size="small" label="About access" title="Access" body="30 days by default, at most 180 days, or never. Dates you pick use your browser’s local time; saved dates show in the Studio timezone." /></span>
          <select id={`${seriesId}-access`} aria-label="Access" value={duration} disabled={locked} onChange={event => setDuration(event.target.value as Duration)}>{editing && <option value="keep">Keep the current end date</option>}<option value="7">7 days</option><option value="30">30 days</option><option value="90">90 days</option><option value="180">180 days</option><option value="custom">Until a date…</option><option value="never">Never expires</option></select></div>
        {duration === 'custom' && <label className="rl-field rl-field-wide"><span className="rl-field-label">Access ends (your local time)</span><input type="datetime-local" value={expiry} disabled={locked} max={bounds.max} onChange={event => setExpiry(event.target.value)} /></label>}
      </div>
      <div className="rl-options">
        <div className="rl-option"><span className="rl-field-label"><span id={`${seriesId}-feedback`}>Guest feedback</span>
          <InfoTip size="small" label="About guest feedback" title="Guest feedback" body="Private: guests see only feedback left on their own link. Shared: guests see feedback from every link of this presentation." /></span>
          <div className="rl-segment" role="radiogroup" aria-labelledby={`${seriesId}-feedback`} data-value={visibility}>
            <label><input type="radio" name={`${seriesId}-feedback-visibility`} checked={visibility === 'private'} disabled={locked} onChange={() => setVisibility('private')} /><Icon name="lock" />Private</label>
            <label><input type="radio" name={`${seriesId}-feedback-visibility`} checked={visibility === 'shared'} disabled={locked} onChange={() => setVisibility('shared')} /><Icon name="people" />Shared</label>
          </div></div>
        <div className="rl-option"><label className="rl-switch"><input type="checkbox" checked={downloads} disabled={locked} onChange={event => setDownloads(event.target.checked)} /><span className="rl-switch-track" aria-hidden="true" />Allow PDF downloads</label>
          <InfoTip size="small" label="About PDF downloads" title="PDF downloads" body="Turning this off stops new downloads. PDFs already saved stay with the guest; their videos follow this link’s access." /></div>
      </div>
      <div className="rl-submit-row">{editing && <button type="button" className="button rl-ghost" disabled={locked} onClick={reset}>Cancel editing</button>}
        <button className="button rl-submit" disabled={locked}><Icon name={editing ? 'check' : 'plus'} />{editing ? 'Save review link' : 'Create review link'}</button></div>
    </form>
    {loading && !links.length ? <Loading label="Opening review links…" />
      : !links.length ? <div className="rl-empty"><span className="rl-empty-mark" aria-hidden="true"><Icon name="link" /></span><p>No links yet</p></div>
      : <ul className="review-link-list rl-list">{links.map((link, index) => {
        const state = stateOf(link, observedNow), status = state === 'active' ? (link.held ? 'held' : 'live') : state;
        const start = new Date(link.created_at).getTime(), end = link.expires_at ? new Date(link.expires_at).getTime() : NaN;
        const life = state === 'active' && observedNow && end > start ? Math.max(0.02, Math.min(1, (end - observedNow) / (end - start))) : null;
        return <li key={link.id} data-state={state} data-status={status} style={{ '--rl-i': Math.min(index, 8) } as CSSProperties}>
          <div className="rl-item">
            <span className="rl-dot" aria-hidden="true" />
            <div className="rl-item-text"><h3 dir="auto">{link.label || 'Review link'}</h3>
              <p className="rl-meta"><span className="rl-status">{({ live: 'Live', held: 'Held', expired: 'Expired', revoked: 'Revoked' })[status]}</span>
                {state !== 'revoked' && <span>{link.expires_at ? <StudioDateTime value={link.expires_at} dateOnly prefix={state === 'expired' ? 'Ended ' : 'Until '} /> : 'No expiry'}</span>}
                <span title={link.feedback_visibility === 'shared' ? 'Guests see feedback from every link' : 'Guests see only this link’s feedback'}><Icon name={link.feedback_visibility === 'shared' ? 'people' : 'lock'} />{link.feedback_visibility === 'shared' ? 'Shared' : 'Private'}</span>
                <span data-off={link.download_enabled ? undefined : ''} title={link.download_enabled ? 'PDF downloads allowed' : 'PDF downloads off'}><Icon name="download" />PDF</span></p></div>
            {!link.revoked_at && <div className="rl-item-actions">
              <button type="button" className="rl-action" aria-label="Edit access" title="Edit access" disabled={locked} onClick={() => { setEditing(link); setLabel(link.label); setDuration(link.never_expires ? 'never' : 'keep'); setExpiry(link.expires_at ? reviewLinkLocalExpiry(link.expires_at) : ''); setDownloads(link.download_enabled); setVisibility(link.feedback_visibility ?? 'shared'); }}><Icon name="edit" /></button>
              {state === 'active' && <button type="button" className="rl-action" aria-label={link.held ? 'Release (show live)' : 'Hold this moment'} title={link.held ? 'Release: guests see it live again' : 'Hold this moment: freeze what guests see'} disabled={locked} onClick={() => void hold(link)}><Icon name={link.held ? 'play' : 'lock'} /></button>}
              <button type="button" className="rl-action" aria-label="Rotate URL" title="Rotate URL: replace the address, the old one stops working" disabled={locked} onClick={event => requestLifecycle(link, 'rotate', event.currentTarget)}><Icon name="refresh" /></button>
              <button type="button" className="rl-action review-link-revoke" aria-label="Revoke link" title="Revoke link" disabled={locked} onClick={event => requestLifecycle(link, 'revoke', event.currentTarget)}><Icon name="trash" /></button>
            </div>}
          </div>
          {life !== null && <span className="rl-life" aria-hidden="true"><span style={{ inlineSize: `${(life * 100).toFixed(1)}%` }} /></span>}
          {confirmation?.link.id === link.id && <div className={`notice review-link-confirm rl-confirm${confirmation.action === 'revoke' ? ' notice-error' : ''}`} role="group" aria-label={confirmation.action === 'rotate' ? 'Confirm URL rotation' : 'Confirm link revocation'} aria-describedby={`review-link-confirm-${link.id}`}>
            <p id={`review-link-confirm-${link.id}`}>{confirmation.action === 'rotate' ? 'Replace this review URL? The old URL, sessions and PDF video links will stop working.' : 'Revoke this review link? Future viewing and PDF video requests will be denied.'}</p>
            <div className="button-row"><button ref={confirmationCancel} type="button" className="button" disabled={write.locked} onClick={cancelLifecycle}>Cancel</button><button type="button" className={`button ${confirmation.action === 'revoke' ? 'rl-danger' : 'button-primary'}`} disabled={write.locked} onClick={() => void confirmLifecycle()}>Confirm {confirmation.action}</button></div>
          </div>}
        </li>; })}</ul>}
  </section>;
}
