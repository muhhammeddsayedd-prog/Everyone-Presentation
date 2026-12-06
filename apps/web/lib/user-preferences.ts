import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { applyDisplayPreferencesPatch, DEFAULT_DISPLAY_PREFERENCES, displayPreferencesDto, DomainError, parseDisplayPreferencesPatch,
  type DisplayPreferences, type DisplayPreferencesOperations, type MutationContext } from '@eps/domain';

type FixtureFile = { users: Record<string, DisplayPreferences>; replies: Record<string, { input: string; reply: DisplayPreferences }> };
const REPLY_LIMIT = 200;

/** Development (synthetic records) only: one JSON file beside the fixture store. Same rules as central SQL (m57). */
export function createFixtureDisplayPreferences(dataDir: string, now: () => Date = () => new Date()): DisplayPreferencesOperations {
  const file = path.join(dataDir, 'display-preferences.json');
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
  const current = (state: FixtureFile, principal: string): DisplayPreferences => state.users[principal] ?? { ...DEFAULT_DISPLAY_PREFERENCES };
  function keyOf(context?: MutationContext) {
    const key = context?.idempotencyKey;
    if (typeof key !== 'string' || key.length < 16 || key.length > 200) throw new DomainError('IDEMPOTENCY_KEY_REQUIRED', 'Provide a stable Idempotency-Key between 16 and 200 characters.', 400);
    return key;
  }
  return {
    async getDisplayPreferences(actor) { return displayPreferencesDto(current(await load(), actor.principal_id)); },
    async updateDisplayPreferences(actor, input, context) {
      const patch = parseDisplayPreferencesPatch(input); const key = keyOf(context); const body = JSON.stringify(patch);
      return serial(async () => {
        const state = await load(); const replyKey = `${actor.principal_id}:update:${key}`;
        const replay = state.replies[replyKey];
        if (replay) { if (replay.input !== body) throw new DomainError('IDEMPOTENCY_KEY_REUSED', 'This key was used with different input.', 409); return replay.reply; }
        const saved = displayPreferencesDto(applyDisplayPreferencesPatch(current(state, actor.principal_id), patch, now().toISOString()));
        state.users[actor.principal_id] = saved; state.replies[replyKey] = { input: body, reply: saved };
        const keys = Object.keys(state.replies); for (const old of keys.slice(0, Math.max(0, keys.length - REPLY_LIMIT))) delete state.replies[old];
        await save(state);
        return saved;
      });
    },
  };
}
