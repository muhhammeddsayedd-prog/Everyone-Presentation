import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { createCentralOnboarding } from '@eps/central';
import { applyOnboardingPatch, DomainError, EMPTY_ONBOARDING, onboardingDto, parseOnboardingPatch, type Actor, type MutationContext,
  type Onboarding, type OnboardingOperations } from '@eps/domain';
import { getCentralClient } from './central-client';
import { readRuntimeConfig } from './config';

export async function getOnboardingService(): Promise<OnboardingOperations> {
  const config = readRuntimeConfig();
  if (config.adapterMode === 'supabase') return createCentralOnboarding(await getCentralClient());
  return createFixtureOnboarding(config.dataDir);
}

type FixtureFile = { users: Record<string, Onboarding>; replies: Record<string, { input: string; reply: Onboarding }> };
const REPLY_LIMIT = 200;

/** Development (synthetic records) only: one JSON file beside the fixture store. Same rules as central SQL. */
export function createFixtureOnboarding(dataDir: string, now: () => Date = () => new Date()): OnboardingOperations {
  const file = path.join(dataDir, 'onboarding.json');
  let queue: Promise<unknown> = Promise.resolve();
  async function load(): Promise<FixtureFile> {
    try { const value = JSON.parse(await readFile(file, 'utf8')) as FixtureFile; return { users: value.users ?? {}, replies: value.replies ?? {} }; }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { users: {}, replies: {} }; throw error; }
  }
  async function save(value: FixtureFile) {
    await mkdir(dataDir, { recursive: true });
    const temporary = `${file}.${randomBytes(8).toString('hex')}.tmp`;
    await writeFile(temporary, JSON.stringify(value), 'utf8'); await rename(temporary, file);
  }
  function serial<T>(work: () => Promise<T>): Promise<T> { const next = queue.then(work, work); queue = next.catch(() => undefined); return next; }
  return {
    async getOnboarding(actor: Actor) { const state = await load(); return onboardingDto(state.users[actor.principal_id] ?? EMPTY_ONBOARDING); },
    updateOnboarding(actor: Actor, input: unknown, context?: MutationContext) {
      const patch = parseOnboardingPatch(input);
      const key = context?.idempotencyKey;
      if (typeof key !== 'string' || key.length < 16 || key.length > 200) throw new DomainError('IDEMPOTENCY_KEY_REQUIRED', 'Provide a stable Idempotency-Key between 16 and 200 characters.', 400);
      return serial(async () => {
        const state = await load(); const replyKey = `${actor.principal_id}:${key}`; const body = JSON.stringify(patch);
        const replay = state.replies[replyKey];
        if (replay) { if (replay.input !== body) throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'This key was used with different input.', 409); return replay.reply; }
        const saved = onboardingDto(applyOnboardingPatch(state.users[actor.principal_id] ?? EMPTY_ONBOARDING, patch, now().toISOString()));
        state.users[actor.principal_id] = saved; state.replies[replyKey] = { input: body, reply: saved };
        const keys = Object.keys(state.replies); for (const old of keys.slice(0, Math.max(0, keys.length - REPLY_LIMIT))) delete state.replies[old];
        await save(state);
        return saved;
      });
    },
  };
}
