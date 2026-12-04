'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { inCastingOutput } from '../../../../packages/domain/src/casting-types';
import { api, type Actor, type Project, type Workspace } from '../api';
import type { Candidate } from '@eps/domain';
import { CandidateDetailView } from '../CandidateDetailView';
import { Icon, type IconName } from '../Icon';
import { ReviewLinksPanel } from '../ReviewLinksPanel';
import { RoleEditor } from '../RoleEditor';
import { SpecsView } from '../SpecsView';
import { FramePortal } from '../shell/Frame';
import { SegmentIndicator } from '../motion/SegmentIndicator';
import { ActionMenu } from '../ui/Menu';
import { Modal } from '../ui/Overlay';
import { WorkspaceCandidatesView } from '../WorkspaceCandidatesView';
import { WorkspacePresentationView } from '../WorkspacePresentationView';
import { LANE_HINT, LANE_LABEL, LANE_TITLE, LANES, laneSeries, type Lane } from '../workspace/lanes';
import { useWorkspaceDraft } from '../workspace/WorkspaceDraftProvider';
import type { CastingContext } from './casting-ops';
import { CAST_SHORTCUTS, CastLayer, FitContext, PeopleTray, slotOf, useCastDrop, useCastFit, type CardTool } from './CastMode';
import { useCommands } from './commands';
import type { PersonTarget } from './hit-map';
import { PresentationLayer, ReviewFacts, isReviewed, personName } from './PresentationMode';
import { CoverLayer, PREVIEW_ONLY, ProjectSheet, logoCards } from './ProjectMode';
import { FeedbackBadges, Thread, commentCount, feedbackSlide, pageComments, useLaneFeedback } from './ShareMode';
import { SideSheet, type SheetPlace } from './SideSheet';
import { ManualCandidateSheet } from '../ManualCandidateSheet';
import { ReplacePicture } from './ReplacePicture';
import { announceManualAdd, SheetHost, SheetsProvider, useSheets } from './sheets/WorkspaceSheets';
import { labelSheet, type SheetEntry } from './sheets/sheet-store';
import { SlideEditor } from './SlideEditor';
import { AddRole, SpecsLayer } from './SpecsMode';
import { CopyLayer } from './CopyLayer';
import { useFirstVisitTour } from '../onboarding/useOnboarding';

const encode = encodeURIComponent;

interface Props {
  lane: Lane; base: string; project: Project; workspace: Workspace; actor: Actor; storageOrigin?: string; canWrite: boolean;
  header: ReactNode; notice?: ReactNode;
  onProjectSaved: (project: Project) => void | Promise<void>; onWorkspaceSaved: (workspace: Workspace) => void; onWorkspaceChanged: () => void;
  onLaneChosen: (lane: Lane) => void;
}

/** The presentation workspace (owner decision 2026-12-02): no steps. The top band holds the three presentations —
 * Shortlist, Selection and Final — and the current one's Generate, Download, Share and Feedback; everything else is
 * done on the slides (title, logos, cover note, roles, people, positions, captions, pictures, notes, guest comments)
 * or in a sheet opened from the band (people and uploads, brief and sources, project and logos). */
export function WorkspaceEditor(props: Props) {
  const draft = useWorkspaceDraft(); const source = draft?.source ?? null;
  // Panels whose record is gone (an archived role, a person taken out of the project) are not brought back.
  const exists = useCallback((entry: SheetEntry) => !source ? true
    : entry.kind === 'role' ? source.roles.some(role => role.id === entry.id) : entry.kind === 'replace' ? source.pool.some(row => row.id === entry.id) : true, [source]);
  return <SheetsProvider workspaceId={props.workspace.id} ready={draft?.status === 'ready' && Boolean(source)} exists={exists} onClosed={() => draft?.refresh(true)}>
    <WorkspaceEditorBody {...props} exists={exists} />
  </SheetsProvider>;
}

function WorkspaceEditorBody({ lane, base, project, workspace, actor, storageOrigin, canWrite, header, notice, onProjectSaved, onWorkspaceSaved, onWorkspaceChanged, onLaneChosen, exists }: Props & { exists: (entry: SheetEntry) => boolean }) {
  const draft = useWorkspaceDraft(); const commands = useCommands(); const sheets = useSheets()!;
  // First visit to any workspace: the workspace tutorial starts once the slides are on screen (cycle 12).
  useFirstVisitTour('workspace', draft?.status === 'ready');
  const [addingRole, setAddingRole] = useState(false);
  // Side panels (owner 2026-12-04): several can be open, each can be minimized, and asking for one already open or
  // minimized brings that same panel back.
  const openSheet = (kind: 'people' | 'brief' | 'project' | 'generate') => sheets.open({ kind });
  const openProfile = (candidateId: string) => sheets.open({ kind: 'profile', id: candidateId, label: draft?.source?.candidates[candidateId]?.facts.name ?? undefined });
  const openRole = (roleId: string) => sheets.open({ kind: 'role', id: roleId });
  const [sharing, setSharing] = useState(false); const [showFeedback, setShowFeedback] = useState(true);
  const workspaceId = workspace.id; const context: CastingContext = { workspaceId, output: lane };
  const fit = useCastFit(workspaceId, openRole); const drop = useCastDrop(context, fit);
  const series = laneSeries(draft?.series ?? [], lane);
  const readyVersion = series?.latest_ready_version_id ?? null;
  const feedback = useLaneFeedback(readyVersion, showFeedback);
  const current = showFeedback ? feedback.feedback : null;
  const logos = logoCards(project, workspace, actor, canWrite, next => { onWorkspaceSaved(next); draft?.refresh(); });
  const workspaceChanged = () => { onWorkspaceChanged(); draft?.refresh(); };
  const counts = laneCounts(draft?.source?.assignments ?? []);

  // Extra actions on each person's card: facts review and (with feedback shown) guest comments. Frame & picture is
  // built into the card toolbar (it frames the picture on the slide itself).
  const tools = (target: PersonTarget): CardTool[] => {
    const pool = draft?.source?.pool.find(row => row.id === draft.source?.assignments.find(item => item.id === target.slide.assignment_id)?.workspace_candidate_id);
    const candidate = pool ? draft?.source?.candidates[pool.candidate_id] : null;
    const list: CardTool[] = [
      { key: 'reviewed', icon: isReviewed(candidate) ? 'check' : 'alert', label: isReviewed(candidate) ? 'Facts reviewed' : 'Review facts', render: close => <ReviewFacts person={target} onDone={close} /> },
    ];
    const slide = current ? feedbackSlide(current, target) : null;
    if (current && slide) { const count = commentCount(current, target);
      list.push({ key: 'comments', icon: 'comment', label: `Guest comments (${count})`,
        render: () => <Thread feedback={current} slideId={slide.id} name={personName(target)} onChanged={feedback.reload} /> }); }
    return list;
  };

  const generateLabel = PREVIEW_ONLY ? 'Generate (after release)' : 'Generate';
  const top = <FramePortal slot="top">
    {header}
    <div className="workspace-actions workspace-tools" role="toolbar" aria-label="Workspace">
      <ToolButton icon="people" label="People & uploads" onClick={() => openSheet('people')} />
      <ToolButton icon="file" label="Brief & sources" onClick={() => openSheet('brief')} />
      <ToolButton icon="brief" label="Project & logos" onClick={() => openSheet('project')} />
    </div>
    <div className="workspace-lanes">
      <nav className="segmented lane-tabs" aria-label="Presentations"><SegmentIndicator />
        {LANES.map(item => <Link key={item} href={`${base}/${item}`} className="lane-tab" aria-current={item === lane ? 'page' : undefined} title={LANE_HINT[item]} onClick={event => {
          // Same page, another presentation: switch at once (Next.js keeps usePathname in step with pushState).
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
          event.preventDefault(); if (item === lane) return; window.history.pushState(null, '', `${base}/${item}`); onLaneChosen(item); }}>
          <span className="lane-tab-name">{LANE_LABEL[item]}</span>{counts && <span className="segment-count"><span className="sr-only">, </span>{counts[item]}<span className="sr-only"> {counts[item] === 1 ? 'person' : 'people'}</span></span>}
        </Link>)}
      </nav>
      <div className="lane-actions" role="toolbar" aria-label={`${LANE_TITLE[lane]} actions`}>
        <span className={`stage-chip lane-version stage-chip-${readyVersion ? 'ok' : 'info'}`} title={series ? `${series.title} · ${series.audience_snapshot.label}` : `No ${LANE_TITLE[lane]} saved yet`}>
          <span className="stage-chip-dot" aria-hidden="true" />{series?.latest_ready_version_no ? `v${series.latest_ready_version_no} · ready` : 'Not generated yet'}</span>
        <button type="button" className="button button-primary button-small" onClick={() => openSheet('generate')} title={`Checks, versions and Generate for the ${LANE_TITLE[lane]}`}><Icon name="sparkle" />{generateLabel}</button>
        <ActionMenu label={readyVersion ? `Download the ${LANE_TITLE[lane]}` : `Download: generate the ${LANE_TITLE[lane]} first`} disabled={!readyVersion} triggerClassName="icon-button lane-icon"
          trigger={<Icon name="download" />} items={readyVersion ? [
            { label: `PDF · v${series?.latest_ready_version_no}`, description: 'All pages, as guests see them', onSelect: () => { window.location.href = `/api/v1/versions/${encode(readyVersion)}/pdf/content`; } },
            { label: `PowerPoint · v${series?.latest_ready_version_no}`, description: 'Editable copy of the saved version', onSelect: () => { window.location.href = `/api/v1/versions/${encode(readyVersion)}/pptx/content`; } },
          ] : []} />
        <button type="button" className="icon-button lane-icon" aria-label={`Share the ${LANE_TITLE[lane]}`} title={`Share the ${LANE_TITLE[lane]}: create a review link`} onClick={() => setSharing(true)}><Icon name="share" /></button>
        <button type="button" className="icon-button lane-icon" aria-pressed={showFeedback} disabled={!readyVersion}
          aria-label={showFeedback ? 'Hide guest feedback on the slides' : 'Show guest feedback on the slides'} title={readyVersion ? (showFeedback ? 'Guest feedback shown on the cards' : 'Show guest feedback on the cards') : 'Guest feedback appears after the first version is shared'}
          onClick={() => setShowFeedback(!showFeedback)}><Icon name="comment" /></button>
      </div>
    </div>
  </FramePortal>;

  // Panels that lost their record while open (a role archived elsewhere) close.
  useEffect(() => { if (draft?.status !== 'ready') return; const gone = Object.values(sheets.store.get().entries).filter(entry => !exists(entry)).map(entry => entry.key);
    if (gone.length) sheets.close(gone); }, [draft?.source, draft?.status, exists, sheets]);

  // A plain function, not a component: the sheets must keep their identity (and state) across renders.
  function renderSheet(entry: SheetEntry, place: SheetPlace, close: () => void): ReactNode {
    const mode = LANE_TITLE[lane]; const done = () => close();
    switch (entry.kind) {
      case 'people': return <SideSheet place={place} mode={mode} icon="people" title="People in this project" description="Upload, choose from the Cast Library or add someone manually. Placing people happens on the slides." onClose={done}>
        <WorkspaceCandidatesView workspaceId={workspaceId} projectId={project.id} actor={actor} storageOrigin={storageOrigin} onDirtyChange={() => undefined} onWorkspaceChanged={workspaceChanged} onOpenProfile={openProfile} />
      </SideSheet>;
      case 'brief': return <SideSheet place={place} mode={mode} icon="file" title="Brief & sources" description="The brief, source documents, general instructions, roles and scenes. Changes show on the slides." onClose={done}>
        <SpecsView workspaceId={workspaceId} projectId={project.id} canWrite={canWrite} uploadPurposes={actor.upload_purposes ?? []} storageOrigin={storageOrigin} onDirtyChange={() => undefined} onWorkspaceChanged={workspaceChanged} inSheet />
      </SideSheet>;
      case 'project': return <SideSheet place={place} mode={mode} icon="brief" title="Project & logos" description="The central project record and the logos on the cover." size="medium" onClose={done}>
        <ProjectSheet project={project} logos={logos} onProjectSaved={onProjectSaved} />
      </SideSheet>;
      case 'generate': return <SideSheet place={place} mode={mode} icon="sparkle" title={`Generate · ${mode}`} description="Server checks and the layout measurement run with Generate. Saved versions never change." onClose={done}>
        <WorkspacePresentationView key={lane} workspaceId={workspaceId} projectId={project.id} actor={actor} initialOutput={lane} onDirtyChange={() => undefined} onOpenSlides={done} />
      </SideSheet>;
      case 'profile': return entry.id ? <SideSheet place={place} mode={mode} icon="people" title="Profile" description="Facts here are Cast Library facts, shared with every project." onClose={done}>
        {!entry.label && <ProfileLabel candidateId={entry.id} entryKey={entry.key} />}
        <CandidateDetailView candidateId={entry.id} actor={actor} onDirtyChange={() => undefined} />
      </SideSheet> : null;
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

  const hint = current ? `Feedback on ${LANE_TITLE[lane]} v${current.version.version_no}, as guests saw it · click a person for comments` : 'Click anything on the slide to change it · + adds people · drag to move them';
  return <FitContext.Provider value={fit}>
    {top}{notice}
    <SlideEditor modeLabel={LANE_TITLE[lane]} drop={drop} hint={hint} shortcuts={CAST_SHORTCUTS}
      badge={page => { const comments = current ? pageComments(current, page) : 0; return comments ? `${comments} comment${comments === 1 ? '' : 's'}` : page.kind === 'pending' ? 'Open' : undefined; }}
      aside={({ page, collapsed, toggle }) => <PeopleTray page={page} context={context} onPeople={() => openSheet('people')} collapsed={collapsed} onToggle={toggle} />}
      railFooter={canWrite ? <div className="se-rail-actions"><button type="button" className="se-rail-action" onClick={() => setAddingRole(true)}><Icon name="plus" />Role</button></div> : undefined}
      layer={layer => <>
        {layer.page.kind === 'cover' && <CoverLayer key={`c:${lane}`} layer={layer} workspaceId={workspaceId} project={project} logos={logos} placed={{ agency: Boolean(workspace.agency_logo_asset_id), client: Boolean(workspace.logo_asset_id) }} onProjectSaved={onProjectSaved} />}
        <CastLayer key={`${lane}:${slotOf(layer.page) ?? layer.page.key}`} layer={layer} context={context} onProfile={openProfile} onPeople={() => openSheet('people')} tools={tools} />
        <PresentationLayer key={`p:${lane}:${layer.page.key}`} layer={layer} workspaceId={workspaceId} />
        <SpecsLayer key={`s:${lane}:${layer.page.key}`} layer={layer} workspaceId={workspaceId} onDetails={openRole} band={false} />
        {layer.page.kind === 'copy' && layer.page.copyId && (() => { const copy = draft?.source?.copies?.find(row => row.id === layer.page.copyId);
          return copy && canWrite ? <CopyLayer key={`copy:${copy.id}`} layer={layer} workspaceId={workspaceId} copy={copy} shown={layer.page.label} /> : null; })()}
        {current && <FeedbackBadges layer={layer} feedback={current} />}
      </>} />
    {addingRole && <AddRole workspaceId={workspaceId} onClose={() => setAddingRole(false)} />}
    <SheetHost render={renderSheet} />
    {sharing && <Modal title={`Share the ${LANE_TITLE[lane]}`} description="A review link always opens the newest ready version of this presentation. Links expire after 30 days unless you choose otherwise." onClose={() => { setSharing(false); feedback.reload(); }}
      footer={<button type="button" className="button button-primary" onClick={() => setSharing(false)}>Done</button>}>
      {series && readyVersion ? <ReviewLinksPanel seriesId={series.id} workspaceId={workspaceId} actor={actor} onDirtyChange={() => undefined} />
        : <div className="empty-state lane-share-empty"><Icon name="share" /><h2>Nothing to share yet</h2><p>Guests see saved versions only. Generate the {LANE_TITLE[lane]} first, then create its link here.</p>
          <button type="button" className="button button-primary" onClick={() => { setSharing(false); openSheet('generate'); }}><Icon name="sparkle" />{generateLabel}</button></div>}
    </Modal>}
  </FitContext.Provider>;
}

/** Names a profile panel once the person is known (a Cast Library person outside this project). */
function ProfileLabel({ candidateId, entryKey }: { candidateId: string; entryKey: string }) {
  const sheets = useSheets();
  useEffect(() => {
    const controller = new AbortController();
    api<Candidate>(`/api/v1/candidates/${encode(candidateId)}`, { signal: controller.signal })
      .then(result => { const name = result.data?.facts?.name; if (name) sheets?.store.set(state => labelSheet(state, entryKey, name)); }).catch(() => undefined);
    return () => controller.abort();
  }, [candidateId, entryKey, sheets]);
  return null;
}

function ToolButton({ icon, label, onClick }: { icon: IconName; label: string; onClick: () => void }) {
  return <button type="button" className="button button-small button-quiet workspace-tool" title={label} onClick={onClick}><Icon name={icon} /><span>{label}</span></button>;
}

/** People per lane, from the saved assignments the slides are drawn from (active slots and roles only). */
function laneCounts(assignments: readonly { archived: boolean; shortlist_included: boolean; position: 'main' | 'option' | 'backup' }[]): Record<Lane, number> | null {
  if (!assignments) return null;
  const active = assignments.filter(row => !row.archived);
  return { shortlist: active.length, selection: active.filter(row => inCastingOutput('selection', row)).length, final: active.filter(row => inCastingOutput('final', row)).length };
}
