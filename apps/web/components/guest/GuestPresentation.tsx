'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { GuestBrowserAccess, LivePresentation } from '../../../../packages/domain/src/guest-types';
import type { AvailabilityResult, GuestPerson } from '../../../../packages/domain/src/person-feedback';
import { editorialDateLabel } from '../../../../packages/templates/versions/1.2.0/compose-casting';
import { deckAssetIds, EditorialPage, type Deck } from '../EditorialSlide';
import { ErrorNotice } from '../Feedback';
import { GuestPdfDownload } from '../GuestPdfDownload';
import { Icon } from '../Icon';
import { ApiError, mutation } from '../api';
import { editorialTemplateOf } from '../presentation/editorial';
import { reviewError, reviewRequest } from '../review-client';
import { IdentitySheet, PersonThread, savedLabel, sendIdentity } from './GuestSheets';
import { guestDeckReview, hotspotStyle, laneTitle, pageForPerson, personAt, personHotspots, swipeDirection, type Hotspot, type PersonRef } from './live-model';
import { Glyph, PersonActions, PersonBadge, type PersonActionHandlers } from './PersonActions';
import { useGuestAssets } from './useGuestAssets';
import { GuestVideoModal } from './GuestVideoModal';

export const guestTemplate = (live: Pick<LivePresentation, 'template_version' | 'template_content_hash'>) => editorialTemplateOf({ key: 'everyone-casting', version: live.template_version, content_sha256: live.template_content_hash });

function useNarrow() {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const query = window.matchMedia('(max-width: 767px)'); const update = () => setNarrow(query.matches); update();
    query.addEventListener('change', update); return () => query.removeEventListener('change', update);
  }, []);
  return narrow;
}
/** Whether this browser can put an element in full screen (iPhone Safari cannot); checked after mount. */
function useCanFullscreen() {
  const [can, setCan] = useState(true);
  useEffect(() => { setCan(document.fullscreenEnabled === true && typeof HTMLElement.prototype.requestFullscreen === 'function'); }, []);
  return can;
}
/** True while the page is pinch-zoomed in, so the stage hands every pan to the browser instead of swiping slides. */
function usePinchZoomed() {
  const [zoomed, setZoomed] = useState(false);
  useEffect(() => {
    const viewport = window.visualViewport; if (!viewport) return;
    const update = () => setZoomed(viewport.scale > 1.01); update();
    viewport.addEventListener('resize', update); return () => viewport.removeEventListener('resize', update);
  }, []);
  return zoomed;
}
const typing = (target: EventTarget | null) => target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

/** The guest's fullscreen presentation of a live review link (cycle 12): the slide letterboxed on a dark stage, a
 * self-hiding top bar, previous/next at the edges, keyboard (← → F Esc) and swipe, and the four feedback actions on
 * every person's image. Legacy (1.1) slides show the actions under the slide. */
export function GuestPresentation({ live, access, onAccess, onPeople, onPerson, checkUpdates, claimReviewer, updatedAt, connection, onLock, legacySlide }: {
  live: LivePresentation; access: GuestBrowserAccess; onAccess: (access: GuestBrowserAccess) => void; onPeople: (people: GuestPerson[]) => void; onPerson: (person: GuestPerson) => void;
  checkUpdates: () => void; claimReviewer: () => Promise<void>; updatedAt: number; connection: string; onLock: (locked: boolean) => void;
  legacySlide: (index: number, context: string) => ReactNode }) {
  const context = access.guest_session_id, template = guestTemplate(live), narrow = useNarrow();
  const root = useRef<HTMLDivElement>(null), canFullscreen = useCanFullscreen(), zoomed = usePinchZoomed();
  const [index, setIndex] = useState(0), [active, setActive] = useState<string | null>(null), [thread, setThread] = useState<PersonRef | null>(null);
  const [watching, setWatching] = useState<PersonRef | null>(null);
  const [identity, setIdentity] = useState<{ error?: string } | null>(null), identityWaiter = useRef<((ok: boolean) => void) | null>(null);
  const [busy, setBusy] = useState<Set<string>>(new Set()), [actionError, setActionError] = useState('');
  const [threadLocked, setThreadLocked] = useState(false), [pdfLocked, setPdfLocked] = useState(false), locked = threadLocked || pdfLocked;
  const [fullscreen, setFullscreen] = useState<'off' | 'native' | 'fallback'>('off'), [chromeHidden, setChromeHidden] = useState(false);
  useEffect(() => { onLock(locked); }, [locked, onLock]);
  const people = useMemo(() => new Map(live.people.map(person => [person.person_key, person])), [live.people]);

  // Pages: the composed deck (what the PDF prints) for editorial templates, else one page per captured slide.
  const [sizes, setSizes] = useState<Record<string, { width: number; height: number }>>({});
  const deck = useMemo<Deck | null>(() => template ? template.compose(guestDeckReview(live, sizes), { versionLabel: 'Live', dateLabel: editorialDateLabel(live.created_at) }) : null, [template, live, sizes]);
  const count = deck ? deck.pages.length : live.slides.length;
  const page = Math.min(index, count - 1);
  const wanted = useMemo(() => deck ? deckAssetIds(deck, [page - 1, page, page + 1].filter(n => n >= 0 && n < count)) : [], [deck, page, count]);
  const { assets, failed, retry } = useGuestAssets(wanted, live.snapshot_id, context);
  const sizeKey = Object.keys(assets).sort().join(',');
  // eslint-disable-next-line react-hooks/exhaustive-deps -- sizes follow the set of opened images, not each render's object
  useEffect(() => { setSizes(Object.fromEntries(Object.entries(assets).map(([id, asset]) => [id, { width: asset.width, height: asset.height }]))); }, [sizeKey]);
  const pageIds = useMemo(() => deck ? deckAssetIds(deck, [page]) : [], [deck, page]);
  const pageFailed = failed.filter(id => pageIds.includes(id));
  const spots: Hotspot[] = useMemo(() => deck ? personHotspots(deck, page, live) : (() => { const person = personAt(live, page); return person ? [{ ...person, box: [0, 0, 0, 0] as const }] : []; })(), [deck, page, live]);

  // A live update keeps the guest on the person they were looking at.
  const anchor = useRef<string | null>(null);
  useEffect(() => { anchor.current = active ?? thread?.key ?? spots[0]?.key ?? null; }, [active, thread, spots]);
  const shownSnapshot = useRef(live.snapshot_id);
  useEffect(() => {
    if (shownSnapshot.current === live.snapshot_id) return; shownSnapshot.current = live.snapshot_id;
    const key = anchor.current; if (!key) return;
    const target = deck ? pageForPerson(deck, live, key) : live.slides.findIndex(slide => slide.person_key === key);
    if (target !== null && target >= 0) setIndex(target);
    if (thread && !live.people.some(person => person.person_key === thread.key)) setThread(null);
  }, [live, deck, thread]);

  const go = useCallback((to: number) => { if (locked) return; setIndex(Math.max(0, Math.min(to, count - 1))); setActive(null); }, [locked, count]);
  const next = useCallback(() => go(page + 1), [go, page]), previous = useCallback(() => go(page - 1), [go, page]);

  // Full screen: the Fullscreen API when the browser allows it, else the page itself covers the viewport.
  useEffect(() => {
    const change = () => setFullscreen(current => document.fullscreenElement ? 'native' : current === 'native' ? 'off' : current);
    document.addEventListener('fullscreenchange', change); return () => document.removeEventListener('fullscreenchange', change);
  }, []);
  const toggleFullscreen = useCallback(async () => {
    if (fullscreen === 'native') { await document.exitFullscreen?.().catch(() => undefined); setFullscreen('off'); return; }
    if (fullscreen === 'fallback') { setFullscreen('off'); return; }
    try { if (!document.fullscreenEnabled || !root.current?.requestFullscreen) throw new Error('unsupported'); await root.current.requestFullscreen(); setFullscreen('native'); }
    catch { setFullscreen('fallback'); }
  }, [fullscreen]);

  // Keys: ← → move, F toggles full screen, Esc leaves the CSS full screen (the browser handles its own).
  useEffect(() => {
    function key(event: KeyboardEvent) {
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || typing(event.target) || identity || thread || watching) return;
      if (event.key === 'ArrowRight' || event.key === 'PageDown') { event.preventDefault(); next(); }
      else if (event.key === 'ArrowLeft' || event.key === 'PageUp') { event.preventDefault(); previous(); }
      else if (event.key === 'f' || event.key === 'F') { event.preventDefault(); void toggleFullscreen(); }
      else if (event.key === 'Escape') { if (fullscreen !== 'off') void toggleFullscreen(); setActive(null); }
    }
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  }, [next, previous, toggleFullscreen, fullscreen, identity, thread, watching]);

  // The top bar and edge arrows fade after a few idle seconds and return on any movement, touch or key.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const wake = () => { setChromeHidden(false); if (timer) clearTimeout(timer); timer = setTimeout(() => setChromeHidden(true), 3500); };
    wake(); const events = ['pointermove', 'pointerdown', 'keydown'] as const; for (const name of events) window.addEventListener(name, wake, { passive: true });
    return () => { if (timer) clearTimeout(timer); for (const name of events) window.removeEventListener(name, wake); };
  }, []);

  // Phones: a tap on a person shows their actions; a tap anywhere else hides them.
  useEffect(() => {
    if (!active) return;
    function outside(event: PointerEvent) { const target = event.target as Element | null; if (!target?.closest('.gv-person, .gv-person-bar, .gv-sheet-layer')) setActive(null); }
    document.addEventListener('pointerdown', outside); return () => document.removeEventListener('pointerdown', outside);
  }, [active]);

  // Swipe on the stage (touch and pen): left = next, right = previous. The stage only pans vertically (CSS).
  const swipe = useRef<{ id: number; x: number; y: number; t: number } | null>(null), swiped = useRef(false);
  const stageHandlers = {
    onPointerDown: (event: React.PointerEvent) => { swiped.current = false; if (event.pointerType === 'mouse' || !event.isPrimary || zoomed) return; swipe.current = { id: event.pointerId, x: event.clientX, y: event.clientY, t: event.timeStamp }; },
    onPointerUp: (event: React.PointerEvent) => {
      const start = swipe.current; swipe.current = null; if (!start || start.id !== event.pointerId) return;
      const direction = swipeDirection({ dx: event.clientX - start.x, dy: event.clientY - start.y, ms: event.timeStamp - start.t });
      if (direction) { swiped.current = true; if (direction === 'next') next(); else previous(); }
    },
    onPointerCancel: () => { swipe.current = null; },
  };

  // Identity is asked once, at the first action; a saved label is sent quietly first.
  const ensureIdentity = useCallback(async () => {
    if (access.display_name) return true;
    const saved = savedLabel();
    if (saved?.display_name.trim()) { try { onAccess(await sendIdentity(context, saved)); return true; } catch (reason) { return new Promise<boolean>(resolve => { identityWaiter.current = resolve; setIdentity({ error: reviewError(reason) }); }); } }
    return new Promise<boolean>(resolve => { identityWaiter.current = resolve; setIdentity({}); });
  }, [access.display_name, context, onAccess]);
  const finishIdentity = (ok: boolean) => { const waiter = identityWaiter.current; identityWaiter.current = null; setIdentity(null); waiter?.(ok); };

  const withBusy = async (key: string, action: () => Promise<void>) => {
    if (busy.has(key)) return; setBusy(current => new Set(current).add(key)); setActionError('');
    try { await action(); } catch (reason) { setActionError(reviewError(reason)); }
    finally { setBusy(current => { const copy = new Set(current); copy.delete(key); return copy; }); }
  };
  const threadTrigger = useRef<HTMLElement | null>(null);
  const handlers: PersonActionHandlers = {
    react: (person, value) => void withBusy(person.key, async () => {
      if (!await ensureIdentity()) return;
      const next = people.get(person.key)?.my_reaction === value ? null : value;
      const send = async () => (await reviewRequest<GuestPerson>(`/api/v1/review/snapshots/${live.snapshot_id}/people/${person.key}/reaction`, context, { ...mutation('PUT', { value: next }), signal: AbortSignal.timeout(30000) })).data;
      // Reactions need this browser's reviewer key on the session: claim it again once if the server asks.
      const result = await send().catch(async reason => { if (reason instanceof ApiError && reason.code === 'REVIEWER_REQUIRED') { await claimReviewer(); return send(); } throw reason; });
      if (result.person_key !== person.key) throw new Error('The reaction response could not be confirmed.');
      onPerson(result);
    }),
    comment: (person, trigger) => { threadTrigger.current = trigger; setThread(person); },
    video: (person, trigger) => { if (!person.video_asset_id) return; threadTrigger.current = trigger; setWatching(person); },
    availability: (person, trigger) => {
      if (people.get(person.key)?.availability) { threadTrigger.current = trigger; setThread(person); return; }
      void withBusy(person.key, async () => {
        if (!await ensureIdentity()) return;
        const result = (await reviewRequest<AvailabilityResult>(`/api/v1/review/snapshots/${live.snapshot_id}/people/${person.key}/availability`, context, { ...mutation('POST'), signal: AbortSignal.timeout(30000) })).data;
        if (result.person_key !== person.key) throw new Error('The availability response could not be confirmed.');
        const current = people.get(person.key); onPerson({ ...(current ?? { person_key: person.key, my_reaction: null, likes: 0, dislikes: 0, comment_count: 0 }), availability: result.availability });
      });
    },
  };

  const activeSpot = spots.find(spot => spot.key === active);
  const lane = laneTitle(live.output_type);
  const rootClass = `gv-root${fullscreen !== 'off' ? ' gv-fullscreen' : ''}${fullscreen === 'fallback' ? ' gv-fullscreen-fallback' : ''}`;
  return <div ref={root} className={rootClass} data-chrome={chromeHidden && !active && !thread && !identity && !watching && !locked ? 'hidden' : 'shown'} data-zoomed={zoomed || undefined}>
    <a className="skip-link" href="#gv-people-list">Skip to the people on this slide</a>
    <header className="gv-bar">
      <img className="gv-brand" src="/brand/everyone-wordmark-white.png" alt="everyone." />
      <div className="gv-title"><h1 dir="auto" title={live.cover.project_name}>{live.cover.project_name}</h1><p title={live.cover.client_name ? `${lane} · ${live.cover.client_name}` : lane}><span>{lane}</span>{live.cover.client_name ? <span dir="auto"> · {live.cover.client_name}</span> : null}</p></div>
      <div className="gv-bar-actions">
        {live.held ? <span className="gv-pill gv-pill-held" role="note"><Icon name="lock" />Paused by the producer</span> : <span className="gv-pill gv-pill-live"><span className="gv-live-dot" aria-hidden="true" /><span className="gv-pill-text">Live</span></span>}
        <button type="button" className="gv-icon-button" data-tip="Check for updates" aria-label="Check for updates" onClick={checkUpdates}><Icon name="refresh" /></button>
        {access.version_id ? <GuestPdfDownload key={`${access.version_id}:${context}`} version={{ id: access.version_id }} access={access} onStateChange={setPdfLocked} /> : null}
        {(canFullscreen || fullscreen !== 'off') && <button type="button" className="gv-icon-button" data-tip={fullscreen === 'off' ? 'Full screen (F)' : 'Exit full screen (Esc)'} aria-label={fullscreen === 'off' ? 'Enter full screen' : 'Exit full screen'} aria-pressed={fullscreen !== 'off'} onClick={() => void toggleFullscreen()}><Glyph name={fullscreen === 'off' ? 'expand' : 'shrink'} /></button>}
      </div>
    </header>

    <main className="gv-stage" id="guest-content" aria-label={`${lane}: ${live.cover.project_name}`} {...stageHandlers}>
      {deck && template ? <div className="gv-canvas">
        <EditorialPage deck={deck} index={page} assets={assets} template={template.version} label={`Slide ${page + 1} of ${count}`} />
        <ul className="gv-people" id="gv-people-list" aria-label="People on this slide">
          {spots.map(spot => <PersonSpot key={spot.key} spot={spot} canvas={deck.canvas} state={people.get(spot.key)} active={active === spot.key} narrow={narrow} busy={busy.has(spot.key)} open={thread?.key === spot.key}
            handlers={handlers} onToggle={() => { if (swiped.current) { swiped.current = false; return; } setActive(current => current === spot.key ? null : spot.key); }} />)}
        </ul>
      </div> : <div className="gv-legacy">
        {legacySlide(page, context)}
        {spots.length > 0 && <ul className="gv-legacy-people" id="gv-people-list" aria-label="People on this slide">{spots.map(spot => <li key={spot.key} className="gv-legacy-person">
          <PersonActions person={spot} state={people.get(spot.key)} busy={busy.has(spot.key)} open={thread?.key === spot.key} handlers={handlers}><span className="gv-legacy-name" dir="auto">{spot.name}</span></PersonActions></li>)}</ul>}
      </div>}
      {pageFailed.length > 0 && <div className="gv-floating-notice"><ErrorNotice message="Some images on this slide could not be opened." retry={() => retry(pageFailed)} /></div>}
    </main>

    <nav className="gv-nav" aria-label="Shared presentation slides">
      <button type="button" className="gv-edge gv-edge-previous" aria-label="Previous slide" data-tip="Previous (←)" disabled={page === 0 || locked} onClick={previous}><Icon name="chevron-left" /></button>
      <button type="button" className="gv-edge gv-edge-next" aria-label="Next slide" data-tip="Next (→)" disabled={page >= count - 1 || locked} onClick={next}><Icon name="chevron-right" /></button>
      <p className="gv-counter" role="status" aria-live="polite">Slide {page + 1} of {count}</p>
    </nav>

    {narrow && activeSpot && !thread && !watching && <div className="gv-person-bar"><PersonActions person={activeSpot} state={people.get(activeSpot.key)} busy={busy.has(activeSpot.key)} open={false} handlers={handlers}><span className="gv-person-bar-name" dir="auto">{activeSpot.name}</span></PersonActions></div>}
    <div className="gv-toasts">
      {updatedAt > 0 && <p key={updatedAt} className="gv-toast" role="status"><Icon name="sparkle" />Updated just now</p>}
      {actionError && <div className="gv-toast gv-toast-error"><ErrorNotice message={actionError} /><button type="button" className="gv-icon-button" aria-label="Dismiss" onClick={() => setActionError('')}><Icon name="close" /></button></div>}
      {connection && <div className="gv-toast gv-toast-error"><ErrorNotice message={`Connection problem: ${connection}`} retry={checkUpdates} /></div>}
    </div>
    {thread && <PersonThread key={thread.key} live={live} person={thread} state={people.get(thread.key)} access={access} ensureIdentity={ensureIdentity} onPerson={onPerson} onPeople={onPeople} onLock={setThreadLocked}
      onClose={() => { setThread(null); threadTrigger.current?.focus?.(); }} />}
    {watching && <GuestVideoModal key={`${live.snapshot_id}:${watching.key}`} person={watching} snapshotId={live.snapshot_id} context={context}
      onClose={() => { setWatching(null); threadTrigger.current?.focus?.(); }} />}
    {identity && <IdentitySheet context={context} visibility={live.feedback_visibility} initialError={identity.error} onDone={value => { onAccess(value); finishIdentity(true); }} onCancel={() => finishIdentity(false)} />}
  </div>;
}

/** One person's image on the page: a hit area over the picture (tap shows the actions on phones), the four actions
 * (on hover/focus on desktop) and a badge when they already have your reaction, comments or an answer. */
function PersonSpot({ spot, canvas, state, active, narrow, busy, open, handlers, onToggle }: { spot: Hotspot; canvas: { width: number; height: number }; state: GuestPerson | undefined;
  active: boolean; narrow: boolean; busy: boolean; open: boolean; handlers: PersonActionHandlers; onToggle: () => void }) {
  return <li className="gv-person" data-active={active || undefined} data-person-key={spot.key} style={hotspotStyle(spot.box, canvas)}>
    {narrow ? <button type="button" className="gv-hit" aria-label={`${spot.name}: show feedback actions`} aria-expanded={active} onClick={onToggle} />
      : <div className="gv-hit" aria-hidden="true" onClick={onToggle} />}
    <PersonBadge state={state} />
    {!narrow && <PersonActions person={spot} state={state} busy={busy} open={open} handlers={handlers} className="gv-actions-overlay" />}
  </li>;
}
