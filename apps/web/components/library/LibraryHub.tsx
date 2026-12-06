'use client';

import Link from 'next/link';
import { Icon, type IconName } from '../Icon';
import { RevealItem, RevealList } from '../motion/Reveal';

/** Library (owner 2026-12-06): one home for every reusable library. The Cast Library is live; the others are planned
    and shown greyed so the team can see what is coming. Planned cards are not links and do nothing when pressed. */
type Library = { key: string; name: string; icon: IconName; body: string; href?: string };
export const LIBRARIES: Library[] = [
  { key: 'cast', name: 'Cast Library', icon: 'people', href: '/library/cast', body: 'Talent across every project: facts, photos and introductions.' },
  { key: 'wardrobe', name: 'Wardrobe', icon: 'shirt', body: 'Costumes, looks and fittings.' },
  { key: 'locations', name: 'Locations', icon: 'map-pin', body: 'Scouted places, photos and access notes.' },
  { key: 'props', name: 'Props', icon: 'box', body: 'Set dressing and hero props.' },
  { key: 'crew', name: 'Crew', icon: 'crew', body: 'Heads of department and freelancers.' },
];

export function LibraryHub() {
  return <div className="library-hub">
    <header className="page-heading library-hub-head"><div><h1>Library</h1><p>Reusable material shared across every project.</p></div></header>
    <RevealList className="library-grid" label="Libraries">
      {LIBRARIES.map(library => library.href
        ? <RevealItem key={library.key} className="library-card" data-state="live">
          <Link className="library-card-hit" href={library.href}>
            <span className="library-card-icon" aria-hidden="true"><Icon name={library.icon} /></span>
            <span className="library-card-text"><strong className="library-card-name">{library.name}</strong><span>{library.body}</span></span>
            <span className="library-card-go" aria-hidden="true"><Icon name="arrow" /></span>
          </Link>
        </RevealItem>
        : <RevealItem key={library.key} className="library-card" data-state="planned">
          <div className="library-card-hit" aria-disabled="true">
            <span className="library-card-icon" aria-hidden="true"><Icon name={library.icon} /></span>
            <span className="library-card-text"><strong className="library-card-name">{library.name}</strong><span>{library.body}</span></span>
            <span className="library-card-state">Planned</span>
          </div>
        </RevealItem>)}
    </RevealList>
  </div>;
}
