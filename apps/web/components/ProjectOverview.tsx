'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useReducedMotion } from 'motion/react';
import type { FolderColor, FolderPresentation, PresentationSeries } from '@eps/domain';
import { api, errorMessage, mutation, type Actor, type Project, type Workspace } from './api';
import { ErrorNotice, Loading } from './Feedback';
import { ProjectMembers } from './members/ProjectMembers';
import { copyText } from './members/member-format';
import { useRuntimeMode } from './RuntimeMode';
import { plannedPresentation, presentationTypeLabel } from './project-presentation';
import { Icon, type IconName } from './Icon';
import { PageFrame } from './shell/PageFrame';
import { ProjectFolder, presentationPapers } from './projects/ProjectFolder';
import { listFolders } from './projects/folder-api';
import { paperCount } from './projects/FolderViews';
import { useProjectTeam } from './projects/project-teams';
import { RevealItem, RevealList } from './motion/Reveal';
import { ActionMenu } from './ui/Menu';
import { useToast } from './ui/Toast';
import { StudioDateTime } from './StudioTimeZone';
import { laneTitle } from './workspace/lanes';
import { useFocusProject } from './claude-prompts/prompt-focus';
import { useProjectCanWrite } from './members/project-access';
import { EditableText } from './overview/EditableText';
import { OverviewPresentationCard } from './overview/OverviewPresentationCard';

/* The project overview (owner 2026-12-06). The page is the project: its title and client edit in place (no side
 * panel), the project's folder opens on arrival with its saved presentations as papers, the modules sit beside it as
 * tiles (Cast Presentation is on, the others are Planned), the presentations follow as cards, then the members.
 * Starting a Cast Presentation goes through the start steps (/projects/:id/start) instead of an empty workspace. */

type Module = { key: string; label: string; icon: IconName };
const MODULES: Module[] = [
  { key: 'casting', label: 'Cast Presentation', icon: 'board' }, { key: 'art_direction', label: 'Art Direction', icon: 'image' },
  { key: 'wardrobe', label: 'Wardrobe', icon: 'layers' }, { key: 'storyboard', label: 'Storyboard', icon: 'slides' },
];

export function ProjectOverview({ projectId, actor, onDirtyChange }: { projectId: string; actor: Actor; onDirtyChange: (dirty: boolean) => void }) {
  const central = useRuntimeMode() === 'supabase';
  const toast = useToast();
  const still = useReducedMotion() === true;
  const [project, setProject] = useState<Project | null>(null);
  // Claude prompts: this project is "open now" (a suggestion in the prompt blanks).
  useFocusProject(project, project?.casting_workspace_id);
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  // undefined while loading, null when the list could not be read.
  const [series, setSeries] = useState<PresentationSeries[] | null | undefined>(undefined);
  const [color, setColor] = useState<FolderColor | null>(null);
  const [error, setError] = useState(''), [refresh, setRefresh] = useState(0);
  const [open, setOpen] = useState(false);
  const [titleDirty, setTitleDirty] = useState(false), [clientDirty, setClientDirty] = useState(false);
  useEffect(() => { onDirtyChange(titleDirty || clientDirty); }, [titleDirty, clientDirty, onDirtyChange]);

  useEffect(() => {
    let current = true;
    api<Project>(`/api/v1/projects/${encodeURIComponent(projectId)}`).then(result => { if (current) { setProject(result.data); setError(''); } })
      .catch(reason => { if (current) setError(errorMessage(reason)); });
    return () => { current = false; };
  }, [projectId, refresh]);
  const workspaceId = project?.casting_workspace_id ?? null;
  useEffect(() => {
    if (!workspaceId) return;
    const controller = new AbortController(); const signal = controller.signal;
    api<Workspace>(`/api/v1/workspaces/${encodeURIComponent(workspaceId)}`, { signal }).then(result => setWorkspace(result.data)).catch(() => undefined);
    api<PresentationSeries[]>(`/api/v1/presentation-series?workspace_id=${encodeURIComponent(workspaceId)}&limit=50`, { signal })
      .then(result => setSeries(result.data.filter(item => !item.archived))).catch(() => { if (!signal.aborted) setSeries(null); });
    return () => controller.abort();
  }, [workspaceId, refresh]);
  // The folder colour is the team's choice on the Projects page (m42); without it the folder takes the default.
  const projectName = project?.name ?? '';
  useEffect(() => {
    if (!projectName) return;
    const controller = new AbortController();
    listFolders({ q: projectName, scope: 'all', limit: 25 }, controller.signal)
      .then(page => setColor(page.data.find(item => item.id === projectId)?.folder.color_key ?? null)).catch(() => undefined);
    return () => controller.abort();
  }, [projectId, projectName]);
  // The folder opens once on arrival: the flap tips and the papers fan out.
  const loaded = project !== null;
  useEffect(() => {
    if (!loaded) return;
    const timer = setTimeout(() => setOpen(true), still ? 0 : 380);
    return () => clearTimeout(timer);
  }, [loaded, still]);

  const team = useProjectTeam(project?.id);
  // Role-aware: an external viewer cannot start the cast presentation (the central database refuses the write).
  const canStart = useProjectCanWrite(actor, projectId);
  const save = useCallback(async (patch: Record<string, unknown>) => {
    if (!project) return;
    const result = await api<Project>(`/api/v1/projects/${encodeURIComponent(project.id)}`, mutation('PATCH', { row_version: project.row_version, ...patch }));
    setProject(result.data);
  }, [project]);

  if (!project) return error ? <ErrorNotice message={error} retry={() => setRefresh(value => value + 1)} /> : <Loading label="Loading project…" />;
  const planned = plannedPresentation(project.presentation_type), typeLabel = presentationTypeLabel(project.presentation_type);
  const started = Boolean(project.casting_workspace_id);
  // A project without a casting workspace has no presentations yet.
  const listed = started ? series : [];
  const shown = listed ?? [];
  const papers = presentationPapers(shown.map((item): FolderPresentation => ({ id: item.id, title: item.title, output_type: item.output_type,
    latest_ready_version_id: item.latest_ready_version_id, latest_ready_version_no: item.latest_ready_version_no, updated_at: '' })), project.id, project.casting_workspace_id);
  const status = planned ? 'Planned module' : started ? 'Casting in progress' : 'Casting not started';
  const castHref = workspace ? `/projects/${encodeURIComponent(project.id)}/casting/${encodeURIComponent(workspace.id)}/${workspace.active_output}` : null;
  const startHref = `/projects/${encodeURIComponent(project.id)}/start`;

  return <PageFrame className="project-overview ov">
    <nav className="ov-crumbs" aria-label="Project">
      <Link className="back-link" href="/projects"><Icon name="chevron-left" />Projects</Link>
      <span className={`badge ${planned ? 'badge-pending' : started ? 'badge-dot badge-ok' : 'badge-outline'}`}>{typeLabel}{planned ? ' · Planned' : ''}</span>
      <ActionMenu label="Project details" triggerClassName="icon-button icon-button-small ov-more" trigger={<Icon name="more" />} items={[
        { kind: 'label', label: central ? 'Shared central record' : 'Development record' },
        { label: 'Copy project reference', description: project.id, onSelect: () => void copyText(project.id).then(ok => toast(ok ? { message: 'Project reference copied.' } : { message: 'Could not copy. Select the reference instead.', tone: 'error' })) },
      ]} />
    </nav>
    <header className="ov-head">
      <EditableText as="h1" className="ov-title" stop value={project.name} label="Project name" disabled={!project.can_edit} disabledReason="Renaming needs project write access."
        onDirtyChange={setTitleDirty} onSave={async name => { await save({ name }); toast({ message: 'Project renamed for every Everyone app.' }); }} />
      {project.client_id
        ? <EditableText as="p" className="ov-client" value={project.client_name ?? ''} label="Client name" placeholder="Client name" disabled={!project.can_edit} onDirtyChange={setClientDirty}
          onSave={async client_name => { await save({ client_name, expected_client_row_version: project.client_row_version }); toast({ message: 'Client name saved to the central record.' }); }} />
        : <p className="ov-client ov-client-none">No client linked</p>}
    </header>

    <section className="ov-hero" aria-label="Project and presentation modules">
      <div className="ov-folder">
        <ProjectFolder name={project.name} tab={project.name} client={project.client_name} status={status} count={paperCount(shown.length)} color={color ?? (started ? 'green' : 'neutral')}
          papers={papers} total={shown.length} size="hero" open={open} logo={project.client_id ? project.client_logo_asset_id : null} emptyLabel={started ? 'No presentations yet' : 'Nothing started yet'} team={team} />
      </div>
      <ul className="ov-modules" aria-label="Presentation modules">
        {MODULES.map(module => {
          const own = module.key === (project.presentation_type ?? 'casting');
          if (module.key !== 'casting') return <li key={module.key} className="ov-module" data-state="planned" data-own={own || undefined}>
            <span className="ov-module-icon"><Icon name={module.icon} /></span>
            <span className="ov-module-name">{module.label}</span>
            <span className="ov-module-state">{own ? 'This project · Planned' : 'Planned'}</span>
          </li>;
          if (planned) return <li key={module.key} className="ov-module" data-state="off">
            <span className="ov-module-icon"><Icon name={module.icon} /></span><span className="ov-module-name">{module.label}</span>
            <span className="ov-module-state">Not part of this {typeLabel} project</span></li>;
          const body = <>
            <span className="ov-module-icon"><Icon name={module.icon} /></span>
            <span className="ov-module-name">{module.label}<span className="brand-stop" aria-hidden="true">.</span></span>
            <span className="ov-module-state"><span className="ov-dot" aria-hidden="true" />{started ? workspace ? <>{laneTitle(workspace.active_output)} · updated <StudioDateTime value={workspace.updated_at} /></> : 'In progress' : 'On · ready to start'}</span>
            <span className="ov-module-cta">{started ? 'Resume casting' : 'Start cast presentation'}<Icon name="arrow" /></span>
          </>;
          return <li key={module.key} className="ov-module" data-state="on">
            {started ? castHref ? <Link className="ov-module-hit" href={castHref}>{body}</Link> : <span className="ov-module-hit" aria-busy="true">{body}</span>
              : canStart ? <Link className="ov-module-hit" href={startHref}>{body}</Link>
                : <span className="ov-module-hit" aria-disabled="true">{body}<span className="ov-module-note">Starting needs workspace write permission.</span></span>}
          </li>;
        })}
      </ul>
    </section>

    {!planned && <section className="ov-section" aria-labelledby="ov-presentations">
      <header className="ov-section-head"><h2 id="ov-presentations">Presentations<span className="brand-stop" aria-hidden="true">.</span></h2>{shown.length > 0 && <span className="ov-count">{shown.length}</span>}</header>
      {listed === undefined ? <Loading label="Loading presentations…" /> : listed === null ? <p className="small muted">Presentation status is unavailable right now. <button type="button" className="text-button" onClick={() => setRefresh(value => value + 1)}>Try again</button></p>
        : shown.length ? <RevealList className="ovp-grid" label="Saved presentations">{shown.map(item => <RevealItem key={item.id}><OverviewPresentationCard series={item} projectId={project.id} /></RevealItem>)}</RevealList>
          : <div className="ov-empty"><Icon name="slides" /><div><h3>No presentations yet</h3><p className="small muted">{started ? 'Generate a lane in the workspace and it appears here as a saved presentation.' : 'Start the Cast Presentation to choose how you want to build it.'}</p></div>
            {started ? castHref && <Link className="button" href={castHref}>Open the workspace<Icon name="arrow" /></Link> : canStart && <Link className="button button-primary" href={startHref}>Start cast presentation<Icon name="arrow" /></Link>}</div>}
    </section>}

    {/* m47: who can open this project. Hidden when the members service is not available (fixture mode). */}
    {central && <ProjectMembers projectId={project.id} />}
  </PageFrame>;
}
