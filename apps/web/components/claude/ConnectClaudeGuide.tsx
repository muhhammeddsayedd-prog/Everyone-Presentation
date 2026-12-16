'use client';

import { useEffect, useRef, useState } from 'react';
import { Icon } from '../Icon';
import { CopyButton } from '../ui/CopyButton';
import { CONNECT_VIDEO, CONNECTOR_NAME, CONNECTOR_TEST_PROMPT, connectorClientId, connectorUrl, type ConnectStep } from '../claude-prompts/connector';
import { ClaudeMark } from './ClaudeMark';
import { useClaudeConnection } from './useClaudeConnection';

/* Connect Claude to the Studio: add the Studio as a custom connector in Claude once (individual account), with the
 * screen-recorded walkthrough when it is available. Steps follow docs/CLAUDE_CONNECTOR_SETUP.md.
 * c18: the status at the top is read from the Studio (m81) and re-checked every few seconds while this is open, so it
 * ticks itself when Claude connects. Used by the welcome guide (compact), the Connect Claude dialog and the project
 * start page. */

function Field({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return <div className="ps-connect-field">
    <span className="ps-connect-field-label">{label}</span>
    <code className="ps-connect-field-value">{value}</code>
    <CopyButton value={value} label={label} />
    {hint && <span className="ps-connect-field-hint">{hint}</span>}
  </div>;
}

const chapters = CONNECT_VIDEO.available ? CONNECT_VIDEO.chapters : [];

/** The live line above the steps: connected, waiting, or "cannot check" (then the caller may offer a manual continue). */
export function ClaudeConnectionStatus({ onContinue, continueLabel = 'Continue' }: { onContinue?: () => void; continueLabel?: string }) {
  const { state, connected, check } = useClaudeConnection({ watch: true });
  const [checking, setChecking] = useState(false);
  const recheck = () => { setChecking(true); void check().finally(() => setChecking(false)); };
  const tone = connected ? 'connected' : state.status === 'unknown' ? 'unknown' : 'waiting';
  return <div className="claude-status" data-state={tone} role="status" aria-live="polite">
    <span className="claude-status-mark" aria-hidden="true"><ClaudeMark size={22} />{connected && <span className="claude-status-tick"><Icon name="check" /></span>}</span>
    <span className="claude-status-text">
      {connected ? <><strong>Claude is connected</strong><span>Claude can work in the Studio as you, with your permissions and never more.</span></>
        : state.status === 'unknown' ? <><strong>The Studio can't check your connection right now</strong><span>Follow the steps. When Claude lists your projects, you are connected.</span></>
          : state.status === 'loading' ? <><strong>Checking your connection…</strong><span>One moment.</span></>
            : <><strong>Not connected yet</strong><span>Follow the steps below. This turns green by itself once Claude reaches the Studio; if it stays grey, ask Claude to list your projects.</span></>}
    </span>
    <span className="claude-status-actions">
      {!connected && state.status !== 'loading' && <button type="button" className="button button-small button-quiet" onClick={recheck} disabled={checking}>
        <Icon name="refresh" className={checking ? 'spin' : undefined} />{checking ? 'Checking…' : 'Check again'}</button>}
      {onContinue && (connected || state.status === 'unknown') && <button type="button" className="button button-small button-primary" onClick={onContinue}>{continueLabel}<Icon name="arrow" /></button>}
    </span>
  </div>;
}

export function ConnectClaudeGuide({ onConnected, onPrompts, compact = false, showStatus = true }: {
  onConnected?: () => void; onPrompts?: () => void; compact?: boolean; showStatus?: boolean;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [active, setActive] = useState<ConnectStep | null>(null);
  // Always the production endpoint the claude.ai client is bound to, whichever host shows this page.
  const url = connectorUrl();
  const chapterAt = (step: ConnectStep) => chapters.find(chapter => chapter.step === step)?.at;

  useEffect(() => {
    const element = video.current;
    if (!element || chapters.length === 0) return;
    const sync = () => {
      let current: ConnectStep | null = null;
      for (const chapter of chapters) if (element.currentTime >= chapter.at) current = chapter.step;
      setActive(current);
    };
    element.addEventListener('timeupdate', sync);
    return () => element.removeEventListener('timeupdate', sync);
  }, []);

  function seek(step: ConnectStep) {
    const at = chapterAt(step); const element = video.current;
    if (at === undefined || !element) return;
    element.currentTime = at; setActive(step); void element.play().catch(() => undefined);
  }

  const steps: { key: ConnectStep; title: string; body: React.ReactNode }[] = [
    { key: 'settings', title: 'Open Claude settings', body: <p>In Claude on the web, Desktop or mobile, open <strong>Settings → Connectors</strong>.</p> },
    { key: 'add', title: 'Add a custom connector', body: <>
      <p>Choose <strong>Add custom connector</strong> and fill it in. Open <strong>Advanced settings</strong> for the client ID.</p>
      <div className="ps-connect-fields">
        <Field label="Name" value={CONNECTOR_NAME} />
        <Field label="Remote MCP server URL" value={url} />
        <Field label="OAuth Client ID" value={connectorClientId()} hint="Leave OAuth Client Secret empty." />
      </div>
    </> },
    { key: 'approve', title: 'Connect and approve', body: <p>Choose <strong>Connect</strong>, sign in with your <strong>@everyone.film</strong> Google account, then choose <strong>Approve connection</strong> on the Studio page. Claude acts as you, with your permissions and never more.</p> },
    { key: 'try', title: 'Turn it on in a chat', body: <>
      <p>In a new chat, open the tools menu and switch <strong>{CONNECTOR_NAME}</strong> on. Then try:</p>
      <div className="ps-connect-try"><code>{CONNECTOR_TEST_PROMPT}</code><CopyButton value={CONNECTOR_TEST_PROMPT} label="the test prompt" /></div>
    </> },
    { key: 'done', title: 'You are connected', body: <>
      <p>Claude lists your projects? Then you are set. While you work with Claude, keep the <strong>Claude prompts</strong> panel open: ready prompts, one copy away.</p>
      {onPrompts && <div className="ps-connect-actions">
        <button type="button" className="button" onClick={onPrompts}><ClaudeMark size={16} />Show me Claude prompts</button>
      </div>}
    </> },
  ];

  return <div className="ps-connect" data-video={CONNECT_VIDEO.available && !compact ? 'on' : 'off'} data-compact={compact || undefined}>
    {showStatus && <ClaudeConnectionStatus onContinue={onConnected} />}
    {CONNECT_VIDEO.available && !compact && <figure className="ps-connect-video">
      <video ref={video} controls preload="metadata" playsInline muted poster={CONNECT_VIDEO.poster} aria-label="Screen recording: connecting Claude to the Studio">
        <source src={CONNECT_VIDEO.src} type="video/mp4" />
        <track kind="captions" src={CONNECT_VIDEO.captions} srcLang="en" label="English" default />
      </video>
      <figcaption>Watch it once, or follow the steps. It takes about two minutes.</figcaption>
    </figure>}
    <ol className="ps-connect-steps" aria-label="Connect Claude to the Studio">
      {steps.map((step, index) => {
        const at = chapterAt(step.key);
        return <li key={step.key} className="ps-connect-step" data-active={active === step.key || undefined}>
          <span className="ps-connect-num" aria-hidden="true">{index + 1}</span>
          <div className="ps-connect-body">
            <h3>{at !== undefined && !compact
              ? <button type="button" className="ps-connect-seek" onClick={() => seek(step.key)} aria-label={`${step.title}: play this part of the video`}>{step.title}<Icon name="play" /></button>
              : step.title}</h3>
            {step.body}
          </div>
        </li>;
      })}
    </ol>
    <div className="ps-connect-more">
      <details>
        <summary>Not working?</summary>
        <ul>
          <li>The Studio page says your account has no access: ask a Studio administrator to add you.</li>
          <li>Files attached in the chat do not reach the Studio (a Claude limit). Share a Google Drive or Dropbox link, or ask Claude for the Studio upload page and drop the file there.</li>
          <li>To disconnect, open <strong>Settings → Connectors</strong> in Claude and choose <strong>Disconnect</strong>. The Studio can still show connected after that, until Claude's sign-in ends or 60 days pass without use.</li>
        </ul>
      </details>
      <details>
        <summary>Using a Claude Team or Enterprise organization?</summary>
        <p>An organization owner adds the connector once under <strong>Settings → Organization settings → Connectors</strong> with the same name, URL and client ID. Everyone else only chooses <strong>Connect</strong> (steps 3 and 4).</p>
      </details>
    </div>
  </div>;
}
