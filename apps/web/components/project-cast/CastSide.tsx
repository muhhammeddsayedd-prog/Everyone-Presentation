'use client';

import type { ReactNode } from 'react';
import { useStoredChoice } from '../ui/useStoredChoice';

/** The slide editor's right-hand panel holds two views (package N): Place (the people tray: who is not on a slide yet,
 * and adding them) and Cast (everyone in the project with their slides). The choice is kept per browser. */
export type SideView = 'place' | 'cast';
const parse = (raw: unknown): SideView => raw === 'cast' ? 'cast' : 'place';

export function CastSide({ place, cast }: { place: (tabs: ReactNode) => ReactNode; cast: (tabs: ReactNode) => ReactNode }) {
  const [view, setView] = useStoredChoice<SideView>('eps.slideEditor.sideView', parse);
  const tabs = <div className="segmented pc-tabs" role="group" aria-label="Right panel">
    <button type="button" aria-pressed={view === 'place'} title="People not on a slide yet, to place on the slides" onClick={() => setView('place')}>Place</button>
    <button type="button" aria-pressed={view === 'cast'} title="Everyone in this project, with the slides they are on" onClick={() => setView('cast')}>Cast</button>
  </div>;
  return <>{view === 'cast' ? cast(tabs) : place(tabs)}</>;
}
