'use client';

import { errorMessage } from '../api';
import { SegmentIndicator } from '../motion/SegmentIndicator';
import { useHydrated } from '../shell/preferences';
import { useToast } from '../ui/Toast';
import { useTheme, type Theme } from './theme';
import { chooseTheme } from './theme-sync';

/* The Profile page's Appearance choice: the same theme and the same save as the sun/moon button in the top bar. */
export function ThemeChoice() {
  const theme = useTheme();
  const hydrated = useHydrated();
  const toast = useToast();
  const pick = (next: Theme) => {
    if (next === theme) return;
    chooseTheme(next, theme).catch(reason => toast({ tone: 'error', message: `Your theme was not saved: ${errorMessage(reason)}` }));
  };
  return <div className="segmented" role="group" aria-label="Theme">
    <SegmentIndicator />
    {(['dark', 'light'] as const).map(value => <button key={value} type="button" aria-pressed={hydrated && theme === value} onClick={() => pick(value)}>{value === 'dark' ? 'Dark' : 'Light'}</button>)}
  </div>;
}
