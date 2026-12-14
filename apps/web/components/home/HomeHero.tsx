'use client';

import Link from 'next/link';
import { useContext } from 'react';
import type { Actor } from '../api';
import { Icon } from '../Icon';
import { useThemed } from '../theme/theme';
import DotGrid from '../ui/DotGrid';
import { StudioTimeZone } from '../StudioTimeZone';
import type { RecentWorkspace } from '../recent-workspaces';
import type { HomeOverview } from './home-types';
import { firstName } from './format';

/* The one signature moment on Home (owner decision 2026-12-03): the sign-in stage's DotGrid behind the greeting,
   and the name drawn once in a green sweep. Everything else on Home stays quiet. Under reduced motion the dots
   stand still and the name is plain green. */

function partOfDay(timeZone: string) {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone }).format(new Date()));
  return hour < 5 ? 'Good evening' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
}

/** One calm sentence from the overview; never invents a number it could not read. */
export function heroSummary(overview: HomeOverview | null) {
  if (!overview) return 'Gathering your projects…';
  const parts: string[] = [];
  const waiting = overview.attention.length;
  parts.push(waiting ? `${waiting} ${waiting === 1 ? 'thing needs' : 'things need'} you` : 'Nothing is waiting on you');
  if (overview.pulse.jobs_running) parts.push(`${overview.pulse.jobs_running} processing`);
  if (overview.pulse.active_links) parts.push(`${overview.pulse.active_links} guest ${overview.pulse.active_links === 1 ? 'link' : 'links'} live`);
  return `${parts.join(' · ')}.`;
}

export function HomeHero({ actor, overview, resume }: { actor: Actor; overview: HomeOverview | null; resume: RecentWorkspace | null }) {
  const timeZone = useContext(StudioTimeZone);
  // Home renders only after the signed-in session loaded in the browser, so the clock is the viewer's own.
  const now = { greeting: partOfDay(timeZone), date: new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone }).format(new Date()) };
  const canCreate = actor.capabilities?.includes('projects.write') === true;
  // The dot field follows the theme: graphite dots and a green glow on black; paper-grey dots and deep green on light.
  const dots = useThemed({ dark: { base: '#3a3a40', active: '#00cd6d', glow: 0.5 }, light: { base: '#d4d4ce', active: '#176e45', glow: 0.15 } });
  return <section className="home-hero" aria-labelledby="home-hero-title">
    <div className="home-hero-stage" aria-hidden="true">
      <DotGrid className="home-hero-dots" dotSize={2.5} gap={24} baseColor={dots.base} activeColor={dots.active} proximity={140} strength={0.7}
        shockRadius={220} shockStrength={3} glow={dots.glow} swell={0.7} fade={0.65} />
      <div className="home-hero-glow" />
    </div>
    <div className="home-hero-content">
      <p className="home-hero-date">{now.date}</p>
      <h1 id="home-hero-title" className="home-hero-title">
        <span>{now.greeting},</span>{' '}
        <span className="home-hero-name" dir="auto">{firstName(actor.name)}.</span>
      </h1>
      <p className="home-hero-summary" role="status" aria-live="polite">{heroSummary(overview)}</p>
      <div className="home-hero-actions">
        {resume ? <Link className="button button-primary home-hero-resume" href={resume.href}><span>Resume <span className="home-hero-resume-name" dir="auto">{resume.name}</span></span><Icon name="arrow" /></Link>
          : <Link className="button button-primary" href="/projects">Open Projects<Icon name="arrow" /></Link>}
        {canCreate && resume && <Link className="button home-hero-ghost" href="/projects">New project<Icon name="plus" /></Link>}
        {actor.kind !== 'external' && <Link className="button home-hero-ghost" href="/library">Library<Icon name="library" /></Link>}
      </div>
    </div>
  </section>;
}
