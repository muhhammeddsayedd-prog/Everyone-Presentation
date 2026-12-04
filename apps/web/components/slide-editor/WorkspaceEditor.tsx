'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { inCastingOutput } from '../../../../packages/domain/src/casting-types';
import { api, type Actor, type Project, type Workspace } from '../api';
import type { Candidate } from '@eps/domain';
import { CandidateDetailView } from '../CandidateDetailView';
import { Icon } from '../Icon';
import { AnimatedNumber } from '../motion/AnimatedNumber';
import { ReviewLinksPanel } from '../ReviewLinksPanel';
import { RoleEditor } from '../RoleEditor';
import { SpecsView } from '../SpecsView';
import { FramePortal } from '../shell/Frame';
import { SegmentIndicator } from '../motion/SegmentIndicator';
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
import { BarMenu, PopItem, PopTile, afterBeat } from './WorkspaceMenus';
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

/** The presentation workspace (owner decisions 2026-12-02 and 2026-12-04): no steps and no header band. Only the
 * breadcrumb sits above the editor. The slide bar holds the three presentations (Shortlist, Selection, Final) in its
 * centre and two menus at its end: Project settings (people and uploads, brief and sources, project and logos) and
 * Share (version, Generate, Download, review link, guest feedback). Everything else is done on the slides. */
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
  const version = series?.latest_ready_version_no ?? null;
  const download = (kind: 'pdf' | 'pptx') => { if (readyVersion) window.location.href = `/api/v1/versions/${encode(readyVersion)}/${kind}/content`; };
  // The header band is gone (owner 2026-12-04): only the breadcrumb stays above the editor.
  const top = <FramePortal slot="top">{header}</FramePortal>;
  // Shortlist · Selection · Final, centred in the slide bar.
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
    <BarMenu icon="share" label={`Share the ${LANE_TITLE[lane]}`} popupLabel={`Share options · ${LANE_TITLE[lane]}`} title={`Share the ${LANE_TITLE[lane]}: generate, download, review link and feedback`}
      dot={workspace.has_unpublished_changes} dotLabel="unpublished changes">{close => <>
      <PopItem className="bar-pop-head">
        <span className="bar-pop-kicker">Share</span><b>{LANE_TITLE[lane]}</b>
        <span className="bar-pop-status">
          <span className={`stage-chip lane-version stage-chip-${readyVersion ? 'ok' : 'info'}`} title={series ? `${series.title} · ${series.audience_snapshot.label}` : `No ${LANE_TITLE[lane]} saved yet`}>
            <span className="stage-chip-dot" aria-hidden="true" />{version ? `v${version} · ready` : 'Not generated yet'}</span>
          {workspace.has_unpublished_changes && <span className="badge badge-dot badge-warn bar-pop-unpublished" title="Changes since the last saved version of a presentation">Unpublished changes</span>}
        </span>
      </PopItem>
      <PopTile icon="sparkle" tone="primary" spark title={generateLabel} description={`Checks, versions and Generate for the ${LANE_TITLE[lane]}`} onSelect={() => afterBeat(() => { close(); openSheet('generate'); })} />
      <div className="bar-pop-pair">
        <PopTile icon="download" title={version ? `PDF · v${version}` : 'PDF'} description={readyVersion ? 'All pages, as guests see them' : 'Generate first'} disabled={!readyVersion} onSelect={() => { close(); download('pdf'); }} />
        <PopTile icon="slides" title={version ? `PowerPoint · v${version}` : 'PowerPoint'} description={readyVersion ? 'Editable copy of the saved version' : 'Generate first'} disabled={!readyVersion} onSelect={() => { close(); download('pptx'); }} />
      </div>
      <PopTile icon="link" title="Review link" description="Create or manage the guest link. It always opens the newest ready version" onSelect={() => { close(); setSharing(true); }} />
      <PopItem className="bar-pop-switch">
        <label className="bar-switch" data-disabled={!readyVersion || undefined}>
          <span className="bar-switch-text"><b><Icon name="comment" />Guest feedback on the slides</b>
            <span>{readyVersion ? (current ? `Feedback on ${LANE_TITLE[lane]} v${current.version.version_no}, as guests saw it · click a person for comments` : 'Show guest comments and preferences on the cards') : 'Appears after the first version is shared'}</span></span>
          <input type="checkbox" role="switch" checked={showFeedback && Boolean(readyVersion)} disabled={!readyVersion} onChange={event => setShowFeedback(event.target.checked)} />
          <span className="bar-switch-track" aria-hidden="true"><span className="bar-switch-knob" /></span>
        </label>
      </PopItem>
    </>}</BarMenu>
  </>;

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

  const hint = 'Click anything on the slide to change it · + adds people · drag to move them';
  return <FitContext.Provider value={fit}>
    {top}{notice}
    <SlideEditor modeLabel={LANE_TITLE[lane]} heading={project.name} drop={drop} hint={hint} shortcuts={CAST_SHORTCUTS} center={lanes} tools={barMenus}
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

/** People per lane, from the saved assignments the slides are drawn from (active slots and roles only). */
function laneCounts(assignments: readonly { archived: boolean; shortlist_included: boolean; position: 'main' | 'option' | 'backup' }[]): Record<Lane, number> | null {
  if (!assignments) return null;
  const active = assignments.filter(row => !row.archived);
  return { shortlist: active.length, selection: active.filter(row => inCastingOutput('selection', row)).length, final: active.filter(row => inCastingOutput('final', row)).length };
}
