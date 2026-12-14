'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, m as motion, useReducedMotion } from 'motion/react';
import { api, errorMessage, mutation, type Actor, type Project, type Workspace } from '../api';
import { ErrorNotice, Loading } from '../Feedback';
import { Icon, type IconName } from '../Icon';
import { SpecsView } from '../SpecsView';
import { BreakdownUpload } from './BreakdownUpload';
import { CopyButton } from '../ui/CopyButton';
import { useOnboarding } from '../onboarding/useOnboarding';
import { claudeChannelUrl } from '../claude-prompts/channel';
import { pointAtHelp, rememberedMode, rememberMode, type ClaudeMode } from '../claude-prompts/connector';
import { ConnectClaudeGuide } from './ConnectClaudeGuide';
import { openingPrompt } from '../claude-prompts/prompts';
import { LANE_TITLE, type Lane } from '../workspace/lanes';
import { ease, seconds } from '../motion/presets';
import { openQuestions } from '../role-review/RoleReview';
import type { Role } from '@eps/domain';
import { useProjectCanWrite } from '../members/project-access';

/* Start steps for a new Cast Presentation (owner 2026-12-06). Instead of an empty workspace the producer first chooses
 * how to build it:
 *  - Fully manual: the workspace opens on Brief & sources to add roles, cast and requirements by hand.
 *  - Partial automated: the cast breakdown is read (OpenAI through the specs job), the roles it found are checked and
 *    edited here, then the workspace opens ready for cast and notes.
 *  - Claude: first "connected or not"; not connected shows the connector guide (ConnectClaudeGuide), connected shows
 *    the Kylon channel, an opening prompt and the Claude prompts panel; Claude builds it through MCP.
 * The step is in the URL (?step=) so Back works. Reading needs the casting workspace (specs live on it), so the partial
 * path creates it first; leaving half way keeps the workspace and what was read (owner answer 2026-12-06).
 * Everything here uses the existing operations (create workspace, submit/read specs, roles), which Claude has too. */

type Step = 'choose' | 'breakdown' | 'roles' | 'claude';
type Method = 'manual' | 'partial' | 'claude';
const STEPS: Step[] = ['choose', 'breakdown', 'roles', 'claude'];
const LANES: Lane[] = ['selection', 'shortlist', 'final'];
const METHODS: { key: Method; icon: IconName; title: string; lead: string; points: string[]; tag?: string }[] = [
  { key: 'manual', icon: 'edit', title: 'Fully manual', lead: 'You add the roles, cast and requirements yourself.',
    points: ['The workspace opens on Brief & sources', 'Add roles, headcounts and requirements', 'Then add cast and notes on the slides'] },
  { key: 'partial', icon: 'file', title: 'Partial automated', tag: 'Recommended', lead: 'Give the cast breakdown. It is read for you; you check the roles.',
    points: ['Paste or upload the breakdown', 'Roles, headcounts and requirements are read and prepared', 'You confirm them, then add cast and notes'] },
  { key: 'claude', icon: 'sparkle', title: 'Build it with Claude', lead: 'Claude builds the whole presentation with you in the Kylon channel.',
    points: ['Open the Kylon channel and start a thread', 'Claude works through the Studio as you', 'Cheat code prompts are one click away'] },
];

export function PresentationStart({ projectId, actor, storageOrigin }: { projectId: string; actor: Actor; storageOrigin?: string }) {
  const router = useRouter();
  const params = useSearchParams();
  const reduced = useReducedMotion() === true;
  const { openPrompts } = useOnboarding();
  const step: Step = STEPS.includes(params.get('step') as Step) ? params.get('step') as Step : 'choose';
  // The lane answers at once; the URL follows so a reload or Back keeps it.
  const [lane, setLane] = useState<Lane>(() => LANES.includes(params.get('lane') as Lane) ? params.get('lane') as Lane : 'selection');
  const [project, setProject] = useState<Project | null>(null);
  const [error, setError] = useState(''); const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState<Method | null>(null);
  const [waiting, setWaiting] = useState(0);
  const rolesRead = useCallback((roles: Role[]) => setWaiting(roles.filter(role => openQuestions(role) > 0).length), []);
  // Role-aware: an external viewer cannot start or change the presentation (the central database refuses it).
  const canWrite = useProjectCanWrite(actor, projectId);
  const base = `/projects/${encodeURIComponent(projectId)}`;
  const href = useCallback((next: Step, nextLane: Lane = lane) => `${base}/start?step=${next}${nextLane !== 'selection' ? `&lane=${nextLane}` : ''}`, [base, lane]);

  useEffect(() => {
    let current = true;
    api<Project>(`/api/v1/projects/${encodeURIComponent(projectId)}`).then(result => { if (current) { setProject(result.data); setError(''); } })
      .catch(reason => { if (current) setError(errorMessage(reason)); });
    return () => { current = false; };
  }, [projectId, refresh]);
  // The steps are for a first start. A project already in casting goes back to its overview, unless it is mid-way here
  // or a manual start just created the workspace and is on its way into it (that new workspace id must not send it back).
  const midway = params.has('step');
  const startingManual = busy === 'manual';
  useEffect(() => { if (project?.casting_workspace_id && !midway && !startingManual) router.replace(base); }, [project, midway, startingManual, router, base]);

  // Exactly one casting workspace per project: reuse it when it exists (a retry or a second tab).
  const creating = useRef<Promise<Workspace> | null>(null);
  const ensureWorkspace = useCallback(async (): Promise<Workspace> => {
    if (!project) throw new Error('The project is still loading.');
    if (project.casting_workspace_id) return (await api<Workspace>(`/api/v1/workspaces/${encodeURIComponent(project.casting_workspace_id)}`)).data;
    creating.current ??= api<Workspace>('/api/v1/workspaces', mutation('POST', { project_id: project.id, initial_output: lane })).then(result => {
      setProject(current => current ? { ...current, casting_workspace_id: result.data.id } : current); return result.data;
    }).finally(() => { creating.current = null; });
    return creating.current;
  }, [project, lane]);

  async function startManual() {
    if (busy) return; setBusy('manual'); setError('');
    try { const workspace = await ensureWorkspace(); router.push(`${base}/casting/${encodeURIComponent(workspace.id)}/${lane}?open=brief`); }
    catch (reason) { setError(errorMessage(reason)); setBusy(null); }
  }
  function choose(method: Method) {
    if (method === 'manual') { void startManual(); return; }
    router.push(href(method === 'partial' ? 'breakdown' : 'claude'));
  }

  const goRoles = useCallback(() => router.push(href('roles')), [router, href]);
  if (!project) return error ? <ErrorNotice message={error} retry={() => setRefresh(value => value + 1)} /> : <Loading label="Loading project…" />;
  const flow: Step[] = step === 'claude' ? ['choose', 'claude'] : ['choose', 'breakdown', 'roles'];
  const at = Math.max(0, flow.indexOf(step));
  const labels: Record<Step, string> = { choose: 'How to build it', breakdown: 'Cast breakdown', roles: 'Check the roles', claude: 'Build with Claude' };

  return <div className="ps">
    <header className="ps-head">
      <Link className="back-link" href={base}><Icon name="chevron-left" />{project.name}</Link>
      <ol className="ps-steps" aria-label="Start steps">{flow.map((item, index) => <li key={item} data-state={index < at ? 'done' : index === at ? 'current' : 'next'} aria-current={index === at ? 'step' : undefined}>
        <span className="ps-step-dot" aria-hidden="true">{index < at ? <Icon name="check" /> : index + 1}</span><span>{labels[item]}</span></li>)}</ol>
    </header>
    <AnimatePresence mode="wait" initial={false}>
      <motion.section key={step} className={`ps-body ps-step-${step}`} aria-labelledby="ps-title"
        initial={reduced ? false : { opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} exit={reduced ? undefined : { opacity: 0, y: -10 }} transition={{ duration: seconds.base, ease: ease.standard }}>
        {step === 'choose' && <>
          <div className="ps-intro"><p className="ps-kicker">Cast Presentation · {project.name}</p><h1 id="ps-title">How do you want to build it<span className="ps-accent">?</span></h1>
            <p className="ps-lead">Pick a way to start. You can always switch to working by hand later.</p></div>
          <div className="ps-lane" role="radiogroup" aria-label="Start with">
            <span className="ps-lane-label">Start with</span>
            {LANES.map(item => <label key={item} className="ps-lane-option"><input type="radio" name="ps-lane" checked={lane === item} onChange={() => { setLane(item); router.replace(href('choose', item)); }} /><span>{LANE_TITLE[item]}</span></label>)}
          </div>
          <ul className="ps-methods" aria-label="Ways to build the presentation">{METHODS.map((method, index) =>
            <motion.li key={method.key} initial={reduced ? false : { opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: seconds.base, ease: ease.enter, delay: reduced ? 0 : 0.06 * index }}>
              <button type="button" className="ps-method" data-method={method.key} disabled={busy !== null || (!canWrite && method.key !== 'claude')} onClick={() => choose(method.key)}
                aria-describedby={`ps-method-${method.key}`}>
                <span className="ps-method-top"><span className="ps-method-icon" aria-hidden="true"><Icon name={method.icon} /></span>{method.tag && <span className="ps-method-tag">{method.tag}</span>}</span>
                <span className="ps-method-title">{method.title}<span className="brand-stop" aria-hidden="true">.</span></span>
                <span className="ps-method-lead" id={`ps-method-${method.key}`}>{method.lead}</span>
                <span className="ps-method-points">{method.points.map(point => <span key={point}><Icon name="check" />{point}</span>)}</span>
                <span className="ps-method-go">{busy === method.key ? 'Opening the workspace…' : method.key === 'manual' ? 'Open the workspace' : 'Continue'}<Icon name="arrow" /></span>
              </button></motion.li>)}</ul>
          {!canWrite && <p className="permission-note"><Icon name="lock" />Starting the presentation here needs workspace write permission. Claude can still help with what you are allowed to do.</p>}
          {error && <ErrorNotice message={error} />}
        </>}

        {step === 'breakdown' && <Breakdown project={project} canWrite={canWrite} actor={actor} storageOrigin={storageOrigin} ensureWorkspace={ensureWorkspace}
          onRoles={goRoles} onBack={() => router.push(href('choose'))}
          onManual={async () => { const workspace = await ensureWorkspace(); router.push(`${base}/casting/${encodeURIComponent(workspace.id)}/${lane}?open=brief`); }} />}

        {step === 'roles' && (project.casting_workspace_id ? <>
          <div className="ps-intro"><p className="ps-kicker">Step 3 · {project.name}</p><h1 id="ps-title">Check the roles<span className="ps-accent">.</span></h1>
            <p className="ps-lead">One role at a time. Answer what the breakdown left open, tap the suggestions you agree with, and move on. Everything saves as you go; nothing is invented.</p></div>
          <div className="ps-review paper-surface"><SpecsView workspaceId={project.casting_workspace_id} projectId={project.id} canWrite={canWrite} onDirtyChange={() => undefined} onWorkspaceChanged={() => undefined} part="review" onRoles={rolesRead} /></div>
          <footer className="ps-foot"><Link className="button" href={href('breakdown')}><Icon name="chevron-left" />Back to the breakdown</Link>
            <span className="ps-foot-end">{waiting > 0 && <span className="ps-foot-note" role="status">{waiting} {waiting === 1 ? 'role still has' : 'roles still have'} questions. You can answer them later in the workspace.</span>}
              <Link className="button button-primary ps-confirm" href={`${base}/casting/${encodeURIComponent(project.casting_workspace_id)}/${lane}`}>Confirm and open the workspace<Icon name="arrow" /></Link></span></footer>
        </> : <div className="ps-intro"><h1 id="ps-title">No breakdown yet</h1><p className="ps-lead">Add the cast breakdown first.</p><Link className="button button-primary" href={href('breakdown')}>Add the breakdown<Icon name="arrow" /></Link></div>)}

        {step === 'claude' && <ClaudeStep project={project} onBack={() => router.push(href('choose'))} onPrompts={() => openPrompts('start', { project: project.name, projectId: project.id, client: project.client_name })} />}
      </motion.section>
    </AnimatePresence>
  </div>;
}

function Breakdown({ project, canWrite, actor, storageOrigin, ensureWorkspace, onRoles, onBack, onManual }: {
  project: Project; canWrite: boolean; actor: Actor; storageOrigin?: string; ensureWorkspace: () => Promise<Workspace>;
  onRoles: () => void; onBack: () => void; onManual: () => Promise<void>;
}) {
  const [workspaceId, setWorkspaceId] = useState<string | null>(project.casting_workspace_id);
  const [error, setError] = useState(''); const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (workspaceId || !canWrite) return;
    let current = true;
    ensureWorkspace().then(workspace => { if (current) setWorkspaceId(workspace.id); }).catch(reason => { if (current) setError(errorMessage(reason)); });
    return () => { current = false; };
  }, [workspaceId, canWrite, ensureWorkspace, attempt]);
  return <>
    <div className="ps-intro"><p className="ps-kicker">Step 2 · {project.name}</p><h1 id="ps-title">Add the cast breakdown<span className="ps-accent">.</span></h1>
      <p className="ps-lead">Upload the PDF, Word or text file. It is read into roles, headcounts and requirements; nothing is invented, and you check everything next.</p></div>
    {!canWrite ? <p className="permission-note"><Icon name="lock" />Adding a breakdown needs workspace write permission.</p>
      : error ? <ErrorNotice message={error} retry={() => { setError(''); setAttempt(value => value + 1); }} />
        : workspaceId ? <BreakdownUpload workspaceId={workspaceId} canWrite={canWrite} uploadPurposes={actor.upload_purposes ?? []} storageOrigin={storageOrigin}
          projectName={project.name} projectHref={`/projects/${encodeURIComponent(project.id)}/start?step=breakdown`} onDone={onRoles} />
          : <Loading label="Preparing the casting workspace…" />}
    <footer className="ps-foot"><button type="button" className="button" onClick={onBack}><Icon name="chevron-left" />Other ways</button>
      <button type="button" className="button button-quiet" disabled={!canWrite} onClick={() => void onManual().catch(reason => setError(errorMessage(reason)))}>Skip, add roles by hand</button></footer>
  </>;
}

const CLAUDE_MODES: { key: ClaudeMode; label: string }[] = [
  { key: 'ready', label: 'Claude is connected to the Studio' },
  { key: 'setup', label: 'Claude is not connected yet' },
];

function ClaudeStep({ project, onBack, onPrompts }: { project: Project; onBack: () => void; onPrompts: () => void }) {
  const router = useRouter();
  const params = useSearchParams();
  const reduced = useReducedMotion() === true;
  const channel = claudeChannelUrl();
  const opening = openingPrompt({ project: project.name, projectId: project.id, client: project.client_name });
  // Connected or not: from the URL (Back and reload keep it), else the last choice on this device, else the setup guide.
  // The switch answers at once; the URL follows (as the lane does).
  const [mode, setModeState] = useState<ClaudeMode>(() => {
    const fromUrl = params.get('claude');
    return fromUrl === 'ready' || fromUrl === 'setup' ? fromUrl : rememberedMode() ?? 'setup';
  });
  const setMode = useCallback((next: ClaudeMode) => {
    setModeState(next); rememberMode(next);
    const query = new URLSearchParams(params.toString()); query.set('claude', next);
    router.replace(`?${query.toString()}`, { scroll: false });
  }, [params, router]);
  const showPrompts = useCallback(() => { onPrompts(); pointAtHelp(); }, [onPrompts]);
  return <>
    <div className="ps-intro"><p className="ps-kicker">Build with Claude · {project.name}</p>
      {mode === 'ready' ? <>
        <h1 id="ps-title">Let Claude build it with you<span className="ps-accent">.</span></h1>
        <p className="ps-lead">In the Kylon channel, start a thread and say what you need. Claude works through the Studio as you, with your permissions and never more: it sets up the roles, finds cast and prepares the presentation while you decide.</p>
      </> : <>
        <h1 id="ps-title">Connect Claude to the Studio<span className="ps-accent">.</span></h1>
        <p className="ps-lead">Do this once, in about two minutes. Add the Studio as a connector in your Claude account; after that Claude can open this project and build the presentation with you.</p>
      </>}
    </div>
    <div className="ps-lane ps-claude-mode" role="radiogroup" aria-label="Is Claude connected?">
      {CLAUDE_MODES.map(item => <label key={item.key} className="ps-lane-option"><input type="radio" name="ps-claude-mode" value={item.key} checked={mode === item.key} onChange={() => setMode(item.key)} />
        <span><Icon name={item.key === 'ready' ? 'check' : 'link'} />{item.label}</span></label>)}
    </div>
    <AnimatePresence mode="wait" initial={false}>
      <motion.div key={mode} initial={reduced ? false : { opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={reduced ? undefined : { opacity: 0, y: -8 }} transition={{ duration: seconds.base, ease: ease.standard }}>
        {mode === 'setup' ? <ConnectClaudeGuide onConnected={() => setMode('ready')} onPrompts={showPrompts} /> : <ClaudeReady channel={channel} opening={opening} onPrompts={showPrompts} />}
      </motion.div>
    </AnimatePresence>
    <footer className="ps-foot"><button type="button" className="button" onClick={onBack}><Icon name="chevron-left" />Other ways</button>
      <Link className="button button-quiet" href={`/projects/${encodeURIComponent(project.id)}`}>Back to the project</Link></footer>
  </>;
}

function ClaudeReady({ channel, opening, onPrompts }: { channel: string | null; opening: string; onPrompts: () => void }) {
  return <>
    <div className="ps-claude">
      <section className="ps-claude-card ps-claude-channel" aria-labelledby="ps-channel">
        <span className="ps-claude-badge"><Icon name="sparkle" />Kylon · Presentation generation</span>
        <h2 id="ps-channel">1. Open the channel</h2>
        <p className="small">Start a new thread there. Claude replies in the thread and asks before anything big.</p>
        {channel ? <a className="button button-primary" href={channel} target="_blank" rel="noreferrer">Open the Kylon channel<Icon name="external" /></a>
          : <p className="ps-channel-missing" role="note"><Icon name="info" />Channel link not set up yet. Ask an admin for the Kylon channel, or use any Claude chat connected to the Studio.</p>}
      </section>
      <section className="ps-claude-card" aria-labelledby="ps-opening">
        <div className="ps-claude-row"><h2 id="ps-opening">2. Paste this to begin</h2><CopyButton value={opening} label="the opening prompt" text="Copy" className="button button-small" /></div>
        <pre className="ps-opening">{opening}</pre>
      </section>
      <section className="ps-claude-card ps-claude-cheats" aria-labelledby="ps-cheats">
        <div><h2 id="ps-cheats">3. Cheat code prompts</h2><p className="small">Roles, cast, frames, generating, sharing and checks: ready prompts filled in for this project.</p></div>
        <button type="button" className="ps-cheat-button" onClick={onPrompts} aria-label="Open Claude prompts" data-tip="Claude prompts"><Icon name="sparkle" /></button>
      </section>
    </div>
    <p className="ps-prompts-pointer"><Icon name="info" />
      <span>Keep Claude prompts open while you chat: copy a prompt, paste it in Claude. You can open it any time from <strong>?</strong> → <strong>Claude prompts</strong> in the top bar.</span>
      <button type="button" className="button button-small" onClick={onPrompts}>Show me</button></p>
  </>;
}
