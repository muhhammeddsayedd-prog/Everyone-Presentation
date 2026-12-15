'use client';

import { useEffect } from 'react';
import { loadCandidate } from '../../candidate-batch';
import { useSheets } from './WorkspaceSheets';
import { labelSheet } from './sheet-store';

/** Names a profile panel once the person is known (a panel opened without a name, or brought back after a reload). */
export function ProfileLabel({ candidateId, entryKey }: { candidateId: string; entryKey: string }) {
  const sheets = useSheets();
  useEffect(() => {
    const controller = new AbortController();
    // c17 (C1): panels restored together read their names in one call.
    loadCandidate(candidateId, { signal: controller.signal })
      .then(result => { const name = result?.facts?.name; if (name) sheets?.store.set(state => labelSheet(state, entryKey, name)); }).catch(() => undefined);
    return () => controller.abort();
  }, [candidateId, entryKey, sheets]);
  return null;
}
