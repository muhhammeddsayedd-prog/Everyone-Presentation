'use client';

import { useEffect, useRef, useState } from 'react';
import { api, mutation } from '../api';
import { useJobCenter, type JobCenter } from '../jobs/JobCenter';
import { autoFramesActive, type AutoFramesItem, type AutoFramesResult } from '../../../../packages/domain/src/auto-frames';

/* Package J (2026-12-08): background "Auto" frames. Opening a person's frames (the profile, or Replace picture on a
 * slide) asks the server to find good frames in each of their tapes. The server runs one job per tape, whoever asks
 * first; asking again only reads where it stands. The person who started a job follows it in notifications (package B);
 * everyone sees the status here, and the frame grid reloads when a tape's frames have arrived. */
export interface AutoFramesView {
  items: AutoFramesItem[];
  /** Tapes still being searched. */
  active: number;
  /** Average progress of the active tapes that report one, or null while none can be measured yet. */
  percent: number | null;
  /** Something went wrong asking; the grid still works without auto frames. */
  error: boolean;
}
const POLL_MS = 3000;
export const autoFramesUrl = (candidateId: string) => `/api/v1/candidates/${encodeURIComponent(candidateId)}/auto-frames`;
export async function requestAutoFrames(candidateId: string, signal?: AbortSignal): Promise<AutoFramesResult> {
  return (await api<AutoFramesResult>(autoFramesUrl(candidateId), { ...mutation('POST'), signal })).data;
}
/** The jobs this person started go to the notification list (safe to call again for the same job). */
export function trackAutoFrames(center: Pick<JobCenter, 'trackJob'>, items: AutoFramesItem[], name?: string | null) {
  for (const item of items) if (item.job_id && (item.created || autoFramesActive(item.status)))
    center.trackJob({ jobId: item.job_id, jobKind: 'frame_extract', title: 'Finding frames', fileName: name ?? null });
}
export function autoFramesPercent(items: AutoFramesItem[]): number | null {
  const measured = items.filter(item => autoFramesActive(item.status) && item.progress_total);
  if (!measured.length) return null;
  return Math.round(measured.reduce((sum, item) => sum + item.progress_completed / item.progress_total!, 0) / measured.length * 100);
}

export function useAutoFrames(candidateId: string | null, options: { name?: string | null; onArrived: () => void }): AutoFramesView {
  const center = useJobCenter();
  const [state, setState] = useState<{ candidateId: string | null; items: AutoFramesItem[]; error: boolean }>({ candidateId: null, items: [], error: false });
  // The job centre changes with every notification update; keep it (and the last answer) out of the effect's inputs so
  // following a run never restarts the polling and loses which tapes were still being searched.
  const arrived = useRef(options.onArrived); const name = useRef(options.name); const centerRef = useRef(center);
  const previous = useRef<{ candidateId: string | null; items: AutoFramesItem[] }>({ candidateId: null, items: [] });
  useEffect(() => { arrived.current = options.onArrived; name.current = options.name; centerRef.current = center; });
  useEffect(() => {
    if (!candidateId) return;
    const controller = new AbortController(); let timer: ReturnType<typeof setTimeout> | undefined;
    if (previous.current.candidateId !== candidateId) previous.current = { candidateId, items: [] };
    const read = async () => {
      try {
        const result = await requestAutoFrames(candidateId, controller.signal);
        if (controller.signal.aborted) return;
        trackAutoFrames(centerRef.current, result.items, name.current);
        // A tape that was being searched and has now finished: its frames are in the grid.
        const before = previous.current.items;
        if (result.items.some(item => item.status === 'succeeded' && before.some(old => old.candidate_media_id === item.candidate_media_id && autoFramesActive(old.status)))) arrived.current();
        previous.current = { candidateId, items: result.items }; setState({ candidateId, items: result.items, error: false });
        if (result.items.some(item => autoFramesActive(item.status))) timer = setTimeout(() => { void read(); }, document.visibilityState === 'visible' ? POLL_MS : POLL_MS * 4);
      } catch {
        if (!controller.signal.aborted) setState(current => ({ candidateId, items: current.candidateId === candidateId ? current.items : [], error: true }));
      }
    };
    void read();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [candidateId]);
  const items = state.candidateId === candidateId ? state.items : [];
  return { items, active: items.filter(item => autoFramesActive(item.status)).length, percent: autoFramesPercent(items), error: state.candidateId === candidateId && state.error };
}
