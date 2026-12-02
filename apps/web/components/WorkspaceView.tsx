'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  const draftProject = useMemo(() => ({ name: project?.name ?? '', client_name: project?.client_name ?? null }), [project?.name, project?.client_name]);
  useEffect(() => { if (project && workspace) rememberWorkspace({ href: `${base}/${lane ?? lastLane}`, projectId, workspaceId, name: project.name }); }, [project, workspace, projectId, workspaceId, base, lane, lastLane]);
  /** Remembers the lane as the user's last one (a per-user preference; failures only mean the next visit opens elsewhere). */
  const laneChosen = useCallback((next: Lane) => {
    setWorkspace(current => {
      if (!current || current.active_output === next || !actor.capabilities?.includes('workspaces.write')) return current;
      void api<Workspace>(`/api/v1/workspaces/${current.id}`, mutation('PATCH', { row_version: current.row_version, active_output: next }))
        .then(result => setWorkspace(now => now && now.row_version <= result.data.row_version ? result.data : now)).catch(() => undefined);
      return current;
    });
  }, [actor.capabilities]);
  async function projectSaved(next: Project) {
    setProject(next); draftRefresh.current?.();
    setWorkspace((await api<Workspace>(`/api/v1/workspaces/${workspaceId}`)).data);
  }
  if (loading) return <Loading />;
  if (!workspace || !project) return <ErrorNotice message={error || 'Workspace unavailable.'} retry={reloadData} />;
  if (former) return <Loading label="Opening the presentation…" />;
  const canWrite = actor.capabilities?.includes('workspaces.write') ?? project.can_edit;
  const canUpload = canWrite && (actor.upload_purposes?.includes('client_logo') ?? false);
  const header = <div className="workspace-top">
    <div className="workspace-title"><h1>{project.name}</h1>{workspace.has_unpublished_changes && <span className="badge badge-dot badge-warn" title="Changes since the last saved version of a presentation">Unpublished changes</span>}</div>
    <nav className="workspace-breadcrumb" aria-label="Breadcrumb"><Link href="/projects">Projects</Link><Icon name="chevron-right" /><span>{project.client_name ?? 'Client not provided'}</span><Icon name="chevron-right" /><span aria-current="page">Presentations</span></nav>
  </div>;
  if (!lane) return <><FramePortal slot="top">{header}</FramePortal>
    <div className="notice notice-warning step-missing" role="alert"><Icon name="alert" /><p>This page does not exist in the workspace.</p><Link className="button button-small" href={`${base}/${lastLane}`}>Open the presentations</Link></div></>;
  // Development fixture mode has no central connection: only the project record and logos can be edited.
  if (!central) return <><FramePortal slot="top">{header}</FramePortal>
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
