'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { api, errorMessage, mutation, type Actor, type Project, type Workspace } from './api';
import { ErrorNotice, Loading } from './Feedback';
import { ProjectDetails } from './ProjectDetails';
import { LogoPanel } from './LogoPanel';
import { Icon } from './Icon';
import { FramePortal } from './shell/Frame';
import { WorkspaceDraftProvider } from './workspace/WorkspaceDraftProvider';
import { useRuntimeMode } from './RuntimeMode';
import { rememberWorkspace } from './recent-workspaces';
import { CommandProvider } from './slide-editor/commands';
import { WorkspaceEditor } from './slide-editor/WorkspaceEditor';
import { isLane, type Lane } from './workspace/lanes';
import { useFocusProject } from './claude-prompts/prompt-focus';
import { useProjectCanWrite } from './members/project-access';

// Owner decision 2026-12-02: the workspace has no steps. Its address names one of the three presentations
// (/projects/P/casting/W/shortlist | selection | final). The former step addresses open the user's last presentation.
const FORMER_STEPS = new Set(['project', 'specs', 'cast', 'organize', 'presentations', 'review', 'share']);

interface WorkspaceProps { projectId: string; workspaceId: string; step: string; actor: Actor; storageOrigin?: string; onDirtyChange: (dirty: boolean) => void }
export function WorkspaceView(props: WorkspaceProps) { return <Suspense fallback={<Loading />}><WorkspaceRoute {...props} /></Suspense>; }
function WorkspaceRoute(props: WorkspaceProps) {
  const params = useSearchParams();
  // Older links may carry ?series_id; the lane now chooses its own series, so the parameter is only validated.
  const seriesId = params.get('series_id');
  if (params.getAll('series_id').length > 1 || seriesId !== null && !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u.test(seriesId)) return <ErrorNotice message="This presentation context link is invalid. Open the workspace again from Projects." />;
  return <WorkspaceScope key={`${props.actor.id}:${props.workspaceId}`} {...props} />;
}
function WorkspaceScope({ projectId, workspaceId, step, actor, storageOrigin, onDirtyChange }: WorkspaceProps) {
  const central = useRuntimeMode() === 'supabase'; const router = useRouter();
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [project, setProject] = useState<Project | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const [detailsDirty, setDetailsDirty] = useState(false);
  const [logoDirty, setLogoDirty] = useState(false);
  const detailsChanged = useCallback((dirty: boolean) => setDetailsDirty(dirty), []);
  const logoChanged = useCallback((dirty: boolean) => setLogoDirty(dirty), []);
  const workspaceRefresh = useRef(0);
  useEffect(() => () => { workspaceRefresh.current++; }, []);
  const draftRefresh = useRef<(() => void) | null>(null);
  const base = `/projects/${projectId}/casting/${workspaceId}`;
  const lane: Lane | null = isLane(step) ? step : null;
  const workspaceChanged = useCallback(() => {
    draftRefresh.current?.();
    const request = ++workspaceRefresh.current;
    void api<Workspace>(`/api/v1/workspaces/${workspaceId}`).then(result => { if (request !== workspaceRefresh.current) return; setWorkspace(current => current && current.id === result.data.id && current.row_version <= result.data.row_version
      ? { ...current, row_version: result.data.row_version, draft_revision: result.data.draft_revision, active_output: result.data.active_output, has_unpublished_changes: result.data.has_unpublished_changes, updated_at: result.data.updated_at } : current); })
      .catch(reason => { if (request === workspaceRefresh.current) setError(`The change was saved, but workspace status could not be refreshed. ${errorMessage(reason)}`); });
  }, [workspaceId]);
  function reloadData() { setLoading(true); setRefresh(value => value + 1); }
  useEffect(() => { onDirtyChange(detailsDirty || logoDirty); return () => onDirtyChange(false); }, [detailsDirty, logoDirty, onDirtyChange]);
  useEffect(() => {
    let current = true;
    Promise.all([api<Project>(`/api/v1/projects/${projectId}`), api<Workspace>(`/api/v1/workspaces/${workspaceId}`)]).then(([projectResult, workspaceResult]) => {
      if (workspaceResult.data.project_id !== projectId) throw new Error('This workspace does not belong to the requested project. Return to Projects.');
      if (current) { setProject(projectResult.data); setWorkspace(workspaceResult.data); setError(''); }
    }).catch(reason => { if (current) setError(errorMessage(reason)); }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [projectId, workspaceId, refresh]);
  // A former step address (or the bare workspace) opens the user's last presentation.
  const lastLane: Lane = workspace && isLane(workspace.active_output) ? workspace.active_output : 'shortlist';
  const former = !lane && FORMER_STEPS.has(step);
  useEffect(() => { if (former && workspace) router.replace(`${base}/${lastLane}`); }, [former, workspace, router, base, lastLane]);
  // Claude prompts: this project and workspace are "open now" (a suggestion in the prompt blanks).
  useFocusProject(project, workspace?.id);
  const draftProject = useMemo(() => ({ name: project?.name ?? '', client_name: project?.client_name ?? null }), [project?.name, project?.client_name]);
  useEffect(() => { if (project && workspace) rememberWorkspace({ href: `${base}/${lane ?? lastLane}`, projectId, workspaceId, name: project.name }); }, [project, workspace, projectId, workspaceId, base, lane, lastLane]);
  // Edit rights follow the person's role: an external viewer holds workspaces.write like every guest, but the central
  // database writes only for editors and managers, so a viewer gets the read-only workspace.
  const roleWrite = useProjectCanWrite(actor, projectId);
  const writeRef = useRef(roleWrite); useEffect(() => { writeRef.current = roleWrite; }, [roleWrite]);
  /** Remembers the lane as the user's last one (a per-user preference; failures only mean the next visit opens elsewhere). */
  const laneChosen = useCallback((next: Lane) => {
    setWorkspace(current => {
      if (!current || current.active_output === next || !writeRef.current) return current;
      void api<Workspace>(`/api/v1/workspaces/${current.id}`, mutation('PATCH', { row_version: current.row_version, active_output: next }))
        .then(result => setWorkspace(now => now && now.row_version <= result.data.row_version ? result.data : now)).catch(() => undefined);
      return current;
    });
  }, []);
  async function projectSaved(next: Project) {
    setProject(next); draftRefresh.current?.();
    setWorkspace((await api<Workspace>(`/api/v1/workspaces/${workspaceId}`)).data);
  }
  if (loading) return <Loading />;
  if (!workspace || !project) return <ErrorNotice message={error || 'Workspace unavailable.'} retry={reloadData} />;
  if (former) return <Loading label="Opening the presentation…" />;
  const canWrite = actor.capabilities ? roleWrite : project.can_edit;
  const canUpload = canWrite && (actor.upload_purposes?.includes('client_logo') ?? false);
  // The header band is gone (owner 2026-12-04): one breadcrumb line. The client crumb opens the projects of that
  // client and is plain text when the project has none; the project name is this page.
  const crumbs: { key: string; node: ReactNode }[] = [
    { key: 'projects', node: <Link href="/projects">Projects</Link> },
    { key: 'client', node: project.client_name ? <Link href={`/projects?q=${encodeURIComponent(project.client_name)}`} title={`Projects for ${project.client_name}`}>{project.client_name}</Link> : <span className="crumb-off">Client not provided</span> },
    { key: 'presentations', node: <Link href="/presentations">Presentations</Link> },
    { key: 'project', node: <span className="crumb-current" aria-current="page" data-text={project.name}>{project.name}</span> },
  ];
  const header = <nav className="workspace-breadcrumb" aria-label="Breadcrumb"><ol>
    {crumbs.map((crumb, n) => <li key={crumb.key} style={{ '--crumb': n } as CSSProperties}>{n > 0 && <Icon name="chevron-right" />}{crumb.node}</li>)}
  </ol></nav>;
  const heading = <h1 className="sr-only">{project.name}</h1>;
  if (!lane) return <><FramePortal slot="top">{header}</FramePortal>{heading}
    <div className="notice notice-warning step-missing" role="alert"><Icon name="alert" /><p>This page does not exist in the workspace.</p><Link className="button button-small" href={`${base}/${lastLane}`}>Open the presentations</Link></div></>;
  // Development fixture mode has no central connection: only the project record and logos can be edited.
  if (!central) return <><FramePortal slot="top">{header}</FramePortal>{heading}
    <div className="project-step">
      <div className="notice" role="note"><p>The slides use the central business connection, which this development session does not have. Sign in to the connected Studio to work on the presentations.</p></div>
      <ProjectDetails key={project.id} project={project} onSaved={projectSaved} onDirtyChange={detailsChanged} />
      <LogoPanel key={workspace.id} actorId={actor.id} workspace={workspace} clientLogoAssetId={project.client_logo_asset_id} canWrite={canWrite} canUpload={canUpload} onSaved={next => setWorkspace(next)} onDirtyChange={logoChanged} />
    </div></>;
  return <WorkspaceDraftProvider enabled={central} workspaceId={workspaceId} projectId={projectId} canReadProfiles={actor.capabilities?.includes('cast.read') === true} project={draftProject} workspace={workspace} refreshRef={draftRefresh} output={lane}>
    <CommandProvider canWrite={canWrite} onChanged={workspaceChanged}>
      <WorkspaceEditor lane={lane} base={base} project={project} workspace={workspace} actor={actor} storageOrigin={storageOrigin} canWrite={canWrite}
        header={header} notice={error ? <ErrorNotice message={error} retry={reloadData} /> : undefined}
        onProjectSaved={projectSaved} onWorkspaceSaved={next => { setWorkspace(next); draftRefresh.current?.(); }} onWorkspaceChanged={workspaceChanged} onLaneChosen={laneChosen} />
    </CommandProvider>
  </WorkspaceDraftProvider>;
}
