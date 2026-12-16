'use client';

import { useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { m as motion, useReducedMotion } from 'motion/react';
import { Icon } from '../Icon';
import { useFocusTrap } from '../ui/Overlay';
import { ease, seconds } from '../motion/presets';
import { ClaudeMark } from './ClaudeMark';
import { ClaudeConnectionStatus, ConnectClaudeGuide } from './ConnectClaudeGuide';
import { useClaudeConnection } from './useClaudeConnection';

/* Connect Claude (c18): one dialog for the account menu's Claude button, Help, the Home checklist and Profile.
   Not connected: the steps, with a status line that ticks itself. Connected: the status, Claude prompts, and the steps
   folded away for connecting another device or account. */
export function ConnectClaudeDialog({ onClose, onPrompts }: { onClose: () => void; onPrompts: () => void }) {
  const ref = useRef<HTMLDivElement>(null); const closer = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const reduced = useReducedMotion() === true;
  const { connected } = useClaudeConnection({ watch: true });
  useFocusTrap(ref, onClose, closer);
  return createPortal(<div className="wg-layer claude-dialog-layer" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <motion.div ref={ref} className="claude-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}
      initial={reduced ? false : { opacity: 0, y: 12, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: seconds.slow, ease: ease.enter }}>
      <header className="claude-dialog-head">
        <span className="claude-dialog-badge" aria-hidden="true"><ClaudeMark size={26} /></span>
        <div><h2 id={titleId}>{connected ? 'Claude is connected' : 'Connect Claude to the Studio'}</h2>
          <p>{connected ? 'Claude works in the Studio as you, with your permissions and never more.' : 'Do this once, in about two minutes. Then Claude can build presentations with you.'}</p></div>
        <button ref={closer} type="button" className="icon-button" aria-label="Close" onClick={onClose}><Icon name="close" /></button>
      </header>
      <div className="claude-dialog-body">
        {connected ? <>
          <ClaudeConnectionStatus />
          <div className="ps-connect-actions">
            <button type="button" className="button button-primary" onClick={onPrompts}><ClaudeMark size={16} tone="current" />Open Claude prompts</button>
            <button type="button" className="button" onClick={onClose}>Done</button>
          </div>
          <details className="claude-dialog-more"><summary>Connect Claude on another device or account</summary>
            <ConnectClaudeGuide compact showStatus={false} />
          </details>
        </> : <ConnectClaudeGuide compact onPrompts={onPrompts} onConnected={onClose} />}
      </div>
    </motion.div>
  </div>, document.body);
}
