'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, ApiError, mutation } from '../api';

/* The signed-in user's own guide progress (GET/PATCH /api/v1/me/onboarding, m40). One provider for the shell:
   Home reads it for the welcome guide and checklist, the Help menu replays guides, and workspace screens start
   their tutorial on the first visit. Guidance only: when progress cannot be read, nothing opens by itself. */

export const TOUR_IDS = ['workspace', 'cast', 'presentation', 'share', 'library'] as const;
export type TourId = typeof TOUR_IDS[number];
export type Onboarding = {
  is_new: boolean; welcome_completed_at: string | null; checklist_dismissed_at: string | null;
  tours: Partial<Record<TourId, string>>; dismissed_tips: string[]; row_version: number; updated_at: string | null;
};
export type OnboardingChange = { welcome_completed?: boolean; checklist_dismissed?: boolean; complete_tours?: TourId[]; reset_tours?: TourId[]; dismiss_tips?: string[]; reset?: true };

type State = { status: 'loading' | 'ready' | 'unavailable'; value: Onboarding | null };
type Context = State & {
  update(change: OnboardingChange): Promise<void>;
  /** The tutorial running now (one at a time). */
  activeTour: TourId | null;
  startTour(id: TourId): void;
  endTour(completed: boolean): void;
  welcomeOpen: boolean;
  /** replay: Help → Welcome guide (every step); otherwise the steps welcome-plan.ts picks. */
  welcomeReplay: boolean;
  openWelcome(replay?: boolean): void;
  closeWelcome(): void;
  /** The Connect Claude dialog (c18): the account menu, Help, the Home checklist and Profile open it. UI state only. */
  claudeOpen: boolean;
  openClaude(): void;
  closeClaude(): void;
  /** Help → Video tutorials (2026-12-17): open, on a recording when one is named. UI state only. */
  tutorials: { open: boolean; video: string | null };
  openTutorials(video?: string | null): void;
  closeTutorials(): void;
  /** The Claude Prompts side panel (cycle 13): open, and the category it was opened on (null = all). UI state only. */
  prompts: { open: boolean; category: string | null; context: PromptContext; minimized: boolean };
  openPrompts(category?: string | null, context?: PromptContext): void;
  closePrompts(): void;
  /** Minimized (owner 2026-12-06): the panel stays mounted, hidden, behind its own dock button; opening it again restores it. */
  minimizePrompts(minimized: boolean): void;
};
/** Facts the prompts are filled with when the panel is opened from a project. */
export type PromptContext = { project?: string; projectId?: string; client?: string | null };
const OnboardingContext = createContext<Context | null>(null);

export function OnboardingProvider({ actorId, children }: { actorId: string | null; children: ReactNode }) {
  // Progress is kept with the user it belongs to; another user's (or none yet) reads as loading.
  const [stored, setState] = useState<State & { actor: string | null }>({ actor: null, status: 'loading', value: null });
  const state: State = stored.actor === actorId ? { status: stored.status, value: stored.value } : { status: 'loading', value: null };
  const [activeTour, setActiveTour] = useState<TourId | null>(null);
  const [welcomeOpen, setWelcomeOpen] = useState(false);
  const [welcomeReplay, setWelcomeReplay] = useState(false);
  const [claudeOpen, setClaudeOpen] = useState(false);
  const [tutorials, setTutorials] = useState<Context['tutorials']>({ open: false, video: null });
  const [prompts, setPrompts] = useState<Context['prompts']>({ open: false, category: null, context: {}, minimized: false });
  const current = useRef<Onboarding | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const load = useCallback(async () => {
    const result = await api<Onboarding>('/api/v1/me/onboarding');
    current.current = result.data; setState({ actor: actorId, status: 'ready', value: result.data });
    return result.data;
  }, [actorId]);
  useEffect(() => {
    if (!actorId) return;
    let live = true;
    current.current = null;
    api<Onboarding>('/api/v1/me/onboarding')
      .then(result => { if (!live) return; current.current = result.data; setState({ actor: actorId, status: 'ready', value: result.data }); })
      .catch(() => { if (live) setState({ actor: actorId, status: 'unavailable', value: null }); });
    return () => { live = false; };
  }, [actorId]);
  const update = useCallback((change: OnboardingChange) => {
    // Changes go one after another so each carries the row_version the previous one returned.
    const run = async () => {
      if (!current.current) return;
      const send = async (base: Onboarding) => {
        const saved = (await api<Onboarding>('/api/v1/me/onboarding', mutation('PATCH', { row_version: base.row_version, ...change }))).data;
        current.current = saved; setState({ actor: actorId, status: 'ready', value: saved });
      };
      try { await send(current.current); }
      catch (error) {
        // Another tab saved first: read the newer progress and apply this change on top once.
        if (error instanceof ApiError && error.status === 409) { await send(await load()); return; }
        throw error;
      }
    };
    const next = queue.current.then(run, run);
    queue.current = next.catch(() => undefined);
    return next.catch(() => undefined) as Promise<void>;
  }, [load, actorId]);
  const startTour = useCallback((id: TourId) => { setWelcomeOpen(false); setActiveTour(id); }, []);
  const tourRef = useRef<TourId | null>(null);
  useEffect(() => { tourRef.current = activeTour; }, [activeTour]);
  const endTour = useCallback((completed: boolean) => {
    const tour = tourRef.current; tourRef.current = null; setActiveTour(null);
    if (tour && completed) void update({ complete_tours: [tour] });
  }, [update]);
  const openWelcome = useCallback((replay = false) => { setActiveTour(null); setClaudeOpen(false); setWelcomeReplay(replay); setWelcomeOpen(true); }, []);
  const closeWelcome = useCallback(() => setWelcomeOpen(false), []);
  const openClaude = useCallback(() => { setActiveTour(null); setClaudeOpen(true); }, []);
  const closeClaude = useCallback(() => setClaudeOpen(false), []);
  const openTutorials = useCallback((video: string | null = null) => { setActiveTour(null); setTutorials({ open: true, video }); }, []);
  const closeTutorials = useCallback(() => setTutorials({ open: false, video: null }), []);
  const openPrompts = useCallback((category: string | null = null, context: PromptContext = {}) => setPrompts({ open: true, category, context, minimized: false }), []);
  const minimizePrompts = useCallback((minimized: boolean) => setPrompts(current => current.minimized === minimized ? current : { ...current, minimized }), []);
  const closePrompts = useCallback(() => setPrompts(current => ({ ...current, open: false, minimized: false })), []);
  const value = useMemo<Context>(() => ({ status: state.status, value: state.value, update, activeTour, startTour, endTour, welcomeOpen, welcomeReplay, openWelcome, closeWelcome, claudeOpen, openClaude, closeClaude, tutorials, openTutorials, closeTutorials, prompts, openPrompts, closePrompts, minimizePrompts }),
    [state.status, state.value, update, activeTour, startTour, endTour, welcomeOpen, welcomeReplay, openWelcome, closeWelcome, claudeOpen, openClaude, closeClaude, tutorials, openTutorials, closeTutorials, prompts, openPrompts, closePrompts, minimizePrompts]);
  return <OnboardingContext.Provider value={value}>{children}</OnboardingContext.Provider>;
}

const outside: Context = { status: 'unavailable', value: null, update: async () => undefined, activeTour: null, startTour: () => undefined, endTour: () => undefined,
  welcomeOpen: false, welcomeReplay: false, openWelcome: () => undefined, closeWelcome: () => undefined, claudeOpen: false, openClaude: () => undefined, closeClaude: () => undefined,
  tutorials: { open: false, video: null }, openTutorials: () => undefined, closeTutorials: () => undefined,
  prompts: { open: false, category: null, context: {}, minimized: false }, openPrompts: () => undefined, closePrompts: () => undefined, minimizePrompts: () => undefined };
/** Outside the provider (tests, guest pages) guidance is simply off. */
export function useOnboarding(): Context { return useContext(OnboardingContext) ?? outside; }

/** Starts a screen's tutorial on the user's first visit, once progress is known. */
export function useFirstVisitTour(id: TourId, ready = true) {
  const { status, value, activeTour, welcomeOpen, claudeOpen, startTour } = useOnboarding();
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current || !ready || status !== 'ready' || !value || activeTour || welcomeOpen || claudeOpen) return;
    // A user who has not finished the welcome guide meets it on Home first; tutorials wait.
    if (!value.welcome_completed_at || value.tours?.[id]) return;
    asked.current = true;
    const timer = setTimeout(() => startTour(id), 700);
    return () => clearTimeout(timer);
  }, [id, ready, status, value, activeTour, welcomeOpen, claudeOpen, startTour]);
}
