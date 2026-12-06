'use client';

import Link from 'next/link';
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { personInitials, teamFaces, type ProjectTeam, type TeamPerson } from '@eps/domain/project-teams';
import { personHref, personPhotoUrl } from './project-teams';
import './FolderTeam.css';

/* The project's team on the folder front (owner 2026-12-06): a column of at most two circles on the right edge. Two
 * people or fewer: each face. More: the creator's face and a "+N" circle for everyone else. Hovering or focusing a face
 * shows the name; clicking opens that person's profile (view only). "+N" opens a small list of the others, each a link
 * to their profile. The column is a sibling of the flap with the same box and tilt, so the links never sit inside the
 * flap's button; clicks on it never choose the folder (the card ignores clicks from links and `.menu-anchor`). */

export function PersonFace({ person, className }: { person: Pick<TeamPerson, 'principal_id' | 'name' | 'has_photo' | 'photo_version'>; className?: string }) {
  const url = personPhotoUrl(person);
  const [failed, setFailed] = useState<string | null>(null);
  return <span className={`pf-face-img${className ? ` ${className}` : ''}`} aria-hidden="true">
    {url && failed !== url ? <img src={url} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setFailed(url)} />
      : <span className="pf-face-initials">{personInitials(person.name)}</span>}
  </span>;
}

export function FolderTeam({ team, projectName }: { team: ProjectTeam | null; projectName: string }) {
  if (!team || team.total === 0) return null;
  const { faces, more, moreCount } = teamFaces(team);
  if (!faces.length) return null;
  return <div className="pf-team" data-count={faces.length + (moreCount ? 1 : 0)} role="group" aria-label={`Team of ${projectName}`}>
    {faces.map(person => <Link key={person.principal_id} className="pf-team-face" href={personHref(person.principal_id)} draggable={false}
      aria-label={`${person.name}${team.creator?.principal_id === person.principal_id ? ', created this project' : ''}: view profile`}
      onClick={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}>
      <PersonFace person={person} />
      <span className="pf-team-tip" aria-hidden="true">{person.name}{team.creator?.principal_id === person.principal_id && <small>Created this project</small>}</span>
    </Link>)}
    {moreCount > 0 && <MoreFaces people={more} count={moreCount} projectName={projectName} />}
  </div>;
}

function MoreFaces({ people, count, projectName }: { people: TeamPerson[]; count: number; projectName: string }) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<CSSProperties | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const hidden = count - people.length;
  const preview = people.slice(0, 5).map(person => person.name).join(', ') + (count > 5 ? '…' : '');
  // The list is portalled and fixed to the viewport beside the circle, so the folder's 3D tilt never clips or skews it.
  useLayoutEffect(() => {
    if (!open || !button.current || !box.current) { setPlace(null); return; }
    const anchor = button.current.getBoundingClientRect(); const size = box.current.getBoundingClientRect(); const edge = 8; const gap = 8;
    const left = anchor.left - gap - size.width >= edge ? anchor.left - gap - size.width : Math.min(window.innerWidth - edge - size.width, anchor.right + gap);
    const top = Math.max(edge, Math.min(anchor.top + anchor.height / 2 - size.height / 2, window.innerHeight - edge - size.height));
    setPlace({ position: 'fixed', left: Math.max(edge, left), top, maxHeight: `${window.innerHeight - 2 * edge}px` });
  }, [open]);
  useEffect(() => {
    if (!open) return;
    function outside(event: MouseEvent) { if (!box.current?.contains(event.target as Node) && !button.current?.contains(event.target as Node)) setOpen(false); }
    function away() { setOpen(false); }
    document.addEventListener('mousedown', outside); window.addEventListener('resize', away); window.addEventListener('scroll', away, true);
    return () => { document.removeEventListener('mousedown', outside); window.removeEventListener('resize', away); window.removeEventListener('scroll', away, true); };
  }, [open]);
  useEffect(() => { if (open && place) box.current?.querySelector<HTMLAnchorElement>('a')?.focus({ preventScroll: true }); }, [open, place]);
  function keys(event: KeyboardEvent<HTMLDivElement>) {
    const links = [...(box.current?.querySelectorAll<HTMLAnchorElement>('a') ?? [])]; const at = links.indexOf(document.activeElement as HTMLAnchorElement);
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); setOpen(false); button.current?.focus(); }
    else if (event.key === 'ArrowDown') { event.preventDefault(); links[(at + 1) % links.length]?.focus(); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); links[(at - 1 + links.length) % links.length]?.focus(); }
    else if (event.key === 'Tab') setOpen(false);
  }
  return <span className="menu-anchor pf-team-anchor">
    <button ref={button} type="button" className="pf-team-face pf-team-more" aria-haspopup="dialog" aria-expanded={open}
      aria-label={`${count} more ${count === 1 ? 'person' : 'people'} on ${projectName}`}
      onClick={event => { event.stopPropagation(); setOpen(value => !value); }} onDoubleClick={event => event.stopPropagation()}
      onKeyDown={event => { if (event.key === 'ArrowDown' && !open) { event.preventDefault(); setOpen(true); } }}>
      <span className="pf-face-img pf-face-count" aria-hidden="true">+{count}</span>
      {!open && <span className="pf-team-tip" aria-hidden="true">{count} more<small>{preview}</small></span>}
    </button>
    {open && typeof document !== 'undefined' && createPortal(<div ref={box} className="pf-team-pop" role="dialog" aria-label={`Team of ${projectName}`} onKeyDown={keys}
      onClick={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()} onContextMenu={event => event.stopPropagation()} style={place ?? { position: 'fixed', left: 0, top: 0, visibility: 'hidden' }}>
      <p className="pf-team-pop-title">{count} more on this project</p>
      <ul>{people.map(person => <li key={person.principal_id}>
        <Link href={personHref(person.principal_id)} onClick={() => setOpen(false)}><PersonFace person={person} /><span dir="auto">{person.name}</span></Link>
      </li>)}</ul>
      {hidden > 0 && <p className="pf-team-pop-note">and {hidden} more</p>}
    </div>, document.body)}
  </span>;
}
