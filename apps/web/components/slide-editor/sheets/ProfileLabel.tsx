'use client';

import { useEffect } from 'react';
import type { Candidate } from '@eps/domain';
import { api } from '../../api';
import { useSheets } from './WorkspaceSheets';
import { labelSheet } from './sheet-store';

/** Names a profile panel once the person is known (a panel opened without a name, or brought back after a reload). */
export function ProfileLabel({ candidateId, entryKey }: { candidateId: string; entryKey: string }) {
  const sheets = useSheets();
  useEffect(() => {
    const controller = new AbortController();
    api<Candidate>(`/api/v1/candidates/${encodeURIComponent(candidateId)}`, { signal: controller.signal })
      .then(result => { const name = result.data?.facts?.name; if (name) sheets?.store.set(state => labelSheet(state, entryKey, name)); }).catch(() => undefined);
    return () => controller.abort();
  }, [candidateId, entryKey, sheets]);
  return null;
}
