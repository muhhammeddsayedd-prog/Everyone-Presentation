import { DomainError, type Actor, type MutationContext } from './types.ts';

/* Onboarding (cycle 12): the signed-in user's own guide progress — the welcome guide, the workspace tutorials, the
   Home getting-started checklist and dismissed tips. Stored per user (m40, own row only), read and changed only by
   that user through the UI, the API or MCP. It never grants anything; it only decides what guidance is shown. */

export const ONBOARDING_TOURS = ['workspace', 'cast', 'presentation', 'share', 'library'] as const;
export type OnboardingTour = typeof ONBOARDING_TOURS[number];
export const ONBOARDING_TIP_LIMIT = 100;
const TIP = /^[a-z][a-z0-9-]{0,47}$/u;
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/u;

export interface Onboarding {
  /** True until the user has a saved onboarding record: the welcome guide opens on Home. */
  is_new: boolean;
  welcome_completed_at: string | null;
  checklist_dismissed_at: string | null;
  tours: Partial<Record<OnboardingTour, string>>;
  dismissed_tips: string[];
  /** 0 before the first save. */
  row_version: number;
  updated_at: string | null;
}
/** Server stamps every time; the client only says what happened. */
export interface OnboardingPatch {
  row_version: number;
  welcome_completed?: boolean;
  checklist_dismissed?: boolean;
  complete_tours?: OnboardingTour[];
  reset_tours?: OnboardingTour[];
  dismiss_tips?: string[];
  /** Start over: clears every field (Help → Replay the welcome guide uses welcome_completed=false instead). */
  reset?: true;
}
export interface OnboardingOperations {
  getOnboarding(actor: Actor): Promise<Onboarding>;
  updateOnboarding(actor: Actor, input: OnboardingPatch, context?: MutationContext): Promise<Onboarding>;
}

export const EMPTY_ONBOARDING: Onboarding = Object.freeze({ is_new: true, welcome_completed_at: null, checklist_dismissed_at: null, tours: {}, dismissed_tips: [], row_version: 0, updated_at: null }) as Onboarding;

function invalid(message = 'Onboarding changes do not match the operation contract.'): never { throw new DomainError('INVALID_REQUEST', message, 400); }
function plain(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
}
function tours(value: unknown): OnboardingTour[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > ONBOARDING_TOURS.length || new Set(value).size !== value.length
    || value.some(item => !ONBOARDING_TOURS.includes(item as OnboardingTour))) invalid('Name known tutorials once each.');
  return value as OnboardingTour[];
}
function flag(value: unknown): boolean { if (typeof value !== 'boolean') invalid(); return value; }

export function parseOnboardingPatch(value: unknown): OnboardingPatch {
  const keys = ['row_version', 'welcome_completed', 'checklist_dismissed', 'complete_tours', 'reset_tours', 'dismiss_tips', 'reset'];
  if (!plain(value) || Object.keys(value).some(key => !keys.includes(key))) invalid();
  if (!Number.isSafeInteger(value.row_version) || (value.row_version as number) < 0) invalid('Provide the onboarding row_version you read (0 before the first save).');
  if (Object.keys(value).length < 2) invalid('Say what changed.');
  const patch: OnboardingPatch = { row_version: value.row_version as number };
  if (Object.hasOwn(value, 'welcome_completed')) patch.welcome_completed = flag(value.welcome_completed);
  if (Object.hasOwn(value, 'checklist_dismissed')) patch.checklist_dismissed = flag(value.checklist_dismissed);
  if (Object.hasOwn(value, 'complete_tours')) patch.complete_tours = tours(value.complete_tours);
  if (Object.hasOwn(value, 'reset_tours')) patch.reset_tours = tours(value.reset_tours);
  if (patch.complete_tours && patch.reset_tours?.some(tour => patch.complete_tours!.includes(tour))) invalid('A tutorial cannot be completed and reset at once.');
  if (Object.hasOwn(value, 'dismiss_tips')) {
    const tips = value.dismiss_tips;
    if (!Array.isArray(tips) || tips.length < 1 || tips.length > 20 || new Set(tips).size !== tips.length || tips.some(tip => typeof tip !== 'string' || !TIP.test(tip))) invalid('Name tips by their short key.');
    patch.dismiss_tips = tips as string[];
  }
  if (Object.hasOwn(value, 'reset')) {
    if (value.reset !== true || Object.keys(value).length !== 2) invalid('Reset is sent alone with the row_version.');
    patch.reset = true;
  }
  return patch;
}

function stamp(value: unknown): string | null {
  if (value === null) return null;
  if (typeof value !== 'string' || !STAMP.test(value) || !Number.isFinite(Date.parse(value))) throw new DomainError('CENTRAL_RESPONSE_INVALID', 'Onboarding did not match its published contract.', 503);
  return value;
}
/** Strict projection of the stored record (central RPC or fixture file). */
export function onboardingDto(value: unknown): Onboarding {
  const bad = (): never => { throw new DomainError('CENTRAL_RESPONSE_INVALID', 'Onboarding did not match its published contract.', 503); };
  const keys = ['is_new', 'welcome_completed_at', 'checklist_dismissed_at', 'tours', 'dismissed_tips', 'row_version', 'updated_at'];
  if (!plain(value) || Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) bad();
  const row = value as Record<string, unknown>;
  if (typeof row.is_new !== 'boolean' || !Number.isSafeInteger(row.row_version) || (row.row_version as number) < 0 || row.is_new !== (row.row_version === 0)) bad();
  if (!plain(row.tours) || Object.entries(row.tours).some(([key, at]) => !ONBOARDING_TOURS.includes(key as OnboardingTour) || stamp(at) === null)) bad();
  if (!Array.isArray(row.dismissed_tips) || row.dismissed_tips.length > ONBOARDING_TIP_LIMIT || row.dismissed_tips.some(tip => typeof tip !== 'string' || !TIP.test(tip))) bad();
  return { is_new: row.is_new as boolean, welcome_completed_at: stamp(row.welcome_completed_at), checklist_dismissed_at: stamp(row.checklist_dismissed_at),
    tours: { ...(row.tours as Record<string, string>) }, dismissed_tips: [...row.dismissed_tips as string[]], row_version: row.row_version as number, updated_at: stamp(row.updated_at) };
}

/** Applies a parsed patch to a record (fixture store and tests; central SQL mirrors these rules). */
export function applyOnboardingPatch(current: Onboarding, patch: OnboardingPatch, at: string): Onboarding {
  if (patch.row_version !== current.row_version) throw new DomainError('STALE_RESOURCE_VERSION', 'Your guide progress changed in another tab. Reload and try again.', 409, { current_row_version: current.row_version });
  if (patch.reset) return { ...EMPTY_ONBOARDING, is_new: false, tours: {}, dismissed_tips: [], row_version: current.row_version + 1, updated_at: at };
  const tours = { ...current.tours };
  for (const tour of patch.reset_tours ?? []) delete tours[tour];
  for (const tour of patch.complete_tours ?? []) tours[tour] ??= at;
  const tips = [...current.dismissed_tips, ...(patch.dismiss_tips ?? []).filter(tip => !current.dismissed_tips.includes(tip))];
  if (tips.length > ONBOARDING_TIP_LIMIT) invalid('Too many dismissed tips are saved. Reset the guide to start over.');
  return { is_new: false,
    welcome_completed_at: patch.welcome_completed === undefined ? current.welcome_completed_at : patch.welcome_completed ? current.welcome_completed_at ?? at : null,
    checklist_dismissed_at: patch.checklist_dismissed === undefined ? current.checklist_dismissed_at : patch.checklist_dismissed ? current.checklist_dismissed_at ?? at : null,
    tours, dismissed_tips: tips, row_version: current.row_version + 1, updated_at: at };
}
