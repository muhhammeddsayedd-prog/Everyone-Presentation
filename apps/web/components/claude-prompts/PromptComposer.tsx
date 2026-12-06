'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../Icon';
import { useFocusTrap } from '../ui/Overlay';
import { copyText } from '../members/member-format';
import { motionAllowed } from '../motion/motion';
import { fillBlanks, promptBlanks, promptParts } from './prompts';

/* Fill in the blanks before copying (owner 2026-12-06). The popup grows out of the card's copy button over the panel,
 * shows the prompt with every blank as a soft chip that fills while you type, and asks for each blank once. Copy works
 * with any blank left empty: it stays as [words] and Claude asks for it in the channel. After a copy a light sweep runs
 * over the preview and the popup folds back into the copy button, which shows the tick.
 * Motion: transform, opacity and radius only; none under reduced motion. */
const GROW = 'cubic-bezier(.2, .8, .2, 1)';
const FOLD = 'cubic-bezier(.5, 0, .3, 1)';
const MOTION = { open: 420, copied: 620, fold: 360, cancel: 240 } as const;

/** The transform that puts `from` over `to` (origin: the top left corner). */
function over(from: DOMRect, to: DOMRect) {
  return `translate(${to.left - from.left}px, ${to.top - from.top}px) scale(${Math.max(0.02, to.width / from.width)}, ${Math.max(0.02, to.height / from.height)})`;
}

export function PromptComposer({ title, text, source, remembered, onRemember, onDone }: {
  title: string; text: string;
  /** The copy button it grows from and folds back into (read at open and at close). */ source: () => HTMLElement | null;
  /** Values typed earlier in this panel, so a blank such as Role is asked once. */ remembered: Record<string, string>;
  onRemember: (values: Record<string, string>) => void;
  onDone: (copied: boolean) => void;
}) {
  const blanks = useMemo(() => promptBlanks(text), [text]);
  const parts = useMemo(() => promptParts(text), [text]);
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(blanks.map(blank => [blank.key, remembered[blank.key] ?? ''])));
  const [active, setActive] = useState<string | null>(blanks[0]?.key ?? null);
  const [phase, setPhase] = useState<'open' | 'copied' | 'closing'>('open');
  const [failed, setFailed] = useState(false);
  const box = useRef<HTMLElement>(null); const layer = useRef<HTMLDivElement>(null);
  const fields = useRef(new Map<string, HTMLInputElement | HTMLTextAreaElement>());
  // Drawn inside the panel's paper, so it covers the panel and stays in the panel's focus scope.
  const [host] = useState<HTMLElement | null>(() => typeof document === 'undefined' ? null : source()?.closest<HTMLElement>('.se-sheet-panel') ?? document.body);
  const filled = blanks.filter(blank => values[blank.key]?.trim()).length;

  const finish = (copied: boolean) => {
    if (phase === 'closing') return;
    setPhase('closing'); onRemember(values);
    const element = box.current; const target = source()?.getBoundingClientRect();
    if (!element || !target || !motionAllowed()) { onDone(copied); return; }
    const duration = copied ? MOTION.fold : MOTION.cancel;
    layer.current?.animate([{ opacity: 1 }, { opacity: 0 }], { duration, easing: FOLD, fill: 'forwards' });
    const from = element.getBoundingClientRect();
    element.animate([
      { transform: 'none', opacity: 1, borderRadius: '26px' },
      { transform: over(from, target), opacity: 0, borderRadius: '999px' },
    ], { duration, easing: FOLD, fill: 'forwards' }).finished.then(() => onDone(copied), () => onDone(copied));
  };
  useFocusTrap(box, () => finish(false));
  // The first blank takes the cursor once the popup is in place.
  useEffect(() => {
    const frame = requestAnimationFrame(() => { if (blanks[0]) fields.current.get(blanks[0].key)?.focus(); });
    return () => cancelAnimationFrame(frame);
  }, [blanks]);

  // Grows from the copy button.
  useLayoutEffect(() => {
    const element = box.current; const start = source()?.getBoundingClientRect();
    if (!element || !start || !motionAllowed()) return;
    const to = element.getBoundingClientRect(); if (!to.width || !to.height) return;
    element.animate([
      { transform: over(to, start), opacity: 0, borderRadius: '999px' },
      { transform: 'none', opacity: 1, borderRadius: '26px' },
    ], { duration: MOTION.open, easing: GROW });
    layer.current?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: MOTION.open * 0.7, easing: GROW });
  }, [source]);

  const copy = async () => {
    if (phase !== 'open') return;
    const ok = await copyText(fillBlanks(text, values));
    if (!ok) { setFailed(true); return; }
    setFailed(false); setPhase('copied');
    if (!motionAllowed()) { finish(true); return; }
    setTimeout(() => finish(true), MOTION.copied);
  };
  const next = (key: string, event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    if (event.key !== 'Enter') return;
    if (event.metaKey || event.ctrlKey) { event.preventDefault(); void copy(); return; }
    if (event.currentTarget instanceof HTMLTextAreaElement || event.shiftKey) return;
    event.preventDefault();
    const index = blanks.findIndex(blank => blank.key === key);
    const following = blanks[index + 1];
    if (following) fields.current.get(following.key)?.focus(); else void copy();
  };
  const focusBlank = (key: string) => { const field = fields.current.get(key); field?.focus(); field?.select?.(); };

  if (!host) return null;
  const left = blanks.length - filled;
  return createPortal(<div ref={layer} className="cp-compose-layer" data-phase={phase}>
    <div className="cp-compose-scrim" aria-hidden="true" onMouseDown={() => finish(false)} />
    <section ref={box} className="cp-compose" role="dialog" aria-modal="true" aria-label={`Fill in and copy: ${title}`} tabIndex={-1}>
      <header className="cp-compose-head">
        <div><span className="cp-compose-eyebrow"><Icon name="sparkle" />Fill in the blanks</span><h3>{title}</h3></div>
        <button type="button" className="icon-button icon-button-small cp-compose-close" aria-label="Close without copying" onClick={() => finish(false)}><Icon name="close" /></button>
      </header>
      <div className="cp-compose-preview" aria-label="Preview of the prompt">
        <p>{parts.map((part, index) => {
          if ('text' in part) return <span key={index}>{part.text}</span>;
          const value = values[part.blank]?.trim();
          const label = blanks.find(blank => blank.key === part.blank)?.label ?? part.blank;
          return <button key={index} type="button" tabIndex={-1} className="cp-chip" data-filled={value ? true : undefined} data-active={active === part.blank || undefined}
            onClick={() => focusBlank(part.blank)} aria-hidden="true">
            <span key={value ? 'v' : 'e'} className="cp-chip-text">{value || label}</span></button>;
        })}</p>
      </div>
      <div className="cp-compose-fields">
        {blanks.map((blank, index) => {
          const common = {
            ref: (element: HTMLInputElement | HTMLTextAreaElement | null) => { if (element) fields.current.set(blank.key, element); else fields.current.delete(blank.key); },
            value: values[blank.key] ?? '', 'data-autofocus': index === 0 || undefined,
            placeholder: blank.multiline ? 'Type or paste, or leave it for Claude to ask' : 'Leave empty for Claude to ask',
            onFocus: () => setActive(blank.key),
            onChange: (event: { target: { value: string } }) => setValues(current => ({ ...current, [blank.key]: event.target.value })),
            onKeyDown: (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => next(blank.key, event),
          };
          return <label key={blank.key} className="cp-field" data-filled={values[blank.key]?.trim() ? true : undefined} style={{ '--i': index } as CSSProperties}>
            <span className="cp-field-label"><span className="cp-field-dot" aria-hidden="true" />{blank.label}</span>
            {blank.multiline ? <textarea rows={blank.key.includes('breakdown') ? 5 : 3} {...common} /> : <input type="text" autoComplete="off" {...common} />}
          </label>;
        })}
      </div>
      <footer className="cp-compose-foot">
        <p className="cp-compose-hint" role="status" aria-live="polite">
          {failed ? 'Could not copy. Allow clipboard access, or select the preview text and copy it.'
            : phase !== 'open' ? 'Copied. Paste it into Claude.'
            : left === 0 ? 'All filled in. Ready to copy.'
            : `${filled} of ${blanks.length} filled. Empty ones stay in [brackets] and Claude asks you for them.`}
        </p>
        <button type="button" className="button button-primary cp-compose-copy" data-state={phase === 'open' ? undefined : 'copied'} onClick={() => void copy()} aria-keyshortcuts="Control+Enter Meta+Enter">
          <Icon name={phase === 'open' ? 'copy' : 'check'} /><span>{phase === 'open' ? 'Copy prompt' : 'Copied'}</span>
        </button>
      </footer>
      <span className="cp-compose-progress" aria-hidden="true" style={{ '--p': blanks.length ? filled / blanks.length : 1 } as CSSProperties} />
    </section>
  </div>, host);
}
