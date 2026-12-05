'use client';
import { MotionRoot } from './motion/MotionRoot';
import { Reveal } from './motion/Reveal';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { GuestBrowserAccess, GuestVersionSlide, LivePresentation } from '../../../packages/domain/src/guest-types';
import type { GuestPerson } from '../../../packages/domain/src/person-feedback';
type VersionSlide = GuestVersionSlide;
import { slideWordingFields } from '../../../packages/domain/src/casting-types';
import { REVIEW_FIELD_LABELS } from '../../../packages/templates/src/render';
import { PENDING_REQUIREMENT_LABELS } from '../../../packages/templates/versions/1.1.0/render';
import { Icon } from './Icon';
import { ApiError } from './api';
import { ErrorNotice, Loading } from './Feedback';
import { reviewError, reviewRequest } from './review-client';
import { GuestPresentation } from './guest/GuestPresentation';
import { reviewerSecret } from './guest/live-model';

const identifier = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;
const browserHeaders = { 'X-EPS-Review-Browser': '1' };
async function openReview(token: string): Promise<GuestBrowserAccess> {
  return (await reviewRequest<GuestBrowserAccess>('/api/v1/review/open', undefined,
    { method: 'POST', headers: { ...browserHeaders, 'X-Review-Token': token }, signal: AbortSignal.timeout(30000) })).data;
}
/** One reopen per ended session, shared by every check that notices it (the poll and the button can overlap). The
 * server reopens from its HttpOnly reopen cookie; the link token is never readable by the page. */
const reopening = new Map<string, Promise<GuestBrowserAccess>>();
function denied(reason: unknown) { return reason instanceof ApiError && [401, 403, 404, 410].includes(reason.status); }
async function reopenReview(sessionId: string): Promise<GuestBrowserAccess> {
  let pending = reopening.get(sessionId);
  if (!pending) {
    pending = reviewRequest<GuestBrowserAccess>('/api/v1/review/reopen', sessionId, { method: 'POST', headers: browserHeaders, signal: AbortSignal.timeout(30000) }).then(result => {
      if (!identifier.test(result.data.guest_session_id)) throw new Error('The review session response could not be confirmed.');
      window.history.replaceState(null, '', `/r/review?session=${result.data.guest_session_id}`); return result.data;
    });
    reopening.set(sessionId, pending); pending.catch(() => reopening.delete(sessionId));
  }
  return pending;
}
export function GuestReviewView(props: { entryToken: string }) {
  return <GuestReview {...props} />;
}
/** This browser's reviewer key goes to the session right after open/reopen, so reactions, comments and the name carry
 * across reopened sessions (cycle 12). A failed claim never blocks viewing; a reaction that needs it claims again. */
const claims = new Map<string, Promise<GuestBrowserAccess>>();
/** One claim per session at a time (a remount or an overlapping check shares it). */
function claimReviewer(session: GuestBrowserAccess): Promise<GuestBrowserAccess> {
  let pending = claims.get(session.guest_session_id);
  if (!pending) { pending = sendClaim(session); claims.set(session.guest_session_id, pending); void pending.finally(() => setTimeout(() => claims.delete(session.guest_session_id), 1000)); }
  return pending;
}
async function sendClaim(session: GuestBrowserAccess): Promise<GuestBrowserAccess> {
  const store = (() => { try { return window.localStorage; } catch { return null; } })();
  const secret = reviewerSecret(store, session.series_id, bytes => crypto.getRandomValues(bytes));
  try {
    const claimed = (await reviewRequest<GuestBrowserAccess>('/api/v1/review/reviewer', session.guest_session_id, { method: 'POST', headers: { ...browserHeaders, 'X-Review-Reviewer': secret }, signal: AbortSignal.timeout(30000) })).data;
    return claimed?.guest_session_id === session.guest_session_id && claimed.series_id === session.series_id ? claimed : session;
  } catch { return session; }
}
function confirmLive(live: LivePresentation | null, series: string) {
  if (live && (live.series_id !== series || live.status !== 'ready' || !live.slides.length)) throw new Error('The shared presentation response could not be confirmed.');
  return live ? { ...live, snapshot_id: live.snapshot_id ?? live.id, people: Array.isArray(live.people) ? live.people : [], held: live.held === true, feedback_visibility: live.feedback_visibility === 'shared' ? 'shared' as const : 'private' as const } : null;
}
function GuestReview({ entryToken }: { entryToken: string }) {
  const [access, setAccess] = useState<GuestBrowserAccess | null>(null), [live, setLive] = useState<LivePresentation | null>(null);
  const [loading, setLoading] = useState(true), [unavailable, setUnavailable] = useState(false), [error, setError] = useState(''), [connection, setConnection] = useState('');
  const [refresh, setRefresh] = useState(0), [updated, setUpdated] = useState(0), [locked, setLocked] = useState(false);
  useEffect(() => { if (!updated) return; const timer = setTimeout(() => setUpdated(0), 4000); return () => clearTimeout(timer); }, [updated]);
  const opening = useRef<Promise<GuestBrowserAccess> | null>(null), shown = useRef<LivePresentation | null>(null), accessRef = useRef<GuestBrowserAccess | null>(null);
  const lockedRef = useRef(false), pending = useRef<LivePresentation | null>(null), updateSequence = useRef(0);
  useEffect(() => { accessRef.current = access; }, [access]);
  const show = useCallback((value: LivePresentation | null) => { shown.current = value; setLive(value); }, []);
  /** A changed snapshot replaces the shown one (the presentation keeps the guest on the same person); the same
   * snapshot only refreshes what guests see about people, never the frozen slides. A change waits while a write is
   * unconfirmed. */
  const adopt = useCallback((latest: LivePresentation | null) => {
    const current = shown.current;
    if (!latest) { if (!current) show(null); return; }
    if (!current) { show(latest); return; }
    if (latest.snapshot_id === current.snapshot_id) { show({ ...current, people: latest.people, held: latest.held, feedback_visibility: latest.feedback_visibility, updated_at: latest.updated_at }); return; }
    if (lockedRef.current) { pending.current = latest; return; }
    pending.current = null; show(latest); setUpdated(Date.now());
  }, [show]);
  const onLock = useCallback((value: boolean) => {
    lockedRef.current = value; setLocked(value);
    if (!value && pending.current) { const waiting = pending.current; pending.current = null; adopt(waiting); }
  }, [adopt]);
  useEffect(() => {
    let current = true; const sequence = updateSequence;
    const load = async () => {
      try {
        if (!opening.current) {
          if (entryToken === 'review') {
            const context = new URLSearchParams(window.location.search).get('session') ?? '';
            if (!identifier.test(context)) throw new ApiError(404, 'REVIEW_UNAVAILABLE', 'Unavailable');
            // A session that ended (idle tab, reload after hours) is replaced by reopening this tab's link (m42).
            opening.current = reviewRequest<GuestBrowserAccess>('/api/v1/review/session', context, { headers: browserHeaders, signal: AbortSignal.timeout(30000) }).then(result => result.data)
              .catch(reason => { if (denied(reason)) return reopenReview(context); throw reason; });
          } else {
            if (!/^[A-Za-z0-9_-]{43}$/u.test(entryToken)) throw new ApiError(404, 'REVIEW_UNAVAILABLE', 'Unavailable');
            opening.current = openReview(entryToken);
          }
        }
        let session = await opening.current;
        if (!identifier.test(session.guest_session_id) || !identifier.test(session.series_id)) throw new Error('The review session response could not be confirmed.');
        window.history.replaceState(null, '', `/r/review?session=${session.guest_session_id}`);
        session = await claimReviewer(session);
        const latest = confirmLive((await reviewRequest<LivePresentation | null>('/api/v1/review/live', session.guest_session_id, { signal: AbortSignal.timeout(30000) })).data, session.series_id);
        if (!current) return;
        show(latest); setAccess(session); setError(''); setUnavailable(false);
      } catch (reason) { if (current) { setUnavailable(denied(reason)); setError(denied(reason) ? '' : reviewError(reason)); setAccess(null); show(null); } }
      finally { if (current) setLoading(false); }
    }; void load(); return () => { current = false; sequence.current++; };
  }, [entryToken, refresh, show]);
  const checkUpdates = useCallback(async () => {
    const known = accessRef.current; if (!known) return;
    const sequence = ++updateSequence.current;
    try {
      const session = (await reviewRequest<GuestBrowserAccess>('/api/v1/review/session', known.guest_session_id, { headers: browserHeaders, signal: AbortSignal.timeout(30000) })).data;
      if (sequence !== updateSequence.current) return;
      if (session.guest_session_id !== known.guest_session_id || session.series_id !== known.series_id) throw new Error('Review scope changed. Reopen the original shared link.');
      const latest = confirmLive((await reviewRequest<LivePresentation | null>('/api/v1/review/live', known.guest_session_id, { signal: AbortSignal.timeout(30000) })).data, known.series_id);
      if (sequence !== updateSequence.current) return;
      setAccess(session); adopt(latest); setConnection('');
    } catch (reason) {
      if (sequence !== updateSequence.current) return;
      let failure = reason;
      if (denied(reason)) {
        // The session ended but the link may still be live: reopen quietly; only a dead link shows "no longer available".
        // A check that went stale meanwhile still adopts the shared reopen, so the page never stays on the ended session.
        try { const fresh = await claimReviewer(await reopenReview(known.guest_session_id)); setAccess(value => value?.guest_session_id === known.guest_session_id ? fresh : value); setConnection(''); return; }
        catch (again) { if (sequence !== updateSequence.current) return; failure = again; }
      }
      if (denied(failure)) { setUnavailable(true); show(null); setAccess(null); } else setConnection(reviewError(failure));
    }
  }, [adopt, show]);
  // One 30 s poll for the whole visit: it never restarts on navigation, only when the view gains or loses access.
  const checkRef = useRef(checkUpdates); useEffect(() => { checkRef.current = checkUpdates; }, [checkUpdates]);
  const hasAccess = access !== null;
  useEffect(() => {
    if (!hasAccess) return; const timer = setInterval(() => void checkRef.current(), 30000);
    const online = () => void checkRef.current(); window.addEventListener('online', online);
    return () => { clearInterval(timer); window.removeEventListener('online', online); };
  }, [hasAccess]);
  useEffect(() => {
    function beforeUnload(event: BeforeUnloadEvent) { if (locked) { event.preventDefault(); event.returnValue = ''; } }
    window.addEventListener('beforeunload', beforeUnload); return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [locked]);
  const onPerson = useCallback((person: GuestPerson) => {
    const current = shown.current; if (!current) return;
    show({ ...current, people: current.people.some(item => item.person_key === person.person_key) ? current.people.map(item => item.person_key === person.person_key ? person : item) : [...current.people, person] });
  }, [show]);
  const onPeople = useCallback((people: GuestPerson[]) => { const current = shown.current; if (current) show({ ...current, people }); }, [show]);
  const reclaim = useCallback(async () => { const known = accessRef.current; if (known) setAccess(await claimReviewer(known)); }, []);
  const retry = () => { opening.current = null; setLoading(true); setRefresh(value => value + 1); };
  if (unavailable) return <GuestShell><GuestStateCard icon={<Icon name="lock" />} className="guest-unavailable"><h1>This review link is no longer available.</h1><p>Please ask the producer for a new review link.</p><p className="small muted">Links last 30 days unless the producer sets another date.</p></GuestStateCard></GuestShell>;
  if (loading) return <GuestLoading />;
  if (!access) return <GuestShell><GuestStateCard icon={<Icon name="alert" />} className="guest-error"><h1>Review presentation</h1><ErrorNotice message={error || 'The presentation could not be opened.'} retry={retry} /></GuestStateCard></GuestShell>;
  if (!live) return <GuestShell><GuestStateCard icon={<Icon name="slides" />} className="guest-preparing"><span className="stage-loading-slide" aria-hidden="true" /><h1>Your presentation is being prepared</h1><p>This link will show the presentation here as soon as the producer adds the first people.</p>{connection && <ErrorNotice message={connection} />}<button className="button" onClick={() => void checkUpdates()}><Icon name="refresh" />Check for updates</button></GuestStateCard></GuestShell>;
  return <MotionRoot><GuestPresentation live={live} access={access} onAccess={setAccess} onPeople={onPeople} onPerson={onPerson} checkUpdates={() => void checkUpdates()} claimReviewer={reclaim}
    updatedAt={updated} connection={connection} onLock={onLock} legacySlide={(index, context) => <GuestLegacySlide key={live.slides[index].id} slide={live.slides[index]} live={live} context={context} />} /></MotionRoot>;
}

/** The loading skeleton: the dark stage with a 16:9 placeholder where the slide will be. */
function GuestLoading() {
  return <div className="gv-root gv-loading"><div className="gv-stage"><div className="gv-canvas gv-skeleton" aria-hidden="true" /><Loading label="Opening shared presentation…" /></div></div>;
}

/** Guest chrome: brand bar (with optional context tags on the right), then an optional hero above the content. */
export function GuestShell({ children, top, tags }: { children: React.ReactNode; top?: React.ReactNode; tags?: React.ReactNode }) {
  return <MotionRoot><div className="guest-shell"><a className="skip-link" href="#guest-content">Skip to presentation</a>
    <header className="guest-top"><div className="guest-brand"><img src="/brand/everyone-logotype-white.svg" alt="everyone." /><span className="guest-brand-label"><span className="status-dot status-dot-ok" aria-hidden="true" />Presentation review</span></div>{tags && <div className="guest-top-tags">{tags}</div>}</header>
    <main id="guest-content" tabIndex={-1}>{top && <header className="guest-hero">{top}</header>}{children}</main></div></MotionRoot>;
}
/** A calm centred state card with a large icon (link unavailable, preparing, errors). */
function GuestStateCard({ icon, className, children }: { icon?: React.ReactNode; className?: string; children: React.ReactNode }) {
  return <Reveal as="section" className={`guest-state guest-state-card paper-surface${className ? ` ${className}` : ''}`}>{icon && <span className="guest-state-icon" aria-hidden="true">{icon}</span>}{children}</Reveal>;
}

/** A 1.0–1.1 (non-editorial) slide as saved: the cover, a candidate's frames and ten fields, or a Pending slot. */
function GuestLegacySlide({ slide, live, context }: { slide: VersionSlide; live: LivePresentation; context: string }) {
  const [frameIndex, setFrameIndex] = useState(0);
  const brand = <img className="saved-everyone-brand" src="/brand/everyone-logotype-white.svg" alt="everyone." />;
  const versionId = live.snapshot_id;
  if (slide.kind === 'cover') return <article className="saved-casting-slide saved-casting-cover"><header>{brand}{slide.logo_asset_id && <GuestAssetImage versionId={versionId} assetId={slide.logo_asset_id} context={context} alt="Client logo" className="saved-client-logo" />}</header><div><h2 dir="auto">{live.cover.project_name}</h2><p dir="auto">{live.cover.client_name ?? 'Client not provided'}</p><h3 dir="auto">{live.cover.title}</h3></div><footer>{live.slides.length} slides</footer></article>;
  const frame = slide.frame_asset_ids[frameIndex];
  return <article className="saved-casting-slide"><header className="saved-casting-header"><div><h2 dir="auto">{slide.role_label ?? 'Requirements pending'}</h2><p dir="auto">{slide.slot_label ?? 'Pending'} · {slide.position ?? 'Pending'}</p></div>{brand}</header>
    {slide.kind === 'pending' ? <section className="saved-pending"><h3>Pending</h3><dl className="saved-casting-fields saved-requirement-fields">{Object.entries(PENDING_REQUIREMENT_LABELS).map(([key, label]) => { const value = key === 'role_category' ? slide.role_category : slide.requirements?.[key as keyof NonNullable<VersionSlide['requirements']>]; return <div key={key}><dt>{label}</dt><dd dir="auto">{(Array.isArray(value) ? value.join('; ') : value) || 'Not provided'}</dd></div>; })}</dl></section> : <div className="saved-candidate-body"><section className="saved-frame-carousel" aria-label="Candidate frames" aria-roledescription="carousel">
      {frame ? <GuestAssetImage key={frame} versionId={versionId} assetId={frame} context={context} alt={`Candidate frame ${frameIndex + 1} of ${slide.frame_asset_ids.length}`} /> : <p className="saved-no-image">Image not provided</p>}
      {slide.frame_asset_ids.length > 1 && <><p role="status" className="small">Frame {frameIndex + 1} of {slide.frame_asset_ids.length}</p><div className="button-row"><button className="button" disabled={frameIndex === 0} onClick={() => setFrameIndex(value => value - 1)}>Previous frame</button><button className="button" disabled={frameIndex === slide.frame_asset_ids.length - 1} onClick={() => setFrameIndex(value => value + 1)}>Next frame</button></div></>}
    </section><dl className="saved-casting-fields">{slideWordingFields.map(field => <div key={field}><dt>{REVIEW_FIELD_LABELS[field]}</dt><dd dir="auto">{slide.fields?.[field] || 'Not provided'}</dd></div>)}</dl></div>}
    <footer className="saved-casting-footer"><span dir="auto">{live.cover.project_name}</span><span>{slide.order + 1}</span>{slide.logo_asset_id && <GuestAssetImage versionId={versionId} assetId={slide.logo_asset_id} context={context} alt="Client logo" className="saved-client-logo saved-client-logo-footer" />}</footer>
  </article>;
}

function GuestAssetImage({ versionId, assetId, context, alt, className }: { versionId: string; assetId: string; context: string; alt: string; className?: string }) {
  const [url, setUrl] = useState(''), [failed, setFailed] = useState(false), [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController(); let current = true, objectUrl = '';
    const load = async () => {
      try {
        const result = await fetch(`/api/v1/review/versions/${versionId}/media/${assetId}/content`, { cache: 'no-store', headers: { 'X-Review-Context': context, Accept: 'image/*' }, signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]) });
        const mime = result.headers.get('content-type')?.split(';')[0].trim();
        if (!result.ok || !mime || !['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml'].includes(mime) || !result.body) { await result.body?.cancel(); throw new Error('IMAGE_UNAVAILABLE'); }
        const reader = result.body.getReader(), chunks: Uint8Array<ArrayBuffer>[] = []; let size = 0;
        try { for (;;) { const part = await reader.read(); if (part.done) break; size += part.value.byteLength; if (size > 20 * 1024 * 1024) { await reader.cancel(); throw new Error('IMAGE_UNAVAILABLE'); } chunks.push(new Uint8Array(part.value)); } } finally { reader.releaseLock(); }
        if (!current) return; if (!size) throw new Error('IMAGE_UNAVAILABLE');
        objectUrl = URL.createObjectURL(new Blob(chunks, { type: mime })); setUrl(objectUrl); setFailed(false);
      } catch { if (current) setFailed(true); }
    }; void load(); return () => { current = false; controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [versionId, assetId, context, retry]);
  if (failed) return <div className="saved-image-error"><p role="status">This image could not be opened.</p><button className="button" onClick={() => { setUrl(''); setFailed(false); setRetry(value => value + 1); }}>Retry image</button></div>;
  if (!url) return <p role="status" className="small">Opening image…</p>;
  return <img src={url} alt={alt} className={className} onError={() => setFailed(true)} />;
}
