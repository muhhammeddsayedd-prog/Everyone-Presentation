import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { claudeConnectionDto, NOT_CONNECTED, type ClaudeConnectionOperations } from '@eps/domain';

/** Development (synthetic records) only: there are no real connector sessions, so each user reads as not connected
    unless `claude-connection.json` beside the fixture store says otherwise ({"users": {"<principal>": {"connected": true, "sessions": 1}}}). */
export function createFixtureClaudeConnection(dataDir: string): ClaudeConnectionOperations {
  const file = path.join(dataDir, 'claude-connection.json');
  return {
    async getClaudeConnection(actor) {
      let users: Record<string, unknown> = {};
      try { users = (JSON.parse(await readFile(file, 'utf8')) as { users?: Record<string, unknown> }).users ?? {}; }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
      return claudeConnectionDto(users[actor.principal_id] ?? { ...NOT_CONNECTED });
    },
  };
}
