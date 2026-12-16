'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { Icon } from '../Icon';
import { SideSheet, type SheetPlace } from '../slide-editor/SideSheet';
import { catchPulse, genieToDock } from '../slide-editor/sheets/sheet-motion';
import { CopyButton } from '../ui/CopyButton';
import type { PromptContext } from '../onboarding/useOnboarding';
import { CLAUDE_PROMPTS, PROMPT_CATEGORIES, fillPrompt, promptBlanks, promptParts, type ClaudePrompt, type PromptCategory } from './prompts';
import { PromptComposer } from './PromptComposer';
import { claudeChannelUrl } from './channel';
import { usePromptMemory } from './usePromptMemory';
import { usePromptFocus } from './prompt-focus';
import { useRecentWorkspaces } from '../recent-workspaces';
import { ClaudeMark } from '../claude/ClaudeMark';

/* Claude Prompts (owner 2026-12-06): "cheat code" prompts for Claude in the Kylon channel, part of the guides. A side
 * panel over any page (the ? menu, the start steps), searchable and filtered by category; each card copies its prompt,
 * already filled with the project it was opened on. A prompt with blanks ({role}, [brackets]) asks for them first in a
 * small popup; any blank can stay empty for Claude to ask about.
 * Minimize (owner 2026-12-06): the panel flies into its own round button at the bottom right and grows back from it,
 * keeping its search, filter and scroll, also across pages. */
const DOCK = { size: 56, inset: 24, gap: 12 } as const;

/** Where the prompts button sits: the bottom right corner, or just left of the workspace's minimized panels button. */
function promptsDockRect(): DOMRect {
  const element = document.querySelector('.cp-dock'); if (element) return element.getBoundingClientRect();
  const shift = document.querySelector('.sp-dock-wrap') ? DOCK.size + DOCK.gap : 0;
  return new DOMRect(window.innerWidth - DOCK.inset - DOCK.size - shift, window.innerHeight - DOCK.inset - DOCK.size, DOCK.size, DOCK.size);
}

export function ClaudePromptsPanel({ category: initial, context, minimized, onMinimize, onClose }: {
  category: string | null; context: PromptContext; minimized: boolean; onMinimize: (minimized: boolean) => void; onClose: () => void;
}) {
  const [category, setCategory] = useState<PromptCategory | null>(() => PROMPT_CATEGORIES.some(item => item.key === initial) ? initial as PromptCategory : null);
  const [query, setQuery] = useState('');
  const [leaving, setLeaving] = useState(false);
  const [composing, setComposing] = useState<{ prompt: ClaudePrompt; text: string } | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  // Smart blanks: the user's remembered values (account), recent projects (this browser) and what is open now.
  const memory = usePromptMemory(); const recent = useRecentWorkspaces(); const focus = usePromptFocus();
  const sheet = useRef<HTMLElement | null>(null); const dock = useRef<HTMLButtonElement>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const channel = claudeChannelUrl();
  const needle = query.trim().toLocaleLowerCase();
  const shown = useMemo(() => CLAUDE_PROMPTS.filter(prompt => (!category || prompt.category === category)
    && (!needle || [prompt.title, prompt.when, prompt.prompt, ...prompt.tags].some(text => text.toLocaleLowerCase().includes(needle)))), [category, needle]);
  const count = (key: PromptCategory) => CLAUDE_PROMPTS.filter(prompt => prompt.category === key).length;
  useEffect(() => { if (!copied) return; const timer = setTimeout(() => setCopied(null), 1800); return () => clearTimeout(timer); }, [copied]);

  const minimize = async () => {
    if (leaving || !sheet.current) return;
    setComposing(null); setLeaving(true);
    const clear = await genieToDock(sheet.current, promptsDockRect());
    // Hide it in the frame the flight ends, then clear the animation, so it never flashes back.
    flushSync(() => { onMinimize(true); setLeaving(false); });
    clear();
    requestAnimationFrame(() => catchPulse(dock.current));
  };
  const bind = useCallback((element: HTMLElement | null) => { sheet.current = element; }, []);
  const composingId = composing?.prompt.id;
  const source = useCallback(() => (composingId ? buttons.current.get(composingId) ?? null : null), [composingId]);
  const place: SheetPlace = { index: 0, count: 1, minimized, leaving, onRaise: () => undefined, onMinimize: () => void minimize(), onScrim: onClose,
    takeEnterFrom: () => dock.current?.getBoundingClientRect() ?? promptsDockRect(), bind };

  return <>
    <SideSheet mode="Guides" icon="sparkle" iconNode={<ClaudeMark tone="current" />} title="Claude prompts" size="medium" onClose={onClose} place={place}
      description={context.project ? `Ready to paste into Claude. Filled in for ${context.project}; copying asks for any other blanks.` : 'Ready to paste into Claude in the Kylon channel. Copying asks for the blanks first.'}
      footer={channel ? <a className="button button-primary button-block" href={channel} target="_blank" rel="noreferrer">Open the Kylon channel<Icon name="external" /></a>
        : <p className="small muted cp-no-channel"><Icon name="info" />The Kylon channel link is not set up yet. The prompts work in any Claude chat connected to the Studio.</p>}>
      <div className="cp">
        <label className="search-field cp-search"><Icon name="search" /><span className="sr-only">Search prompts</span>
          <input type="search" value={query} placeholder="Search prompts" onChange={event => setQuery(event.target.value)} /></label>
        <div className="cp-cats" role="group" aria-label="Prompt categories">
          <button type="button" className="chip" aria-pressed={category === null} onClick={() => setCategory(null)}>All <span className="cp-cat-count">{CLAUDE_PROMPTS.length}</span></button>
          {PROMPT_CATEGORIES.map(item => <button key={item.key} type="button" className="chip" aria-pressed={category === item.key} onClick={() => setCategory(current => current === item.key ? null : item.key)}>
            {item.label} <span className="cp-cat-count">{count(item.key)}</span></button>)}
        </div>
        <p className="small muted cp-status" role="status" aria-live="polite">{shown.length === CLAUDE_PROMPTS.length ? `${shown.length} prompts` : `${shown.length} of ${CLAUDE_PROMPTS.length} prompts`}</p>
        {shown.length ? <ul className="cp-list" aria-label="Prompts">{shown.map(prompt => { const text = fillPrompt(prompt.prompt, context); const blanks = promptBlanks(text);
          const label = `the prompt "${prompt.title}"`; const done = copied === prompt.id;
          return <li key={prompt.id} className="cp-card" data-category={prompt.category} data-composing={composing?.prompt.id === prompt.id || undefined}>
            <div className="cp-card-head"><div><span className="cp-card-cat">{PROMPT_CATEGORIES.find(item => item.key === prompt.category)?.label}</span><h3>{prompt.title}</h3></div>
              {blanks.length
                ? <button ref={element => { if (element) buttons.current.set(prompt.id, element); else buttons.current.delete(prompt.id); }} type="button"
                    className="copy-button icon-button icon-button-small cp-copy-blanks" data-state={done ? 'copied' : 'idle'} aria-haspopup="dialog"
                    aria-label={done ? `Copied ${label}` : `Copy ${label}`} data-tip={done ? 'Copied' : `Fill in ${blanks.length} ${blanks.length === 1 ? 'blank' : 'blanks'}, then copy`}
                    onClick={() => setComposing({ prompt, text })}>
                    <Icon name={done ? 'check' : 'copy'} /><span className="cp-blank-count" aria-hidden="true">{blanks.length}</span></button>
                : <CopyButton value={text} label={label} />}
            </div>
            <p className="cp-when">{prompt.when}</p>
            <pre className="cp-text">{promptParts(text).map((part, index) => 'text' in part ? part.text : <mark key={index} className="cp-blank">{part.raw}</mark>)}</pre>
            <div className="cp-tags">{prompt.tags.map(tag => <button key={tag} type="button" className="cp-tag" onClick={() => setQuery(tag)} aria-label={`Show prompts tagged ${tag}`}>#{tag}</button>)}</div>
          </li>; })}</ul>
          : <div className="cp-empty"><Icon name="search" /><p>No prompt matches “{query}”.</p><button type="button" className="button button-small" onClick={() => { setQuery(''); setCategory(null); }}>Show all prompts</button></div>}
      </div>
      {composing && <PromptComposer key={composing.prompt.id} title={composing.prompt.title} text={composing.text}
        source={source} memory={memory} recent={recent} focus={focus} context={context}
        onDone={done => { const id = composing.prompt.id; setComposing(null); if (done) setCopied(id); }} />}
    </SideSheet>
    {minimized && typeof document !== 'undefined' && createPortal(<div className="cp-dock-wrap">
      <span className="cp-dock-label" aria-hidden="true">Claude prompts</span>
      <button ref={dock} type="button" className="cp-dock" aria-label="Show Claude prompts" onClick={() => onMinimize(false)}>
        <span className="cp-dock-glyph" aria-hidden="true"><ClaudeMark /></span></button>
    </div>, document.body)}
  </>;
}
