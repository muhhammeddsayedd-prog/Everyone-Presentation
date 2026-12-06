'use client';

import { useSyncExternalStore } from 'react';

/* Light and dark themes (owner 2026-12-06). Dark is the default. The choice belongs to the signed-in user and is kept
   on the server (GET/PATCH /api/v1/me/preferences, MCP get_my_preferences / update_my_preferences); this browser keeps
   a copy in localStorage so the first paint already has the right theme (the inline script in app/layout.tsx reads it
   before React starts). The theme is <html data-theme="light">; dark has no attribute. */

export type Theme = 'dark' | 'light';
export const THEME_STORAGE_KEY = 'eps.theme.v1';
export const DEFAULT_THEME: Theme = 'dark';
/** The browser bar colour for each theme (the page ground). */
export const THEME_COLOR: Record<Theme, string> = { dark: '#000000', light: '#f4f4f1' };

/** Runs before first paint (see app/layout.tsx). Kept tiny and dependency-free; any failure leaves the dark default.
    It also owns the browser bar colour tag (theme-color), which the layout therefore does not declare. */
export const THEME_BOOT_SCRIPT = `(function(){var t='dark';try{if(localStorage.getItem('${THEME_STORAGE_KEY}')==='light')t='light';}catch(e){}if(t==='light')document.documentElement.setAttribute('data-theme','light');var m=document.createElement('meta');m.name='theme-color';m.content=t==='light'?'${THEME_COLOR.light}':'${THEME_COLOR.dark}';document.head.appendChild(m);})();`;

const listeners = new Set<() => void>();
let memory: Theme | null = null;

export const isTheme = (value: unknown): value is Theme => value === 'dark' || value === 'light';

/** The theme on screen: the <html> attribute is the only truth (the stored copy may run ahead of it). */
function readTheme(): Theme {
  return typeof document !== 'undefined' && document.documentElement.dataset.theme === 'light' ? 'light' : DEFAULT_THEME;
}
function readStored(): Theme | null {
  try { const value = window.localStorage.getItem(THEME_STORAGE_KEY); return isTheme(value) ? value : null; } catch { return memory; }
}
function onStorage(event: StorageEvent) {
  if (event.key !== THEME_STORAGE_KEY) return;
  const next = isTheme(event.newValue) ? event.newValue : DEFAULT_THEME;
  if (next !== readTheme()) paint(next);
  listeners.forEach(listener => listener());
}
function subscribe(listener: () => void) {
  listeners.add(listener); if (listeners.size === 1) window.addEventListener('storage', onStorage);
  return () => { listeners.delete(listener); if (!listeners.size) window.removeEventListener('storage', onStorage); };
}

/** The theme on screen now. The server render is always dark; the boot script has already set the real one. */
export function useTheme(): Theme { return useSyncExternalStore(subscribe, readTheme, () => DEFAULT_THEME); }

function paint(theme: Theme) {
  const root = document.documentElement;
  if (theme === 'light') root.setAttribute('data-theme', 'light'); else root.removeAttribute('data-theme');
  document.querySelectorAll('meta[name="theme-color"]').forEach(tag => tag.setAttribute('content', THEME_COLOR[theme]));
  window.dispatchEvent(new CustomEvent('eps:theme', { detail: theme }));
}

function store(theme: Theme) {
  memory = theme;
  try { if (theme === DEFAULT_THEME) window.localStorage.removeItem(THEME_STORAGE_KEY); else window.localStorage.setItem(THEME_STORAGE_KEY, theme); } catch { /* storage blocked: this view only */ }
}

const reducedMotion = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

type ViewTransitionDocument = Document & { startViewTransition?: (update: () => void) => { finished: Promise<void> } };

/** Applies a theme. With `origin` (the toggle's centre) and motion allowed, the new theme grows from that point in a
    circle; otherwise colours change in one frame with transitions paused, so nothing fades in a staggered way. */
export function applyTheme(theme: Theme, origin?: { x: number; y: number }) {
  store(theme);
  if (theme === readTheme()) { listeners.forEach(listener => listener()); return; }
  const root = document.documentElement;
  const doc = document as ViewTransitionDocument;
  if (origin && !reducedMotion() && typeof doc.startViewTransition === 'function') {
    const radius = Math.hypot(Math.max(origin.x, window.innerWidth - origin.x), Math.max(origin.y, window.innerHeight - origin.y));
    root.style.setProperty('--theme-x', `${origin.x}px`); root.style.setProperty('--theme-y', `${origin.y}px`); root.style.setProperty('--theme-r', `${Math.ceil(radius)}px`);
    // Light grows out of the button; going back to dark, the light page shrinks back into it (theme.css).
    root.setAttribute('data-theme-switching', theme === 'light' ? 'expand' : 'contract');
    const transition = doc.startViewTransition(() => { paint(theme); listeners.forEach(listener => listener()); });
    void transition.finished.finally(() => root.removeAttribute('data-theme-switching'));
    return;
  }
  root.setAttribute('data-theme-switching', '');
  paint(theme); listeners.forEach(listener => listener());
  requestAnimationFrame(() => requestAnimationFrame(() => root.removeAttribute('data-theme-switching')));
}

/** The server's saved choice wins over this browser's copy (another device may have changed it). */
export function adoptServerTheme(theme: Theme) { if (theme !== readTheme() || readStored() !== (theme === DEFAULT_THEME ? null : theme)) applyTheme(theme); }

/** Picks a value for the theme on screen: for effects drawn by script (canvas, WebGL, blend modes) that CSS can't reach.
    Inside a forced-dark area (sign-in, the slide canvas) keep the dark values instead. */
export function useThemed<T>(values: Record<Theme, T>): T { return values[useTheme()]; }
