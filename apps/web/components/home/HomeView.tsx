'use client';

import Link from 'next/link';
import { useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { api, errorMessage, type Actor } from '../api';
import { ErrorNotice } from '../Feedback';
import { Icon, type IconName } from '../Icon';
import { KpiNumber } from '../motion/KpiNumber';
import { RevealItem, RevealList } from '../motion/Reveal';
import { CoverThumb } from '../shell/Cover';
import { useRecentWorkspaces } from '../recent-workspaces';
import { StudioTimeZone } from '../StudioTimeZone';
import { InfoTip } from '../ui/InfoTip';
import type { GlossaryKey } from '../onboarding/glossary';
import { useOnboarding } from '../onboarding/useOnboarding';
import { GettingStarted } from '../onboarding/GettingStarted';
import { useWelcomeFacts } from '../onboarding/useWelcomeFacts';
import { welcomePlan } from '../onboarding/welcome-plan';
import { JOB_KINDS, STATUS_LABELS } from '../processing-view';
import { HomeHero } from './HomeHero';
import type { HomeOverview, HomeWorkspace } from './home-types';

/* Home (cycle 12): the Studio dashboard every sign-in lands on. Highest-value first: what needs you, the pulse, where
   you left off, then guest review and processing. Every count that could not be read shows a dash, never zero. */

const REFRESH_MS = 30_000;

function useHomeOverview() {
  const [data, setData] = useState<HomeOverview | null>(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick(value => value + 1), []);
  useEffect(() => {
    const controller = new AbortController();
    api<HomeOverview>('/api/v1/home', { signal: controller.signal })
      .then(result => { setData(result.data); setError(''); })
      .catch(reason => { if (!controller.signal.aborted) setError(errorMessage(reason)); });
    return () => controller.abort();
  }, [tick]);
  useEffect(() => {
    // Running work and guest feedback change on their own: refresh while the page is visible.
    const timer = setInterval(() => { if (document.visibilityState === 'visible') reload(); }, REFRESH_MS);
    return () => clearInterval(timer);
  }, [reload]);
  return { data, error, reload };
}

export function HomeView({ actor }: { actor: Actor }) {
  const { data, error, reload } = useHomeOverview();
  const recent = useRecentWorkspaces();
  const onboarding = useOnboarding();
  const { status, value, openWelcome } = onboarding;
  const guest = actor.kind === 'external';
  // The welcome guide opens on Home, once per visit, when something is missing (welcome-plan.ts, owner 2026-12-16):
  // the first sign-in (or a reset) runs it all; later only an unconfirmed profile or, for staff, Claude not connected.
  const facts = useWelcomeFacts({ guest, enabled: status === 'ready' });
  const settled = status === 'ready' && value !== null && facts.profile.status !== 'loading' && facts.connection !== 'loading';
  const needed = settled && welcomePlan({ welcomeCompleted: value!.welcome_completed_at !== null, profile: facts.profile.value ?? 'unavailable', guest,
    connection: facts.connection, dismissedTips: value!.dismissed_tips }).open;
  const opened = useRef(false);
  useEffect(() => { if (needed && !opened.current) { opened.current = true; openWelcome(); } }, [needed, openWelcome]);
  const showChecklist = status === 'ready' && value !== null && value.checklist_dismissed_at === null;
  return <div className="home-page">
    <HomeHero actor={actor} overview={data} resume={recent[0] ?? null} />
    {error && !data && <ErrorNotice message={error} retry={reload} />}
    {showChecklist && <GettingStarted overview={data} recentCount={recent.length} guest={guest} />}
    <div className="home-grid home-grid-top">
      <NeedsYou overview={data} />
      <Pulse overview={data} />
    </div>
    <ContinueWorking overview={data} />
    <div className="home-grid home-grid-bottom">
      <GuestReview overview={data} />
      <Processing overview={data} />
    </div>
  </div>;
}

function SectionHead({ title, term, action, id }: { title: string; term: GlossaryKey; action?: ReactNode; id: string }) {
  return <header className="home-section-head"><h2><span id={id}>{title}</span><InfoTip term={term} /></h2>{action}</header>;
}

function Skeleton({ rows = 3 }: { rows?: number }) {
  return <ul className="home-skeleton" aria-hidden="true">{Array.from({ length: rows }, (_, index) => <li key={index} />)}</ul>;
}

function Unavailable({ children }: { children: ReactNode }) {
  return <p className="home-unavailable"><Icon name="lock" /><span>{children}</span></p>;
}

const TONE_ICON: Record<HomeOverview['attention'][number]['tone'], IconName> = { danger: 'alert', warning: 'clock', info: 'info' };

function NeedsYou({ overview }: { overview: HomeOverview | null }) {
  const items = overview?.attention ?? [];
  return <section className="home-card home-needs" aria-labelledby="home-needs-title">
    <SectionHead id="home-needs-title" title="Needs you now" term="needs-you" action={items.length > 0 ? <span className="home-count-chip">{items.length}</span> : undefined} />
    {!overview ? <Skeleton rows={4} /> : items.length ? <RevealList className="home-needs-list" label="Needs you now">{items.map((item, index) =>
      <RevealItem key={`${item.kind}-${item.href}-${index}`}>
        <Link className="home-need" href={item.href} data-tone={item.tone}>
          <span className="home-need-icon" aria-hidden="true"><Icon name={TONE_ICON[item.tone]} /></span>
          <span className="home-need-text"><strong>{item.title}</strong>{item.project_name && <span dir="auto" title={item.project_name}>{item.project_name}</span>}</span>
          <Icon name="arrow" className="home-need-go" />
        </Link>
      </RevealItem>)}</RevealList>
      : <div className="home-clear"><span className="home-clear-mark" aria-hidden="true"><Icon name="check" /></span><div><strong>Nothing waiting on you.</strong><p>New work, unclear roles and guest feedback show up here.</p></div></div>}
    {overview && (!overview.available.jobs || !overview.available.sharing) && <Unavailable>Processing and guest review are read from the central Everyone workspace; they are not available here.</Unavailable>}
  </section>;
}

const PULSE: { key: keyof HomeOverview['pulse']; label: string; term: GlossaryKey; href: string }[] = [
  { key: 'projects', label: 'Projects', term: 'projects', href: '/projects' },
  { key: 'open_slots', label: 'Open slots', term: 'open-slots', href: '/projects' },
  { key: 'unreviewed_candidates', label: 'Not reviewed', term: 'unreviewed', href: '/library/cast' },
  { key: 'ready_versions', label: 'Ready presentations', term: 'ready-versions', href: '/presentations' },
  { key: 'active_links', label: 'Guest links live', term: 'active-links', href: '/presentations' },
  { key: 'jobs_running', label: 'Processing now', term: 'jobs-running', href: '/processing' },
];

function Pulse({ overview }: { overview: HomeOverview | null }) {
  return <section className="home-card home-pulse" aria-labelledby="home-pulse-title">
    <SectionHead id="home-pulse-title" title="Pulse" term="pulse" />
    <dl className="home-stats">{PULSE.map(item => { const value = overview?.pulse[item.key] ?? null;
      return <div key={item.key} className="home-stat">
        <dt><Link href={item.href}>{item.label}</Link><InfoTip term={item.term} /></dt>
        <dd>{!overview ? <span className="home-stat-wait" aria-label="Loading" /> : value === null ? <span className="home-stat-unknown" title="Not available">—<span className="sr-only">Not available</span></span> : <KpiNumber value={value} />}</dd>
      </div>; })}</dl>
  </section>;
}

function LaneBar({ lanes }: { lanes: NonNullable<HomeWorkspace['lanes']> }) {
  const total = Math.max(lanes.shortlist, 1);
  const parts: { key: string; label: string; value: number | null }[] = [
    { key: 'shortlist', label: 'Selection', value: lanes.shortlist }, { key: 'selection', label: 'Shortlist', value: lanes.selection }, { key: 'final', label: 'Final', value: lanes.final }];
  return <div className="home-lanes">
    <div className="home-lane-track" aria-hidden="true">{parts.map(part => <span key={part.key} data-lane={part.key} style={{ width: `${part.value === null ? 0 : Math.round((part.value / total) * 100)}%` }} />)}</div>
    <dl>{parts.map(part => <div key={part.key} data-lane={part.key}><dt>{part.label}</dt><dd>{part.value ?? '—'}</dd></div>)}</dl>
  </div>;
}

function relative(value: string, timeZone: string) {
  const minutes = Math.round((Date.now() - Date.parse(value)) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days} ${days === 1 ? 'day' : 'days'} ago`;
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone }).format(new Date(value));
}

function ContinueWorking({ overview }: { overview: HomeOverview | null }) {
  const timeZone = useContext(StudioTimeZone);
  const items = overview?.workspaces ?? [];
  return <section className="home-continue" aria-labelledby="home-continue-title">
    <SectionHead id="home-continue-title" title="Continue where you left off" term="continue" action={<Link className="button button-small" href="/projects">All projects<Icon name="arrow" /></Link>} />
    {!overview ? <div className="home-continue-row"><Skeleton rows={3} /></div> : items.length ? <RevealList className="home-continue-row" label="Recent workspaces">{items.slice(0, 6).map((item, index) =>
      <RevealItem key={item.id} className={`home-workspace notched${index === 0 ? ' card-newest' : ''}`}>
        <span className="notched-corner"><Link className="notched-go" href={item.href} aria-label={`Open ${item.project_name}`} data-tip="Open workspace"><Icon name="arrow" /></Link></span>
        <Link className="home-workspace-cover" href={item.href} tabIndex={-1} aria-hidden="true"><CoverThumb title={item.project_name} subtitle={`${item.active_output[0].toUpperCase()}${item.active_output.slice(1)}`} client={item.client_name} /></Link>
        <div className="home-workspace-body">
          <h3 dir="auto"><Link href={item.href}>{item.project_name}</Link></h3>
          <p><span dir="auto">{item.client_name ?? 'Client not provided'}</span> · {relative(item.updated_at, timeZone)}</p>
          {item.lanes ? <LaneBar lanes={item.lanes} /> : <p className="home-muted small">Lane counts not available.</p>}
          <div className="home-workspace-flags">
            {item.open_slots ? <span className="badge">{item.open_slots} open {item.open_slots === 1 ? 'slot' : 'slots'}</span> : null}
            {item.latest_ready.length > 0 && <span className="badge badge-dot badge-ok">v{Math.max(...item.latest_ready.map(ready => ready.version_no))} ready</span>}
          </div>
        </div>
      </RevealItem>)}</RevealList>
      : <div className="empty-state home-empty"><Icon name="projects" /><h3>No casting workspace yet</h3><p>Open a project and start casting. It appears here with its presentations.</p><Link className="button button-primary" href="/projects">Open Projects<Icon name="arrow" /></Link></div>}
  </section>;
}

function FeedbackBar({ counts }: { counts: NonNullable<HomeOverview['links'][number]['feedback']> }) {
  const total = counts.preferred + counts.maybe + counts.not_preferred;
  if (!total && !counts.comment_count) return <p className="home-muted small">No guest feedback yet.</p>;
  const width = (value: number) => `${total ? Math.round((value / total) * 100) : 0}%`;
  return <div className="home-feedback">
    {total > 0 && <div className="home-feedback-track" aria-hidden="true"><span data-pref="preferred" style={{ width: width(counts.preferred) }} /><span data-pref="maybe" style={{ width: width(counts.maybe) }} /><span data-pref="not" style={{ width: width(counts.not_preferred) }} /></div>}
    <p className="small"><span>{counts.preferred} preferred</span> · <span>{counts.maybe} maybe</span> · <span>{counts.not_preferred} not preferred</span>{counts.comment_count > 0 && <> · <span>{counts.comment_count} {counts.comment_count === 1 ? 'comment' : 'comments'}{counts.unresolved_count ? ` (${counts.unresolved_count} open)` : ''}</span></>}</p>
  </div>;
}

function GuestReview({ overview }: { overview: HomeOverview | null }) {
  const links = overview?.links ?? [];
  return <section className="home-card" aria-labelledby="home-guests-title">
    <SectionHead id="home-guests-title" title="Guest review" term="guest-links" action={<Link className="button button-small button-quiet" href="/presentations">Presentations<Icon name="arrow" /></Link>} />
    {!overview ? <Skeleton /> : !overview.available.sharing ? <Unavailable>Guest review links live in the central Everyone workspace.</Unavailable>
      : links.length ? <ul className="home-links">{links.map(link => <li key={link.id}>
        <Link className="home-link" href={link.href}>
          <span className="home-link-head"><strong dir="auto">{link.label}</strong><span className={`badge${link.expires_in_days !== null && link.expires_in_days <= 7 ? ' badge-warn' : ''}`}>{link.expires_in_days === null ? 'Never expires' : link.expires_in_days === 0 ? 'Expires today' : `${link.expires_in_days} ${link.expires_in_days === 1 ? 'day' : 'days'} left`}</span></span>
          {link.feedback ? <FeedbackBar counts={link.feedback} /> : <p className="home-muted small">{link.latest_ready_version_id ? 'Feedback not available.' : 'No ready version yet.'}</p>}
        </Link></li>)}</ul>
      : <div className="home-quiet"><Icon name="share" /><p>No guest links are live. Share a ready presentation from its Share mode.</p></div>}
  </section>;
}

function Processing({ overview }: { overview: HomeOverview | null }) {
  const jobs = overview?.jobs ?? [];
  return <section className="home-card" aria-labelledby="home-jobs-title">
    <SectionHead id="home-jobs-title" title="Processing" term="processing" action={<Link className="button button-small button-quiet" href="/processing">All jobs<Icon name="arrow" /></Link>} />
    {!overview ? <Skeleton /> : !overview.available.jobs ? <Unavailable>Processing runs in the central Everyone workspace.</Unavailable>
      : jobs.length ? <ul className="home-jobs">{jobs.map(job => { const total = job.progress_total; const percent = total ? Math.round((job.progress_completed / total) * 100) : null;
        return <li key={job.id}><Link className="home-job" href={job.href} data-status={job.status}>
          <span className="home-job-head"><strong>{Object.hasOwn(JOB_KINDS, job.kind) ? JOB_KINDS[job.kind as keyof typeof JOB_KINDS] : 'Processing'}</strong><span className={`badge${job.status === 'failed' ? ' badge-bad' : job.status === 'waiting_for_input' ? ' badge-warn' : ' badge-dot badge-info'}`}>{STATUS_LABELS[job.status]}</span></span>
          {job.status !== 'failed' && <span className="home-job-track" aria-hidden="true"><span style={{ width: percent === null ? undefined : `${percent}%` }} data-indeterminate={percent === null || undefined} /></span>}
          {percent !== null && job.status !== 'failed' && <span className="small home-muted">{job.progress_completed} of {total}</span>}
        </Link></li>; })}</ul>
      : <div className="home-quiet"><Icon name="processing" /><p>Nothing is processing. Uploads and generation show progress here.</p></div>}
  </section>;
}
