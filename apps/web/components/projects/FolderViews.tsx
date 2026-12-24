'use client';

import type { FolderColor, FolderSearchResult, FolderSearchState } from '@eps/domain';
import type { DragEvent, KeyboardEvent, MouseEvent, ReactNode } from 'react';
import { Icon } from '../Icon';
import { StudioDateTime } from '../StudioTimeZone';
import { plannedPresentation, presentationTypeLabel } from '../project-presentation';
import type { FolderItem, ProjectGroup } from './folder-api';
import { Highlight, presentationPapers, ProjectFolder, type FolderPaper } from './ProjectFolder';
import type { ProjectDensity } from './project-view-prefs';
import { useProjectTeam } from './project-teams';

export function folderStatus(item: FolderItem): string {
  const status = plannedPresentation(item.presentation_type) ? 'Planned module' : item.casting_workspace_id ? 'Casting in progress' : 'Casting not started';
  // m68: a test run says so first, so it is never mistaken for client work.
  return (item.labels ?? []).includes('test') ? `Test · ${status}` : status;
}
export function folderColor(item: FolderItem, newest: boolean): FolderColor { return item.folder.color_key ?? (newest ? 'green' : 'neutral'); }
export function paperCount(count: number) { return count ? `${count} ${count === 1 ? 'presentation' : 'presentations'}` : 'No presentations yet'; }

/** Selection and actions shared by folders and rows (owner 2026-12-05): click selects (Ctrl/Cmd adds, Shift extends),
 * double click opens, right click (or the context-menu key / Shift+F10 on the focused folder) shows the action bar. */
export interface Pickable {
  chosen: boolean;
  onPick: (event: MouseEvent) => void;
  onActivate: () => void;
  onContext: (event: MouseEvent) => void;
  onKey: (event: KeyboardEvent<HTMLElement>) => void;
}
const fromLink = (event: MouseEvent) => (event.target as Element | null)?.closest?.('a, .menu-anchor, [role="toolbar"]') !== null;
function pointer(pick: Pickable) {
  return {
    onClick: (event: MouseEvent) => { if (!fromLink(event)) pick.onPick(event); },
    onDoubleClick: (event: MouseEvent) => { if (!fromLink(event)) pick.onActivate(); },
    onContextMenu: (event: MouseEvent) => { if (fromLink(event)) return; event.preventDefault(); pick.onContext(event); },
  };
}

export interface FolderCardProps extends Pickable {
  item: FolderItem; newest: boolean; search: FolderSearchResult; term: string; openLabel: string; opening: boolean; blocked: boolean; onOpenCasting: () => void;
  /** Drag to reorder / drop into a group (pointer devices); keyboard users use Move earlier / later. */
  drag?: { onDragStart: (event: DragEvent) => void; onDragEnd: () => void; onDragOver: (event: DragEvent) => void; onDrop: (event: DragEvent) => void; side: 'before' | 'after' | null; dragging: boolean };
  /** Shown when the folder sits in another place (search across groups). */ place?: string | null;
  /** c25: the owner's name on a project that is not yours (null when it is yours). */ owner?: string | null;
}

function StatusBadge({ item }: { item: FolderItem }) {
  const planned = plannedPresentation(item.presentation_type);
  return planned ? <span className="badge badge-pending">{presentationTypeLabel(item.presentation_type)} · Planned</span>
    : item.casting_workspace_id ? <span className="badge badge-dot badge-ok">Casting in progress</span> : <span className="badge badge-pending">Not started</span>;
}

export function FolderCard(props: FolderCardProps) {
  const { item, newest, search, term, chosen, onKey, drag, place, owner } = props;
  const papers = presentationPapers(item.presentations, item.id, item.casting_workspace_id);
  const team = useProjectTeam(item.id);
  return <div className="fc" data-search={search.state} data-chosen={chosen || undefined} data-pinned={item.folder.pinned || undefined} data-drop={drag?.side ?? undefined}
    data-dragging={drag?.dragging || undefined} draggable={Boolean(drag) || undefined} onDragStart={drag?.onDragStart} onDragEnd={drag?.onDragEnd} onDragOver={drag?.onDragOver}
    onDrop={drag?.onDrop} {...pointer(props)}>
    <h2 className="sr-only" dir="auto">{item.name}</h2>
    {place ? <span className="fc-place"><Icon name="group" />{place}</span>
      : owner && <span className="fc-owner" title={`Owner: ${owner}`}><Icon name="user" /><span className="sr-only">Owner: </span><span dir="auto">{owner}</span></span>}
    {item.folder.pinned && <span className="fc-pin" title="Pinned" aria-label="Pinned"><Icon name="pin" /></span>}
    {chosen && <span className="fc-check" aria-hidden="true"><Icon name="check" /></span>}
    <ProjectFolder name={item.name} tab={item.name} client={item.client_name} status={folderStatus(item)} count={paperCount(item.presentation_count)}
      color={folderColor(item, newest)} papers={papers} total={item.presentation_count} search={search.state} hits={search.papers} term={term}
      onOpen={() => undefined} onKeyDown={onKey} selected={chosen} openLabel={`Show details for ${item.name}`} logo={item.client_id ? item.client_logo_asset_id : null} team={team} />
  </div>;
}

export function FolderRow(props: FolderCardProps & { density: ProjectDensity }) {
  const { item, newest, search, term, openLabel, opening, blocked, onOpenCasting, chosen, onKey, density, place, drag, owner } = props;
  const papers = presentationPapers(item.presentations, item.id, item.casting_workspace_id);
  const match = search.state === 'match' ? term : '';
  return <div className="fr" data-density={density} data-search={search.state} data-selected={chosen || undefined} data-drop={drag?.side ?? undefined}
    draggable={Boolean(drag) || undefined} onDragStart={drag?.onDragStart} onDragEnd={drag?.onDragEnd} onDragOver={drag?.onDragOver} onDrop={drag?.onDrop} {...pointer(props)}>
    {density >= 4 ? <span className="fr-folder"><ProjectFolder name={item.name} tab={item.name} client={item.client_name} status={folderStatus(item)} count={paperCount(item.presentation_count)}
      color={folderColor(item, newest)} papers={papers} total={item.presentation_count} search={search.state} hits={search.papers} term={term} size="mini" logo={item.client_id ? item.client_logo_asset_id : null} /></span>
      : <span className="fr-glyph" data-color={folderColor(item, newest)} aria-hidden="true"><Icon name="projects" />{item.folder.pinned && <i className="fr-glyph-pin"><Icon name="pin" /></i>}</span>}
    <button type="button" className="fr-main" data-folder-focus onKeyDown={onKey} aria-pressed={chosen} aria-label={`Show details for ${item.name}`}>
      <span className="fr-title">
        {place && <span className="fr-place"><Icon name="group" />{place}</span>}
        <span className="fr-name" dir="auto"><Highlight text={item.name} term={match} /></span>
        <span className="fr-client" dir="auto">{item.client_name ? <Highlight text={item.client_name} term={match} /> : 'Client not provided'}{owner && <span className="fr-owner"> · Owner: {owner}</span>}</span>
      </span>
      {density >= 2 && <span className="fr-status"><StatusBadge item={item} /></span>}
      {density >= 2 && <span className="fr-count">{paperCount(item.presentation_count)}</span>}
      {density >= 3 && <span className="fr-chips">{papers.slice(0, 4).map(paper => <PaperChip key={paper.id} paper={paper} hit={search.papers.has(paper.id)} term={term} />)}</span>}
      {density >= 3 && <span className="fr-updated">{item.workspace_updated_at ? <>Updated <StudioDateTime value={item.workspace_updated_at} /></> : 'No casting updates yet'}</span>}
    </button>
    <div className="fr-actions">
      <button type="button" className={`button button-small${chosen ? ' button-primary' : ''}`} onClick={event => { event.stopPropagation(); onOpenCasting(); }} disabled={blocked}
        aria-label={`${openLabel} for ${item.name}`}>{opening ? 'Opening…' : openLabel}<Icon name="arrow" /></button>
    </div>
  </div>;
}

function PaperChip({ paper, hit, term }: { paper: FolderPaper; hit: boolean; term: string }) {
  const body = <><span className="fr-chip-label">{paper.label}</span><span dir="auto"><Highlight text={paper.title} term={hit ? term : ''} /></span><span className="fr-chip-meta">{paper.meta}</span></>;
  return paper.href ? <a className="fr-chip" data-hit={hit || undefined} href={paper.href} onClick={event => event.stopPropagation()}>{body}</a> : <span className="fr-chip" data-hit={hit || undefined}>{body}</span>;
}

export function GroupFolderView(props: Pickable & {
  group: ProjectGroup; layout: 'grid' | 'list'; density: ProjectDensity; search: FolderSearchState; term: string;
  dropTarget?: { onDragOver: (event: DragEvent) => void; onDragLeave: () => void; onDrop: (event: DragEvent) => void; active: boolean };
  extra?: ReactNode;
}) {
  const { group, layout, density, search, term, chosen, onKey, dropTarget } = props;
  const papers: FolderPaper[] = group.projects.map(project => ({ id: project.id, title: project.name, label: 'Project', meta: '', href: null }));
  const count = `${group.project_count} ${group.project_count === 1 ? 'project' : 'projects'}`;
  const label = group.archived ? `Group ${group.name} (archived)` : `Group ${group.name}`;
  if (layout === 'list') return <div className="fr fr-group" data-density={density} data-search={search} data-selected={chosen || undefined} data-drop-target={dropTarget?.active || undefined}
    onDragOver={dropTarget?.onDragOver} onDragLeave={dropTarget?.onDragLeave} onDrop={dropTarget?.onDrop} {...pointer(props)}>
    <span className="fr-glyph" data-color={group.color_key} aria-hidden="true"><Icon name="group" /></span>
    <button type="button" className="fr-main" data-folder-focus onKeyDown={onKey} aria-pressed={chosen} aria-label={label}>
      <span className="fr-title"><span className="fr-name" dir="auto"><Highlight text={group.name} term={search === 'match' ? term : ''} /></span><span className="fr-client">Group · {count}</span></span>
    </button>
    <div className="fr-actions">{props.extra}</div>
  </div>;
  return <div className="fc fc-group" data-search={search} data-chosen={chosen || undefined} data-drop-target={dropTarget?.active || undefined}
    onDragOver={dropTarget?.onDragOver} onDragLeave={dropTarget?.onDragLeave} onDrop={dropTarget?.onDrop} {...pointer(props)}>
    <h2 className="sr-only" dir="auto">{group.name}</h2>
    {chosen && <span className="fc-check" aria-hidden="true"><Icon name="check" /></span>}
    <ProjectFolder kind="group" name={group.name} tab={`Group · ${group.name}`} client={null} status={group.archived ? 'Archived group' : 'Group'} count={count} color={group.color_key}
      papers={papers} total={group.project_count} search={search} term={term} onOpen={() => undefined} onKeyDown={onKey} openLabel={label} selected={chosen}
      emptyLabel="Empty: drag projects here" />
  </div>;
}
