'use client';

import Link from 'next/link';
import { useReducedMotion } from 'motion/react';
import { useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import type { FolderColor, FolderPresentation, FolderSearchState, ProjectTeam } from '@eps/domain';
import { Icon } from '../Icon';
import { FolderTeam } from './FolderTeam';

/* A project (or group) drawn as a folder, after React Bits "Folder" (flap mode, solid), ported to CSS transforms with
 * no new dependency (scoped owner exception 2026-12-05, see motion/README.md). The folder stands alone (owner
 * 2026-12-05, second pass): its name is on the tab, its status, name, client and count are on the flap, and every text
 * scales with the folder (container query units), so it stays readable at any card size. Hover or focus opens the flap
 * and the papers rise and fan out; the paper under the pointer lifts. While a search runs a matching folder comes forward
 * with one soft pulse and its matching papers rise higher with a small arrow pointing up; other folders dim in place.
 * Reduced motion: no tilt, pulse or bobbing; states change at once and highlights stay as outlines.
 * The project's team (owner 2026-12-06) sits in a column on the right edge of the flap: see FolderTeam. */

export const LANE_LABEL: Record<FolderPresentation['output_type'], string> = { shortlist: 'Shortlist', selection: 'Selection', final: 'Final' };
const SHOWN = 3;

export type FolderPaper = { id: string; title: string; label: string; meta: string; href: string | null; action?: string };

/** Papers of a project: each opens the casting workspace on that presentation's lane, ready for manual edits. */
export function presentationPapers(presentations: readonly FolderPresentation[], projectId: string, workspaceId: string | null): FolderPaper[] {
  return presentations.map(item => ({ id: item.id, title: item.title, label: LANE_LABEL[item.output_type],
    meta: item.latest_ready_version_no ? `v${item.latest_ready_version_no}` : 'Not generated yet',
    href: workspaceId ? `/projects/${encodeURIComponent(projectId)}/casting/${encodeURIComponent(workspaceId)}/${item.output_type}` : null,
    action: 'in the workspace' }));
}

/** Splits `text` around case-insensitive matches of `term` so they can be marked. */
export function Highlight({ text, term }: { text: string; term: string }) {
  const needle = term.trim().toLocaleLowerCase();
  if (!needle) return <>{text}</>;
  const lower = text.toLocaleLowerCase(); const parts: ReactNode[] = []; let at = 0; let found = lower.indexOf(needle);
  while (found >= 0) {
    if (found > at) parts.push(text.slice(at, found));
    parts.push(<mark key={found} className="pf-mark">{text.slice(found, found + needle.length)}</mark>);
    at = found + needle.length; found = lower.indexOf(needle, at);
  }
  if (at < text.length) parts.push(text.slice(at));
  return <>{parts}</>;
}

export function ProjectFolder({ name, tab, client, status, count, color, papers, total, search = 'none', hits, term = '', size = 'card', kind = 'project',
  emptyLabel = 'No presentations yet', onOpen, onKeyDown, openLabel, selected, logo = null, open = false, team = null }: {
  name: string; /** Text on the tab (the project or group name). */ tab: string; client: string | null; status: string; /** "3 presentations" */ count: string;
  color: FolderColor; papers: readonly FolderPaper[]; total: number;
  search?: FolderSearchState; /** Paper ids that match the search. */ hits?: ReadonlySet<string>; term?: string;
  size?: 'card' | 'mini' | 'hero'; kind?: 'project' | 'group'; emptyLabel?: string;
  /** Keeps the flap open and the papers fanned (the project overview's hero folder). */ open?: boolean;
  /** When set, the flap is a button. Its clicks bubble to the folder card, which selects (Ctrl/Shift aware). */ onOpen?: () => void; onKeyDown?: (event: KeyboardEvent<HTMLButtonElement>) => void;
  openLabel?: string; selected?: boolean;
  /** The linked client's saved logo (media id). Drawn where the Everyone wordmark used to be; nothing when absent or unreadable. */ logo?: string | null;
  /** The project's team: faces on the right edge of the flap (projects only, not at mini size). */ team?: ProjectTeam | null;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const [brokenLogo, setBrokenLogo] = useState<string | null>(null);
  const showLogo = kind === 'project' && logo !== null && brokenLogo !== logo;
  const still = useReducedMotion() === true;
  // Matching papers first, then the rest, three drawn.
  const ordered = hits?.size ? [...papers.filter(paper => hits.has(paper.id)), ...papers.filter(paper => !hits.has(paper.id))] : [...papers];
  const shown = ordered.slice(0, SHOWN); const more = Math.max(0, total - shown.length);
  const interactive = size !== 'mini';
  const mark = search === 'match' ? term : '';
  const showTeam = kind === 'project' && interactive && Boolean(team?.total);
  function tilt(event: PointerEvent<HTMLDivElement>) {
    if (still || event.pointerType !== 'mouse' || !stage.current) return;
    const box = stage.current.getBoundingClientRect();
    const x = (event.clientX - box.left) / box.width - 0.5; const y = (event.clientY - box.top) / box.height - 0.5;
    stage.current.style.setProperty('--pf-rx', `${(-y * 5).toFixed(2)}deg`); stage.current.style.setProperty('--pf-ry', `${(x * 7).toFixed(2)}deg`);
  }
  function untilt() { stage.current?.style.removeProperty('--pf-rx'); stage.current?.style.removeProperty('--pf-ry'); }
  const face = <span className="pf-face" aria-hidden="true">
    <span className="pf-status"><span className="pf-status-dot" />{status}</span>
    <span className="pf-name" dir="auto"><Highlight text={name} term={mark} />.</span>
    <span className="pf-foot"><span className="pf-client" dir="auto">{kind === 'group' ? <span className="pf-count">{count}</span>
      : <>{client === null ? 'No client linked' : <Highlight text={client} term={mark} />}<span className="pf-count"> · {count}</span></>}</span>
      {showLogo && logo && <img className="pf-logo" src={`/api/v1/media/${encodeURIComponent(logo)}/content`} alt="" loading="lazy" decoding="async" onError={() => setBrokenLogo(logo)} />}</span>
    {papers.length === 0 && interactive && <span className="pf-empty">{emptyLabel}</span>}
  </span>;
  return <div className={`pf pf-${size} pf-kind-${kind}`} data-color={color} data-search={search} data-selected={selected || undefined} data-empty={papers.length === 0 || undefined} data-open={open || undefined} data-team={showTeam || undefined}>
    <div ref={stage} className="pf-stage" onPointerMove={tilt} onPointerLeave={untilt} style={{ '--pf-count': shown.length } as CSSProperties}>
      {/* The back and its tab are one outline (the stage is always 16:11, so the curves never stretch). */}
      <svg className="pf-back" viewBox="0 0 160 110" preserveAspectRatio="none" aria-hidden="true" focusable="false">
        <path d="M0 7Q0 0 7 0H84C89 0 91.5 1.2 94 4.4L99.6 11.4C101.6 13.4 103.4 14 106.5 14H146Q160 14 160 28V96Q160 110 146 110H14Q0 110 0 96Z" />
      </svg>
      <span className="pf-tab" aria-hidden="true"><span className="pf-tab-text" dir="auto"><Highlight text={tab} term={mark} /></span></span>
      <ul className="pf-papers" aria-label={interactive ? (kind === 'group' ? `Projects in ${name}` : `Presentations in ${name}`) : undefined} aria-hidden={interactive ? undefined : true}>
        {shown.map((paper, index) => { const hit = hits?.has(paper.id) ?? false;
          const body = <>
            {hit && <span className="pf-point" aria-hidden="true"><Icon name="arrow-up" /></span>}
            <span className="pf-paper-label">{paper.label}</span>
            <span className="pf-paper-title" dir="auto"><Highlight text={paper.title} term={hit ? term : ''} /></span>
            <span className="pf-paper-meta">{paper.meta}</span>
            <span className="pf-paper-lines" aria-hidden="true"><i /><i /><i /></span>
          </>;
          return <li key={paper.id} className="pf-paper" data-i={index} data-of={shown.length} data-hit={hit || undefined}>
            {interactive && paper.href ? <Link className="pf-paper-face" href={paper.href} draggable={false}
              aria-label={`Open ${paper.title}${paper.meta.startsWith('v') ? ` ${paper.meta}` : ''} ${paper.action ?? ''}${hit ? ' (matches the search)' : ''}`.replace(/\s+/gu, ' ').trim()}>{body}</Link>
              : <span className="pf-paper-face">{body}</span>}
          </li>; })}
      </ul>
      {more > 0 && <span className="pf-more" aria-hidden="true">+{more}</span>}
      {interactive && onOpen ? <button type="button" className="pf-front" data-folder-focus onKeyDown={onKeyDown} aria-pressed={selected}>
        <span className="sr-only">{openLabel ?? `Show details for ${name}`}</span>{face}
      </button> : <div className="pf-front" aria-hidden="true">{face}</div>}
      {showTeam && <FolderTeam team={team} projectName={name} />}
      {search === 'match' && !still && <span className="pf-pulse" aria-hidden="true" />}
    </div>
  </div>;
}
