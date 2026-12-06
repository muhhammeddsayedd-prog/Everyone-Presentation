import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { createCentralPromptMemory } from '@eps/central';
import { applyPromptMemoryPatch, DomainError, EMPTY_PROMPT_MEMORY, parsePromptMemoryPatch, promptMemoryDto, type Actor, type MutationContext,
  type PromptMemory, type PromptMemoryOperations } from '@eps/domain';
import { getCentralClient } from './central-client';
import { readRuntimeConfig } from './config';

export async function getPromptMemoryService(): Promise<PromptMemoryOperations> {
  const config = readRuntimeConfig();
  if (config.adapterMode === 'supabase') return createCentralPromptMemory(await getCentralClient());
  return createFixturePromptMemory(config.dataDir);
}

type FixtureFile = { users: Record<string, PromptMemory>; replies: Record<string, { input: string; reply: PromptMemory }> };
const REPLY_LIMIT = 200;

/** Development (synthetic records) only: one JSON file beside the fixture store. Same rules as central SQL (m52). */
export function createFixturePromptMemory(dataDir: string, now: () => Date = () => new Date()): PromptMemoryOperations {
  const file = path.join(dataDir, 'prompt-memory.json');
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
    async getPromptMemory(actor: Actor) { const state = await load(); return promptMemoryDto(state.users[actor.principal_id] ?? EMPTY_PROMPT_MEMORY); },
    updatePromptMemory(actor: Actor, input: unknown, context?: MutationContext) {
      const patch = parsePromptMemoryPatch(input);
      const key = context?.idempotencyKey;
      if (typeof key !== 'string' || key.length < 16 || key.length > 200) throw new DomainError('IDEMPOTENCY_KEY_REQUIRED', 'Provide a stable Idempotency-Key between 16 and 200 characters.', 400);
      return serial(async () => {
        const state = await load(); const replyKey = `${actor.principal_id}:${key}`; const body = JSON.stringify(patch);
        const replay = state.replies[replyKey];
        if (replay) { if (replay.input !== body) throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'This key was used with different input.', 409); return replay.reply; }
        const saved = promptMemoryDto(applyPromptMemoryPatch(state.users[actor.principal_id] ?? EMPTY_PROMPT_MEMORY, patch, now().toISOString()));
        state.users[actor.principal_id] = saved;
        // Clearing also drops this user's earlier replies, which carry the cleared values (as m52 does).
        if ('clear' in patch) for (const old of Object.keys(state.replies)) if (old.startsWith(`${actor.principal_id}:`)) delete state.replies[old];
        state.replies[replyKey] = { input: body, reply: saved };
        const keys = Object.keys(state.replies); for (const old of keys.slice(0, Math.max(0, keys.length - REPLY_LIMIT))) delete state.replies[old];
        await save(state);
        return saved;
      });
    },
  };
}
