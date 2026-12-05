'use client';

import Link from 'next/link';
import { m as motion, useReducedMotion } from 'motion/react';
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type DragEvent } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import type { PresentationSeries } from '@eps/domain';
import { compareFolders, folderSearchState, groupSearchState, type FolderView, type ProjectFolderPatch, type ProjectGroupPatch } from '@eps/domain/project-folders';
import { api, errorMessage, mutation, type Actor, type Project, type Workspace } from './api';
import { laneTitle } from './workspace/lanes';
import { ErrorNotice, Loading } from './Feedback';
import { Icon, type IconName } from './Icon';
import { PageFrame, PanelToggle, RightPanel } from './shell/PageFrame';
import { CoverThumb } from './shell/Cover';
import { useRecentWorkspaces } from './recent-workspaces';
import { useRuntimeMode } from './RuntimeMode';
import { StudioDateTime } from './StudioTimeZone';
import { SegmentIndicator } from './motion/SegmentIndicator';
import { RevealItem, RevealList } from './motion/Reveal';
import { KpiNumber } from './motion/KpiNumber';
import { glide } from './motion/presets';
import { NewProject } from './NewProject';
import { ShareDrawer } from './ShareDrawer';
import { plannedPresentation, presentationTypeLabel } from './project-presentation';
import { parseProjectCreateIntent, projectCreateIntentSnapshot, subscribeProjectCreateIntent } from '../lib/project-create-intent';
import { SearchField, useLiveResults, useLiveSearch } from './ui/useLiveSearch';
import { useConfirm } from './ui/Confirm';
import { useToast } from './ui/Toast';
import { useStoredChoice } from './ui/useStoredChoice';
import { ViewSizeMenu } from './ui/ViewSizeMenu';
import { createGroup, isFolderUnavailable, listFolders, listFoldersFallback, listGroups, updateFolder, updateGroup, type FolderItem, type ProjectGroup } from './projects/folder-api';
import { EditProjectDialog, GroupNameDialog, MoveDialog } from './projects/FolderDialogs';
import { FolderCard, FolderRow, GroupFolderView } from './projects/FolderViews';
import type { FolderActionHandlers } from './projects/FolderActions';
import { PROJECT_COLUMN_CHOICES, PROJECT_COLUMNS_KEY, PROJECT_DENSITIES, PROJECT_DENSITY_KEY, PROJECT_LAYOUT_KEY, parseProjectColumns, parseProjectDensity,
  parseProjectLayout } from './projects/project-view-prefs';

type Filter = 'all' | 'started' | 'not_started';
const filters: { value: Filter; label: string; icon: IconName }[] = [{ value: 'all', label: 'All', icon: 'projects' }, { value: 'started', label: 'Casting in progress', icon: 'board' }, { value: 'not_started', label: 'Not started', icon: 'clock' }];
type Dialog = { kind: 'edit'; item: FolderItem } | { kind: 'move'; item: FolderItem } | { kind: 'new-group' } | { kind: 'rename-group'; group: ProjectGroup } | { kind: 'share'; seriesId: string };

export function ProjectList({ actor, onDirtyChange }: { actor: Actor; onDirtyChange: (dirty: boolean) => void }) {
  const central = useRuntimeMode() === 'supabase';
  const router = useRouter();
  const confirm = useConfirm(); const toast = useToast();
  // ?q= opens the list already searched (the workspace breadcrumb's client crumb links here); ?group= opens a group folder.
  const params = useSearchParams();
  const groupId = params.get('group');
  const [query, setQuery] = useState(() => params.get('q') ?? '');
  const [filter, setFilter] = useState<Filter>('all');
  const [view, setView] = useState<FolderView>('active');
  const [opening, setOpening] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(true);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [layout, setLayout] = useStoredChoice(PROJECT_LAYOUT_KEY, parseProjectLayout);
  const [columns, setColumns] = useStoredChoice(PROJECT_COLUMNS_KEY, parseProjectColumns);
  const [density, setDensity] = useStoredChoice(PROJECT_DENSITY_KEY, parseProjectDensity);
  const layoutPill = useId();
  const recent = useRecentWorkspaces();
  const countId = useId();
  const reduced = useReducedMotion() === true;
  const pending = useSyncExternalStore(subscribeProjectCreateIntent, () => projectCreateIntentSnapshot(actor.id), () => null);
  const pendingIntent = parseProjectCreateIntent(pending);
  const canWrite = actor.capabilities?.includes('projects.write') ?? true;

  // Folder display is saved centrally (m42). Until it is live the server answers FEATURE_NOT_IMPLEMENTED once; the page
  // then reads the plain project list and the folder actions stay off.
  const [available, setAvailable] = useState<boolean | null>(null);
  const availableRef = useRef<boolean | null>(null);
  const read = useCallback(async (query: Parameters<typeof listFolders>[0], signal: AbortSignal) => {
    if (availableRef.current === false) return listFoldersFallback(query, signal);
    try { const page = await listFolders(query, signal); if (availableRef.current !== true) { availableRef.current = true; setAvailable(true); } return page; }
    catch (reason) {
      if (!isFolderUnavailable(reason)) throw reason;
      availableRef.current = false; setAvailable(false); return listFoldersFallback(query, signal);
    }
  }, []);

  // The whole current place (top level, a group, or Archived) stays on screen; a search only marks it.
  const [revision, setRevision] = useState(0);
  const place = `${view}|${groupId ?? ''}|${revision}`;
  const list = useLiveResults<FolderItem>(`place=${place}`, (cursor, signal) => read({ view, groupId, cursor, limit: 50 }, signal));
  const { items: loaded, next: cursor, loading, initial, loadingMore, error: listError } = list;
  const { term } = useLiveSearch(query);
  // Search across every place: which projects match and which of their papers.
  const search = useLiveResults<FolderItem>(term ? `q=${term}|${view}|${revision}` : null, (_cursor, signal) => read({ q: term, view, scope: 'all', limit: 100 }, signal));
  const matches = useMemo(() => term ? new Map(search.items.map(item => [item.id, item.matched_presentation_ids])) : null, [term, search.items]);

  // Local results of folder writes, kept until the next read of the place.
  const [local, setLocal] = useState<Map<string, FolderItem>>(new Map());
  const [localBase, setLocalBase] = useState(loaded);
  if (localBase !== loaded) { setLocalBase(loaded); setLocal(new Map()); }
  const refresh = useCallback(() => setRevision(value => value + 1), []);
  const merged = useMemo(() => loaded.map(item => local.get(item.id) ?? item), [loaded, local]);

  const [groups, setGroups] = useState<ProjectGroup[]>([]);
  const [archivedGroups, setArchivedGroups] = useState<ProjectGroup[]>([]);
  useEffect(() => {
    if (!available) return;
    const controller = new AbortController();
    Promise.all([listGroups('active', controller.signal), listGroups('archived', controller.signal)])
      .then(([active, archived]) => { setGroups(active); setArchivedGroups(archived); })
      .catch(() => { if (!controller.signal.aborted) { setGroups([]); setArchivedGroups([]); } });
    return () => controller.abort();
  }, [available, revision]);
  const currentGroup = groupId ? groups.find(group => group.id === groupId) ?? null : null;

  const [openError, setOpenError] = useState('');
  const error = openError || listError;
  async function open(project: FolderItem) {
    if (plannedPresentation(project.presentation_type)) { router.push(`/projects/${project.id}`); return; }
    setOpening(project.id); setOpenError('');
    try {
      const workspace = project.casting_workspace_id ? (await api<Workspace>(`/api/v1/workspaces/${project.casting_workspace_id}`)).data : (await api<Workspace>('/api/v1/workspaces', mutation('POST', { project_id: project.id, initial_output: 'selection' }))).data;
      router.push(`/projects/${project.id}/casting/${workspace.id}/${workspace.active_output}`);
    } catch (reason) { setOpenError(errorMessage(reason)); setOpening(null); }
  }

  const visible = merged.filter(project => filter === 'all' || (filter === 'started') === Boolean(project.casting_workspace_id));
  // Matches that live elsewhere (another group, or not loaded yet) join the end of the view while searching.
  const elsewhere = term ? search.items.filter(item => !merged.some(row => row.id === item.id) && (filter === 'all' || (filter === 'started') === Boolean(item.casting_workspace_id))) : [];
  const shownGroups = view === 'archived' ? archivedGroups : groupId ? [] : groups;
  const matchedGroups = useMemo(() => term ? new Set(search.items.map(item => item.folder.group_id).filter((id): id is string => Boolean(id))) : null, [term, search.items]);
  const all = [...visible, ...elsewhere];
  const selected = detailsOpen ? all.find(project => project.id === selectedId) ?? visible[0] ?? null : null;
  const canCreate = actor.capabilities?.includes('workspaces.write') ?? true;
  const canCreateProject = actor.capabilities?.includes('projects.read') === true && actor.capabilities.includes('projects.write');
  const counts: Record<Filter, number> = { all: merged.length, started: merged.filter(project => project.casting_workspace_id).length, not_started: merged.filter(project => !project.casting_workspace_id).length };
  const openLabel = (project: FolderItem) => plannedPresentation(project.presentation_type) ? 'Open project' : project.casting_workspace_id ? 'Resume casting' : 'Open casting';
  const blocked = (project: FolderItem) => opening !== null || (!plannedPresentation(project.presentation_type) && !project.casting_workspace_id && !canCreate);
  const lastWorkspace = recent[0];
  const lastProject = lastWorkspace ? merged.find(project => project.id === lastWorkspace.projectId) : undefined;
  // The last opened project's folder is green unless the team chose a colour for it.
  const newestId = lastProject?.id ?? merged[0]?.id ?? null;
  const plannedCount = merged.filter(project => plannedPresentation(project.presentation_type)).length;
  const matchCount = term ? search.items.filter(item => filter === 'all' || (filter === 'started') === Boolean(item.casting_workspace_id)).length : 0;

  /* ---------- Folder writes ---------- */
  async function save(item: FolderItem, patch: Omit<ProjectFolderPatch, 'row_version'>, done?: { message: string; undo?: Omit<ProjectFolderPatch, 'row_version'>; reorder?: boolean }) {
    try {
      const saved = await updateFolder(item.id, { row_version: item.folder.row_version, ...patch });
      setLocal(current => new Map(current).set(saved.id, saved));
      if (done?.reorder !== false) refresh();
      if (done) toast({ message: done.message, ...(done.undo ? { action: { label: 'Undo', onSelect: () => void save(saved, done.undo!, { message: 'Undone.' }) } } : {}) });
    } catch (reason) {
      toast({ message: errorMessage(reason), tone: 'error' }); refresh();
    }
  }
  // The place's folders in shown order (pinned first) for Move earlier / later.
  const ordered = useMemo(() => [...merged].filter(item => !item.folder.archived).sort(compareFolders), [merged]);
  function handlersFor(item: FolderItem): FolderActionHandlers {
    const index = ordered.findIndex(row => row.id === item.id);
    const ready = item.presentations.find(paper => paper.latest_ready_version_id);
    return {
      onColor: color => { setLocal(current => new Map(current).set(item.id, { ...item, folder: { ...item.folder, color_key: color } })); void save(item, { color_key: color }, { message: color ? 'Folder colour saved for everyone.' : 'Folder colour reset.', reorder: false }); },
      onPin: () => void save(item, { pinned: !item.folder.pinned }, { message: item.folder.pinned ? `${item.name} unpinned.` : `${item.name} pinned to the top.`, undo: { pinned: item.folder.pinned } }),
      onShare: ready ? () => setDialog({ kind: 'share', seriesId: ready.id }) : null,
      onEdit: () => setDialog({ kind: 'edit', item }),
      onMove: () => setDialog({ kind: 'move', item }),
      onMoveBy: step => {
        const neighbour = ordered[index + step]; if (!neighbour || index < 0) return;
        void save(item, step < 0 ? { before_id: neighbour.id } : { after_id: neighbour.id }, { message: `${item.name} moved ${step < 0 ? 'earlier' : 'later'}.` });
      },
      onArchive: async () => {
        if (item.folder.archived) { void save(item, { archived: false }, { message: `${item.name} restored to Projects.`, undo: { archived: true } }); return; }
        if (!await confirm({ title: `Archive ${item.name}?`, description: 'The folder leaves Projects for everyone and moves to Archived, where anyone with access can restore it. The shared project, its casting and its presentations are kept unchanged.', confirmLabel: 'Archive folder' })) return;
        void save(item, { archived: true }, { message: `${item.name} archived.`, undo: { archived: false } });
      },
    };
  }
  async function moveTo(item: FolderItem, target: { groupId: string | null } | { newGroup: string }) {
    let destination: string | null; let label: string;
    if ('newGroup' in target) { const created = await createGroup({ name: target.newGroup }); destination = created.id; label = created.name; }
    else { destination = target.groupId; label = destination ? groups.find(group => group.id === destination)?.name ?? 'the group' : 'Projects'; }
    const saved = await updateFolder(item.id, { row_version: item.folder.row_version, group_id: destination });
    setLocal(current => new Map(current).set(saved.id, saved)); refresh();
    toast({ message: `${item.name} moved to ${label}.`, action: { label: 'Undo', onSelect: () => void save(saved, { group_id: item.folder.group_id }, { message: 'Undone.' }) } });
  }
  const saveGroup = useCallback(async (group: ProjectGroup, patch: Omit<ProjectGroupPatch, 'row_version'>, message: string) => {
    try { await updateGroup(group.id, { row_version: group.row_version, ...patch }); refresh(); toast({ message }); }
    catch (reason) { toast({ message: errorMessage(reason), tone: 'error' }); refresh(); }
  }, [refresh, toast]);

  /* ---------- Drag to reorder / drop into a group (pointer devices) ---------- */
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropAt, setDropAt] = useState<{ id: string; side: 'before' | 'after' } | null>(null);
  const [dropGroup, setDropGroup] = useState<string | null>(null);
  const draggable = Boolean(available && canWrite && view === 'active' && !term && filter === 'all');
  function dragFor(item: FolderItem) {
    if (!draggable || !item.can_edit) return undefined;
    return {
      dragging: dragId === item.id, side: dropAt?.id === item.id ? dropAt.side : null,
      onDragStart: (event: DragEvent) => { setDragId(item.id); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', item.name); },
      onDragEnd: () => { setDragId(null); setDropAt(null); setDropGroup(null); },
      onDragOver: (event: DragEvent) => {
        if (!dragId || dragId === item.id) return;
        event.preventDefault(); const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
        const side = layout === 'list' ? (event.clientY < box.top + box.height / 2 ? 'before' : 'after') : (event.clientX < box.left + box.width / 2 ? 'before' : 'after');
        setDropAt(current => current?.id === item.id && current.side === side ? current : { id: item.id, side });
      },
      onDrop: (event: DragEvent) => {
        event.preventDefault(); const moved = merged.find(row => row.id === dragId); const side = dropAt?.side ?? 'before';
        setDragId(null); setDropAt(null);
        if (moved && moved.id !== item.id) void save(moved, side === 'before' ? { before_id: item.id } : { after_id: item.id }, { message: `${moved.name} moved.` });
      },
    };
  }
  function dropInto(group: ProjectGroup) {
    if (!draggable || group.archived) return undefined;
    return {
      active: dropGroup === group.id,
      onDragOver: (event: DragEvent) => { if (!dragId) return; event.preventDefault(); setDropGroup(group.id); setDropAt(null); },
      onDragLeave: () => setDropGroup(current => current === group.id ? null : current),
      onDrop: (event: DragEvent) => {
        event.preventDefault(); const moved = merged.find(row => row.id === dragId); setDragId(null); setDropGroup(null);
        if (moved) void moveTo(moved, { groupId: group.id }).catch(reason => toast({ message: errorMessage(reason), tone: 'error' }));
      },
    };
  }

  /* ---------- Rendering ---------- */
  const filtersPanel = <>
    <div className="panel-section"><h3 className="panel-eyebrow">Show</h3>
      <div className="segmented segmented-vertical" role="group" aria-label="Filter loaded projects"><SegmentIndicator />{filters.map(item => <button key={item.value} type="button" aria-pressed={filter === item.value} aria-describedby={initial ? undefined : `${countId}-${item.value}`} onClick={() => setFilter(item.value)}><Icon name={item.icon} /><span className="segment-label">{item.label}</span>{!initial && <><span className="segment-count" aria-hidden="true">{counts[item.value]}</span><span id={`${countId}-${item.value}`} hidden>{counts[item.value]} loaded</span></>}</button>)}</div>
      {cursor && <p className="small muted">Counts cover the projects loaded so far.</p>}
    </div>
    {available && <div className="panel-section"><h3 className="panel-eyebrow">Folders</h3>
      <div className="segmented segmented-vertical" role="group" aria-label="Active or archived folders"><SegmentIndicator />
        <button type="button" aria-pressed={view === 'active'} onClick={() => setView('active')}><Icon name="projects" /><span className="segment-label">Projects</span></button>
        <button type="button" aria-pressed={view === 'archived'} onClick={() => { setView('archived'); if (groupId) router.push('/projects'); }}><Icon name="archive" /><span className="segment-label">Archived</span></button></div>
      {groups.length > 0 && <ul className="panel-links">{groups.map(group => <li key={group.id}><Link href={`/projects?group=${encodeURIComponent(group.id)}`} aria-current={group.id === groupId ? 'page' : undefined}><Icon name="group" /><span dir="auto">{group.name}</span><span className="segment-count" aria-hidden="true">{group.project_count}</span></Link></li>)}</ul>}
      {canWrite && <button type="button" className="button button-small" onClick={() => setDialog({ kind: 'new-group' })}><Icon name="plus" />New group</button>}
    </div>}
    {recent.length > 0 && <div className="panel-section"><h3 className="panel-eyebrow">Recently opened</h3><ul className="panel-links">{recent.map(item => <li key={item.workspaceId}><Link href={item.href}><Icon name="history" /><span dir="auto">{item.name}</span></Link></li>)}</ul></div>}
    <div className="section-note"><Icon name="lock" /><p>{central ? 'Access follows your Everyone account permissions. New projects save to the shared central records. Folder colours, pins, groups and order are shared with the team.' : 'Project access follows your acting user. This development environment contains synthetic projects only.'}</p></div>
  </>;

  const cardProps = (item: FolderItem, otherPlace: boolean) => {
    const index = ordered.findIndex(row => row.id === item.id);
    return { item, newest: item.id === newestId, selected: selected?.id === item.id, search: folderSearchState(item, term, matches), term,
      openLabel: openLabel(item), opening: opening === item.id, blocked: blocked(item), onOpenCasting: () => void open(item),
      onSelect: () => { setSelectedId(item.id); setDetailsOpen(true); }, canWrite, available: available === true,
      first: index <= 0, last: index < 0 || index === ordered.length - 1, handlers: handlersFor(item),
      place: otherPlace ? item.folder.group_id ? groups.find(group => group.id === item.folder.group_id)?.name ?? 'Another group' : 'Projects (top level)' : null };
  };
  const gridStyle = layout === 'grid' && columns !== 'auto' ? { '--folder-cols': columns } as React.CSSProperties : undefined;
  const empty = !visible.length && !shownGroups.length && !elsewhere.length;

  return <PageFrame className="projects-page" panel={{ title: 'Filters', subtitle: central ? 'Shared central project records' : 'Development project records', label: 'Project filters', body: filtersPanel, filters: { count: (filter === 'all' ? 0 : 1) + (view === 'archived' ? 1 : 0) } }}
    right={selected && !initial ? <ProjectPanel key={selected.id} project={selected} central={central} opening={opening === selected.id} disabled={blocked(selected)} onOpen={() => open(selected)} onClose={() => setDetailsOpen(false)} /> : undefined}>
    <header className="page-heading page-heading-kpi"><div><h1>Projects</h1><p>{central ? 'Shared Everyone projects and their presentations.' : 'Prepare presentations from your development projects.'}</p></div>
      {!initial && merged.length > 0 && <dl className="page-kpis">
        <div><dt>In progress</dt><dd><KpiNumber value={counts.started} /></dd></div>
        <div><dt>Not started</dt><dd><KpiNumber value={counts.not_started - plannedCount} /></dd></div>
        {plannedCount > 0 && <div><dt>Planned</dt><dd><KpiNumber value={plannedCount} /></dd></div>}
      </dl>}
    </header>
    <div className={`quick-actions${lastWorkspace ? ' has-resume' : ''}`}>
      {lastWorkspace && <Link className="quick-action resume-hero" href={lastWorkspace.href}>
        <span className="resume-hero-label"><strong>Resume last workspace</strong></span>
        <span className="resume-hero-cover"><CoverThumb title={lastProject?.name ?? lastWorkspace.name} subtitle="Casting in progress" client={lastProject?.client_name} /></span>
        <span className="resume-hero-text"><span className="resume-hero-name" dir="auto">{lastWorkspace.name}</span>{lastProject && <span className="resume-hero-meta" dir="auto" aria-hidden="true">{lastProject.client_name ?? 'Client not provided'} · Casting</span>}</span>
        <span className="notched-go resume-hero-go" aria-hidden="true"><Icon name="arrow" /></span>
      </Link>}
      <nav className="jump-to" aria-label="Jump to">
        <p className="jump-to-title" aria-hidden="true">Jump to</p>
        <Link className="quick-action" href="/library/cast"><span className="quick-action-icon"><Icon name="people" /></span><span><strong>Cast Library</strong><span>Reusable talent across projects</span></span></Link>
        <Link className="quick-action" href="/presentations"><span className="quick-action-icon"><Icon name="slides" /></span><span><strong>Presentations</strong><span>Saved versions and review links</span></span></Link>
      </nav>
    </div>
    <div className="page-toolbar folder-toolbar">
      <SearchField label="Search projects, clients or presentations" placeholder="Search projects, clients or presentations" value={query} onValueChange={setQuery} busy={search.loading} />
      <PanelToggle />
      <ViewSizeMenu layout={layout} columns={columns} columnChoices={PROJECT_COLUMN_CHOICES} onColumns={setColumns} density={density} densities={PROJECT_DENSITIES} onDensity={setDensity}
        gridNote={across => `${across} folders across`} densityNote="Taller rows show more of each project" />
      <div className="segmented cast-layout-toggle" role="group" aria-label="Project layout">{(['grid', 'list'] as const).map(value => <button key={value} type="button" aria-pressed={layout === value} onClick={() => setLayout(value)}>{layout === value && <motion.span layoutId={layoutPill} className="segment-pill" transition={glide} aria-hidden="true" />}<span className="segment-label">{value === 'grid' ? 'Grid' : 'List'}</span></button>)}</div>
      {canCreateProject && <button type="button" className="button button-primary" onClick={() => setCreating(true)}>{pendingIntent ? 'Resume project creation' : 'New project'}<Icon name="plus" /></button>}
    </div>
    {(groupId || view === 'archived') && <nav className="folder-crumbs" aria-label="Folder location">
      <Link href="/projects" onClick={() => setView('active')}><Icon name="projects" />Projects</Link><Icon name="chevron-right" />
      <span aria-current="page">{view === 'archived' ? 'Archived' : currentGroup?.name ?? 'Group'}</span>
      {view === 'archived' && <button type="button" className="button button-small button-quiet" onClick={() => setView('active')}>Back to Projects</button>}
    </nav>}
    {available === false && <p className="small muted folder-note" role="note"><Icon name="info" />Folder colours, pins, groups and archive are not available yet. Projects open as before.</p>}
    <section aria-label="Project list" className="stack">
      {error && <ErrorNotice message={error} retry={() => { setOpenError(''); list.reload(); }} />}
      <p className="sr-only" role="status" aria-live="polite">{search.loading ? 'Searching projects…' : term ? `${matchCount} ${matchCount === 1 ? 'project matches' : 'projects match'} “${term}”` : initial ? '' : `${visible.length} ${visible.length === 1 ? 'project' : 'projects'} shown`}</p>
      {term && !search.loading && <p className="folder-search-note" aria-hidden="true">{matchCount ? <><strong>{matchCount}</strong> {matchCount === 1 ? 'folder matches' : 'folders match'} — the matching papers are raised</> : 'No folder matches this search.'}</p>}
      {initial || (loading && !merged.length) ? <Loading label="Finding your projects…" /> : !empty ? <RevealList key={layout} className={layout === 'grid' ? 'folder-grid' : 'folder-list'} data-cols={layout === 'grid' && columns !== 'auto' ? columns : undefined}
        data-density={layout === 'list' ? density : undefined} data-searching={term ? true : undefined} style={gridStyle}>
        {shownGroups.map((group, index) => <RevealItem layout={reduced ? false : 'position'} key={`g-${group.id}`} className="folder-cell folder-cell-group">
          <GroupFolderView group={group} layout={layout} density={density} search={groupSearchState(group, term, matchedGroups)} term={term} canWrite={canWrite} available={available === true}
            first={index === 0} last={index === shownGroups.length - 1} onOpen={() => router.push(`/projects?group=${encodeURIComponent(group.id)}`)}
            onColor={color => void saveGroup(group, { color_key: color }, 'Group colour saved for everyone.')}
            onRename={() => setDialog({ kind: 'rename-group', group })}
            onMoveBy={step => { const neighbour = shownGroups[index + step]; if (neighbour) void saveGroup(group, step < 0 ? { before_id: neighbour.id } : { after_id: neighbour.id }, `${group.name} moved.`); }}
            onArchive={async () => {
              if (group.archived) { void saveGroup(group, { archived: false }, `${group.name} restored.`); return; }
              if (await confirm({ title: `Archive group ${group.name}?`, description: 'The group folder moves to Archived and its projects return to the top level. No project is archived or changed.', confirmLabel: 'Archive group' })) void saveGroup(group, { archived: true }, `${group.name} archived; its projects are back in Projects.`);
            }} dropTarget={dropInto(group)} />
        </RevealItem>)}
        {[...visible, ...elsewhere].map((item, index) => {
          const other = index >= visible.length;
          const props = { ...cardProps(item, other), drag: other ? undefined : dragFor(item) };
          return <RevealItem layout={reduced ? false : 'position'} key={item.id} className={`folder-cell${other && index === visible.length ? ' folder-cell-elsewhere' : ''}`}>
            {other && index === visible.length && <p className="folder-divider" aria-hidden="true">Matches in other places</p>}
            {layout === 'grid' ? <FolderCard {...props} /> : <FolderRow {...props} density={density} />}
          </RevealItem>; })}
      </RevealList>
        : <div className="empty-state"><Icon name={view === 'archived' ? 'archive' : 'projects'} /><h2>{view === 'archived' ? 'Nothing is archived.' : groupId ? 'This group is empty.' : merged.length ? 'No projects in this view.' : 'No accessible projects.'}</h2><p>{view === 'archived' ? 'Archived folders and groups appear here, ready to restore.' : groupId ? 'Move projects here from their folder action bar or by dragging them onto the group.' : merged.length ? 'Choose All to show every loaded project.' : canCreateProject ? 'Create a shared project to start preparing a presentation.' : 'Projects appear here when they are shared with your acting user.'}</p></div>}
      {cursor && <div className="load-more"><button className="button" onClick={() => void list.loadMore()} disabled={loadingMore}>{loadingMore ? 'Loading…' : 'Load more projects'}</button></div>}
    </section>
    {creating && <NewProject key={actor.id} actorId={actor.id} pendingIntent={pendingIntent} onClose={() => setCreating(false)} onCreated={project => { setCreating(false); router.push(`/projects/${encodeURIComponent(project.id)}`); }} onDirtyChange={onDirtyChange} />}
    {dialog?.kind === 'edit' && <EditProjectDialog project={dialog.item} onDirtyChange={onDirtyChange} onClose={() => { setDialog(null); refresh(); }}
      onSaved={project => { setLocal(current => { const base = current.get(project.id) ?? merged.find(row => row.id === project.id); return base ? new Map(current).set(project.id, withProject(base, project)) : current; }); setDialog(value => value?.kind === 'edit' ? { ...value, item: withProject(value.item, project) } : value); }} />}
    {dialog?.kind === 'move' && <MoveDialog name={dialog.item.name} current={dialog.item.folder.group_id} groups={groups} onMove={target => moveTo(dialog.item, target)} onClose={() => setDialog(null)} />}
    {dialog?.kind === 'new-group' && <GroupNameDialog title="New group" confirmLabel="Create group" onClose={() => setDialog(null)} onSubmit={async name => { await createGroup({ name }); refresh(); toast({ message: `Group ${name} created. Move projects into it from their action bar.` }); }} />}
    {dialog?.kind === 'rename-group' && <GroupNameDialog title={`Rename ${dialog.group.name}`} initial={dialog.group.name} confirmLabel="Rename" onClose={() => setDialog(null)}
      onSubmit={async name => { await updateGroup(dialog.group.id, { row_version: dialog.group.row_version, name }); refresh(); toast({ message: `Group renamed to ${name}.` }); }} />}
    {dialog?.kind === 'share' && <ShareDrawer seriesId={dialog.seriesId} actor={actor} onClose={() => setDialog(null)} />}
  </PageFrame>;
}

/** A saved central project merged into its folder (name and client change; the folder display stays). */
function withProject(base: FolderItem, project: Project): FolderItem {
  return { ...base, name: project.name, client_id: project.client_id, client_name: project.client_name, client_logo_asset_id: project.client_logo_asset_id,
    row_version: project.row_version, client_row_version: project.client_row_version, can_edit: project.can_edit };
}

function ProjectPanel({ project, central, opening, disabled, onOpen, onClose }: { project: Project; central: boolean; opening: boolean; disabled: boolean; onOpen: () => void; onClose: () => void }) {
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [series, setSeries] = useState<PresentationSeries[] | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(Boolean(project.casting_workspace_id));
  useEffect(() => {
    if (!project.casting_workspace_id) return;
    const controller = new AbortController();
    const workspaceId = project.casting_workspace_id;
    Promise.all([api<Workspace>(`/api/v1/workspaces/${workspaceId}`, { signal: controller.signal }), central ? api<PresentationSeries[]>(`/api/v1/presentation-series?workspace_id=${workspaceId}&limit=20`, { signal: controller.signal }).then(result => result.data).catch(() => null) : Promise.resolve(null)])
      .then(([saved, list]) => { setWorkspace(saved.data); setSeries(list); setError(''); })
      .catch(reason => { if (!controller.signal.aborted) setError(errorMessage(reason)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [project.casting_workspace_id, central]);
  const ready = (series ?? []).filter(item => item.latest_ready_version_no !== null && !item.archived);
  const planned = plannedPresentation(project.presentation_type);
  const status = planned ? 'Planned module' : project.casting_workspace_id ? 'Casting in progress' : 'Casting not started';
  return <RightPanel title={<span dir="auto">{project.name}</span>} subtitle={<span dir="auto">{project.client_name ?? 'Client not provided'}</span>} onClose={onClose} closeLabel="Close project details"
    footer={<button type="button" className="button button-primary button-block" onClick={onOpen} disabled={disabled} aria-label={`${planned ? 'Open project' : project.casting_workspace_id ? 'Resume casting' : 'Open casting'} for ${project.name}`}>{opening ? 'Opening…' : planned ? 'Open project' : project.casting_workspace_id ? 'Resume casting' : 'Start casting'}<Icon name="arrow" /></button>}>
    <div className="project-panel-cover"><CoverThumb title={project.name} subtitle={status} client={project.client_name} tone={planned ? 'muted' : 'default'} /></div>
    {planned ? <p className="muted small">{presentationTypeLabel(project.presentation_type)} preparation and generation are Planned. Open this saved project to manage its shared details.</p> : !project.casting_workspace_id ? <p className="muted small">No casting workspace yet. Opening casting creates one for this central project; project and client details stay in the central record.</p>
      : loading ? <Loading label="Loading workspace status…" /> : error ? <ErrorNotice message={error} /> : workspace && <>
        <div className="cluster"><span className="badge badge-outline">Casting</span>{workspace.has_unpublished_changes ? <span className="badge badge-dot badge-warn">Unpublished changes</span> : <span className="badge">No unpublished changes</span>}</div>
        <dl className="kv"><dt>Last presentation</dt><dd>{laneTitle(workspace.active_output)}</dd><dt>Last updated</dt><dd><StudioDateTime value={workspace.updated_at} /></dd><dt>Logo on slides</dt><dd>{workspace.logo_asset_id ? (workspace.logo_placement === 'every_slide' ? 'Every slide' : 'Cover only') : 'No logo selected'}</dd></dl>
        {central && <div className="stack"><h3 className="panel-eyebrow">Presentations</h3>{series === null ? <p className="small muted">Presentation status is unavailable right now.</p> : ready.length ? <ul className="project-panel-series">{ready.map(item => <li key={item.id}><span className="badge badge-dot badge-ok">Ready</span><span>{item.title} v{item.latest_ready_version_no}</span>{item.latest_ready_version_id && <Link className="button button-small button-quiet" href={`/presentations/versions/${item.latest_ready_version_id}`}>Open</Link>}</li>)}</ul> : <p className="small muted">No ready presentation versions yet.</p>}</div>}
      </>}
    {!planned && <Link className="button button-small project-overview-link" href={`/projects/${project.id}`}>Shared project overview<Icon name="arrow" /></Link>}
    <div className="stack"><h3 className="panel-eyebrow">Other presentation modules</h3><div className="cluster"><span className="badge badge-pending">Wardrobe · Planned</span><span className="badge badge-pending">Art direction · Planned</span><span className="badge badge-pending">Storyboard · Planned</span></div></div>
  </RightPanel>;
}
