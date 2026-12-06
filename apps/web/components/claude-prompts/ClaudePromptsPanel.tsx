'use client';

import { useMemo, useState } from 'react';
import { Icon } from '../Icon';
import { SideSheet } from '../slide-editor/SideSheet';
import { CopyButton } from '../ui/CopyButton';
import type { PromptContext } from '../onboarding/useOnboarding';
import { CLAUDE_PROMPTS, PROMPT_CATEGORIES, fillPrompt, type PromptCategory } from './prompts';
import { claudeChannelUrl } from './channel';

/* Claude Prompts (owner 2026-12-06): "cheat code" prompts for Claude in the Kylon channel, part of the guides. A side
 * panel over any page (the ? menu, the start steps), searchable and filtered by category; each card copies its prompt,
 * already filled with the project it was opened on. */
export function ClaudePromptsPanel({ category: initial, context, onClose }: { category: string | null; context: PromptContext; onClose: () => void }) {
  const [category, setCategory] = useState<PromptCategory | null>(() => PROMPT_CATEGORIES.some(item => item.key === initial) ? initial as PromptCategory : null);
  const [query, setQuery] = useState('');
  const channel = claudeChannelUrl();
  const needle = query.trim().toLocaleLowerCase();
  const shown = useMemo(() => CLAUDE_PROMPTS.filter(prompt => (!category || prompt.category === category)
    && (!needle || [prompt.title, prompt.when, prompt.prompt, ...prompt.tags].some(text => text.toLocaleLowerCase().includes(needle)))), [category, needle]);
  const count = (key: PromptCategory) => CLAUDE_PROMPTS.filter(prompt => prompt.category === key).length;
  return <SideSheet mode="Guides" icon="sparkle" title="Claude prompts" size="medium" onClose={onClose}
    description={context.project ? `Ready to paste into Claude. Filled in for ${context.project}.` : 'Ready to paste into Claude in the Kylon channel. Replace the [brackets] with your details.'}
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
      {shown.length ? <ul className="cp-list" aria-label="Prompts">{shown.map(prompt => { const text = fillPrompt(prompt.prompt, context);
        return <li key={prompt.id} className="cp-card" data-category={prompt.category}>
          <div className="cp-card-head"><div><span className="cp-card-cat">{PROMPT_CATEGORIES.find(item => item.key === prompt.category)?.label}</span><h3>{prompt.title}</h3></div>
            <CopyButton value={text} label={`the prompt "${prompt.title}"`} /></div>
          <p className="cp-when">{prompt.when}</p>
          <pre className="cp-text">{text}</pre>
          <div className="cp-tags">{prompt.tags.map(tag => <button key={tag} type="button" className="cp-tag" onClick={() => setQuery(tag)} aria-label={`Show prompts tagged ${tag}`}>#{tag}</button>)}</div>
        </li>; })}</ul>
        : <div className="cp-empty"><Icon name="search" /><p>No prompt matches “{query}”.</p><button type="button" className="button button-small" onClick={() => { setQuery(''); setCategory(null); }}>Show all prompts</button></div>}
    </div>
  </SideSheet>;
}
