'use client';

import { useEffect, useState } from 'react';
import { Icon } from '../Icon';
import { copyText } from '../members/member-format';

/** Copies `value` to the clipboard and says so (visible tick plus a polite announcement). `label` names what is copied. */
export function CopyButton({ value, label, text, className = 'icon-button icon-button-small', onCopied }: {
  value: string; label: string; /** Visible text; omitted gives an icon-only button. */ text?: string; className?: string; onCopied?: () => void;
}) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  useEffect(() => { if (state === 'idle') return; const timer = setTimeout(() => setState('idle'), 1800); return () => clearTimeout(timer); }, [state]);
  return <>
    <button type="button" className={`copy-button ${className}`} data-state={state} aria-label={text ? undefined : state === 'copied' ? `Copied ${label}` : `Copy ${label}`}
      data-tip={text ? undefined : state === 'copied' ? 'Copied' : 'Copy'}
      onClick={async event => { event.stopPropagation(); const ok = await copyText(value); setState(ok ? 'copied' : 'failed'); if (ok) onCopied?.(); }}>
      <Icon name={state === 'copied' ? 'check' : 'copy'} />{text && <span>{state === 'copied' ? 'Copied' : state === 'failed' ? 'Copy failed' : text}</span>}
    </button>
    <span className="sr-only" role="status" aria-live="polite">{state === 'copied' ? `${label} copied` : state === 'failed' ? `Could not copy ${label}. Select the text and copy it instead.` : ''}</span>
  </>;
}
