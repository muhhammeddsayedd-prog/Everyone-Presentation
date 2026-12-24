'use client';

import Link from 'next/link';
import { m as motion, useReducedMotion } from 'motion/react';
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type DragEvent, type KeyboardEvent, type MouseEvent } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import type { PresentationSeries } from '@eps/domain';
import { compareFolders, folderSearchState, groupSearchState, type FolderColor, type FolderView, type ProjectGroupPatch } from '@eps/domain/project-folders';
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
import { InviteModal } from './members/InviteModal';
import { SharedPresentations } from './members/SharedPresentations';
import { plannedPresentation, presentationTypeLabel } from './project-presentation';
import { parseProjectCreateIntent, projectCreateIntentSnapshot, subscribeProjectCreateIntent } from '../lib/project-create-intent';
import { SearchField, useLiveResults, useLiveSearch } from './ui/useLiveSearch';
import { useConfirm } from './ui/Confirm';
import { useToast } from './ui/Toast';
import { useStoredChoice } from './ui/useStoredChoice';
import { ViewSizeMenu } from './ui/ViewSizeMenu';
import { createGroup, folderVersion, isFolderUnavailable, isTestProject, listFolders, listFoldersFallback, listGroups, setProjectLabel, updateFolder, updateGroup, type FolderItem, type FolderPatch, type ProjectGroup } from './projects/folder-api';
import { accessMessage } from './access/access-api';
import { useMyAccess } from './access/MyAccess';
import { ActionMenu, type MenuItem } from './ui/Menu';
import { ROLE_LABEL } from './members/member-format';
import { EditProjectDialog, GroupNameDialog, MoveDialog } from './projects/FolderDialogs';
import { FolderCard, FolderRow, GroupFolderView } from './projects/FolderViews';
import { FolderColorPop } from './projects/FolderActions';
import { SlideActionBar, type SlideAction } from './slide-editor/SlideActionBar';
import { useGroupShortcuts } from './shortcuts/ShortcutLayer';
import { EMPTY_SELECTION, extendSlide, pickSlide, pruneSelection, selectAll, type SlideSelection } from './slide-editor/slide-selection';
import { PROJECT_COLUMN_CHOICES, PROJECT_COLUMNS_KEY, PROJECT_DENSITIES, PROJECT_DENSITY_KEY, PROJECT_LAYOUT_KEY, PROJECT_SORTS, PROJECT_SORT_KEY, PROJECT_WHOSE, PROJECT_WHOSE_KEY,
  parseProjectColumns, parseProjectDensity, parseProjectLayout, parseProjectSort, parseProjectWhose, type ProjectSort, type ProjectWhose } from './projects/project-view-prefs';

type Filter = 'all' | 'started' | 'not_started';
const filters: { value: Filter; label: string; icon: IconName }[] = [{ value: 'all', label: 'All', icon: 'projects' }, { value: 'started', label: 'Casting in progress', icon: 'board' }, { value: 'not_started', label: 'Not started', icon: 'clock' }];
type Dialog = { kind: 'edit'; item: FolderItem } | { kind: 'move'; items: FolderItem[] } | { kind: 'group-selected'; items: FolderItem[] } | { kind: 'new-group' } | { kind: 'rename-group'; group: ProjectGroup } | { kind: 'share'; seriesId: string } | { kind: 'members'; item: FolderItem } | { kind: 'folder-access'; group: ProjectGroup };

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
  const [selection, setSelection] = useState<SlideSelection>(EMPTY_SELECTION);
  const [bar, setBar] = useState<{ at: { x: number; y: number }; keys: readonly string[] } | null>(null);
  const [colorPop, setColorPop] = useState<{ at: { x: number; y: number }; keys: readonly string[] } | null>(null);
  const [layout, setLayout] = useStoredChoice(PROJECT_LAYOUT_KEY, parseProjectLayout);
  const [columns, setColumns] = useStoredChoice(PROJECT_COLUMNS_KEY, parseProjectColumns);
  const [density, setDensity] = useStoredChoice(PROJECT_DENSITY_KEY, parseProjectDensity);
  // c25 (owner 2026-12-24): projects are private to the people on them. Which projects and the sort are kept in this
  // browser; colour, pin, order and "Hide for me" are personal on the server. Before c25 is live (GET /me/access is
  // absent) the page keeps the team-shared folder behaviour.
  const [whose, setWhose] = useStoredChoice(PROJECT_WHOSE_KEY, parseProjectWhose);
  const [sort, setSort] = useStoredChoice(PROJECT_SORT_KEY, parseProjectSort);
  const myAccess = useMyAccess();
  const c25 = myAccess.status === 'ready';
  const accessKnown = myAccess.status !== 'loading';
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
  const choice = c25 ? { filter: whose, sort } : {};
  const place = `${view}|${groupId ?? ''}|${revision}|${c25 ? `${whose}|${sort}` : ''}`;
  const list = useLiveResults<FolderItem>(accessKnown ? `place=${place}` : null, (cursor, signal) => read({ view, groupId, cursor, limit: 50, ...choice }, signal));
  const { items: loaded, next: cursor, loading, initial, loadingMore, error: listError } = list;
  const { term } = useLiveSearch(query);
  // Search across every place: which projects match and which of their papers.
  const search = useLiveResults<FolderItem>(term && accessKnown ? `q=${term}|${place}` : null, (_cursor, signal) => read({ q: term, view, scope: 'all', limit: 100, ...choice }, signal));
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
    // Planned modules, and an external person's project with no workspace yet (whether they may start one depends on
    // their role, which the overview reads), open the project overview instead of creating a workspace here.
    if (plannedPresentation(project.presentation_type) || (guest && !project.casting_workspace_id)) { router.push(`/projects/${project.id}`); return; }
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
  const guest = actor.kind === 'external';
  const canCreateProject = actor.capabilities?.includes('projects.read') === true && actor.capabilities.includes('projects.write');
  const counts: Record<Filter, number> = { all: merged.length, started: merged.filter(project => project.casting_workspace_id).length, not_started: merged.filter(project => !project.casting_workspace_id).length };
  const visit = (project: FolderItem) => router.push(`/projects/${encodeURIComponent(project.id)}`);
  const blocked = (project: FolderItem) => opening !== null || (!plannedPresentation(project.presentation_type) && !guest && !project.casting_workspace_id && !canCreate);
  const lastWorkspace = recent[0];
  const lastProject = lastWorkspace ? merged.find(project => project.id === lastWorkspace.projectId) : undefined;
  // The last opened project's folder is green unless the team chose a colour for it.
  const newestId = lastProject?.id ?? merged[0]?.id ?? null;
  const plannedCount = merged.filter(project => plannedPresentation(project.presentation_type)).length;
  const matchCount = term ? search.items.filter(item => filter === 'all' || (filter === 'started') === Boolean(item.casting_workspace_id)).length : 0;

  /* ---------- Folder writes ---------- */
  async function save(item: FolderItem, patch: Omit<FolderPatch, 'row_version'>, done?: { message: string; undo?: Omit<FolderPatch, 'row_version'>; reorder?: boolean }) {
    try {
      const saved = await updateFolder(item.id, { row_version: folderVersion(item), ...patch });
      setLocal(current => new Map(current).set(saved.id, saved));
      if (done?.reorder !== false) refresh();
      if (done) toast({ message: done.message, ...(done.undo ? { action: { label: 'Undo', onSelect: () => void save(saved, done.undo!, { message: 'Undone.' }) } } : {}) });
    } catch (reason) {
      toast({ message: accessMessage(reason) ?? errorMessage(reason), tone: 'error' }); refresh();
    }
  }
  // The place's folders in shown order (pinned first) for Move earlier / later.
  const ordered = useMemo(() => [...merged].filter(item => !item.folder.archived).sort(compareFolders), [merged]);
  async function bulk(targets: FolderItem[], patchFor: (item: FolderItem) => Omit<FolderPatch, 'row_version'> | null, message: string) {
    let failed = 0; let refusal: string | null = null;
    for (const item of targets) {
      const patch = patchFor(item); if (!patch) continue;
      try { const saved = await updateFolder(item.id, { row_version: folderVersion(item), ...patch }); setLocal(current => new Map(current).set(saved.id, saved)); }
      catch (reason) { failed += 1; refusal = refusal ?? accessMessage(reason); }
    }
    refresh();
    toast(failed ? { message: `${message} ${failed} could not be saved${refusal ? `: ${refusal}` : '; reload and try again.'}`, tone: 'error' } : { message });
  }
  // m68: the Studio 'test' label (a trial run). One toggle for the chosen projects; nothing else about them changes.
  async function labelItems(items: FolderItem[]) {
    const on = !items.every(isTestProject); let failed = 0;
    for (const item of items) {
      if (isTestProject(item) === on) continue;
      try { const saved = await setProjectLabel(item.id, { label: 'test', on }); setLocal(current => new Map(current).set(saved.id, saved)); }
      catch (reason) { failed += 1; if (items.length === 1) { toast({ message: errorMessage(reason), tone: 'error' }); return; } }
    }
    const what = items.length === 1 ? items[0].name : `${items.length} projects`;
    toast(failed ? { message: `${failed} could not be labelled; reload and try again.`, tone: 'error' }
      : { message: on ? `${what} marked as test.` : `${what} no longer marked as test.`, action: { label: 'Undo', onSelect: () => void labelItems(items.map(item => ({ ...item, labels: on ? ['test'] : [] }))) } });
  }
  async function archiveItems(items: FolderItem[]) {
    const restoring = items.every(item => item.folder.archived);
    if (restoring) { if (items.length === 1) void save(items[0], { archived: false }, { message: `${items[0].name} restored to Projects.`, undo: { archived: true } }); else void bulk(items, () => ({ archived: false }), `${items.length} folders restored.`); return; }
    const one = items.length === 1;
    if (!await confirm(c25 ? { title: one ? `Archive ${items[0].name} for everyone?` : `Archive ${items.length} projects for everyone?`, description: 'They leave Projects for everyone on them and move to Archived, where the owner or an admin can restore them. Their casting and presentations are kept unchanged. To clear it from your own list only, use Hide for me.', confirmLabel: one ? 'Archive for everyone' : `Archive ${items.length} for everyone` }
      : { title: one ? `Archive ${items[0].name}?` : `Archive ${items.length} folders?`, description: 'Archived folders leave Projects for everyone and move to Archived, where anyone with access can restore them. The shared projects, their casting and presentations are kept unchanged.', confirmLabel: one ? 'Archive folder' : `Archive ${items.length} folders` })) return;
    if (one) void save(items[0], { archived: true }, { message: `${items[0].name} archived.`, undo: { archived: false } });
    else void bulk(items.filter(item => !item.folder.archived), () => ({ archived: true }), `${items.length} folders archived.`);
  }
  /** c25: Hide for me / Show again. Only the caller's own list changes. */
  function hideItems(items: FolderItem[], hidden: boolean) {
    const what = items.length === 1 ? items[0].name : `${items.length} projects`;
    if (items.length === 1) void save(items[0], { hidden }, { message: hidden ? `${what} hidden from your list. Find it under Hidden.` : `${what} is back in your list.`, undo: { hidden: !hidden } });
    else void bulk(items, item => Boolean(item.folder.hidden) === hidden ? null : { hidden }, hidden ? `${what} hidden from your list. Find them under Hidden.` : `${what} back in your list.`);
    setSelection(EMPTY_SELECTION);
  }
  function moveBy(item: FolderItem, step: -1 | 1) {
    const index = ordered.findIndex(row => row.id === item.id); const neighbour = ordered[index + step]; if (!neighbour || index < 0) return;
    void save(item, step < 0 ? { before_id: neighbour.id } : { after_id: neighbour.id }, { message: `${item.name} moved ${step < 0 ? 'earlier' : 'later'}.` });
  }
  async function ungroupGroups(list: ProjectGroup[]) {
    const one = list.length === 1;
    if (!await confirm({ title: one ? `Ungroup ${list[0].name}?` : `Ungroup ${list.length} groups?`, description: 'The group folder moves to Archived and its projects return to the top level. No project is archived or changed.', confirmLabel: one ? 'Ungroup' : `Ungroup ${list.length} groups` })) return;
    for (const group of list) await saveGroup(group, { archived: true }, one ? `${group.name} ungrouped; its projects are back in Projects.` : `${group.name} ungrouped.`);
  }

  async function moveTo(items: FolderItem[], target: { groupId: string | null } | { newGroup: string }) {
    let destination: string | null; let label: string;
    if ('newGroup' in target) { const created = await createGroup({ name: target.newGroup }); destination = created.id; label = created.name; }
    else { destination = target.groupId; label = destination ? groups.find(group => group.id === destination)?.name ?? 'the group' : 'Projects'; }
    if (items.length === 1) {
      const [item] = items;
      const saved = await updateFolder(item.id, { row_version: folderVersion(item), group_id: destination });
      setLocal(current => new Map(current).set(saved.id, saved)); refresh(); setSelection(EMPTY_SELECTION);
      toast({ message: `${item.name} moved to ${label}.`, action: { label: 'Undo', onSelect: () => void save(saved, { group_id: item.folder.group_id }, { message: 'Undone.' }) } });
      return;
    }
    await bulk(items, item => item.folder.group_id === destination ? null : { group_id: destination }, `${items.length} folders moved to ${label}.`);
    setSelection(EMPTY_SELECTION);
  }
  const saveGroup = useCallback(async (group: ProjectGroup, patch: Omit<ProjectGroupPatch, 'row_version'>, message: string) => {
    try { await updateGroup(group.id, { row_version: group.row_version, ...patch }); refresh(); toast({ message }); }
    catch (reason) { toast({ message: accessMessage(reason) ?? errorMessage(reason), tone: 'error' }); refresh(); }
  }, [refresh, toast]);

  /* ---------- Drag to reorder / drop into a group (pointer devices) ---------- */
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropAt, setDropAt] = useState<{ id: string; side: 'before' | 'after' } | null>(null);
  const [dropGroup, setDropGroup] = useState<string | null>(null);
  // c25: order is personal, so anyone may drag, but only in "My order" (other sorts are the server's).
  const manualOrder = !c25 || sort === 'manual';
  const draggable = Boolean(available && (c25 || canWrite) && view === 'active' && !term && filter === 'all' && manualOrder && whose !== 'hidden');
  function dragFor(item: FolderItem) {
    if (!draggable || (!c25 && !item.can_edit)) return undefined;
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
    if (!draggable || group.archived || (c25 && group.can_manage !== true)) return undefined;
    return {
      active: dropGroup === group.id,
      onDragOver: (event: DragEvent) => { if (!dragId) return; event.preventDefault(); setDropGroup(group.id); setDropAt(null); },
      onDragLeave: () => setDropGroup(current => current === group.id ? null : current),
      onDrop: (event: DragEvent) => {
        event.preventDefault(); const moved = merged.find(row => row.id === dragId); setDragId(null); setDropGroup(null);
        if (moved && moved.access && !moved.access.can_manage) { toast({ message: `Only the owner or a Manager of ${moved.name} can move it into a group.`, tone: 'error' }); return; }
        if (moved) void moveTo([moved], { groupId: group.id }).catch(reason => toast({ message: accessMessage(reason) ?? errorMessage(reason), tone: 'error' }));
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
      {view === 'active' && whose === 'hidden' && c25 && <p className="small muted">Showing the projects you hid. Right-click one and choose Show again.</p>}
      {groups.length > 0 && <ul className="panel-links">{groups.map(group => <li key={group.id}><Link href={`/projects?group=${encodeURIComponent(group.id)}`} aria-current={group.id === groupId ? 'page' : undefined}><Icon name="group" /><span dir="auto">{group.name}</span><span className="segment-count" aria-hidden="true">{group.project_count}</span></Link></li>)}</ul>}
      {canWrite && <button type="button" className="button button-small" onClick={() => setDialog({ kind: 'new-group' })}><Icon name="plus" />New group</button>}
    </div>}
    {recent.length > 0 && <div className="panel-section"><h3 className="panel-eyebrow">Recently opened</h3><ul className="panel-links">{recent.map(item => <li key={item.workspaceId}><Link href={item.href}><Icon name="history" /><span dir="auto">{item.name}</span></Link></li>)}</ul></div>}
    <div className="section-note"><Icon name="lock" /><p>{c25 ? 'Projects are private to the people invited to them. Folder colours, pins, order and hidden projects are yours only; nobody else sees them.'
      : central ? 'Access follows your Everyone account permissions. New projects save to the shared central records. Folder colours, pins, groups and order are shared with the team.' : 'Project access follows your acting user. This development environment contains synthetic projects only.'}</p></div>
  </>;

  /* ---------- Selection (click, Ctrl/Cmd, Shift, Ctrl+A, Shift+Arrow, Escape) and the right-click action bar ---------- */
  const order = [...shownGroups.map(group => `g:${group.id}`), ...all.map(item => `p:${item.id}`)];
  const chosen = pruneSelection(selection, order);
  const chosenSet = new Set(chosen.keys);
  const projectOf = (key: string) => all.find(item => `p:${item.id}` === key);
  const groupOf = (key: string) => shownGroups.find(group => `g:${group.id}` === key);
  function focusKey(key: string) { document.querySelector<HTMLElement>(`[data-folder-key="${CSS.escape(key)}"] [data-folder-focus]`)?.focus(); }
  function pickFor(key: string): { chosen: boolean; onPick: (event: MouseEvent) => void; onActivate: () => void; onContext: (event: MouseEvent) => void; onKey: (event: KeyboardEvent<HTMLElement>) => void } {
    const item = projectOf(key); const group = groupOf(key);
    const openBar = (at: { x: number; y: number }) => {
      const keys = chosenSet.has(key) ? chosen.keys : [key];
      if (!chosenSet.has(key)) setSelection({ keys: [key], anchor: key });
      setBar({ at, keys }); setColorPop(null);
    };
    return {
      chosen: chosenSet.has(key),
      onPick: event => {
        const toggle = event.ctrlKey || event.metaKey; const range = event.shiftKey;
        // A plain click on the folder that is already chosen and showing its details closes the panel and deselects it.
        // The second click of a double-click (event.detail > 1) is left alone so double-click still opens the project.
        if (item && !toggle && !range && event.detail <= 1 && selected?.id === item.id && chosen.keys.length === 1 && chosenSet.has(key)) {
          setSelection(EMPTY_SELECTION); setDetailsOpen(false); return;
        }
        if (event.detail > 1 && item && chosenSet.has(key)) return;
        setSelection(pickSlide(chosen, order, key, { toggle, range }));
        if (item && !toggle && !range) { setSelectedId(item.id); setDetailsOpen(true); }
      },
      onActivate: () => { if (item) router.push(`/projects/${encodeURIComponent(item.id)}`); else if (group && !group.archived) router.push(`/projects?group=${encodeURIComponent(group.id)}`); },
      onContext: event => openBar({ x: event.clientX, y: event.clientY }),
      onKey: event => {
        const k = event.key;
        if ((event.ctrlKey || event.metaKey) && k.toLowerCase() === 'a') { event.preventDefault(); setSelection(selectAll(order)); return; }
        if (k === 'Escape' && chosen.keys.length) { event.preventDefault(); setSelection(EMPTY_SELECTION); return; }
        if (k === 'ContextMenu' || (k === 'F10' && event.shiftKey)) {
          event.preventDefault(); const box = (event.currentTarget as HTMLElement).getBoundingClientRect(); openBar({ x: box.left + 16, y: box.top + 16 }); return;
        }
        if (event.shiftKey && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(k)) {
          event.preventDefault(); const next = extendSlide(chosen.keys.length ? chosen : { keys: [key], anchor: key }, order, key, k === 'ArrowLeft' || k === 'ArrowUp' ? -1 : 1);
          setSelection(next.selection); requestAnimationFrame(() => focusKey(next.focus));
        }
      },
    };
  }
  const writeWhy = available !== true ? 'Folder actions are not available yet' : !canWrite ? 'Needs project write permission' : false;
  // c25: colour, pin, order and Hide are personal (project read access is enough); archive is owner/admin; grouping
  // needs Manager on the project and on the group. Before c25 every folder write follows project write access.
  const personalWhy = available !== true ? 'Folder actions are not available yet' : false;
  const orderWhy = manualOrder ? false : 'Choose Sort › My order to arrange by hand';
  const manages = (item: FolderItem) => !item.access || item.access.can_manage;
  const archives = (item: FolderItem) => !item.access || item.access.can_archive;
  const groupManages = (group: ProjectGroup) => group.can_manage === true;
  function actionsFor(keys: readonly string[]): { title: string; actions: SlideAction[] } {
    const items = keys.map(projectOf).filter((item): item is FolderItem => Boolean(item));
    const picked = keys.map(groupOf).filter((group): group is ProjectGroup => Boolean(group));
    const color = (at: { x: number; y: number } | null) => () => setColorPop({ at: at ?? bar?.at ?? { x: 200, y: 200 }, keys: [...keys] });
    const actions: SlideAction[] = [];
    const failMove = (reason: unknown) => toast({ message: accessMessage(reason) ?? errorMessage(reason), tone: 'error' });
    if (items.length === 1 && !picked.length) {
      const [item] = items; const index = ordered.findIndex(row => row.id === item.id);
      const ready = item.presentations.find(paper => paper.latest_ready_version_id);
      const editWhy = writeWhy || (!item.can_edit ? 'Needs write access to this project' : false);
      const ownWhy = c25 ? personalWhy : editWhy;
      const restoreFirst = item.folder.archived ? 'Restore it first' : false;
      const grouping = !c25 || manages(item);
      actions.push(
        { key: 'overview', icon: 'arrow', label: 'Open project', onSelect: () => visit(item) },
        ...(item.casting_workspace_id ? [{ key: 'open', icon: 'board' as const, label: 'Resume casting', onSelect: () => void open(item), disabled: blocked(item) ? 'Opening is not available now' : false as const }] : []),
        { key: 'details', icon: 'info', label: 'Show details', onSelect: () => { setSelectedId(item.id); setDetailsOpen(true); } },
        { key: 'share', icon: 'share', label: 'Share latest presentation', onSelect: () => ready && setDialog({ kind: 'share', seriesId: ready.id }), disabled: ready ? false : 'No ready presentation yet' },
        { key: 'invite', icon: guest || (c25 && !manages(item)) ? 'people' : 'user-plus', label: guest || (c25 && !manages(item)) ? 'People with access' : 'Invite people', onSelect: () => setDialog({ kind: 'members', item }) },
        { key: 'color', icon: 'image', label: 'Folder colour', onSelect: color(null), disabled: restoreFirst || ownWhy, split: true },
        { key: 'pin', icon: 'pin', label: item.folder.pinned ? 'Unpin' : 'Pin to the top', pressed: item.folder.pinned, disabled: restoreFirst || ownWhy,
          onSelect: () => void save(item, { pinned: !item.folder.pinned }, { message: item.folder.pinned ? `${item.name} unpinned.` : `${item.name} pinned to the top.`, undo: { pinned: item.folder.pinned } }) },
        { key: 'edit', icon: 'edit', label: 'Rename or change client', onSelect: () => setDialog({ kind: 'edit', item }), disabled: item.can_edit ? false : 'Needs write access to this project' },
      );
      if (grouping) actions.push(
        { key: 'group-new', icon: 'group', label: 'Group into a new group…', onSelect: () => setDialog({ kind: 'group-selected', items }), disabled: restoreFirst || (c25 ? personalWhy : editWhy), split: true },
        { key: 'move', icon: 'layers', label: 'Move to group…', onSelect: () => setDialog({ kind: 'move', items }), disabled: restoreFirst || (c25 ? personalWhy : editWhy) },
      );
      if (grouping && item.folder.group_id) actions.push({ key: 'ungroup', icon: 'ungroup', label: 'Remove from group', disabled: c25 ? personalWhy : editWhy, onSelect: () => void moveTo([item], { groupId: null }).catch(failMove) });
      actions.push(
        { key: 'earlier', icon: 'chevron-left', label: 'Move earlier', onSelect: () => moveBy(item, -1), split: !grouping, disabled: ownWhy || orderWhy || (item.folder.archived || index <= 0 ? 'Already first' : false) },
        { key: 'later', icon: 'chevron-right', label: 'Move later', onSelect: () => moveBy(item, 1), disabled: ownWhy || orderWhy || (item.folder.archived || index < 0 || index === ordered.length - 1 ? 'Already last' : false) },
        { key: 'test', icon: 'flask', label: isTestProject(item) ? 'Not a test' : 'Mark as test', pressed: isTestProject(item), onSelect: () => void labelItems(items), disabled: editWhy, split: true },
      );
      if (c25) actions.push({ key: 'hide', icon: item.folder.hidden ? 'eye' : 'eye-closed', label: item.folder.hidden ? 'Show again' : 'Hide for me', onSelect: () => hideItems(items, !item.folder.hidden), disabled: personalWhy });
      if (!c25 || archives(item)) actions.push({ key: 'archive', icon: 'archive', label: item.folder.archived ? (c25 ? 'Restore for everyone' : 'Restore to Projects') : c25 ? 'Archive for everyone…' : 'Archive…', danger: !item.folder.archived,
        onSelect: () => void archiveItems(items), disabled: c25 ? personalWhy : editWhy });
      return { title: item.name, actions };
    }
    if (items.length) {
      const editWhy = writeWhy || (items.some(item => !item.can_edit) ? 'Needs write access to every chosen project' : false);
      const ownWhy = c25 ? personalWhy : editWhy;
      const active = items.filter(item => !item.folder.archived); const allPinned = active.length > 0 && active.every(item => item.folder.pinned);
      const grouping = !c25 || items.every(manages);
      if (grouping) actions.push(
        { key: 'group-new', icon: 'group', label: `Group ${items.length} into a new group…`, onSelect: () => setDialog({ kind: 'group-selected', items: active }), disabled: (c25 ? personalWhy : editWhy) || (active.length < 1 ? 'Restore them first' : false) },
        { key: 'move', icon: 'layers', label: 'Move to group…', onSelect: () => setDialog({ kind: 'move', items: active }), disabled: (c25 ? personalWhy : editWhy) || (active.length < 1 ? 'Restore them first' : false) },
      );
      if (grouping && items.some(item => item.folder.group_id)) actions.push({ key: 'ungroup', icon: 'ungroup', label: 'Remove from group', disabled: c25 ? personalWhy : editWhy,
        onSelect: () => void moveTo(items.filter(item => item.folder.group_id), { groupId: null }).catch(failMove) });
      actions.push(
        { key: 'color', icon: 'image', label: 'Folder colour', onSelect: color(null), disabled: ownWhy, split: grouping },
        { key: 'pin', icon: 'pin', label: allPinned ? 'Unpin all' : 'Pin all to the top', pressed: allPinned, disabled: ownWhy,
          onSelect: () => void bulk(active, item => item.folder.pinned === !allPinned ? null : { pinned: !allPinned }, allPinned ? `${active.length} folders unpinned.` : `${active.length} folders pinned.`) },
        { key: 'test', icon: 'flask', label: items.every(isTestProject) ? 'Not tests' : 'Mark all as test', pressed: items.every(isTestProject), onSelect: () => void labelItems(items), disabled: editWhy, split: true },
      );
      if (c25) { const allHidden = items.every(item => item.folder.hidden);
        actions.push({ key: 'hide', icon: allHidden ? 'eye' : 'eye-closed', label: allHidden ? 'Show all again' : 'Hide all for me', onSelect: () => hideItems(items, !allHidden), disabled: personalWhy }); }
      if (!c25 || items.every(archives)) actions.push({ key: 'archive', icon: 'archive', label: items.every(item => item.folder.archived) ? (c25 ? 'Restore all for everyone' : 'Restore all') : c25 ? 'Archive all for everyone…' : 'Archive all…',
        danger: !items.every(item => item.folder.archived), onSelect: () => void archiveItems(items), disabled: c25 ? personalWhy : editWhy });
    }
    if (picked.length === 1 && !items.length) {
      const [group] = picked; const index = shownGroups.findIndex(row => row.id === group.id);
      const shareWhy = c25 ? personalWhy : writeWhy; const manageGroup = !c25 || groupManages(group);
      const restoreFirst = group.archived ? 'Restore it first' : false;
      actions.push({ key: 'open-group', icon: 'arrow', label: 'Open group', onSelect: () => router.push(`/projects?group=${encodeURIComponent(group.id)}`), disabled: restoreFirst });
      if (manageGroup) actions.push({ key: 'rename', icon: 'edit', label: 'Rename group…', onSelect: () => setDialog({ kind: 'rename-group', group }), disabled: (c25 ? personalWhy : writeWhy) || restoreFirst });
      actions.push(
        // m69g: access on the folder flows down to every workspace in it; central SQL decides who may invite.
        { key: 'invite-folder', icon: guest || !manageGroup ? 'people' : 'user-plus', label: guest || !manageGroup ? 'People with access…' : 'Invite people…', onSelect: () => setDialog({ kind: 'folder-access', group }), disabled: restoreFirst },
        { key: 'color', icon: 'image', label: 'Group colour', onSelect: color(null), disabled: shareWhy || restoreFirst, split: true },
        { key: 'earlier', icon: 'chevron-left', label: 'Move earlier', onSelect: () => { const n = shownGroups[index - 1]; if (n) void saveGroup(group, { before_id: n.id }, `${group.name} moved.`); }, disabled: shareWhy || orderWhy || (index <= 0 || group.archived ? 'Already first' : false) },
        { key: 'later', icon: 'chevron-right', label: 'Move later', onSelect: () => { const n = shownGroups[index + 1]; if (n) void saveGroup(group, { after_id: n.id }, `${group.name} moved.`); }, disabled: shareWhy || orderWhy || (index === shownGroups.length - 1 || group.archived ? 'Already last' : false) },
      );
      if (manageGroup) actions.push(group.archived ? { key: 'restore-group', icon: 'refresh', label: 'Restore group', onSelect: () => void saveGroup(group, { archived: false }, `${group.name} restored.`), disabled: c25 ? personalWhy : writeWhy, split: true }
        : { key: 'ungroup-groups', icon: 'ungroup', label: 'Ungroup…', danger: true, onSelect: () => void ungroupGroups([group]), disabled: c25 ? personalWhy : writeWhy, split: true });
      return { title: `Group ${group.name}`, actions };
    }
    if (picked.length) {
      const live = picked.filter(group => !group.archived && (!c25 || groupManages(group)));
      if (live.length) actions.push({ key: 'ungroup-groups', icon: 'ungroup', label: `Ungroup ${live.length} ${live.length === 1 ? 'group' : 'groups'}…`, danger: true, onSelect: () => void ungroupGroups(live), disabled: c25 ? personalWhy : writeWhy, split: Boolean(items.length) });
    }
    const total = items.length + picked.length;
    return { title: `${total} chosen`, actions };
  }
  function colorFor(keys: readonly string[]): FolderColor | null | 'mixed' {
    const values = keys.map(key => projectOf(key)?.folder.color_key ?? groupOf(key)?.color_key ?? null);
    return values.every(value => value === values[0]) ? values[0] ?? null : 'mixed';
  }
  function applyColor(keys: readonly string[], color: FolderColor | null) {
    const items = keys.map(projectOf).filter((item): item is FolderItem => Boolean(item));
    const picked = keys.map(groupOf).filter((group): group is ProjectGroup => Boolean(group));
    if (items.length === 1) {
      const [item] = items;
      setLocal(current => new Map(current).set(item.id, { ...item, folder: { ...item.folder, color_key: color } }));
      void save(item, { color_key: color }, { message: color ? (c25 ? 'Folder colour saved for you.' : 'Folder colour saved for everyone.') : 'Folder colour reset.', reorder: false });
    } else if (items.length) void bulk(items, item => item.folder.color_key === color ? null : { color_key: color }, `${items.length} folders recoloured.`);
    for (const group of picked) void saveGroup(group, { color_key: color ?? 'neutral' }, c25 ? 'Group colour saved for you.' : 'Group colour saved for everyone.');
  }
  const cardProps = (item: FolderItem, otherPlace: boolean) => ({
    item, newest: item.id === newestId, search: folderSearchState(item, term, matches), term,
    openLabel: 'Open project', opening: false, blocked: false, onOpenCasting: () => visit(item), ...pickFor(`p:${item.id}`), owner: ownerLabel(item),
    place: otherPlace ? item.folder.group_id ? groups.find(group => group.id === item.folder.group_id)?.name ?? 'Another group' : 'Projects (top level)' : null });
  const many = chosen.keys.length > 1 ? actionsFor(chosen.keys) : null;
  // Package K: Cmd/Ctrl+G groups the chosen folders into a new group; Cmd/Ctrl+Shift+G ungroups group folders or takes
  // projects out of their group (the same bar actions, so their checks and confirmations apply).
  useGroupShortcuts('folders', { label: 'folders', selection: chosen.keys, actions: () => actionsFor(chosen.keys).actions });
  const gridStyle = layout === 'grid' && columns !== 'auto' ? { '--folder-cols': columns } as React.CSSProperties : undefined;
  const empty = !visible.length && !shownGroups.length && !elsewhere.length;

  return <PageFrame className="projects-page" panel={{ title: 'Filters', subtitle: central ? 'Shared central project records' : 'Development project records', label: 'Project filters', body: filtersPanel, filters: { count: (filter === 'all' ? 0 : 1) + (view === 'archived' ? 1 : 0) } }}
    right={selected && !initial ? <ProjectPanel key={selected.id} project={selected} access={selected.access} central={central} onClose={() => setDetailsOpen(false)} /> : undefined}>
    <header className="page-heading page-heading-kpi"><div><h1>Projects</h1><p>{c25 ? 'Your projects and the ones you are invited to, with their presentations.' : central ? 'Shared Everyone projects and their presentations.' : 'Prepare presentations from your development projects.'}</p></div>
      {!initial && merged.length > 0 && <dl className="page-kpis">
        <div><dt>In progress</dt><dd><KpiNumber value={counts.started} /></dd></div>
        <div><dt>Not started</dt><dd><KpiNumber value={counts.not_started - plannedCount} /></dd></div>
        {plannedCount > 0 && <div><dt>Planned</dt><dd><KpiNumber value={plannedCount} /></dd></div>}
      </dl>}
    </header>
    <SharedPresentations />
    <div className={`quick-actions${lastWorkspace ? ' has-resume' : ''}`}>
      {lastWorkspace && <Link className="quick-action resume-hero" href={lastWorkspace.href}>
        <span className="resume-hero-label"><strong>Resume last workspace</strong></span>
        <span className="resume-hero-cover"><CoverThumb title={lastProject?.name ?? lastWorkspace.name} subtitle="Casting in progress" client={lastProject?.client_name} /></span>
        <span className="resume-hero-text"><span className="resume-hero-name" dir="auto">{lastWorkspace.name}</span>{lastProject && <span className="resume-hero-meta" dir="auto" aria-hidden="true">{lastProject.client_name ?? 'Client not provided'} · Casting</span>}</span>
        <span className="notched-go resume-hero-go" aria-hidden="true"><Icon name="arrow" /></span>
      </Link>}
      <nav className="jump-to" aria-label="Jump to">
        <p className="jump-to-title" aria-hidden="true">Jump to</p>
        {!guest && <Link className="quick-action" href="/library"><span className="quick-action-icon"><Icon name="library" /></span><span><strong>Library</strong><span>Cast and other reusable material</span></span></Link>}
        <Link className="quick-action" href="/presentations"><span className="quick-action-icon"><Icon name="slides" /></span><span><strong>Presentations</strong><span>Saved versions and review links</span></span></Link>
      </nav>
    </div>
    <div className="page-toolbar folder-toolbar">
      <SearchField label="Search projects, clients or presentations" placeholder="Search projects" value={query} onValueChange={setQuery} busy={search.loading} />
      {c25 && <ProjectChoiceMenus whose={whose} onWhose={value => { setWhose(value); setSelection(EMPTY_SELECTION); }} sort={sort} onSort={setSort} />}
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
    <p className="folder-hint" aria-hidden="true">Click to choose · Ctrl or Shift to choose more · Double-click to open · Right-click for actions</p>
    <section aria-label="Project list" className="stack" onClick={event => { if ((event.target as Element).matches('.folder-grid, .folder-list, section')) setSelection(EMPTY_SELECTION); }}>
      {error && <ErrorNotice message={error} retry={() => { setOpenError(''); list.reload(); }} />}
      <p className="sr-only" role="status" aria-live="polite">{search.loading ? 'Searching projects…' : term ? `${matchCount} ${matchCount === 1 ? 'project matches' : 'projects match'} “${term}”` : initial ? '' : `${visible.length} ${visible.length === 1 ? 'project' : 'projects'} shown`}</p>
      {term && !search.loading && <p className="folder-search-note" aria-hidden="true">{matchCount ? <><strong>{matchCount}</strong> {matchCount === 1 ? 'folder matches' : 'folders match'} — the matching papers are raised</> : 'No folder matches this search.'}</p>}
      {initial || (loading && !merged.length) ? <Loading label="Finding your projects…" /> : !empty ? <RevealList key={layout} className={layout === 'grid' ? 'folder-grid' : 'folder-list'} data-cols={layout === 'grid' && columns !== 'auto' ? columns : undefined}
        data-density={layout === 'list' ? density : undefined} data-searching={term ? true : undefined} style={gridStyle}>
        {shownGroups.map(group => <RevealItem layout={reduced ? false : 'position'} key={`g-${group.id}`} className="folder-cell folder-cell-group" data-folder-key={`g:${group.id}`}>
          <GroupFolderView group={group} layout={layout} density={density} search={groupSearchState(group, term, matchedGroups)} term={term} {...pickFor(`g:${group.id}`)} dropTarget={dropInto(group)} />
        </RevealItem>)}
        {[...visible, ...elsewhere].map((item, index) => {
          const other = index >= visible.length;
          const props = { ...cardProps(item, other), drag: other ? undefined : dragFor(item) };
          return <RevealItem layout={reduced ? false : 'position'} key={item.id} className={`folder-cell${other && index === visible.length ? ' folder-cell-elsewhere' : ''}`} data-folder-key={`p:${item.id}`}>
            {other && index === visible.length && <p className="folder-divider" aria-hidden="true">Matches in other places</p>}
            {layout === 'grid' ? <FolderCard {...props} /> : <FolderRow {...props} density={density} />}
          </RevealItem>; })}
      </RevealList>
        : c25 && view === 'active' && !groupId ? <PrivateEmpty whose={whose} any={merged.length > 0} canCreate={canCreateProject} onCreate={() => setCreating(true)} onAll={() => setWhose('all')} />
        : <div className="empty-state"><Icon name={view === 'archived' ? 'archive' : 'projects'} /><h2>{view === 'archived' ? 'Nothing is archived.' : groupId ? 'This group is empty.' : merged.length ? 'No projects in this view.' : 'No accessible projects.'}</h2><p>{view === 'archived' ? 'Archived folders and groups appear here, ready to restore.' : groupId ? 'Right-click a project and choose Move to group, or drag it onto the group.' : merged.length ? 'Choose All to show every loaded project.' : canCreateProject ? 'Create a shared project to start preparing a presentation.' : 'Projects appear here when they are shared with your acting user.'}</p></div>}
      {cursor && <div className="load-more"><button className="button" onClick={() => void list.loadMore()} disabled={loadingMore}>{loadingMore ? 'Loading…' : 'Load more projects'}</button></div>}
    </section>
    {creating && <NewProject key={actor.id} actorId={actor.id} pendingIntent={pendingIntent} onClose={() => setCreating(false)} onCreated={project => { setCreating(false); router.push(`/projects/${encodeURIComponent(project.id)}`); }} onDirtyChange={onDirtyChange} />}
    {dialog?.kind === 'edit' && <EditProjectDialog project={dialog.item} onDirtyChange={onDirtyChange} onClose={() => { setDialog(null); refresh(); }}
      onSaved={project => { setLocal(current => { const base = current.get(project.id) ?? merged.find(row => row.id === project.id); return base ? new Map(current).set(project.id, withProject(base, project)) : current; }); setDialog(value => value?.kind === 'edit' ? { ...value, item: withProject(value.item, project) } : value); }} />}
    {dialog?.kind === 'move' && <MoveDialog name={dialog.items.length === 1 ? dialog.items[0].name : `${dialog.items.length} folders`}
      current={dialog.items.every(item => item.folder.group_id === dialog.items[0].folder.group_id) ? dialog.items[0].folder.group_id : '__mixed__'} groups={c25 ? groups.filter(groupManages) : groups}
      onMove={target => moveTo(dialog.items, target)} onClose={() => setDialog(null)} />}
    {dialog?.kind === 'group-selected' && <GroupNameDialog title={dialog.items.length === 1 ? `Group ${dialog.items[0].name}` : `Group ${dialog.items.length} folders`} confirmLabel="Create group"
      onClose={() => setDialog(null)} onSubmit={name => moveTo(dialog.items, { newGroup: name })} />}
    {dialog?.kind === 'new-group' && <GroupNameDialog title="New group" confirmLabel="Create group" onClose={() => setDialog(null)} onSubmit={async name => { await createGroup({ name }); refresh(); toast({ message: `Group ${name} created. Right-click projects and choose Move to group.` }); }} />}
    {dialog?.kind === 'rename-group' && <GroupNameDialog title={`Rename ${dialog.group.name}`} initial={dialog.group.name} confirmLabel="Rename" onClose={() => setDialog(null)}
      onSubmit={async name => { await updateGroup(dialog.group.id, { row_version: dialog.group.row_version, name }); refresh(); toast({ message: `Group renamed to ${name}.` }); }} />}
    {bar && (() => { const { title, actions } = actionsFor(bar.keys); return actions.length ? <SlideActionBar title={title} actions={actions} at={bar.at} onClose={() => setBar(null)} /> : null; })()}
    {colorPop && <FolderColorPop at={colorPop.at} value={colorFor(colorPop.keys)} title={colorPop.keys.length > 1 ? `Colour for ${colorPop.keys.length} folders` : 'Folder colour'}
      onPick={color => applyColor(colorPop.keys, color)} onClose={() => setColorPop(null)} />}
    {many && many.actions.length > 0 && !bar && <div className="folder-dock" role="region" aria-label="Chosen folders"><span className="folder-dock-count">{chosen.keys.length} chosen</span>
      <SlideActionBar docked title={many.title} actions={many.actions} />
      <button type="button" className="icon-button" aria-label="Clear the choice" onClick={() => setSelection(EMPTY_SELECTION)}><Icon name="close" /></button></div>}
    {dialog?.kind === 'share' && <ShareDrawer seriesId={dialog.seriesId} actor={actor} onClose={() => setDialog(null)} />}
    {dialog?.kind === 'members' && <InviteModal projectId={dialog.item.id} onClose={() => setDialog(null)} />}
    {dialog?.kind === 'folder-access' && <InviteModal scope={{ type: 'folder', id: dialog.group.id, name: dialog.group.name }} onClose={() => setDialog(null)} />}
  </PageFrame>;
}

/** c25: who owns a project that is not yours (null when it is yours, or before c25). */
function ownerLabel(item: FolderItem): string | null {
  if (!item.access || item.access.is_owner) return null;
  return item.access.owner?.name ?? 'Shared with you';
}

/** c25: "Which projects" (My projects / Shared with me / All / Hidden) and Sort, beside the search. */
function ProjectChoiceMenus({ whose, onWhose, sort, onSort }: { whose: ProjectWhose; onWhose: (value: ProjectWhose) => void; sort: ProjectSort; onSort: (value: ProjectSort) => void }) {
  const whoseLabel = PROJECT_WHOSE.find(item => item.value === whose)?.label ?? 'All';
  const sortLabel = PROJECT_SORTS.find(item => item.value === sort)?.label ?? 'Last edited';
  const sortItems: MenuItem[] = [{ kind: 'label', label: 'Sort by' }];
  for (const item of PROJECT_SORTS) {
    if (item.value === 'manual') sortItems.push({ kind: 'separator' });
    sortItems.push({ label: item.label, checked: sort === item.value, onSelect: () => onSort(item.value) });
  }
  return <>
    <ActionMenu label={`Which projects: ${whoseLabel}`} align="start" triggerClassName="button folder-whose" menuClassName="folder-choice-menu"
      trigger={<><Icon name={whose === 'hidden' ? 'eye-closed' : whose === 'mine' ? 'user' : 'people'} /><span className="folder-whose-label">{whoseLabel}</span><Icon name="chevron-down" className="folder-whose-chevron" /></>}
      items={PROJECT_WHOSE.map(item => ({ label: item.label, checked: whose === item.value, onSelect: () => onWhose(item.value) }))} />
    <ActionMenu label={`Sort: ${sortLabel}`} align="start" triggerClassName="icon-button filter-toggle folder-sort" triggerTip={`Sort: ${sortLabel}`} menuClassName="folder-choice-menu"
      trigger={<><Icon name="order" />{sort !== 'last_edited' && <span className="folder-sort-dot" aria-hidden="true" />}</>} items={sortItems} />
  </>;
}

function PrivateEmpty({ whose, any, canCreate, onCreate, onAll }: { whose: ProjectWhose; any: boolean; canCreate: boolean; onCreate: () => void; onAll: () => void }) {
  const copy: Record<ProjectWhose, { icon: IconName; title: string; body: string }> = {
    all: { icon: 'projects', title: 'No projects yet', body: canCreate ? 'Create one, or ask a colleague to invite you to theirs.' : 'Ask to be invited: projects appear here once someone adds you.' },
    mine: { icon: 'user', title: "You don't own any projects yet", body: canCreate ? 'Projects you create are yours. Create one to start a presentation.' : 'Projects you create appear here.' },
    shared: { icon: 'people', title: 'Nothing shared with you yet', body: 'Projects other people invite you to appear here.' },
    hidden: { icon: 'eye-closed', title: 'Nothing hidden', body: 'Projects you hide for yourself appear here, ready to show again. Nobody else is affected.' },
  };
  const item = copy[whose];
  return <div className="empty-state"><Icon name={item.icon} /><h2>{any && whose === 'all' ? 'No projects in this view.' : item.title}</h2><p>{any && whose === 'all' ? 'Choose All in the filters to show every loaded project.' : item.body}</p>
    {whose === 'all' && canCreate && <button type="button" className="button button-primary" onClick={onCreate}>New project<Icon name="plus" /></button>}
    {whose !== 'all' && <button type="button" className="button" onClick={onAll}>Show all projects</button>}</div>;
}

/** A saved central project merged into its folder (name and client change; the folder display stays). */
function withProject(base: FolderItem, project: Project): FolderItem {
  return { ...base, name: project.name, client_id: project.client_id, client_name: project.client_name, client_logo_asset_id: project.client_logo_asset_id,
    row_version: project.row_version, client_row_version: project.client_row_version, can_edit: project.can_edit };
}

function ProjectPanel({ project, access, central, onClose }: { project: Project; access?: FolderItem['access']; central: boolean; onClose: () => void }) {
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
    footer={<Link className="button button-primary button-block" href={`/projects/${encodeURIComponent(project.id)}`} aria-label={`Open project ${project.name}`}>Open project<Icon name="arrow" /></Link>}>
    <div className="project-panel-cover"><CoverThumb title={project.name} subtitle={status} client={project.client_name} tone={planned ? 'muted' : 'default'} /></div>
    {access && <dl className="kv project-panel-access"><dt>Owner</dt><dd>{access.is_owner ? 'You' : access.owner?.name ?? 'Not shown'}</dd>
      <dt>Your access</dt><dd>{access.is_owner ? 'Owner' : access.role ? ROLE_LABEL[access.role] : 'Admin'}</dd></dl>}
    {planned ? <p className="muted small">{presentationTypeLabel(project.presentation_type)} preparation and generation are Planned. Open the project to manage its shared details.</p> : !project.casting_workspace_id ? <p className="muted small">No presentation started yet. Open the project to choose how to build it.</p>
      : loading ? <Loading label="Loading workspace status…" /> : error ? <ErrorNotice message={error} /> : workspace && <>
        <div className="cluster"><span className="badge badge-outline">Casting</span></div>
        <dl className="kv"><dt>Last presentation</dt><dd>{laneTitle(workspace.active_output)}</dd><dt>Last updated</dt><dd><StudioDateTime value={workspace.updated_at} /></dd><dt>Logo on slides</dt><dd>{workspace.logo_asset_id ? (workspace.logo_placement === 'every_slide' ? 'Every slide' : 'Cover only') : 'No logo selected'}</dd></dl>
        {central && <div className="stack"><h3 className="panel-eyebrow">Presentations</h3>{series === null ? <p className="small muted">Presentation status is unavailable right now.</p> : ready.length ? <ul className="project-panel-series">{ready.map(item => <li key={item.id}><span className="badge badge-dot badge-ok">Ready</span><span>{item.title} v{item.latest_ready_version_no}</span>{item.latest_ready_version_id && <Link className="button button-small button-quiet" href={`/presentations/versions/${item.latest_ready_version_id}`}>Open</Link>}</li>)}</ul> : <p className="small muted">No ready presentation versions yet.</p>}</div>}
      </>}
    <div className="stack"><h3 className="panel-eyebrow">Other presentation modules</h3><div className="cluster"><span className="badge badge-pending">Wardrobe · Planned</span><span className="badge badge-pending">Art direction · Planned</span><span className="badge badge-pending">Storyboard · Planned</span></div></div>
  </RightPanel>;
}
