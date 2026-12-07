'use client';

import { useEffect, useId, useState } from 'react';
import type { SharedPresentation } from '../../../../packages/domain/src/access-scopes';
import { api, errorMessage } from '../api';
import { Icon } from '../Icon';
import { formatDay } from './member-format';

const identifier = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

/** Starts a review session on a presentation shared with the caller and shows it. Browser mode: the session arrives
 * only as an HttpOnly cookie, never in the page. */
export async function openSharedPresentation(seriesId: string) {
  const session = (await api<{ guest_session_id: string; series_id: string }>(`/api/v1/shared-presentations/${encodeURIComponent(seriesId)}/open`,
    { method: 'POST', headers: { 'Idempotency-Key': crypto.randomUUID(), 'X-EPS-Review-Browser': '1' } })).data;
  if (!identifier.test(session.guest_session_id) || session.series_id !== seriesId) throw new Error('The review session could not be confirmed.');
  window.location.assign(`/r/review?session=${session.guest_session_id}`);
}

/** Presentations shared with the signed-in person one by one (m69g). Opening one starts a review session (an HttpOnly
 * cookie, like a review link) and shows the guest review page: view and comment, nothing else. Hidden when there are none. */
export function SharedPresentations() {
  const ids = useId();
  const [items, setItems] = useState<SharedPresentation[]>([]);
  const [opening, setOpening] = useState<string | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    api<{ presentations: SharedPresentation[] }>('/api/v1/shared-presentations').then(result => { if (current) setItems(result.data.presentations); }).catch(() => undefined);
    return () => { current = false; };
  }, []);
  async function open(item: SharedPresentation) {
    setOpening(item.id); setError('');
    try { await openSharedPresentation(item.id); } catch (reason) { setError(errorMessage(reason)); setOpening(null); }
  }
  if (!items.length) return null;
  return <section className="shared-presentations paper-surface" aria-labelledby={`${ids}-title`} data-shared-presentations="">
    <h2 id={`${ids}-title`} className="members-title">Shared with you<span className="brand-stop" aria-hidden="true">.</span></h2>
    <ul className="members-list">
      {items.map(item => <li key={item.id} className="member-row" data-shared={item.id}>
        <span className="member-avatar" aria-hidden="true"><Icon name="slides" /></span>
        <div className="member-main"><div className="member-name"><strong dir="auto">{item.title}</strong></div>
          <p className="small muted">{[item.inviter_name ? `Shared by ${item.inviter_name}` : null, item.expires_at ? `Until ${formatDay(item.expires_at)}` : null,
            item.has_version ? null : 'Not ready to view yet'].filter(Boolean).join(' · ') || 'View and comment'}</p></div>
        <div className="member-actions"><button type="button" className="button button-small button-primary" disabled={!item.has_version || opening !== null}
          onClick={() => void open(item)}>{opening === item.id ? 'Opening…' : 'Open'}<Icon name="arrow" /></button></div>
      </li>)}
    </ul>
    {error && <p className="form-error" role="alert">{error}</p>}
  </section>;
}
