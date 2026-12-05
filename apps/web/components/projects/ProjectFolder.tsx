'use client';

import Link from 'next/link';
import { useReducedMotion } from 'motion/react';
import { useRef, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import type { FolderColor, FolderPresentation, FolderSearchState } from '@eps/domain';
import { Icon } from '../Icon';

/* A project (or group) drawn as a folder, after React Bits "Folder" (flap mode, solid), ported to CSS transforms with
 * no new dependency (scoped owner exception 2026-12-05, see motion/README.md). Hover or focus opens the flap and the
 * papers rise and fan out; the paper under the pointer lifts. While a search runs a matching folder comes forward with
 * one soft pulse and its matching papers rise higher with a small arrow pointing up; other folders dim in place.
 * Reduced motion: no tilt, pulse or bobbing; states change at once and highlights stay as outlines. */

export const LANE_LABEL: Record<FolderPresentation['output_type'], string> = { shortlist: 'Shortlist', selection: 'Selection', final: 'Final' };
const SHOWN = 3;

export type FolderPaper = { id: string; title: string; label: string; meta: string; href: string | null };

export function presentationPapers(presentations: readonly FolderPresentation[]): FolderPaper[] {
  return presentations.map(item => ({ id: item.id, title: item.title, label: LANE_LABEL[item.output_type],
    meta: item.latest_ready_version_no ? `v${item.latest_ready_version_no}` : 'Not generated yet',
    href: item.latest_ready_version_id ? `/presentations/versions/${encodeURIComponent(item.latest_ready_version_id)}` : null }));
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

export function ProjectFolder({ name, client, status, color, papers, total, search = 'none', hits, term = '', size = 'card', kind = 'project', emptyLabel = 'No presentations yet', onOpen, openLabel, selected }: {
  name: string; client: string | null; status: string; color: FolderColor;
  papers: readonly FolderPaper[]; total: number;
  search?: FolderSearchState; /** Paper ids that match the search. */ hits?: ReadonlySet<string>; term?: string;
  size?: 'card' | 'mini'; kind?: 'project' | 'group'; emptyLabel?: string;
  /** The front flap: opens the details (projects) or the group. */ onOpen?: () => void; openLabel?: string; selected?: boolean;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const still = useReducedMotion() === true;
  // Matching papers first, then the rest, three drawn.
  const ordered = hits?.size ? [...papers.filter(paper => hits.has(paper.id)), ...papers.filter(paper => !hits.has(paper.id))] : [...papers];
  const shown = ordered.slice(0, SHOWN); const more = Math.max(0, total - shown.length);
  const interactive = size === 'card';
  function tilt(event: PointerEvent<HTMLDivElement>) {
    if (still || event.pointerType !== 'mouse' || !stage.current) return;
    const box = stage.current.getBoundingClientRect();
    const x = (event.clientX - box.left) / box.width - 0.5; const y = (event.clientY - box.top) / box.height - 0.5;
    stage.current.style.setProperty('--pf-rx', `${(-y * 5).toFixed(2)}deg`); stage.current.style.setProperty('--pf-ry', `${(x * 7).toFixed(2)}deg`);
  }
  function untilt() { stage.current?.style.removeProperty('--pf-rx'); stage.current?.style.removeProperty('--pf-ry'); }
  return <div className={`pf pf-${size} pf-kind-${kind}`} data-color={color} data-search={search} data-selected={selected || undefined} data-empty={papers.length === 0 || undefined}>
    <div ref={stage} className="pf-stage" onPointerMove={tilt} onPointerLeave={untilt} style={{ '--pf-count': shown.length } as CSSProperties}>
      <div className="pf-back" aria-hidden="true"><span className="pf-tab"><span>{kind === 'group' ? 'Group' : 'Project'}</span></span></div>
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
            {interactive && paper.href ? <Link className="pf-paper-face" href={paper.href} aria-label={`Open ${paper.title}${paper.meta.startsWith('v') ? ` ${paper.meta}` : ''}${hit ? ' (matches the search)' : ''}`}>{body}</Link>
              : <span className="pf-paper-face" aria-disabled={interactive && kind === 'project' ? true : undefined} title={interactive && kind === 'project' && !paper.href ? `${paper.title}: not generated yet` : undefined}>{body}</span>}
          </li>; })}
      </ul>
      {more > 0 && <span className="pf-more" aria-hidden="true">+{more}</span>}
      {interactive && onOpen ? <button type="button" className="pf-front" onClick={onOpen} aria-pressed={selected}>
        <span className="sr-only">{openLabel ?? `Show details for ${name}`}</span><FrontFace name={name} client={client} status={status} kind={kind} empty={papers.length === 0 ? emptyLabel : null} term={search === 'match' ? term : ''} />
      </button> : <div className="pf-front" aria-hidden="true"><FrontFace name={name} client={client} status={status} kind={kind} empty={null} term="" /></div>}
      {search === 'match' && !still && <span className="pf-pulse" aria-hidden="true" />}
    </div>
  </div>;
}

function FrontFace({ name, client, status, kind, empty, term }: { name: string; client: string | null; status: string; kind: 'project' | 'group'; empty: string | null; term: string }) {
  return <span className="pf-face" aria-hidden="true">
    <span className="pf-status"><span className="pf-status-dot" aria-hidden="true" />{status}</span>
    <span className="pf-name" dir="auto"><Highlight text={name} term={term} />.</span>
    <span className="pf-foot"><span className="pf-client" dir="auto">{kind === 'group' ? client : <Highlight text={client ?? 'No client linked'} term={term} />}</span>
      <img className="pf-wordmark" src="/brand/everyone-logotype.svg" alt="" aria-hidden="true" /></span>
    {empty && <span className="pf-empty">{empty}</span>}
  </span>;
}
