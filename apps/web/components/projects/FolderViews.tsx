'use client';

import type { FolderColor, FolderSearchResult, FolderSearchState } from '@eps/domain';
import type { DragEvent, ReactNode } from 'react';
import { Icon } from '../Icon';
import { StudioDateTime } from '../StudioTimeZone';
import { plannedPresentation, presentationTypeLabel } from '../project-presentation';
import { FolderActions, GroupActions, type FolderActionHandlers } from './FolderActions';
import type { FolderItem, ProjectGroup } from './folder-api';
import { Highlight, presentationPapers, ProjectFolder, type FolderPaper } from './ProjectFolder';
import type { ProjectDensity } from './project-view-prefs';

export function folderStatus(item: FolderItem): string {
  return plannedPresentation(item.presentation_type) ? 'Planned module' : item.casting_workspace_id ? 'Casting in progress' : 'Casting not started';
}
export function folderColor(item: FolderItem, newest: boolean): FolderColor { return item.folder.color_key ?? (newest ? 'green' : 'neutral'); }

export interface FolderCardProps {
  item: FolderItem; newest: boolean; selected: boolean; search: FolderSearchResult; term: string;
  openLabel: string; opening: boolean; blocked: boolean; onOpenCasting: () => void; onSelect: () => void;
  canWrite: boolean; available: boolean; first: boolean; last: boolean; handlers: FolderActionHandlers;
  /** Drag to reorder / drop into a group (pointer devices); keyboard users use Move earlier / later. */
  drag?: { onDragStart: (event: DragEvent) => void; onDragEnd: () => void; onDragOver: (event: DragEvent) => void; onDrop: (event: DragEvent) => void; side: 'before' | 'after' | null; dragging: boolean };
  /** Shown above the name when the folder sits in another place (search across groups). */ place?: string | null;
}

function StatusBadge({ item }: { item: FolderItem }) {
  const planned = plannedPresentation(item.presentation_type);
  return planned ? <span className="badge badge-pending">{presentationTypeLabel(item.presentation_type)} · Planned</span>
    : item.casting_workspace_id ? <span className="badge badge-dot badge-ok">Casting in progress</span> : <span className="badge badge-pending">Not started</span>;
}
function paperCount(item: FolderItem) { return item.presentation_count ? `${item.presentation_count} ${item.presentation_count === 1 ? 'presentation' : 'presentations'}` : 'No presentations yet'; }

export function FolderCard({ item, newest, selected, search, term, openLabel, opening, blocked, onOpenCasting, onSelect, canWrite, available, first, last, handlers, drag, place }: FolderCardProps) {
  const papers = presentationPapers(item.presentations);
  return <div className="fc" data-search={search.state} data-pinned={item.folder.pinned || undefined} data-drop={drag?.side ?? undefined} data-dragging={drag?.dragging || undefined}
    draggable={Boolean(drag) || undefined} onDragStart={drag?.onDragStart} onDragEnd={drag?.onDragEnd} onDragOver={drag?.onDragOver} onDrop={drag?.onDrop}>
    {item.folder.pinned && <span className="fc-pin" title="Pinned" aria-label="Pinned"><Icon name="pin" /></span>}
    <ProjectFolder name={item.name} client={item.client_name} status={folderStatus(item)} color={folderColor(item, newest)} papers={papers} total={item.presentation_count}
      search={search.state} hits={search.papers} term={term} onOpen={onSelect} selected={selected} openLabel={`Show details for ${item.name}`} />
    <div className="fc-body">
      {place && <p className="fc-place"><Icon name="group" />{place}</p>}
      <h2 dir="auto"><Highlight text={item.name} term={search.state === 'match' ? term : ''} /></h2>
      <p className="fc-client" dir="auto">{item.client_name ? <Highlight text={item.client_name} term={search.state === 'match' ? term : ''} /> : 'Client not provided'}</p>
      <p className="fc-meta"><StatusBadge item={item} /><span className="fc-count">{paperCount(item)}</span></p>
    </div>
    <div className="fc-foot">
      <button type="button" className={`button button-small fc-open${selected ? ' button-primary' : ''}`} onClick={onOpenCasting} disabled={blocked}
        aria-label={`${openLabel} for ${item.name}`}>{opening ? 'Opening…' : openLabel}<Icon name="arrow" /></button>
      <FolderActions name={item.name} projectId={item.id} color={item.folder.color_key} pinned={item.folder.pinned} archived={item.folder.archived}
        canWrite={canWrite} canEdit={item.can_edit} available={available} first={first} last={last} handlers={handlers} className="fc-actions" />
    </div>
  </div>;
}

export function FolderRow({ item, newest, selected, search, term, openLabel, opening, blocked, onOpenCasting, onSelect, canWrite, available, first, last, handlers, density, place }: FolderCardProps & { density: ProjectDensity }) {
  const papers = presentationPapers(item.presentations);
  const match = search.state === 'match' ? term : '';
  return <div className="fr" data-density={density} data-search={search.state} data-selected={selected || undefined}>
    {density >= 4 ? <span className="fr-folder"><ProjectFolder name={item.name} client={item.client_name} status={folderStatus(item)} color={folderColor(item, newest)} papers={papers}
      total={item.presentation_count} search={search.state} hits={search.papers} term={term} size="mini" /></span>
      : <span className="fr-glyph" data-color={folderColor(item, newest)} aria-hidden="true"><Icon name="projects" />{item.folder.pinned && <i className="fr-glyph-pin"><Icon name="pin" /></i>}</span>}
    <button type="button" className="fr-main" onClick={onSelect} aria-pressed={selected} aria-label={`Show details for ${item.name}`}>
      <span className="fr-title">
        {place && <span className="fr-place"><Icon name="group" />{place}</span>}
        <span className="fr-name" dir="auto"><Highlight text={item.name} term={match} /></span>
        <span className="fr-client" dir="auto">{item.client_name ? <Highlight text={item.client_name} term={match} /> : 'Client not provided'}</span>
      </span>
      {density >= 2 && <span className="fr-status"><StatusBadge item={item} /></span>}
      {density >= 2 && <span className="fr-count">{paperCount(item)}</span>}
      {density >= 3 && <span className="fr-chips">{papers.slice(0, 4).map(paper => <PaperChip key={paper.id} paper={paper} hit={search.papers.has(paper.id)} term={term} />)}</span>}
      {density >= 3 && <span className="fr-updated">{item.workspace_updated_at ? <>Updated <StudioDateTime value={item.workspace_updated_at} /></> : 'No casting updates yet'}</span>}
    </button>
    <div className="fr-actions">
      <button type="button" className={`button button-small${selected ? ' button-primary' : ''}`} onClick={onOpenCasting} disabled={blocked} aria-label={`${openLabel} for ${item.name}`}>{opening ? 'Opening…' : openLabel}<Icon name="arrow" /></button>
      <FolderActions name={item.name} projectId={item.id} color={item.folder.color_key} pinned={item.folder.pinned} archived={item.folder.archived}
        canWrite={canWrite} canEdit={item.can_edit} available={available} first={first} last={last} handlers={handlers} />
    </div>
  </div>;
}

function PaperChip({ paper, hit, term }: { paper: FolderPaper; hit: boolean; term: string }) {
  const body = <><span className="fr-chip-label">{paper.label}</span><span dir="auto"><Highlight text={paper.title} term={hit ? term : ''} /></span><span className="fr-chip-meta">{paper.meta}</span></>;
  return paper.href ? <a className="fr-chip" data-hit={hit || undefined} href={paper.href} onClick={event => event.stopPropagation()}>{body}</a> : <span className="fr-chip" data-hit={hit || undefined}>{body}</span>;
}

export function GroupFolderView({ group, layout, density, search, term, canWrite, available, first, last, onOpen, onColor, onRename, onMoveBy, onArchive, dropTarget, extra }: {
  group: ProjectGroup; layout: 'grid' | 'list'; density: ProjectDensity; search: FolderSearchState; term: string;
  canWrite: boolean; available: boolean; first: boolean; last: boolean;
  onOpen: () => void; onColor: (color: FolderColor) => void; onRename: () => void; onMoveBy: (step: -1 | 1) => void; onArchive: () => void;
  dropTarget?: { onDragOver: (event: DragEvent) => void; onDragLeave: () => void; onDrop: (event: DragEvent) => void; active: boolean };
  extra?: ReactNode;
}) {
  const papers: FolderPaper[] = group.projects.map(project => ({ id: project.id, title: project.name, label: 'Project', meta: '', href: null }));
  const count = `${group.project_count} ${group.project_count === 1 ? 'project' : 'projects'}`;
  const actions = <GroupActions name={group.name} color={group.color_key} archived={group.archived} canWrite={canWrite} available={available} first={first} last={last}
    onColor={onColor} onRename={onRename} onMoveBy={onMoveBy} onArchive={onArchive} />;
  const openLabel = group.archived ? `Group ${group.name} (archived)` : `Open group ${group.name}`;
  if (layout === 'list') return <div className="fr fr-group" data-density={density} data-search={search} data-drop-target={dropTarget?.active || undefined}
    onDragOver={dropTarget?.onDragOver} onDragLeave={dropTarget?.onDragLeave} onDrop={dropTarget?.onDrop}>
    <span className="fr-glyph" data-color={group.color_key} aria-hidden="true"><Icon name="group" /></span>
    <button type="button" className="fr-main" onClick={onOpen} disabled={group.archived} aria-label={openLabel}>
      <span className="fr-title"><span className="fr-name" dir="auto"><Highlight text={group.name} term={search === 'match' ? term : ''} /></span><span className="fr-client">Group · {count}</span></span>
    </button>
    <div className="fr-actions">{extra}{actions}</div>
  </div>;
  return <div className="fc fc-group" data-search={search} data-drop-target={dropTarget?.active || undefined}
    onDragOver={dropTarget?.onDragOver} onDragLeave={dropTarget?.onDragLeave} onDrop={dropTarget?.onDrop}>
    <ProjectFolder kind="group" name={group.name} client={count} status={group.archived ? 'Archived group' : 'Group'} color={group.color_key} papers={papers} total={group.project_count}
      search={search} term={term} onOpen={group.archived ? undefined : onOpen} openLabel={openLabel} emptyLabel="Empty group: move projects here" />
    <div className="fc-body"><h2 dir="auto"><Highlight text={group.name} term={search === 'match' ? term : ''} /></h2><p className="fc-client">Group · {count}</p></div>
    <div className="fc-foot">{extra ?? <button type="button" className="button button-small fc-open" onClick={onOpen} disabled={group.archived}>Open group<Icon name="arrow" /></button>}{actions}</div>
  </div>;
}
