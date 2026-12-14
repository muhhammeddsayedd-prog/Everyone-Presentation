'use client';

import Link from 'next/link';
import { useEffect, useState, type ReactNode } from 'react';
import type { MyProjectAccess } from '../../../../packages/domain/src/members-types';
import { Icon } from '../Icon';
import { formatDay } from './member-format';
import { knownProjectAccess, loadProjectAccess } from './project-access';

/** The calm screen shown when the caller's access to a project has ended or was removed (m47). */
export function AccessEnded({ access }: { access: MyProjectAccess }) {
  const who = access.inviter?.name ?? 'the project manager';
  return <div className="system-state access-ended" data-access-ended={access.status}>
    <span className="global-empty-icon" aria-hidden="true"><Icon name="clock" /></span>
    <h1>{access.status === 'expired' ? 'Your access has ended' : 'You no longer have access'}</h1>
    <p>{access.status === 'expired'
      ? <>Your access to {access.project_name ? <strong dir="auto">{access.project_name}</strong> : 'this project'} ended on {formatDay(access.expires_at)}. Ask {who} to extend it.</>
      : <>Your access to {access.project_name ? <strong dir="auto">{access.project_name}</strong> : 'this project'} was removed. Ask {who} if you still need it.</>}</p>
    <div className="button-row"><Link className="button button-primary" href="/home">Go to Home<Icon name="arrow" /></Link></div>
  </div>;
}

/** Shows AccessEnded instead of a project screen when the caller's access to that project ended or was removed.
 * Anything else (active, never a member, or the check itself failing) renders the project screen unchanged, which keeps
 * its own not-found handling. The screen renders at once; the check never delays it. Central mode only. */
export function ProjectAccessGate({ projectId, enabled, children }: { projectId: string; enabled: boolean; children: ReactNode }) {
  const [access, setAccess] = useState<MyProjectAccess | null>(() => knownProjectAccess(projectId));
  useEffect(() => {
    if (!enabled) return;
    let current = true;
    loadProjectAccess(projectId)
      .then(result => { if (current) setAccess(result); })
      .catch(() => { /* The project screen reports its own errors. */ });
    return () => { current = false; };
  }, [projectId, enabled]);
  if (access && (access.status === 'expired' || access.status === 'revoked')) return <AccessEnded access={access} />;
  return <>{children}</>;
}
