'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { inCastingOutput } from '../../../../packages/domain/src/casting-types';
import { type Actor, type Project, type Workspace } from '../api';
import { Icon } from '../Icon';
import { AnimatedNumber } from '../motion/AnimatedNumber';
import { ReviewLinksPanel } from '../ReviewLinksPanel';
import { RoleEditor } from '../RoleEditor';
import { SpecsView } from '../SpecsView';
import { FramePortal } from '../shell/Frame';
import { SegmentIndicator } from '../motion/SegmentIndicator';
import { Modal } from '../ui/Overlay';
import { api } from '../api';
import type { PresentationVersion } from '../../../../packages/domain/src/presentation-types';
import { DownloadDialog } from './DownloadDialog';
import { InviteModal } from '../members/InviteModal';
import { WorkspaceCandidatesView } from '../WorkspaceCandidatesView';
import { LANE_HINT, LANE_LABEL, LANE_TITLE, LANES, laneSeries, type Lane } from '../workspace/lanes';
import { useWorkspaceDraft } from '../workspace/WorkspaceDraftProvider';
import type { CastingContext } from './casting-ops';
import { CAST_SHORTCUTS, CastLayer, FitContext, PeopleTray, slotOf, useCastDrop, useCastFit, type CardTool } from './CastMode';
import { useCommands } from './commands';
import type { PersonTarget } from './hit-map';
import { PresentationLayer, ReviewFacts, isReviewed, personName } from './PresentationMode';
import { CoverLayer, ProjectSheet, ensureLaneSeries, logoCards } from './ProjectMode';
import { FeedbackBadges, Thread, commentCount, pageComments, useLaneFeedback } from './ShareMode';
import { SideSheet, type SheetPlace } from './SideSheet';
import { ManualCandidateSheet } from '../ManualCandidateSheet';
import { ReplacePicture } from './ReplacePicture';
import { announceManualAdd, SheetHost, SheetScope, useWorkspaceSheets } from './sheets/WorkspaceSheets';
import { scopeWorkspace, type SheetEntry, type SheetWorkspace } from './sheets/sheet-store';
import { SlideEditor } from './SlideEditor';
import { BarMenu, PopItem, PopTile, afterBeat } from './WorkspaceMenus';
import { AddRole, SpecsLayer, StartLayer } from './SpecsMode';
import { CopyLayer } from './CopyLayer';
import { useFirstVisitTour } from '../onboarding/useOnboarding';
import { CASTING_CHANGED_EVENT } from '../add-to-role/data';
import { AvailabilityEditor } from '../availability/Availability';
import { setActiveProject, useProjectAvailability } from '../availability/availability-store';
import { availabilitySummary } from '../../../../packages/domain/src/project-availability';
import { useToast } from '../ui/Toast';
import { ResponsiveModal } from '../ui/ResponsiveModal';
import { useIsPhone } from '../ui/breakpoints';
import { useUnsavedEditor } from '../ui/UnsavedChanges';
import { CastSide } from '../project-cast/CastSide';
import { CastFlash } from '../project-cast/CastFlash';
import { ProjectCastPanel } from '../project-cast/ProjectCastPanel';

const encode = encodeURIComponent;

interface Props {
  lane: Lane; base: string; project: Project; workspace: Workspace; actor: Actor; storageOrigin?: string; canWrite: boolean;
  header: ReactNode; notice?: ReactNode;
  onProjectSaved: (project: Project) => void | Promise<void>; onWorkspaceSaved: (workspace: Workspace) => void; onWorkspaceChanged: () => void;
  onLaneChosen: (lane: Lane) => void;
}

/** The presentation workspace (owner decisions 2026-12-02 and 2026-12-04): no steps and no header band. Only the
 * breadcrumb sits above the editor. The slide bar holds the three presentations (Selection, Shortlist, Final) in its
 * centre and two menus at its end: Project settings (people and uploads, brief and sources, project and logos) and
 * Share (version, Generate, Download, review link, guest feedback). Everything else is done on the slides. */
export function WorkspaceEditor(props: Props) {
  const draft = useWorkspaceDraft(); const source = draft?.source ?? null;
  // Panels whose record is gone (an archived role, a person taken out of the project) are not brought back.
  const exists = useCallback((entry: SheetEntry) => !source ? true
    : entry.kind === 'role' ? source.roles.some(role => role.id === entry.id) : entry.kind === 'replace' ? source.pool.some(row => row.id === entry.id) : true, [source]);
  // The Studio's panels are app-wide (owner 2026-12-06); project panels opened here belong to this workspace, and the
  // minimized list shows them on other pages with the project's name and a way back here.
  const href = `${props.base}/${props.lane}`; const projectName = props.project.name;
  const scope = useMemo<SheetWorkspace>(() => ({ id: props.workspace.id, href, project: projectName || null }), [props.workspace.id, href, projectName]);
  return <SheetScope workspace={scope}><WorkspaceEditorBody {...props} exists={exists} scope={scope} /></SheetScope>;
}

function WorkspaceEditorBody({ lane, base, project, workspace, actor, storageOrigin, canWrite, header, notice, onProjectSaved, onWorkspaceSaved, onWorkspaceChanged, onLaneChosen, exists, scope }: Props & { exists: (entry: SheetEntry) => boolean; scope: SheetWorkspace }) {
  const draft = useWorkspaceDraft(); const commands = useCommands(); const sheets = useWorkspaceSheets()!;
  // Unsaved work in Brief & sources (a role edit, a source request not yet confirmed) asks "Save your changes?" before
  // leaving the page, as the Specs page did: the sheet is unmounted when the workspace is left.
  const [briefDirty, setBriefDirty] = useState(false);
  useUnsavedEditor('workspace-brief', { label: 'changes in Brief & sources', dirty: briefDirty });
  // While this editor is on screen its project panels can be drawn; leaving parks the open ones in the dock.
  const { mountWorkspace, settleWorkspace, onClosed, store } = sheets; const refreshDraft = draft?.refresh;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- registered once per workspace; the scope is kept current below
  useEffect(() => mountWorkspace(scope), [mountWorkspace, scope.id]);
  useEffect(() => store.set(state => scopeWorkspace(state, scope)), [store, scope]);
  // Closing one of this workspace's panels, or a profile, may have changed what the slides show.
  useEffect(() => onClosed(entries => { if (entries.some(entry => entry.kind === 'profile' || entry.workspace?.id === scope.id)) refreshDraft?.(true); }), [onClosed, refreshDraft, scope.id]);
  // Package I extension point: Add to role (from any page) changed this presentation's casting, so re-read the slides.
  useEffect(() => {
    const changed = (event: Event) => { if ((event as CustomEvent<{ workspaceId?: string }>).detail?.workspaceId === scope.id) refreshDraft?.(true); };
    window.addEventListener(CASTING_CHANGED_EVENT, changed); return () => window.removeEventListener(CASTING_CHANGED_EVENT, changed);
  }, [refreshDraft, scope.id]);
  // First visit to any workspace: the workspace tutorial starts once the slides are on screen (cycle 12).
  useFirstVisitTour('workspace', draft?.status === 'ready');
  const [addingRole, setAddingRole] = useState(false);
  // Side panels (owner 2026-12-04): several can be open, each can be minimized, and asking for one already open or
  // minimized brings that same panel back.
  const openSheet = (kind: 'people' | 'brief' | 'project') => sheets.open({ kind });
  // The start steps (cycle 13) send a manual start here with ?open=brief: the Brief & sources panel opens once, ready
  // for roles and requirements, and the parameter is dropped so a reload does not reopen it.
  const ready = draft?.status === 'ready';
  useEffect(() => {
    if (!ready) return;
    const url = new URL(window.location.href); const wanted = url.searchParams.get('open');
    if (wanted !== 'brief' && wanted !== 'people') return;
    url.searchParams.delete('open'); window.history.replaceState(window.history.state, '', url.toString());
    sheets.open({ kind: wanted });
  }, [ready, sheets]);
  const openProfile = (candidateId: string) => sheets.open({ kind: 'profile', id: candidateId, label: draft?.source?.candidates[candidateId]?.facts.name ?? undefined });
  const openRole = (roleId: string) => sheets.open({ kind: 'role', id: roleId });
  const [sharing, setSharing] = useState(false); const [showFeedback, setShowFeedback] = useState(true); const [downloading, setDownloading] = useState(false); const [members, setMembers] = useState(false);
  const workspaceId = workspace.id; const context: CastingContext = { workspaceId, output: lane };
  const fit = useCastFit(workspaceId, openRole); const drop = useCastDrop(context, fit);
  const series = laneSeries(draft?.series ?? [], lane);
  // Changed since last download (cycle 12): the content of the lane now (review fingerprint) against what the newest
  // captured version holds; edits elsewhere in the workspace (another lane, the client record) do not count.
  const [downloads, setDownloads] = useState(0);
  const { last, changed } = useLastDownload(workspaceId, series?.id ?? null, workspace.draft_revision, downloads);
  // Guest feedback is anchored to people on the lane (cycle 12), so it shows as soon as the lane has a series.
  const feedback = useLaneFeedback(series?.id ?? null, showFeedback);
  const current = showFeedback ? feedback.feedback : null;
  const logos = logoCards(project, workspace, actor, canWrite, next => { onWorkspaceSaved(next); draft?.refresh(); });
  const workspaceChanged = () => { onWorkspaceChanged(); draft?.refresh(); };
  const counts = laneCounts(draft?.source?.assignments ?? []);
  // Package K: availability is per project. This page tells the app-wide side panels which project is open, so a
  // profile's availability (or a selection of them) is set for these people.
  const availability = useProjectAvailability(workspaceId); const toast = useToast(); const phone = useIsPhone();
  const poolRows = draft?.source?.pool;
  const poolByCandidate = useMemo(() => new Map((poolRows ?? []).map(row => [row.candidate_id, row.id])), [poolRows]);
  useEffect(() => { setActiveProject({ workspaceId, name: project.name || null, canWrite, poolByCandidate });
    return () => setActiveProject(null); }, [workspaceId, project.name, canWrite, poolByCandidate]);

  // Extra actions on each person's card: facts review and (with feedback shown) guest comments. Frame & picture is
  // built into the card toolbar (it frames the picture on the slide itself).
  const tools = (target: PersonTarget): CardTool[] => {
    const pool = draft?.source?.pool.find(row => row.id === draft.source?.assignments.find(item => item.id === target.slide.assignment_id)?.workspace_candidate_id);
    const candidate = pool ? draft?.source?.candidates[pool.candidate_id] : null;
    const list: CardTool[] = [
      { key: 'reviewed', icon: isReviewed(candidate) ? 'check' : 'alert', label: isReviewed(candidate) ? 'Facts reviewed' : 'Review facts', render: close => <ReviewFacts person={target} onDone={close} /> },
    ];
    if (pool) { const saved = availability.items.get(pool.id);
      list.push({ key: 'availability', icon: 'clock', label: saved ? `Availability: ${availabilitySummary(saved)}` : 'Set availability',
        render: close => { const editor = <AvailabilityEditor workspaceId={workspaceId} people={[{ id: pool.id, name: personName(target) }]} saved={availability.items} canWrite={canWrite}
          onDone={message => { close(); if (message) toast({ message }); }} />;
          // On a phone the slide card popover is wider than the screen: the editor opens as a sheet instead.
          return phone ? <span className="avail-phone"><ResponsiveModal title={`Availability · ${personName(target)}`} description={`In ${project.name}`} onClose={close}>{editor}</ResponsiveModal></span> : editor; } }); }
    const assignmentId = target.slide.assignment_id;
    if (current && assignmentId) { const count = commentCount(current, target);
      list.push({ key: 'comments', icon: 'comment', label: count ? `Guest feedback (${count})` : 'Guest feedback',
        render: () => <Thread feedback={current} assignmentId={assignmentId} name={personName(target)} onChanged={feedback.reload} /> }); }
    return list;
  };

  // The header band is gone (owner 2026-12-04): only the breadcrumb stays above the editor.
  const top = <FramePortal slot="top">{header}</FramePortal>;
  // Selection · Shortlist · Final, centred in the slide bar.
  const lanes = <nav className="segmented lane-tabs se-lanes" aria-label="Presentations"><SegmentIndicator />
    {LANES.map(item => <Link key={item} href={`${base}/${item}`} className="lane-tab" aria-current={item === lane ? 'page' : undefined} title={LANE_HINT[item]} onClick={event => {
      // Same page, another presentation: switch at once (Next.js keeps usePathname in step with pushState).
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
      event.preventDefault(); if (item === lane) return; window.history.pushState(null, '', `${base}/${item}`); onLaneChosen(item); }}>
      <span className="lane-tab-name">{LANE_LABEL[item]}</span>{counts && <span className="segment-count"><span className="sr-only">, </span><AnimatedNumber value={counts[item]} /><span className="sr-only"> {counts[item] === 1 ? 'person' : 'people'}</span></span>}
    </Link>)}
  </nav>;
  // Two menus beside Slide / All pages: Project settings and Share.
  const barMenus = <>
    <BarMenu icon="settings" label="Project settings" title="Project settings: people, brief and project">{close => <>
      <PopItem className="bar-pop-head"><span className="bar-pop-kicker">Project settings</span><b>{project.name}</b></PopItem>
      <PopTile icon="people" title="People & uploads" description="Upload videos, choose from the Cast Library or add someone manually" onSelect={() => { close(); openSheet('people'); }} />
      <PopTile icon="file" title="Brief & sources" description="The brief, source documents, instructions, roles and scenes" onSelect={() => { close(); openSheet('brief'); }} />
      <PopTile icon="brief" title="Project & logos" description="The central project record and the logos on the cover" onSelect={() => { close(); openSheet('project'); }} />
    </>}</BarMenu>
    <BarMenu icon="share" label={`Share the ${LANE_TITLE[lane]}`} popupLabel={`Share options · ${LANE_TITLE[lane]}`} title={`Share the ${LANE_TITLE[lane]}: download, review link and feedback`}
      dot={changed} dotLabel="changed since last download">{close => <>
      <PopItem className="bar-pop-head">
        <span className="bar-pop-kicker">Share</span><b>{LANE_TITLE[lane]}</b>
        <span className="bar-pop-status">
          {last ? <span className={`stage-chip lane-version stage-chip-${changed ? 'info' : 'ok'}`} title={series ? `${series.title} · ${series.audience_snapshot.label}` : undefined}>
            <span className="stage-chip-dot" aria-hidden="true" />Last downloaded as v{last.version_no}</span> : null}
          {changed && <span className="badge badge-dot badge-warn bar-pop-unpublished" title="The slides changed after the last download">Changed since last download</span>}
        </span>
      </PopItem>
      <PopTile icon="download" tone="primary" spark title="Download" description="PDF, PowerPoint or Keynote of the presentation as it is now" onSelect={() => afterBeat(() => { close(); setDownloading(true); })} />
      <PopTile icon="link" title="Review link" description="Share it live: guests see the presentation as you build it" onSelect={() => { close(); setSharing(true); }} />
      <PopTile icon="people" title="Invite to the project" description="Team members and guests who build it with you, for as long as you choose" onSelect={() => { close(); setMembers(true); }} />
      <PopItem className="bar-pop-switch">
        <label className="bar-switch" data-disabled={!series || undefined}>
          <span className="bar-switch-text"><b><Icon name="comment" />Guest feedback on the slides</b>
            <span>{series ? (current ? 'Likes, comments and availability on each person · click a person to answer' : 'Show guest likes, comments and availability on the cards') : 'Appears once this presentation is shared'}</span></span>
          <input type="checkbox" role="switch" checked={showFeedback && Boolean(series)} disabled={!series} onChange={event => setShowFeedback(event.target.checked)} />
          <span className="bar-switch-track" aria-hidden="true"><span className="bar-switch-knob" /></span>
        </label>
      </PopItem>
    </>}</BarMenu>
  </>;

  // Panels of this workspace that lost their record (a role archived elsewhere) close, once the records are in.
  useEffect(() => { if (draft?.status === 'ready' && draft.source) settleWorkspace(scope, exists); }, [draft?.source, draft?.status, exists, settleWorkspace, scope]);

  // A plain function, not a component: the sheets must keep their identity (and state) across renders.
  function renderSheet(entry: SheetEntry, place: SheetPlace, close: () => void): ReactNode {
    const mode = LANE_TITLE[lane]; const done = () => close();
    switch (entry.kind) {
      case 'people': return <SideSheet place={place} mode={mode} icon="people" title="People in this project" description="Upload, choose from the Cast Library or add someone manually. Placing people happens on the slides." onClose={done}>
        <WorkspaceCandidatesView workspaceId={workspaceId} projectId={project.id} actor={actor} storageOrigin={storageOrigin} onDirtyChange={() => undefined} onWorkspaceChanged={workspaceChanged} onOpenProfile={openProfile} canWrite={canWrite} />
      </SideSheet>;
      case 'brief': return <SideSheet place={place} mode={mode} icon="file" title="Brief & sources" description="The brief, source documents, general instructions, roles and scenes. Changes show on the slides." onClose={done}>
        <SpecsView workspaceId={workspaceId} projectId={project.id} canWrite={canWrite} uploadPurposes={actor.upload_purposes ?? []} storageOrigin={storageOrigin} onDirtyChange={setBriefDirty} onWorkspaceChanged={workspaceChanged} inSheet />
      </SideSheet>;
      case 'project': return <SideSheet place={place} mode={mode} icon="brief" title="Project & logos" description="The central project record and the logos on the cover." size="medium" onClose={done}>
        <ProjectSheet project={project} logos={logos} onProjectSaved={onProjectSaved} />
      </SideSheet>;
      // Profiles are drawn by the Studio shell (GlobalSheets), the same panel on every page.
      case 'profile': return null;
      case 'role': { const role = draft?.source?.roles.find(row => row.id === entry.id); if (!role) return null;
        return <SideSheet place={{ ...place, label: null }} mode={mode} icon="edit" title={`Role · ${role.name}`} description="Who fits this role, its notes and individual slots. One slide per slot." onClose={done}>
          <RoleEditor role={role} canWrite={canWrite && !commands.busy} onSaved={() => draft?.refresh()} onArchived={() => { close(); workspaceChanged(); }}
            onWorkspaceChanged={workspaceChanged} onDirtyChange={() => undefined} onReload={() => draft?.refresh(true)} />
        </SideSheet>; }
      case 'manual': return <ManualCandidateSheet place={place} workspaceId={workspaceId} actor={actor} onClose={done} onAdded={added => { announceManualAdd(added); workspaceChanged(); }} />;
      case 'replace': { const pool = draft?.source?.pool.find(row => row.id === entry.id); if (!pool) return null;
        return <ReplacePicture place={{ ...place, label: null }} pool={pool} name={entry.label ?? 'this person'} onClose={done}
          onPinned={() => { const then = sheets.hooks(entry.key)?.onPinned; close(); then?.(); }} />; }
    }
  }

  const hint = 'Click anything on the slide to change it · + adds people · drag to move them';
  return <FitContext.Provider value={fit}>
    {top}{notice}
    <SlideEditor modeLabel={LANE_TITLE[lane]} heading={project.name} drop={drop} hint={hint} shortcuts={CAST_SHORTCUTS} center={lanes} tools={barMenus}
      badge={page => { const comments = current ? pageComments(current, page) : 0; return comments ? `${comments} comment${comments === 1 ? '' : 's'}` : page.kind === 'pending' ? 'Open' : undefined; }}
      aside={({ page, pages, goTo, collapsed, toggle }) => <CastSide
        place={tabs => <PeopleTray page={page} pages={pages} goTo={goTo} context={context} library={actor.kind !== 'external'} onPeople={() => openSheet('people')} collapsed={collapsed} onToggle={toggle} tabs={tabs} />}
        cast={tabs => <ProjectCastPanel workspaceId={workspaceId} lane={lane} project={project} actor={actor} canWrite={canWrite} pages={pages} currentKey={page?.key ?? null} goTo={goTo}
          collapsed={collapsed} onToggle={toggle} tabs={tabs} onProfile={openProfile} onPeople={() => openSheet('people')} />} />}
      railFooter={canWrite ? (collapsed: boolean) => <div className="se-rail-actions" data-collapsed={collapsed || undefined}>
        <button type="button" className="se-rail-action" aria-label={collapsed ? 'Add a role' : undefined} title="Add a role" onClick={() => setAddingRole(true)}><Icon name="plus" />{!collapsed && 'Role'}</button></div> : undefined}
      layer={layer => <>
        {layer.page.kind === 'cover' && <CoverLayer key={`c:${lane}`} layer={layer} workspaceId={workspaceId} project={project} logos={logos} placed={{ agency: Boolean(workspace.agency_logo_asset_id), client: Boolean(workspace.logo_asset_id) }} onProjectSaved={onProjectSaved} />}
        <CastLayer key={`${lane}:${slotOf(layer.page) ?? layer.page.key}`} layer={layer} context={context} library={actor.kind !== 'external'} onProfile={openProfile} onPeople={() => openSheet('people')} tools={tools} />
        <PresentationLayer key={`p:${lane}:${layer.page.key}`} layer={layer} workspaceId={workspaceId} />
        <SpecsLayer key={`s:${lane}:${layer.page.key}`} layer={layer} workspaceId={workspaceId} onDetails={openRole} band={false} />
        <StartLayer layer={layer} onAddRole={() => setAddingRole(true)} onBrief={() => openSheet('brief')} onPeople={() => openSheet('people')} onRole={openRole} />
        {layer.page.kind === 'copy' && layer.page.copyId && (() => { const copy = draft?.source?.copies?.find(row => row.id === layer.page.copyId);
          return copy && canWrite ? <CopyLayer key={`copy:${copy.id}`} layer={layer} workspaceId={workspaceId} copy={copy} shown={layer.page.label} /> : null; })()}
        {current && <FeedbackBadges layer={layer} feedback={current} />}
        <CastFlash layer={layer} />
      </>} />
    {addingRole && <AddRole workspaceId={workspaceId} onClose={() => setAddingRole(false)} />}
    {members && <InviteModal projectId={project.id} onClose={() => setMembers(false)} />}
    {downloading && <DownloadDialog scope={`${workspaceId}:${lane}`} seriesId={series?.id ?? null} title={LANE_TITLE[lane]} onClose={() => setDownloading(false)} onDownloaded={() => { setDownloads(value => value + 1); draft?.refresh(); }}
      ensureSeries={async () => { let id: string | null = null; const ok = await commands.run({ label: 'Prepare download', done: 'Ready to package.',
        run: async send => { id = (await ensureLaneSeries(send, workspaceId, lane, null)).id; } }); if (ok) draft?.refresh(); return id; }} />}
    <SheetHost render={renderSheet} workspaceId={workspaceId} />
    {sharing && <Modal title={`Share the ${LANE_TITLE[lane]}`} onClose={() => { setSharing(false); feedback.reload(); }}
      footer={<button type="button" className="button button-primary" onClick={() => setSharing(false)}>Done</button>}>
      {series && series.audience_snapshot.scope === 'external' ? <ReviewLinksPanel seriesId={series.id} workspaceId={workspaceId} actor={actor} onDirtyChange={() => undefined} />
        : series ? <div className="empty-state lane-share-empty"><Icon name="lock" /><h2>Internal audience</h2><p>The {LANE_TITLE[lane]} is set to an internal audience ({series.audience_snapshot.label}). Review links are for external audiences: choose an external audience preset in Settings, then share again.</p></div>
        : <div className="empty-state lane-share-empty"><Icon name="share" /><h2>Ready to share</h2><p>Guests see the {LANE_TITLE[lane]} live, as you build it. No Generate step is needed.</p>
          <button type="button" className="button button-primary" disabled={commands.busy || !canWrite} onClick={() => void commands.run({ label: 'Prepare sharing', done: `The ${LANE_TITLE[lane]} is ready to share. Create its link below.`,
            run: async send => { await ensureLaneSeries(send, workspaceId, lane, null); } }).then(ok => { if (ok) draft?.refresh(); })}><Icon name="link" />Start sharing</button></div>}
    </Modal>}
  </FitContext.Provider>;
}

/** People per lane, from the saved assignments the slides are drawn from (active slots and roles only). */
function laneCounts(assignments: readonly { archived: boolean; shortlist_included: boolean; final_included: boolean }[]): Record<Lane, number> | null {
  if (!assignments) return null;
  const active = assignments.filter(row => !row.archived);
  return { shortlist: active.length, selection: active.filter(row => inCastingOutput('selection', row)).length, final: active.filter(row => inCastingOutput('final', row)).length };
}

/** The lane's newest captured version (what the last download packaged) and whether the lane's content changed since:
 * refreshed when the draft changes and after each download. Failed versions are skipped. */
function useLastDownload(workspaceId: string, seriesId: string | null, draftRevision: number, downloads: number) {
  const [state, setState] = useState<{ seriesId: string; version: PresentationVersion | null; fingerprint: string | null } | null>(null);
  useEffect(() => {
    if (!seriesId) return; const controller = new AbortController();
    Promise.all([
      api<PresentationVersion[]>(`/api/v1/presentation-series/${encode(seriesId)}/versions?limit=10`, { signal: controller.signal }).then(result => result.data.find(row => row.status !== 'failed') ?? null),
      api<{ input_fingerprint: string }>(`/api/v1/workspaces/${encode(workspaceId)}/review?series_id=${encode(seriesId)}`, { signal: controller.signal }).then(result => result.data.input_fingerprint).catch(() => null),
    ]).then(([version, fingerprint]) => setState({ seriesId, version, fingerprint })).catch(() => undefined);
    return () => controller.abort();
  }, [workspaceId, seriesId, draftRevision, downloads]);
  const current = seriesId && state?.seriesId === seriesId ? state : null;
  return { last: current?.version ?? null, changed: Boolean(current?.version && current.fingerprint && current.version.input_fingerprint !== current.fingerprint) };
}
