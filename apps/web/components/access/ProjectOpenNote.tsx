'use client';

import { useEffect } from 'react';
import { noteProjectOpened } from './access-api';

/** c25: tells the server a guest opened this project (the admins' guest audit). Fire-and-forget, once per visit;
 * moving between the project's own pages is the same visit. Renders nothing. */
export function ProjectOpenNote({ projectId }: { projectId: string }) {
  useEffect(() => { noteProjectOpened(projectId); }, [projectId]);
  return null;
}
