import { createCentralProjectFolders } from '@eps/central';
import type { Project, ProjectFolderOperations } from '@eps/domain';
import { getCentralClient } from './central-client';
import { readRuntimeConfig } from './config';
import { createFixtureProjectFolders } from './project-folders-fixture';
import { getStudio } from './studio';

export async function getProjectFoldersService(): Promise<ProjectFolderOperations> {
  const config = readRuntimeConfig();
  if (config.adapterMode === 'supabase') return createCentralProjectFolders(await getCentralClient());
  const studio = await getStudio();
  return createFixtureProjectFolders(config.dataDir, {
    async projects(actor) {
      const all: Project[] = []; let cursor: string | undefined;
      do { const page = await studio.listProjects(actor, { q: '', limit: 100, ...(cursor ? { cursor } : {}) }); all.push(...page.data); cursor = page.page.next_cursor ?? undefined; } while (cursor);
      return all;
    },
    async canWrite(actor) { return (await studio.getCapabilities(actor)).capabilities.includes('projects.write'); },
  });
}

