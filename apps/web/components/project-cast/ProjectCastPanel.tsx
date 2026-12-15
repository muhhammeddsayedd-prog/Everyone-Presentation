'use client';

import { useId, useMemo, useState, type ReactNode } from 'react';
import { CASTING_OUTPUTS, type CastingOutput } from '../../../../packages/domain/src/casting-types';
import { explainNameMatch } from '../../../../packages/domain/src/name-search';
import type { Actor, Project } from '../api';
import { CandidatePortrait } from '../CandidatePortrait';
import { Icon } from '../Icon';
import { AddToRoleDialog } from '../add-to-role/AddToRoleDialog';
import type { Lane as AddLane } from '../add-to-role/plan';
import { AvailabilityDot, AvailabilityEditor } from '../availability/Availability';
import { useProjectAvailability } from '../availability/availability-store';
import { CastSearchTerm, MatchReason, MatchedText, useCastSearchMatch } from '../cast-search/CastSearch';
import { poolPicture, usePoolProfiles } from '../slide-editor/cast-people';
import { ResponsiveModal } from '../ui/ResponsiveModal';
import { useToast } from '../ui/Toast';
import type { StagePage } from '../workspace/stage-pages';
import { LANE_LABEL, type Lane } from '../workspace/lanes';
import { useWorkspaceDraft } from '../workspace/WorkspaceDraftProvider';
import { availabilitySummary, type ProjectAvailability } from '../../../../packages/domain/src/project-availability';
import type { WorkspaceCandidate } from '../../../../packages/domain/src/candidate-types';
import { flashPerson } from './CastFlash';
import { NO_FILTER, arrangeCast, projectCast, slideCountLabel, type CastFilter, type CastRow, type CastSort, type SlideUse } from './cast-usage';
import { SignedImg } from '../SignedImg';

const encode = encodeURIComponent;
/** Chips shown before "+N more" (a person on many slides of a long presentation). */
const CHIP_LIMIT = 12;
/** The open presentation as package I's popup names it (its neutral lane ids). */
const ADD_LANE: Record<Lane, AddLane> = { shortlist: 'pool', selection: 'picked', final: 'final' };

interface Props {
  workspaceId: string; lane: Lane; project: Project; actor: Actor; canWrite: boolean;
  /** The open presentation's pages in print order (the strip's numbers) and the page on screen. */
  pages: readonly StagePage[]; currentKey: string | null; goTo: (key: string) => void;
  collapsed: boolean; onToggle: () => void;
  /** The Place / Cast switch, drawn in the header while open. */
  tabs: ReactNode;
  onProfile: (candidateId: string) => void; onPeople: () => void;
}
interface Item { row: CastRow; pool: WorkspaceCandidate; name: string | null; castingId: string | null }

/** The project cast panel (package N, item 21): everyone in this project and nobody else, each with their lanes, how
 * many slides of this presentation they are on and the slide numbers. A number jumps to that slide and rings the person. */
export function ProjectCastPanel({ workspaceId, lane, project, actor, canWrite, pages, currentKey, goTo, collapsed, onToggle, tabs, onProfile, onPeople }: Props) {
  const draft = useWorkspaceDraft(); const source = draft?.source ?? null; const id = useId(); const toast = useToast();
  const profiles = usePoolProfiles(source?.pool ?? [], source?.candidates ?? {});
  const availability = useProjectAvailability(workspaceId);
  const [query, setQuery] = useState(''); const [filter, setFilter] = useState<CastFilter>(NO_FILTER); const [sort, setSort] = useState<CastSort>('name');
  const [jumped, setJumped] = useState(''); const [availFor, setAvailFor] = useState<Item | null>(null); const [addFor, setAddFor] = useState<Item | null>(null);
  const canAdd = canWrite && actor.kind !== 'external' && actor.capabilities?.includes('workspaces.write') === true;

  const rows = useMemo(() => source ? projectCast({ pool: source.pool, assignments: source.assignments, slots: source.slots, pages }) : [], [source, pages]);
  const items = useMemo<Item[]>(() => {
    const pool = new Map((source?.pool ?? []).map(row => [row.id, row]));
    return rows.map(row => { const facts = profiles[row.candidateId]?.facts; return { row, pool: pool.get(row.poolId)!, name: facts?.name?.trim() || null, castingId: facts?.casting_id ?? null }; });
  }, [rows, source?.pool, profiles]);
  const term = query.trim();
  const shown = useMemo(() => arrangeCast(items, filter, sort, term ? item => explainNameMatch(term, { name: item.name, casting_id: item.castingId }) !== null : undefined), [items, filter, sort, term]);
  const roles = useMemo(() => (source?.roles ?? []).filter(role => !role.archived && rows.some(row => row.roleIds.includes(role.id))).sort((a, b) => a.sort_order - b.sort_order), [source?.roles, rows]);
  const unused = rows.filter(row => !row.slides.length).length; const filtering = Boolean(term) || filter.lane !== 'all' || filter.roleId !== 'all';

  function jump(item: Item, use: SlideUse) {
    goTo(use.key); flashPerson(use.key, item.row.poolId);
    // Narrow screens put this panel under the slide: bring the slide back into view (nothing moves when it is visible).
    requestAnimationFrame(() => document.querySelector('.slide-editor .se-canvas')?.scrollIntoView({ block: 'nearest', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }));
    setJumped(`Slide ${use.number}, ${use.label}: ${item.name ?? 'this person'}`);
  }

  const open = !collapsed;
  return <section className="se-tray pc-panel" data-open={open || undefined} aria-label="Cast in this project">
    <header className="se-tray-head">
      {open && tabs}
      {open && <span className="se-rail-count" title={`${rows.length} ${rows.length === 1 ? 'person' : 'people'} in this project`}>{rows.length}</span>}
      <button type="button" className="se-rail-toggle" aria-expanded={open} aria-label={open ? 'Hide the cast panel' : 'Show the cast panel'} title={open ? 'Hide cast' : 'Show cast'} onClick={onToggle}><Icon name="panel-right" /></button>
      {!open && <span className="se-rail-count" title={`${rows.length} ${rows.length === 1 ? 'person' : 'people'} in this project`}>{rows.length}</span>}
    </header>
    {open && <>
      <p className="se-tray-sub small muted">{rows.length} in this project{unused ? ` · ${unused} on no slide` : ''}</p>
      <label className="se-search pc-search"><Icon name="search" /><span className="sr-only">Search the cast of this project</span>
        <input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Name or casting ID" dir="auto"
          onKeyDown={event => { if (event.key === 'Escape' && query) { event.preventDefault(); event.stopPropagation(); setQuery(''); } }} /></label>
      <div className="pc-controls">
        <label className="pc-control"><span className="sr-only">Presentation</span>
          <select value={filter.lane} onChange={event => setFilter(value => ({ ...value, lane: event.target.value as CastingOutput | 'all' }))} aria-label="Show people in">
            <option value="all">Every presentation</option>
            {CASTING_OUTPUTS.map(value => <option key={value} value={value}>{LANE_LABEL[value]}</option>)}
          </select></label>
        <label className="pc-control"><span className="sr-only">Role</span>
          <select value={filter.roleId} onChange={event => setFilter(value => ({ ...value, roleId: event.target.value }))} aria-label="Role" disabled={!roles.length && filter.roleId === 'all'}>
            <option value="all">Every role</option>
            {roles.map(role => <option key={role.id} value={role.id}>{role.name}</option>)}
          </select></label>
        <div className="segmented pc-sort" role="group" aria-label="Sort by">
          <button type="button" aria-pressed={sort === 'name'} onClick={() => setSort('name')}>Name</button>
          <button type="button" aria-pressed={sort === 'count'} title="Most slides first" onClick={() => setSort('count')}>Slides</button>
        </div>
      </div>
      <p className="sr-only" role="status" aria-live="polite">{jumped}</p>
      <CastSearchTerm term={term}>
        <ul className="se-tray-list pc-list" aria-label={`People in this project${filtering ? `, ${shown.length} shown` : ''}`} aria-describedby={`${id}-hint`}>
          {shown.map(item => <CastPersonRow key={item.row.poolId} item={item} currentKey={currentKey} canWrite={canWrite} canAdd={canAdd}
            availability={availability.items.get(item.row.poolId) ?? null} onJump={use => jump(item, use)} onProfile={() => onProfile(item.row.candidateId)}
            onAvailability={() => setAvailFor(item)} onAdd={() => setAddFor(item)} />)}
          {!shown.length && <li className="se-tray-empty small muted">{rows.length
            ? <>Nobody matches.{' '}<button type="button" className="link-button" onClick={() => { setQuery(''); setFilter(NO_FILTER); }}>Clear search and filters</button></>
            : 'Nobody is in this project yet.'}</li>}
        </ul>
      </CastSearchTerm>
      <p id={`${id}-hint`} className="sr-only">Slide numbers are of the {LANE_LABEL[lane]}. Choose a number to go to that slide.</p>
      <footer className="se-tray-foot"><button type="button" className="se-rail-action" onClick={onPeople}><Icon name="upload" />Upload or add from Library</button></footer>
    </>}
    {availFor && <ResponsiveModal title={`Availability · ${availFor.name ?? 'this person'}`} description={`In ${project.name}`} onClose={() => setAvailFor(null)}>
      <AvailabilityEditor workspaceId={workspaceId} people={[{ id: availFor.row.poolId, name: availFor.name ?? 'This person' }]} saved={availability.items} canWrite={canWrite}
        onDone={message => { setAvailFor(null); if (message) toast({ message }); }} />
    </ResponsiveModal>}
    {addFor && <AddToRoleDialog people={[{ candidateId: addFor.row.candidateId, name: addFor.name }]} actorId={actor.id} onClose={() => setAddFor(null)} lockProject defaultLane={ADD_LANE[lane]}
      project={{ id: project.id, name: project.name, client: project.client_name, workspaceId, canEdit: project.can_edit }} />}
  </section>;
}

function CastPersonRow({ item, currentKey, canWrite, canAdd, availability, onJump, onProfile, onAvailability, onAdd }: {
  item: Item; currentKey: string | null; canWrite: boolean; canAdd: boolean; availability: ProjectAvailability | null;
  onJump: (use: SlideUse) => void; onProfile: () => void; onAvailability: () => void; onAdd: () => void;
}) {
  const { row, pool, name, castingId } = item; const [more, setMore] = useState(false);
  const person = useMemo(() => ({ name, casting_id: castingId }), [name, castingId]);
  const match = useCastSearchMatch(person);
  const picture = poolPicture(pool); const label = name ?? 'Loading…';
  const chips = more ? row.slides : row.slides.slice(0, CHIP_LIMIT);
  return <li className="pc-row" data-unused={!row.slides.length || undefined}>
    <span className="se-tray-picture pc-picture">{picture ? <SignedImg src={`/api/v1/media/${encode(picture)}/content`} alt="" loading="lazy" /> : <CandidatePortrait candidateId={row.candidateId} name={name} />}</span>
    <div className="pc-main">
      <div className="pc-top">
        <button type="button" className="pc-name" dir="auto" title={`Open ${label}’s profile`} onClick={onProfile}>{name ? <MatchedText text={name} field="name" match={match} /> : label}</button>
        <AvailabilityDot item={availability} className="pc-avail" />
      </div>
      <MatchReason match={match} person={person} />
      <div className="pc-meta">
        {row.lanes.map(lane => <span key={lane} className="pc-lane" data-lane={lane}>{LANE_LABEL[lane]}</span>)}
        <span className="pc-count">{slideCountLabel(row.slides.length)}</span>
      </div>
      {/* The slide numbers, then the row actions at the end of the same line (the name keeps the full width above). */}
      <div className="pc-foot">
        {row.slides.length > 0 && <ul className="pc-chips" aria-label={`Slides with ${label}`}>
          {chips.map(use => <li key={use.key}><button type="button" className="pc-chip" data-hidden={use.hidden || undefined} aria-current={use.key === currentKey ? 'true' : undefined}
            aria-label={`Go to slide ${use.number}: ${use.label}${use.hidden ? ' (hidden)' : ''}`} title={`${use.label}${use.hidden ? ' · hidden, left out of the PDF' : ''}`} onClick={() => onJump(use)}>{use.number}</button></li>)}
          {row.slides.length > CHIP_LIMIT && <li><button type="button" className="pc-chip pc-chip-more" aria-expanded={more} onClick={() => setMore(!more)}>{more ? 'Less' : `+${row.slides.length - CHIP_LIMIT}`}</button></li>}
        </ul>}
        <span className="pc-actions">
          <button type="button" className="icon-button pc-action" aria-label={`${availability ? `Availability: ${availabilitySummary(availability)}` : 'Set availability'} · ${label}`}
            title={availability ? `Availability: ${availabilitySummary(availability)}` : canWrite ? 'Set availability' : 'Availability'} onClick={onAvailability}><Icon name="clock" /></button>
          {canAdd && <button type="button" className="icon-button pc-action" aria-label={`Add ${label} to a role`} title="Add to role" onClick={onAdd}><Icon name="user-plus" /></button>}
        </span>
      </div>
    </div>
  </li>;
}
