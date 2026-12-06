'use client';

import { AnimatePresence, m as motion } from 'motion/react';
import { useRef } from 'react';
import { Icon } from '../Icon';
import { errorMessage } from '../api';
import { useToast } from '../ui/Toast';
import { useHydrated } from '../shell/preferences';
import { useTheme, type Theme } from './theme';
import { chooseTheme } from './theme-sync';

/* The theme button beside the account (owner 2026-12-06): a filled disc always opposite to the page (white on dark,
   black on light) with the glyph opposite to the disc. It shows where it takes you: a sun on dark, a moon on light.
   The glyphs swap with a turn and a small overshoot (toggles are the one place the motion rules allow it), and the
   new theme grows from the button. */

const glyphMotion = {
  initial: { opacity: 0, rotate: -90, scale: 0.5 },
  animate: { opacity: 1, rotate: 0, scale: 1, transition: { type: 'spring' as const, stiffness: 460, damping: 22 } },
  exit: { opacity: 0, rotate: 90, scale: 0.5, transition: { duration: 0.16, ease: [0.3, 0, 1, 1] as const } },
};

export function ThemeToggle() {
  const theme = useTheme();
  const hydrated = useHydrated();
  const toast = useToast();
  const ref = useRef<HTMLButtonElement>(null);
  const next: Theme = theme === 'dark' ? 'light' : 'dark';
  const label = next === 'light' ? 'Switch to light mode' : 'Switch to dark mode';
  function toggle() {
    const box = ref.current?.getBoundingClientRect();
    const origin = box ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : undefined;
    chooseTheme(next, theme, origin).catch(reason => toast({ tone: 'error', message: `Your theme was not saved: ${errorMessage(reason)}` }));
  }
  const glyph = next === 'light' ? 'sun' : 'moon';
  return <button ref={ref} type="button" className="theme-toggle" onClick={toggle} aria-label={label} data-tip={next === 'light' ? 'Light mode' : 'Dark mode'} data-tip-side="end" data-theme-target={next}>
    {/* Before hydration the server render (dark) would show; the button stays empty until the real theme is known. */}
    {hydrated && <AnimatePresence initial={false} mode="popLayout">
      <motion.span key={glyph} className="theme-toggle-glyph" data-glyph={glyph} {...glyphMotion}><Icon name={glyph} /></motion.span>
    </AnimatePresence>}
  </button>;
}
