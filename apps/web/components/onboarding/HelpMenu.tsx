'use client';

import { usePathname, useRouter } from 'next/navigation';
import { Icon } from '../Icon';
import { ActionMenu, type MenuItem } from '../ui/Menu';
import type { RecentWorkspace } from '../recent-workspaces';
import { TOURS } from './tours';
import { TOUR_IDS, useOnboarding } from './useOnboarding';
import { TourLayer } from './Tour';
import { WelcomeGuide } from './WelcomeGuide';
import { firstName } from '../home/format';
import { ClaudePromptsPanel } from '../claude-prompts/ClaudePromptsPanel';
import { ClaudeMark } from '../claude/ClaudeMark';
import { ConnectClaudeDialog } from '../claude/ConnectClaudeDialog';
import { VideoTutorialsDialog } from '../guides/VideoTutorialsDialog';

const isWorkspace = (pathname: string) => /^\/projects\/[^/]+\/casting\/[^/]+\/[^/]+$/u.test(pathname);

/** The ? in the top bar: replay the welcome guide or any tutorial, or start the guides over. */
/** `guest`: people outside the company have no Cast Library, so its tutorial is not offered. */
export function HelpMenu({ recent, guest = false }: { recent: RecentWorkspace[]; guest?: boolean }) {
  const { status, value, openWelcome, startTour, update, openPrompts, openClaude, openTutorials } = useOnboarding();
  const pathname = usePathname();
  const router = useRouter();
  const done = (id: keyof typeof TOURS) => Boolean(value?.tours?.[id]);
  const tours: MenuItem[] = TOUR_IDS.filter(id => !guest || TOURS[id].where !== 'library').map(id => {
    const tour = TOURS[id];
    const here = tour.where === 'library' ? pathname === '/library/cast' : isWorkspace(pathname);
    const target = tour.where === 'library' ? '/library/cast' : recent[0]?.href;
    return { label: tour.title, description: `${tour.summary}${done(id) ? ' · Done' : ''}`, checked: done(id) || undefined,
      disabled: !here && !target,
      onSelect: () => { if (!here && target) router.push(target); startTour(id); } };
  });
  const items: MenuItem[] = [
    { kind: 'label', label: 'Guides' },
    { label: 'Welcome guide', description: 'Your profile, Claude, and how the Studio works', onSelect: () => openWelcome(true) },
    ...(guest ? [] : [{ label: 'Connect Claude', description: 'Add the Studio to your Claude once', iconNode: <ClaudeMark size={18} />, onSelect: openClaude } satisfies MenuItem]),
    { label: 'Claude prompts', description: 'Ready prompts to build presentations with Claude', iconNode: <ClaudeMark size={18} />, onSelect: () => openPrompts() },
    { kind: 'separator' }, { kind: 'label', label: 'Tutorials' },
    { label: 'Video tutorials', description: 'Short recordings of every flow, step by step', icon: 'play', onSelect: () => openTutorials() },
    ...tours,
    ...(status === 'ready' ? [{ kind: 'separator' } as MenuItem, { label: 'Start the guides over', description: 'Show the welcome guide, checklist and tutorials again', onSelect: () => { void update({ reset: true }); router.push('/home'); } }] : []),
  ];
  return <ActionMenu label="Help and guides" align="end" triggerClassName="icon-button rail-button help-button" trigger={<Icon name="help" />} items={items} />;
}

/** Shell-level: the welcome guide (from Home or the Help menu), Connect Claude (c18) and the running tutorial. */
export function OnboardingLayer({ name, guest = false }: { name: string; guest?: boolean }) {
  const { value, welcomeOpen, welcomeReplay, closeWelcome, claudeOpen, closeClaude, tutorials, closeTutorials, update, prompts, openPrompts, closePrompts, minimizePrompts } = useOnboarding();
  return <>
    {prompts.open && <ClaudePromptsPanel key={`${prompts.category ?? 'all'}|${prompts.context.projectId ?? ''}`} category={prompts.category} context={prompts.context}
      minimized={prompts.minimized} onMinimize={minimizePrompts} onClose={closePrompts} />}
    {welcomeOpen && <WelcomeGuide name={firstName(name)} guest={guest} replay={welcomeReplay}
      onClose={tourIncluded => { closeWelcome(); if (tourIncluded && value && !value.welcome_completed_at) void update({ welcome_completed: true }); }} />}
    {tutorials.open && <VideoTutorialsDialog guest={guest} initial={tutorials.video} onClose={closeTutorials} />}
    {claudeOpen && !guest && <ConnectClaudeDialog onClose={closeClaude} onPrompts={() => { closeClaude(); openPrompts(); }} />}
    <TourLayer />
  </>;
}
