'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, AUTH_EXPIRED_EVENT, errorMessage, mutation, type Actor, type Session } from './api';
import { ErrorNotice, Loading } from './Feedback';
import { Icon, type IconName } from './Icon';
import { AppFrame, FrameSlotProvider, IconRail, TopBar, pageLabel, type FrameSlots } from './shell/Frame';
import { LibraryHub } from './library/LibraryHub';
import { ProfileView } from './profile/ProfileView';
import { PersonProfileView } from './profile/PersonProfileView';
import { ProjectList } from './ProjectList';
import { ProjectOverview } from './ProjectOverview';
import { PresentationStart } from './start/PresentationStart';
import { SessionGate } from './SessionGate';
import { SettingsView } from './SettingsView';
import { MyAccessProvider } from './access/MyAccess';
import { ProjectOpenNote } from './access/ProjectOpenNote';
import { WorkspaceView } from './WorkspaceView';
import { BusinessSignIn } from './BusinessSignIn';
import { announceLocation, isEmbedded, openElsewhere } from './embedded';
import { clearLocalDrafts } from './local-draft';
import { RuntimeMode } from './RuntimeMode';
import { StudioTimeZoneProvider } from './StudioTimeZone';
import { ProcessingView } from './ProcessingView';
import { CastLibraryView } from './CastLibraryView';
import { CastLibraryFacets } from './library/CastLibraryFacets';
import { CandidateDetailView } from './CandidateDetailView';
import { PresentationIndex } from './PresentationIndex';
import { PresentationVersionView, VersionMediaView } from './PresentationVersionView';
import { ReviewSharingView } from './ReviewSharingView';
import { ConfirmProvider } from './ui/Confirm';
import { UnsavedChangesProvider, useUnsavedChanges, useUnsavedEditor } from './ui/UnsavedChanges';
import { ToastProvider } from './ui/Toast';
import { ShortcutLayer } from './shortcuts/ShortcutLayer';
import { useRecentWorkspaces } from './recent-workspaces';
import { useRouteFade } from './motion/motion';
import { MotionRoot } from './motion/MotionRoot';
import { HomeView } from './home/HomeView';
import { OnboardingProvider } from './onboarding/useOnboarding';
import { HelpMenu, OnboardingLayer } from './onboarding/HelpMenu';
import { ProjectAccessGate } from './members/AccessEnded';
import { SheetsProvider } from './slide-editor/sheets/WorkspaceSheets';
import { GlobalSheets } from './slide-editor/sheets/GlobalSheets';
import { syncServerPreferences } from './theme/theme-sync';
import { JobCenterProvider } from './jobs/JobCenter';
import { IntakeRunsDock } from './cast-intake/IntakeRunsDock';
import { AutoFramesWatcher } from './auto-frames/AutoFramesWatcher';
import { forgetAllSigned } from './SignedImg';

const globalEmpty: Record<string, { title: string; body: string; icon: IconName }> = {
  '/presentations': { title: 'No presentations generated', body: 'Presentation versions and real PDF generation are pending M05. Open a project to prepare its casting workspace.', icon: 'slides' },
};

export function StudioApp() {
  return <MotionRoot><ConfirmProvider><ToastProvider><UnsavedChangesProvider><ShortcutLayer><StudioShell /></ShortcutLayer></UnsavedChangesProvider></ToastProvider></ConfirmProvider></MotionRoot>;
}

function StudioShell() {
  const pathname = usePathname();
  const router = useRouter();
  const { confirmLeave, hasUnsavedChanges } = useUnsavedChanges();
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [slots, setSlots] = useState<FrameSlots>({ rail: null, top: null });
  const setStepSlot = useCallback((node: HTMLElement | null) => setSlots(current => current.rail === node ? current : { ...current, rail: node }), []);
  const setTopSlot = useCallback((node: HTMLElement | null) => setSlots(current => current.top === node ? current : { ...current, top: node }), []);
  const recent = useRecentWorkspaces();
  const leaving = useRef(false);
  const dirtyChanged = useCallback((value: boolean) => setDirty(value), []);
  // Screens that only report a dirty/busy flag. Editors registered with a save step answer for themselves.
  useUnsavedEditor('route', { label: 'changes on this page', dirty: dirty && !hasUnsavedChanges('editor') });
  // The signed-in session is read on load, on Retry and after sign-out. Moving between screens re-reads it only once it
  // is a minute old (every API call still authenticates on the server), so navigation does not wait on it.
  const sessionRead = useRef<{ at: number; refresh: number } | null>(null);
  useEffect(() => {
    const last = sessionRead.current;
    if (last && last.refresh === refresh && Date.now() - last.at < 60_000) return;
    let current = true;
    api<Session>('/api/session').then(result => { if (current) { setSession(result.data); setError(''); syncServerPreferences(result.data.actor?.id ?? null, result.data.preferences); sessionRead.current = result.data.actor ? { at: Date.now(), refresh } : null; } }).catch(reason => { if (current) setError(errorMessage(reason)); }).finally(() => { if (current) { setLoading(false); setSigningOut(false); } });
    return () => { current = false; };
  }, [refresh, pathname]);
  useEffect(() => { leaving.current = false; }, [pathname]);
  // c23: inside Kylon's window, tell Kylon which page is open, and offer "Sign in again" when the session ends.
  useEffect(() => { announceLocation(); }, [pathname]);
  const [signInEnded, setSignInEnded] = useState(false);
  useEffect(() => {
    if (!isEmbedded()) return;
    const ended = () => setSignInEnded(true);
    window.addEventListener(AUTH_EXPIRED_EVENT, ended);
    return () => window.removeEventListener(AUTH_EXPIRED_EVENT, ended);
  }, []);
  useEffect(() => {
    // Reload/close keeps the browser's own prompt; in-app navigation uses "Save your changes?".
    function unload(event: BeforeUnloadEvent) { if ((dirty || hasUnsavedChanges()) && !leaving.current) { event.preventDefault(); event.returnValue = ''; } }
    function navigate(event: MouseEvent) {
      const link = (event.target as HTMLElement).closest<HTMLAnchorElement>('a[href]');
      // c23: inside Kylon's window another site opens in a new tab (the window cannot show it, nor leave Kylon).
      if (link && isEmbedded() && !event.defaultPrevented && link.target !== '_blank' && !link.hasAttribute('download') && /^https?:$/u.test(link.protocol) && link.origin !== window.location.origin) {
        event.preventDefault(); event.stopPropagation(); openElsewhere(link.href); return;
      }
      if (!(dirty || hasUnsavedChanges()) || leaving.current || !link || event.defaultPrevented || link.target === '_blank' || link.hasAttribute('download') || event.metaKey || event.ctrlKey || event.shiftKey) return;
      if ((link.getAttribute('href') ?? '').startsWith('#')) return;
      event.preventDefault(); event.stopPropagation();
      void confirmLeave().then(accepted => {
        if (!accepted) return;
        leaving.current = true;
        const target = new URL(link.href, window.location.href);
        if (target.origin === window.location.origin) router.push(`${target.pathname}${target.search}${target.hash}`); else openElsewhere(target.href);
      });
    }
    window.addEventListener('beforeunload', unload); document.addEventListener('click', navigate, true);
    return () => { window.removeEventListener('beforeunload', unload); document.removeEventListener('click', navigate, true); };
  }, [dirty, confirmLeave, hasUnsavedChanges, router]);
  async function signOut() {
    if (!await confirmLeave()) return;
    forgetAllSigned(); // c17 (C6): signed picture links kept in this tab go with the session
    clearLocalDrafts(); // c23: unsaved text kept inside Kylon goes with the session
    setSigningOut(true);
    try {
      await api('/api/session', mutation('DELETE')); setDirty(false); sessionRead.current = null;
      if (pathname === '/home') { setSession(previous => previous ? { ...previous, actor: null } : previous); setSigningOut(false); }
      else router.push('/home');
    }
    catch (reason) { setError(errorMessage(reason)); setSigningOut(false); }
  }
  const actor = session?.actor;
  const central = session?.mode === 'supabase';
  const segments = pathname.split('/').filter(Boolean);
  const mainRef = useRef<HTMLElement>(null);
  useRouteFade(mainRef, pathname);
  const isWorkspace = segments[0] === 'projects' && segments[2] === 'casting' && segments.length === 5;
  const scopeLabel = isWorkspace ? 'Casting' : pageLabel(pathname) ?? 'Studio';
  // Menus navigate through the same unsaved-changes check a link click gets.
  const go = useCallback((href: string) => { void confirmLeave().then(accepted => { if (!accepted) return; leaving.current = true; router.push(href); }); }, [confirmLeave, router]);
  const shown = actor ? actor.display_name || actor.name : '';
  // Signed out of the central workspace: the sign-in stage covers the viewport, and the shell is not rendered behind it.
  if (central && !actor && !loading && !signingOut && !error) return <BusinessSignIn />;
  return <StudioTimeZoneProvider timeZone={session?.timezone}><RuntimeMode.Provider value={central ? 'supabase' : 'local_fixture'}><OnboardingProvider actorId={actor?.id ?? null}><FrameSlotProvider value={slots}>
    {/* One set of side panels for the whole Studio (owner 2026-12-06), kept per signed-in person. */}
    <SheetsProvider owner={actor?.id ?? null}>
    {/* Long tasks (breakdown reading, uploads) and their notifications, kept per signed-in person (package B). */}
    <JobCenterProvider owner={actor?.id ?? null}>
    {/* c25: the signed-in person's own access (admin or not; whether private projects are live), read once. */}
    <MyAccessProvider owner={central && actor ? actor.id : null}>
    {actor && <AutoFramesWatcher />}
    <a className="skip-link" href="#main-content">Skip to content</a>
    {signInEnded && actor && <div className="frame-signin-ended" role="alert">
      <span>Your sign-in has ended. Sign in again to keep working — changes made now are not saved.</span>
      <button type="button" className="button button-small button-primary" onClick={() => { setSignInEnded(false); sessionRead.current = null; setRefresh(value => value + 1); }}>Sign in again</button>
    </div>}
    <AppFrame layout={isWorkspace && actor ? 'workspace' : 'page'} setSlot={setTopSlot} setStepSlot={setStepSlot}
      top={<TopBar pathname={pathname} go={go} nav={actor ? <IconRail pathname={pathname} guest={actor.kind === 'external'} /> : null} recent={actor ? recent : []} help={actor ? <HelpMenu recent={recent} guest={actor.kind === 'external'} /> : null}
        session={actor ? { name: shown, email: actor.email ?? null, photoUrl: actor.photo_url ?? null, guest: actor.kind === 'external', initials: initials(shown), signOutLabel: central ? 'Sign out' : 'Sign out of development session', onSignOut: signOut } : null} />}>
      <main ref={mainRef} id="main-content" className="main-content" data-scope={scopeLabel} tabIndex={-1}>{loading || signingOut ? <Loading label="Opening Presentation Studio…" /> : error ? <ErrorNotice message={error} retry={() => setRefresh(value => value + 1)} /> : !actor ? (central ? null : <SessionGate actors={session?.actors ?? []} onSignedIn={setSession} />) : <Route pathname={pathname} segments={segments} isWorkspace={isWorkspace} central={central} actor={actor} storageOrigin={session?.storage_origin} onDirtyChange={dirtyChanged} onProfileChanged={() => setRefresh(value => value + 1)} />}</main>
    </AppFrame>
    {actor && !loading && !signingOut && <GlobalSheets actor={actor} />}
    {/* c18 upload speed: Bring in cast runs keep sending on every page; one button shows and reopens them. */}
    {actor && !loading && !signingOut && <IntakeRunsDock actor={actor} />}
    {actor && <OnboardingLayer name={shown} guest={actor.kind === 'external'} />}
    </MyAccessProvider></JobCenterProvider>
    </SheetsProvider>
  </FrameSlotProvider></OnboardingProvider></RuntimeMode.Provider></StudioTimeZoneProvider>;
}

function initials(name: string) { return name.split(/\s+/u).filter(Boolean).slice(0, 2).map(part => part[0]).join('').toUpperCase() || '?'; }

function Route(props: RouteProps) {
  const { segments, central, actor } = props;
  // Guests (m47) never reach the talent library or Settings; the server refuses them too.
  if (actor.kind === 'external' && (segments[0] === 'library' || segments[0] === 'settings')) return <GuestUnavailable />;
  // A project whose access ended (or was removed) shows a calm screen instead of "not found".
  if (segments[0] === 'projects' && segments.length >= 2) return <ProjectAccessGate key={segments[1]} projectId={segments[1]} enabled={central}>
    {/* c25: a guest opening a project is recorded for the admins' guest audit (once per visit). */}
    {central && actor.kind === 'external' && <ProjectOpenNote projectId={segments[1]} />}<ProjectRoute {...props} /></ProjectAccessGate>;
  return <ProjectRoute {...props} />;
}

function GuestUnavailable() {
  return <div className="system-state guest-unavailable"><span className="global-empty-icon" aria-hidden="true"><Icon name="lock" /></span><h1>Not available for guests</h1>
    <p>This part of the Studio is for the Everyone team. Your invited projects are on Home and in Projects.</p>
    <div className="button-row"><Link className="button button-primary" href="/home">Go to Home<Icon name="arrow" /></Link><Link className="button" href="/projects">Open Projects</Link></div></div>;
}

type RouteProps = { pathname: string; segments: string[]; isWorkspace: boolean; central: boolean; actor: Actor; storageOrigin?: string; onDirtyChange: (dirty: boolean) => void; onProfileChanged: () => void };

function ProjectRoute({ pathname, segments, isWorkspace, central, actor, storageOrigin, onDirtyChange, onProfileChanged }: RouteProps) {
  if (isWorkspace) return <WorkspaceView key={`${segments[1]}/${segments[3]}`} projectId={segments[1]} workspaceId={segments[3]} step={segments[4]} actor={actor} storageOrigin={storageOrigin} onDirtyChange={onDirtyChange} />;
  if (pathname === '/home') return <HomeView actor={actor} />;
  if (pathname === '/projects') return <ProjectList actor={actor} onDirtyChange={onDirtyChange} />;
  if (segments[0] === 'projects' && segments.length === 2) return <ProjectOverview key={segments[1]} projectId={segments[1]} actor={actor} onDirtyChange={onDirtyChange} />;
  if (segments[0] === 'projects' && segments[2] === 'start' && segments.length === 3) return <PresentationStart key={segments[1]} projectId={segments[1]} actor={actor} storageOrigin={storageOrigin} />;
  if (pathname === '/library') return <LibraryHub />;
  if (pathname === '/profile') return <ProfileView actor={actor} onDirtyChange={onDirtyChange} onSaved={onProfileChanged} />;
  if (segments[0] === 'people' && segments.length === 2) return <PersonProfileView key={segments[1]} principalId={segments[1]} />;
  if (pathname === '/library/cast') return <CastLibraryView actor={actor} onDirtyChange={onDirtyChange} renderFacets={facets => <CastLibraryFacets {...facets} />} />;
  if (segments[0] === 'library' && segments[1] === 'cast' && segments.length === 3) return <CandidateDetailView key={segments[2]} candidateId={segments[2]} actor={actor} onDirtyChange={onDirtyChange} />;
  if (central && segments[0] === 'presentations' && segments[1] === 'series' && segments[3] === 'sharing' && segments.length === 4) return <ReviewSharingView seriesId={segments[2]} actor={actor} onDirtyChange={onDirtyChange} />;
  if (central && pathname === '/presentations') return <PresentationIndex actor={actor} />;
  if (central && segments[0] === 'presentations' && segments[1] === 'versions' && segments.length === 3) return <PresentationVersionView actor={actor} versionId={segments[2]} onDirtyChange={onDirtyChange} />;
  if (central && segments[0] === 'presentations' && segments[1] === 'versions' && segments[3] === 'media' && segments.length === 5) return <VersionMediaView actor={actor} versionId={segments[2]} assetId={segments[4]} />;
  if (pathname === '/settings') return <SettingsView actor={actor} onDirtyChange={onDirtyChange} />;
  if (pathname === '/processing') return <ProcessingView key={actor.id} actor={actor} onDirtyChange={onDirtyChange} />;
  const empty = globalEmpty[pathname];
  if (empty) return <><header className="page-heading"><div><h1>{pageLabel(pathname)}</h1></div></header><div className="empty-state global-empty"><span className="global-empty-icon" aria-hidden="true"><Icon name={empty.icon} /></span><h2>{empty.title}</h2><p>{empty.body}</p><span className="badge">Implementation pending</span><Link className="button" href="/projects">Open Projects<Icon name="arrow" /></Link></div></>;
  return <div className="system-state system-state-404"><span className="system-state-code" aria-hidden="true">4<span>0</span>4</span><h1>Page not found</h1><p>This address does not match a Studio page. It may be an old bookmark or a mistyped link.</p><div className="button-row"><Link className="button button-primary" href="/home">Go to Home<Icon name="arrow" /></Link><Link className="button" href="/projects">Open Projects</Link></div></div>;
}
