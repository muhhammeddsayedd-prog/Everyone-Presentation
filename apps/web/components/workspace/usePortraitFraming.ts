'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { requestPortraitFraming, type PortraitFramingResult, type PortraitSubject } from '../api';
import type { Subject } from '../../../../packages/templates/versions/1.4.3/framing';

/** Face geometry of one pinned project portrait (thousandths of the picture), as request_portrait_framing returns it. */
export type PortraitSubjectState = PortraitSubject;
export type PortraitFramingData = PortraitFramingResult;

/** The subject in the shape the 1.4.3 framing rule takes, or null when no face is known. */
export function framingSubject(state: PortraitSubjectState | undefined): Subject | null {
  return state?.status === 'found' && state.face ? { face: state.face as Subject['face'], eyes: state.eyes as Subject['eyes'] } : null;
}

/** Asks the server to find the face in every pinned portrait of this project (it queues only what is missing; safe to
 * repeat) and keeps the geometry current while detection runs: re-asks every few seconds while anything is pending,
 * for at most two minutes per request round. `refresh()` starts a new round (after a picture is pinned). */
export function usePortraitFraming(workspaceId: string | null | undefined, enabled = true) {
  const [data, setData] = useState<PortraitFramingData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const refresh = useCallback(() => setRound(value => value + 1), []);
  useEffect(() => {
    if (!enabled || !workspaceId) return;
    let current = true; const started = Date.now(); const controller = new AbortController();
    const ask = async () => {
      try {
        const result = await requestPortraitFraming(workspaceId, { signal: controller.signal });
        if (!current) return; setData(result); setError(null);
        if (result.enabled && result.pending > 0 && Date.now() - started < 120_000) timer.current = setTimeout(() => { void ask(); }, 5_000);
      } catch (reason) {
        // Framing is an enhancement: without it portraits keep the default crop, so failures stay quiet here.
        if (current) setError(reason instanceof Error ? reason.message : 'Portrait framing is unavailable.');
      }
    };
    void ask();
    return () => { current = false; controller.abort(); clearTimeout(timer.current); };
  }, [workspaceId, enabled, round]);
  return { data, error, refresh, subjects: data?.subjects ?? [] };
}
