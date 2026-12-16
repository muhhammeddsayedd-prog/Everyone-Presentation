'use client';

import Link from 'next/link';
import type { CSSProperties } from 'react';
import { useRouter } from 'next/navigation';
import { Icon } from '../Icon';
import { InfoTip } from '../ui/InfoTip';
import type { HomeOverview } from '../home/home-types';
import { useOnboarding } from './useOnboarding';
import { ClaudeMark } from '../claude/ClaudeMark';
import { useClaudeConnection } from '../claude/useClaudeConnection';

/* Home's getting-started checklist. Steps tick themselves from what the Studio can see (a workspace exists, people
   are placed, a version is ready, a guest link is live); the tutorial step ticks when the tutorial is finished.
   A count the Studio cannot read leaves its step open rather than guessing. */

type Item = { key: string; title: string; text: string; done: boolean; href?: string; action?: () => void; actionLabel: string; mark?: boolean };

export function checklistItems(overview: HomeOverview | null, recentCount: number, tours: Record<string, string | undefined>) {
  const workspaces = overview?.workspaces ?? [];
  const first = workspaces[0]?.href;
  const anyOf = (test: (item: HomeOverview['workspaces'][number]) => boolean) => workspaces.some(test);
  return {
    open: recentCount > 0 || workspaces.length > 0,
    roles: anyOf(item => (item.open_slots ?? 0) + (item.lanes?.shortlist ?? 0) > 0),
    cast: anyOf(item => (item.lanes?.shortlist ?? 0) > 0),
    generate: anyOf(item => item.latest_ready.length > 0),
    share: (overview?.pulse.active_links ?? 0) > 0,
    tour: Boolean(tours.workspace),
    first,
  };
}

export function GettingStarted({ overview, recentCount, guest = false }: { overview: HomeOverview | null; recentCount: number; guest?: boolean }) {
  const { value, update, startTour, openClaude } = useOnboarding();
  // c18: staff connect Claude once; the step ticks from the Studio's own check (m81). Guests have no Claude step yet.
  const { connected } = useClaudeConnection({ enabled: !guest });
  const router = useRouter();
  const state = checklistItems(overview, recentCount, value?.tours ?? {});
  const workspace = state.first ?? '/projects';
  const items: Item[] = [
    { key: 'open', title: 'Open a project', text: 'Pick a central project and start its casting workspace.', done: state.open, href: '/projects', actionLabel: 'Projects' },
    { key: 'roles', title: 'Add roles from the brief', text: 'Upload the specs; roles and slots are drafted for you to check.', done: state.roles, href: workspace, actionLabel: 'Open workspace' },
    { key: 'cast', title: 'Place people on a role', text: guest ? 'Upload audition videos or choose people already in the project.' : 'Upload audition videos or choose people from the Cast Library.', done: state.cast, href: workspace, actionLabel: 'Add people' },
    { key: 'generate', title: 'Generate a presentation', text: 'Save a version and download it as PDF or PowerPoint.', done: state.generate, href: workspace, actionLabel: 'Generate' },
    { key: 'share', title: 'Share a guest review link', text: 'Send the client a link; their feedback comes back here.', done: state.share, href: workspace, actionLabel: 'Share' },
    { key: 'tour', title: 'Take the workspace tour', text: 'Two minutes on the slide editor, the lanes and sharing.', done: state.tour, actionLabel: 'Start tour',
      action: state.first ? () => { router.push(workspace); startTour('workspace'); } : undefined, href: state.first ? undefined : '/projects' },
    ...(guest ? [] : [{ key: 'claude', title: 'Connect Claude', text: 'Add the Studio to your Claude once; then Claude builds presentations with you.', done: connected,
      action: openClaude, actionLabel: 'Connect', mark: true } satisfies Item]),
  ];
  const done = items.filter(item => item.done).length;
  const next = items.find(item => !item.done);
  const ratio = done / items.length;
  return <section className="home-card home-checklist" aria-labelledby="home-checklist-title">
    <header className="home-checklist-head">
      <div className="home-ring" role="img" aria-label={`${done} of ${items.length} steps done`} style={{ '--ratio': ratio } as CSSProperties}>
        <svg viewBox="0 0 44 44" aria-hidden="true"><circle cx="22" cy="22" r="19" /><circle cx="22" cy="22" r="19" pathLength={100} strokeDasharray={`${Math.round(ratio * 100)} 100`} /></svg>
        <span aria-hidden="true">{done}/{items.length}</span>
      </div>
      <div className="home-checklist-title">
        <h2><span id="home-checklist-title">{done === items.length ? 'You are all set' : 'Getting started'}</span><InfoTip term="checklist" /></h2>
        <p>{done === items.length ? 'Every step is done. You can hide this list.' : next ? `Next: ${next.title.toLowerCase()}.` : ''}</p>
      </div>
      <button type="button" className="button button-small button-quiet" onClick={() => void update({ checklist_dismissed: true })}>Hide checklist</button>
    </header>
    <ol className="home-steps">{items.map(item => <li key={item.key} data-done={item.done || undefined} data-next={item === next || undefined}>
      <span className="home-step-mark" aria-hidden="true">{item.done ? <Icon name="check" /> : item.mark ? <ClaudeMark size={14} /> : null}</span>
      <span className="home-step-text"><strong>{item.title}<span className="sr-only">{item.done ? ' (done)' : ' (to do)'}</span></strong><span>{item.text}</span></span>
      {!item.done && (item.action ? <button type="button" className="button button-small" onClick={item.action}>{item.actionLabel}</button>
        : item.href ? <Link className="button button-small" href={item.href}>{item.actionLabel}</Link> : null)}
    </li>)}</ol>
  </section>;
}
