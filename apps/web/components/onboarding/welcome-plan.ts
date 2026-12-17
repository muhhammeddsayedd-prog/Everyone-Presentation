/* Which welcome steps a person gets (owner 2026-12-16). Setup comes first: confirm your profile (required), then
   connect Claude (or Later), and only then the short tour of the app. Pure, so it is unit-tested
   (tests/server/welcome-plan.test.ts).
   - First visit (the guide was never finished): You → Claude → the tour.
   - Afterwards it opens again by itself only for what is still missing: a profile that was never saved or lacks the
     required fields, or (staff) Claude not connected and not put off with Later. Then only those steps show.
   - Help → Welcome guide replays everything.
   - Guests (invited outside reviewers) get the You step and the tour, never the Claude step: Claude for guests waits on
     the guest-MCP decision.
   - When the profile cannot be read (profile: 'unavailable') the You step is left out rather than blocking the guide,
     and it never reopens by itself for it. */

export type WelcomeStep = 'you' | 'claude' | 'welcome' | 'flow' | 'cast' | 'lanes' | 'share' | 'claude-info';
/* The tour plays a screen recording per step (2026-12-17). Guests skip Cast (no Cast Library) and Claude. */
export const TOUR_STEPS: WelcomeStep[] = ['welcome', 'flow', 'cast', 'lanes', 'share', 'claude-info'];
export const REQUIRED_PROFILE_FIELDS = ['display_name', 'full_name', 'job_title', 'department'] as const;
export const CLAUDE_LATER_TIP = 'claude-later';

export type ProfileFacts = { is_prefilled: boolean } & Partial<Record<typeof REQUIRED_PROFILE_FIELDS[number], string | null>>;
export type ConnectionFacts = 'loading' | 'unknown' | 'connected' | 'not-connected';

export function profileComplete(profile: ProfileFacts | null): boolean {
  if (!profile || profile.is_prefilled) return false;
  return REQUIRED_PROFILE_FIELDS.every(field => (profile[field] ?? '').trim().length > 0);
}

export function welcomePlan({ welcomeCompleted, profile, guest, connection, dismissedTips, replay = false }: {
  welcomeCompleted: boolean; profile: ProfileFacts | null | 'unavailable'; guest: boolean; connection: ConnectionFacts; dismissedTips: readonly string[]; replay?: boolean;
}): { open: boolean; steps: WelcomeStep[] } {
  const tour = guest ? TOUR_STEPS.filter(step => step !== 'claude-info' && step !== 'cast') : TOUR_STEPS;
  const you: WelcomeStep[] = profile === 'unavailable' ? [] : ['you'];
  if (replay) return { open: true, steps: [...you, ...(guest ? [] : ['claude' as const]), ...tour] };
  const needsProfile = profile !== 'unavailable' && !profileComplete(profile);
  const laterSaid = dismissedTips.includes(CLAUDE_LATER_TIP);
  if (!welcomeCompleted) {
    // On the first run the Claude step shows unless Claude is already connected (it then has nothing to ask).
    const claude = !guest && connection !== 'connected';
    return { open: true, steps: [...you, ...(claude ? ['claude' as const] : []), ...tour] };
  }
  // Later visits: only what is missing, and only when the Studio is sure it is missing.
  const claude = !guest && connection === 'not-connected' && !laterSaid;
  const steps: WelcomeStep[] = [...(needsProfile ? ['you' as const] : []), ...(claude ? ['claude' as const] : [])];
  return { open: steps.length > 0, steps };
}
