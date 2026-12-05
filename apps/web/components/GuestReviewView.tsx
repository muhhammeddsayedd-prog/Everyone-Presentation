'use client';
import { ConfirmProvider, useConfirm } from './ui/Confirm';
import { TextReveal } from './motion/TextReveal';
import { MotionRoot } from './motion/MotionRoot';
import { Reveal } from './motion/Reveal';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ExternalPresentationVersion, GuestBrowserAccess, GuestVersionSlide } from '../../../packages/domain/src/guest-types';
import type { VersionMediaPlayback, VersionTranscriptCompanion } from '@eps/domain';
type VersionSlide = GuestVersionSlide;
import { slideWordingFields } from '../../../packages/domain/src/casting-types';
import { REVIEW_FIELD_LABELS } from '../../../packages/templates/src/render';
import { PENDING_REQUIREMENT_LABELS } from '../../../packages/templates/versions/1.1.0/render';
import { editorialDateLabel } from '../../../packages/templates/versions/1.2.0/compose-casting';
import { editorialTemplateOf, pagesForSlide } from './presentation/editorial';
import { guestSlideAssetIds } from './presentation/guest-assets';
import { Icon } from './Icon';
import type { ReviewSlide } from '../../../packages/domain/src/review-types';
import { EditorialPage, useEditorialAssets, type AssetFetch, type LoadedAsset } from './EditorialSlide';
import { ApiError } from './api';
import { ErrorNotice, Loading } from './Feedback';
import { discardGuestDraft, ReviewFeedbackPanel } from './ReviewFeedbackPanel';
import { GuestPdfDownload } from './GuestPdfDownload';
import { SourceTranscript } from './SourceTranscript';
import { reviewError, reviewRequest, sameOriginReviewUrl } from './review-client';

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
  return <ConfirmProvider><GuestReview {...props} /></ConfirmProvider>;
}
function GuestReview({ entryToken }: { entryToken: string }) {
  const confirm = useConfirm();
  const [access, setAccess] = useState<GuestBrowserAccess | null>(null), [version, setVersion] = useState<ExternalPresentationVersion | null>(null);
  const [loading, setLoading] = useState(true), [unavailable, setUnavailable] = useState(false), [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0), [nextVersion, setNextVersion] = useState<ExternalPresentationVersion | null>(null);
  const [slideIndex, setSlideIndex] = useState(0), [feedbackState, setFeedbackState] = useState({ locked: false, dirty: false });
  const [pdfLocked, setPdfLocked] = useState(false), [updated, setUpdated] = useState(0);
  useEffect(() => { if (!updated) return; const timer = setTimeout(() => setUpdated(0), 4000); return () => clearTimeout(timer); }, [updated]);
  const opening = useRef<Promise<GuestBrowserAccess> | null>(null), currentVersion = useRef<ExternalPresentationVersion | null>(null);
  const updateSequence = useRef(0);
  const invalidateUpdates = useCallback(() => { updateSequence.current++; }, []);
  const onFeedbackState = useCallback((value: { locked: boolean; dirty: boolean }) => setFeedbackState(value), []);
  const onPdfState = useCallback((locked: boolean) => setPdfLocked(locked), []);
  const navigationLocked = feedbackState.locked || pdfLocked;
  useEffect(() => {
    let current = true;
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
        const session = await opening.current;
        if (!identifier.test(session.guest_session_id) || !identifier.test(session.series_id)) throw new Error('The review session response could not be confirmed.');
        window.history.replaceState(null, '', `/r/review?session=${session.guest_session_id}`);
        const saved = (await reviewRequest<ExternalPresentationVersion | null>('/api/v1/review/live', session.guest_session_id, { signal: AbortSignal.timeout(30000) })).data;
        if (saved && (saved.series_id !== session.series_id || saved.status !== 'ready' || !saved.slides.length)) throw new Error('The shared version response could not be confirmed.');
        if (!current) return;
        currentVersion.current = saved; setAccess(session); setVersion(saved); setError(''); setUnavailable(false);
      } catch (reason) { if (current) { setUnavailable(denied(reason)); setError(denied(reason) ? '' : reviewError(reason)); setAccess(null); setVersion(null); } }
      finally { if (current) setLoading(false); }
    }; void load(); return () => { current = false; invalidateUpdates(); };
  }, [entryToken, refresh, invalidateUpdates]);
  const checkUpdates = useCallback(async () => {
    if (!access) return;
    const sequence = ++updateSequence.current;
    try {
      const session = (await reviewRequest<GuestBrowserAccess>('/api/v1/review/session', access.guest_session_id, { headers: browserHeaders, signal: AbortSignal.timeout(30000) })).data;
      if (sequence !== updateSequence.current) return;
      if (session.guest_session_id !== access.guest_session_id || session.series_id !== access.series_id) throw new Error('Review scope changed. Reopen the original shared link.');
      const latest = (await reviewRequest<ExternalPresentationVersion | null>('/api/v1/review/live', access.guest_session_id, { signal: AbortSignal.timeout(30000) })).data;
      if (sequence !== updateSequence.current) return;
      if (latest && (latest.series_id !== access.series_id || latest.status !== 'ready' || !latest.slides.length)) throw new Error('The shared version response could not be confirmed.');
      setAccess(session);
      if (!currentVersion.current && latest) { currentVersion.current = latest; setVersion(latest); }
      // A live link (cycle 12) changes in place while the producer edits: keep the guest on the same slide when it still exists.
      else if (latest && currentVersion.current && latest.id !== currentVersion.current.id && latest.live && !feedbackState.dirty && !navigationLocked) {
        const shown = currentVersion.current.slides[slideIndex]; const same = shown?.person_key ? latest.slides.findIndex(item => item.person_key === shown.person_key) : -1;
        currentVersion.current = latest; setVersion(latest); setSlideIndex(Math.max(0, Math.min(same >= 0 ? same : slideIndex, latest.slides.length - 1))); setUpdated(Date.now());
      }
      else if (latest && currentVersion.current && latest.id !== currentVersion.current.id && !latest.live && (latest.version_no ?? 0) > (currentVersion.current.version_no ?? 0)) {
        setNextVersion(previous => !previous || (latest.version_no ?? 0) > (previous.version_no ?? 0) ? latest : previous);
      }
      setError('');
    } catch (reason) {
      if (sequence !== updateSequence.current) return;
      let failure = reason;
      if (denied(reason)) {
        // The session ended but the link may still be live: reopen quietly; only a dead link shows "no longer available".
        // A check that went stale meanwhile still adopts the shared reopen, so the page never stays on the ended session.
        try { const fresh = await reopenReview(access.guest_session_id); setAccess(current => current?.guest_session_id === access.guest_session_id ? fresh : current); setError(''); return; }
        catch (again) { if (sequence !== updateSequence.current) return; failure = again; }
      }
      if (denied(failure)) { setUnavailable(true); setVersion(null); setAccess(null); } else setError(reviewError(failure));
    }
  }, [access, feedbackState.dirty, navigationLocked, slideIndex]);
  useEffect(() => { if (!access) return; const timer = setInterval(() => void checkUpdates(), 30000); return () => clearInterval(timer); }, [access, checkUpdates]);
  useEffect(() => {
    function beforeUnload(event: BeforeUnloadEvent) { if (feedbackState.dirty || navigationLocked) { event.preventDefault(); event.returnValue = ''; } }
    window.addEventListener('beforeunload', beforeUnload); return () => window.removeEventListener('beforeunload', beforeUnload);
  }, [feedbackState.dirty, navigationLocked]);
  async function canNavigate() {
    if (navigationLocked) return false; if (!feedbackState.dirty) return true;
    const discard = await confirm({ title: 'Discard your unsent comment?', description: 'Changing the viewed slide or version discards the comment you have not posted. Posted feedback stays on its version.', confirmLabel: 'Discard comment', cancelLabel: 'Keep writing', danger: true });
    if (discard && version) discardGuestDraft(version.id, version.slides[slideIndex].id); return discard;
  }
  async function go(index: number) { if (version && index >= 0 && index < version.slides.length && await canNavigate()) setSlideIndex(index); }
  const retry = () => { opening.current = null; setLoading(true); setRefresh(value => value + 1); };
  if (unavailable) return <GuestShell><GuestStateCard icon={<Icon name="lock" />} className="guest-unavailable"><h1>This review link is no longer available.</h1><p>Please ask the producer for a new review link.</p><p className="small muted">Links last 30 days unless the producer sets another date.</p></GuestStateCard></GuestShell>;
  if (loading) return <GuestShell><div className="guest-state guest-state-loading"><Loading label="Opening shared presentation…" /></div></GuestShell>;
  if (!access) return <GuestShell><GuestStateCard icon={<Icon name="alert" />} className="guest-error"><h1>Review presentation</h1><ErrorNotice message={error || 'The presentation could not be opened.'} retry={retry} /></GuestStateCard></GuestShell>;
  if (!version) return <GuestShell><GuestStateCard icon={<Icon name="slides" />} className="guest-preparing"><span className="stage-loading-slide" aria-hidden="true" /><h1>Your presentation is being prepared</h1><p>This link will show its first ready version here.</p>{error && <ErrorNotice message={error} />}<button className="button" onClick={() => void checkUpdates()}><Icon name="refresh" />Check for updates</button></GuestStateCard></GuestShell>;
  const slide = version.slides[slideIndex];
  const output = version.output_type === 'selection' ? 'Cast Selection' : version.output_type === 'final' ? 'Final Cast' : 'Cast Shortlist';
  const place = (item: VersionSlide) => item.kind === 'cover' ? 'Cover' : `${item.role_label ?? 'Pending'} / ${item.slot_label ?? 'Pending'}`;
  const who = (item: VersionSlide) => item.kind === 'cover' ? 'Project, client and title' : item.kind === 'pending' ? 'Pending' : `${item.fields?.name_or_id || 'Not provided'}${item.position ? ` · ${item.position[0].toUpperCase()}${item.position.slice(1)}` : ''}`;
  const initial = (value: string) => value.trim().charAt(0).toUpperCase() || '·';
  return <GuestShell tags={<>
      {version.cover.client_name ? <span className="guest-tag guest-tag-client" dir="auto"><span className="guest-tag-initial" aria-hidden="true">{initial(version.cover.client_name)}</span><span className="guest-tag-text">{version.cover.client_name}</span></span> : null}
      {access.display_name ? <span className="guest-tag guest-tag-reviewer" dir="auto"><span className="guest-tag-initial" aria-hidden="true">{initial(access.display_name)}</span><span className="guest-tag-text">{access.display_name} · self-declared</span></span> : null}</>}
    top={<>
      {updated > 0 && <p className="notice guest-updated" role="status">Updated just now</p>}
      {nextVersion && <div className="notice guest-version-banner" role="status"><span className="guest-banner-icon" aria-hidden="true"><Icon name="sparkle" /></span><p className="guest-banner-title">A new version is available.</p><button className="button guest-banner-open" disabled={navigationLocked} onClick={async () => { if (await canNavigate()) { updateSequence.current++; currentVersion.current = nextVersion; setVersion(nextVersion); setSlideIndex(0); setNextVersion(null); setFeedbackState({ locked: false, dirty: false }); } }}>Open version {nextVersion.version_no}<Icon name="arrow" /></button><p className="small guest-banner-note">Your feedback stays on the version you viewed.</p></div>}
      <div className="guest-top-title">
        <p className="guest-hero-tags" aria-hidden="true"><span className="guest-pill"><span className="status-dot" />{output}</span><span className="guest-pill guest-pill-version"><span className="status-dot status-dot-ok" />Version {version.version_no}</span></p>
        <h1 dir="auto"><span className="guest-title-text"><TextReveal key={version.cover.project_name} text={version.cover.project_name} /></span><span className="guest-top-output sr-only"> · {output}</span></h1>
        <p className="small"><span>Viewing version {version.version_no}</span>{version.cover.client_name ? <span dir="auto"> · {version.cover.client_name}</span> : null}</p></div>
      <div className="guest-top-actions"><button className="button button-quiet" onClick={() => void checkUpdates()}><Icon name="refresh" />Check for updates</button>
        <GuestPdfDownload key={`${version.id}:${access.guest_session_id}`} version={version} access={access} onStateChange={onPdfState} /></div></>}>
    <h2 className="sr-only">Review presentation</h2>
    <div className="guest-frame">
      <aside className="guest-panel guest-slides" aria-labelledby="guest-slides-heading">
        <header className="config-panel-head"><div><h2 id="guest-slides-heading">Slides</h2><p>{version.slides.length} slides · use ← → to move</p></div></header>
        <nav className="config-panel-body saved-slide-navigation" aria-label="Shared presentation slides"><ol className="version-slide-list">{version.slides.map((item, index) => <li key={item.id} className="version-slide-row">
          <button className="version-slide-item" aria-current={index === slideIndex ? 'step' : undefined} disabled={navigationLocked} aria-label={`Slide ${index + 1}: ${place(item)}`} aria-describedby={`guest-slide-${item.id}`} onClick={() => go(index)}>
            <span>{index + 1}</span>{' '}<strong className="version-slide-place" dir="auto">{place(item)}</strong></button>
          <span id={`guest-slide-${item.id}`} className="version-slide-note" aria-hidden="true" dir="auto">{who(item)}</span>
        </li>)}</ol></nav>
      </aside>
      <section className="guest-stage" aria-label="Shared slide" tabIndex={0} onKeyDown={event => { if (event.target !== event.currentTarget) return; if (event.key === 'ArrowLeft') { event.preventDefault(); go(slideIndex - 1); } if (event.key === 'ArrowRight') { event.preventDefault(); go(slideIndex + 1); } }}>
        <header className="stage-bar"><div className="stage-state"><span className="guest-pill guest-saved-pill" aria-hidden="true"><Icon name="lock" />Version {version.version_no} · saved</span><p className="guest-slide-count" role="status">Slide {slideIndex + 1} of {version.slides.length}</p></div></header>
        {error && <ErrorNotice message={error} />}
        <Reveal replay={`${version.id}:${slide.id}`} className="guest-stage-body"><GuestSlide key={`${version.id}:${slide.id}`} slide={slide} version={version} context={access.guest_session_id} /></Reveal>
        <div className="stage-pager"><button type="button" className="icon-button" aria-label="Previous slide" disabled={slideIndex === 0 || navigationLocked} onClick={() => go(slideIndex - 1)}><Icon name="chevron-left" /></button>
          <span className="stage-count" aria-hidden="true">{slideIndex + 1} / {version.slides.length}</span>
          <button type="button" className="icon-button" aria-label="Next slide" disabled={slideIndex === version.slides.length - 1 || navigationLocked} onClick={() => go(slideIndex + 1)}><Icon name="chevron-right" /></button></div>
      </section>
      <aside className="right-panel paper-surface guest-feedback" aria-label="Feedback">
        <div className="config-panel-body"><ReviewFeedbackPanel versionId={version.id} versionNo={version.version_no ?? 0} slides={version.slides} slideId={slide.id} access={access} onIdentified={setAccess} onStateChange={onFeedbackState} /></div>
        <footer className="config-panel-foot guest-feedback-note"><Icon name="lock" /><p className="small">Your comments are shared with the Everyone team and other reviewers on this link.</p></footer>
      </aside>
    </div></GuestShell>;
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

function GuestSlide({ slide, version, context }: { slide: VersionSlide; version: ExternalPresentationVersion; context: string }) {
  const [frameIndex, setFrameIndex] = useState(0), [video, setVideo] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [transcript, setTranscript] = useState<VersionTranscriptCompanion>();
  const brand = <img className="saved-everyone-brand" src="/brand/everyone-logotype-white.svg" alt="everyone." />;
  async function play() {
    if (!slide.video_asset_id) return; setBusy(true); setError(''); setVideo(''); setTranscript(undefined);
    try {
      const result = (await reviewRequest<VersionMediaPlayback>(`/api/v1/review/versions/${version.id}/media/${slide.video_asset_id}`, context, { method: 'POST', signal: AbortSignal.timeout(30000) })).data;
      if (result.source_version_id !== version.id || result.asset_id !== slide.video_asset_id) throw new Error('Original video identity could not be confirmed.');
      setVideo(sameOriginReviewUrl(result.url, `/api/v1/review/versions/${version.id}/media/${slide.video_asset_id}/content`, context));
      setTranscript(result.transcript);
    } catch (reason) { setError(reviewError(reason)); } finally { setBusy(false); }
  }
  if (guestTemplate(version)) return <>
    <GuestEditorial slide={slide} version={version} context={context} />
    {slide.video_asset_id && <section className="guest-original"><button className="button" disabled={busy} onClick={() => void play()}>{busy ? 'Opening original video…' : video ? 'Refresh video access' : 'Watch original introduction'}</button>{error && <ErrorNotice message={error} />}{video && <video src={video} controls preload="metadata" className="candidate-video" onError={() => { setVideo(''); setError('Video access is no longer available. Try opening the original video again.'); }} />}</section>}
    {video && slide.video_asset_id && <SourceTranscript versionId={version.id} assetId={slide.video_asset_id} transcript={transcript} />}
  </>;
  if (slide.kind === 'cover') return <article className="saved-casting-slide saved-casting-cover"><header>{brand}{slide.logo_asset_id && <GuestAssetImage versionId={version.id} assetId={slide.logo_asset_id} context={context} alt="Client logo" className="saved-client-logo" />}</header><div><h2 dir="auto">{version.cover.project_name}</h2><p dir="auto">{version.cover.client_name ?? 'Client not provided'}</p><h3 dir="auto">{version.cover.title}</h3></div><footer>Version {version.version_no} · {version.slides.length} slides</footer></article>;
  const frame = slide.frame_asset_ids[frameIndex];
  return <><article className="saved-casting-slide"><header className="saved-casting-header"><div><h2 dir="auto">{slide.role_label ?? 'Requirements pending'}</h2><p dir="auto">{slide.slot_label ?? 'Pending'} · {slide.position ?? 'Pending'}</p></div>{brand}</header>
    {slide.kind === 'pending' ? <section className="saved-pending"><h3>Pending</h3><dl className="saved-casting-fields saved-requirement-fields">{Object.entries(PENDING_REQUIREMENT_LABELS).map(([key, label]) => { const value = key === 'role_category' ? slide.role_category : slide.requirements?.[key as keyof NonNullable<VersionSlide['requirements']>]; return <div key={key}><dt>{label}</dt><dd dir="auto">{(Array.isArray(value) ? value.join('; ') : value) || 'Not provided'}</dd></div>; })}</dl></section> : <><div className="saved-candidate-body"><section className="saved-frame-carousel" aria-label="Candidate frames" aria-roledescription="carousel">
      {frame ? <GuestAssetImage key={frame} versionId={version.id} assetId={frame} context={context} alt={`Candidate frame ${frameIndex + 1} of ${slide.frame_asset_ids.length}`} /> : <p className="saved-no-image">Image not provided</p>}
      {!!slide.frame_asset_ids.length && <><p role="status" className="small">Frame {frameIndex + 1} of {slide.frame_asset_ids.length}</p><div className="button-row"><button className="button" disabled={frameIndex === 0} onClick={() => setFrameIndex(value => value - 1)}>Previous frame</button><button className="button" disabled={frameIndex === slide.frame_asset_ids.length - 1} onClick={() => setFrameIndex(value => value + 1)}>Next frame</button></div></>}
    </section><dl className="saved-casting-fields">{slideWordingFields.map(field => <div key={field}><dt>{REVIEW_FIELD_LABELS[field]}</dt><dd dir="auto">{slide.fields?.[field] || 'Not provided'}</dd></div>)}</dl></div>
      {slide.video_asset_id ? <section className="guest-original"><button className="button" disabled={busy} onClick={() => void play()}>{busy ? 'Opening original video…' : video ? 'Refresh video access' : 'Watch original introduction'}</button>{error && <ErrorNotice message={error} />}{video && <video src={video} controls preload="metadata" className="candidate-video" onError={() => { setVideo(''); setError('Video access is no longer available. Try opening the original video again.'); }} />}</section> : <p className="small">Video not provided</p>}
    </>}
    <footer className="saved-casting-footer"><span dir="auto">{version.cover.project_name}</span><span>Version {version.version_no} · {slide.order + 1}</span>{slide.logo_asset_id && <GuestAssetImage versionId={version.id} assetId={slide.logo_asset_id} context={context} alt="Client logo" className="saved-client-logo saved-client-logo-footer" />}</footer>
  </article>{video && slide.video_asset_id && <SourceTranscript versionId={version.id} assetId={slide.video_asset_id} transcript={transcript} />}</>;
}

const guestTemplate = (version: ExternalPresentationVersion) => editorialTemplateOf({ key: 'everyone-casting', version: version.template_version, content_sha256: version.template_content_hash });
/** Everyone Film editorial (1.2.0 and later) page for one shared slide. Guest versions carry no
 * internal role/slot identities, so grouping uses the saved labels and frame sizes
 * come from the opened images; the downloadable PDF remains the exact artifact. */
function guestDeckReview(version: ExternalPresentationVersion, assets: Record<string, LoadedAsset>) {
  const empty = { name_or_id: 'Not provided', age_or_range: 'Not provided', height_measurements: 'Not provided', languages_accents: 'Not provided', skills_experience: 'Not provided', city: 'Not provided', previous_projects_roles: 'Not provided', classification: 'Not provided', availability: 'Not provided', presentation_notes: 'Not provided' };
  const keys = version.presentation_role_keys;
  const slides = version.slides.slice(1).map((item, n) => {
    const roleLevel = item.kind === 'pending' && (item.slot_label ?? 'Pending') === 'Pending';
    // 1.4.0+ guests receive per-version role keys, so two roles with the same name stay apart and scenes resolve.
    const role = keys?.[n] ?? item.role_label ?? `role-${item.order}`;
    return { kind: item.kind, role_id: role, role_name: item.role_label ?? 'Requirements pending', role_category: item.role_category, slot_id: roleLevel ? null : `${keys ? role : item.role_label} ${item.slot_label}`, slot_label: item.slot_label ?? 'Pending',
      position: item.position, fields: item.fields ?? empty, requirements: item.requirements, video_asset_id: item.video_asset_id,
      frames: item.frame_asset_ids.map(id => ({ asset_id: id, source_asset_id: item.video_asset_id ?? '', timestamp_ms: 0, width: assets[id]?.width ?? 1920, height: assets[id]?.height ?? 1080, sha256: '' })) } as unknown as ReviewSlide;
  });
  return { cover: version.cover, output_type: version.output_type, slides, ...(version.presentation ? { presentation: version.presentation } : {}) };
}
function GuestEditorial({ slide, version, context }: { slide: VersionSlide; version: ExternalPresentationVersion; context: string }) {
  const fetchAsset = useCallback<AssetFetch>((id, signal) => fetch(`/api/v1/review/versions/${version.id}/media/${id}/content`, { cache: 'no-store', signal, headers: { 'X-Review-Context': context, Accept: 'image/*' } }), [version.id, context]);
  const ids = useMemo(() => guestSlideAssetIds(version, slide, guestTemplate(version)), [slide, version]);
  const { assets, failed } = useEditorialAssets(ids, fetchAsset);
  const template = guestTemplate(version)!;
  const agency = version.cover.agency_logo_asset_id ? assets[version.cover.agency_logo_asset_id] : undefined;
  const deck = useMemo(() => template.compose(guestDeckReview(version, assets), { versionLabel: version.live ? 'Live' : `Version ${version.version_no}`, versionNumber: version.version_no ?? undefined, dateLabel: editorialDateLabel(version.created_at),
    ...(agency?.width && agency.height ? { agencyNatural: [agency.width, agency.height] as const } : {}) }), [template, version, assets, agency]);
  // In 1.3.0 a slot page shows this person beside the rest of the slot.
  const page = pagesForSlide(deck, slide.order)[0];
  return <>{failed.length > 0 && <ErrorNotice message="Some images on this slide could not be opened." />}{page !== undefined && <EditorialPage deck={deck} index={page} assets={assets} template={template.version} />}</>;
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
