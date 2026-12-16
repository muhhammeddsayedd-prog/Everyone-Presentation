// c18 upload speed: Bring in cast runs live here, not in the side panel. Closing the panel (or moving around the app)
// keeps them sending; several folders can send at once; a dock shows them on every page and reopens their panel.
// Files on this computer can only be read while a tab of the app is open: leaving the page warns first, and a folder
// chosen in Chrome or Edge is remembered so one press resumes it after a reload (resume-store).
import { useSyncExternalStore } from 'react';
import type { CastIntakeCheckResult, CastIntakeStartRow } from '../../../../packages/domain/src/cast-intake';
import type { IntakePlan } from './plan';
import { forgetFolder, rememberFolder, type FolderHandle } from './resume-store';
import { runIntake, type ItemStatus } from './runner';

export type RunPhase = 'sending' | 'paused' | 'finished';
export interface IntakeRun {
  /** The batch id (the same folder gives the same id). */
  id: string; title: string; workspaceId: string | null; phase: RunPhase; error: string;
  result: CastIntakeCheckResult; plan: IntakePlan; tooLong: number;
  statuses: ItemStatus[]; started: CastIntakeStartRow[];
  /** Files sent or already there, out of total; failed = failed or blocked. */
  sent: number; total: number; failed: number;
}
export interface IntakeRunInput {
  id: string; title: string; workspaceId: string | null; result: CastIntakeCheckResult; plan: IntakePlan; tooLong: number;
  files: Map<string, File>; digests: Map<string, string>; photoHashes: Map<string, string>; storageOrigin: string;
  onTapeQueued?: (jobId: string, fileName: string) => void; onFinished?: () => void;
  /** The chosen folder (Chrome, Edge), remembered until the run finishes. */
  handle?: FolderHandle | null;
}
interface Entry { input: IntakeRunInput; view: IntakeRun; statuses: Map<string, ItemStatus>; abort: AbortController | null }

const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();
let snapshot: IntakeRun[] = []; let timer: ReturnType<typeof setTimeout> | null = null;

function rebuild() {
  snapshot = [...entries.values()].map(entry => {
    const statuses = [...entry.statuses.values()];
    return { ...entry.view, statuses, sent: statuses.filter(s => s.state === 'done' || s.state === 'already').length, total: statuses.length,
      failed: statuses.filter(s => s.state === 'failed' || s.state === 'blocked').length };
  });
  for (const listener of listeners) listener();
}
/** File-by-file changes are shown a few times a second; phase changes at once. */
function changed(now = false) {
  if (now) { if (timer) { clearTimeout(timer); timer = null; } rebuild(); return; }
  if (!timer) timer = setTimeout(() => { timer = null; rebuild(); }, 150);
}
function subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }

let guarded = false;
function guardLeaving() {
  if (guarded || typeof window === 'undefined') return;
  guarded = true;
  window.addEventListener('beforeunload', event => {
    if (![...entries.values()].some(entry => entry.view.phase === 'sending')) return;
    event.preventDefault(); event.returnValue = '';
  });
}

async function go(entry: Entry) {
  const abort = new AbortController(); entry.abort = abort;
  entry.view = { ...entry.view, phase: 'sending', error: '' }; changed(true);
  const { input } = entry;
  try {
    await runIntake(input.plan, { batchId: input.id, workspaceId: input.workspaceId, storageOrigin: input.storageOrigin, files: input.files,
      digests: input.digests, photoHashes: input.photoHashes, signal: abort.signal, previous: new Map(entry.statuses),
      onStatus: status => { entry.statuses.set(status.path, status); changed(); },
      onStarted: rows => { entry.view = { ...entry.view, started: rows }; changed(); },
      onTapeQueued: input.onTapeQueued });
    if (abort.signal.aborted) entry.view = { ...entry.view, phase: 'paused' };
    else {
      entry.view = { ...entry.view, phase: 'finished' };
      const left = [...entry.statuses.values()].some(s => s.state === 'failed' || s.state === 'blocked');
      if (!left) void forgetFolder(input.id);
      input.onFinished?.();
    }
  } catch (error) {
    entry.view = { ...entry.view, phase: 'paused', error: abort.signal.aborted ? '' : error instanceof Error ? error.message : 'Sending stopped.' };
  } finally { if (entry.abort === abort) entry.abort = null; changed(true); }
}

/** Start sending a checked folder (or show the run already sending it). Returns the run id. */
export function startIntakeRun(input: IntakeRunInput): string {
  guardLeaving();
  const existing = entries.get(input.id);
  if (existing?.view.phase === 'sending') return input.id;
  const entry: Entry = existing ? { ...existing, input } : { input, statuses: new Map(), abort: null,
    view: { id: input.id, title: input.title, workspaceId: input.workspaceId, phase: 'sending', error: '', result: input.result, plan: input.plan, tooLong: input.tooLong,
      statuses: [], started: [], sent: 0, total: 0, failed: 0 } };
  entry.view = { ...entry.view, result: input.result, plan: input.plan, tooLong: input.tooLong };
  entries.set(input.id, entry);
  if (input.handle) void rememberFolder({ id: input.id, title: input.title, workspaceId: input.workspaceId, handle: input.handle, savedAt: Date.now() });
  void go(entry);
  return input.id;
}
export function pauseIntakeRun(id: string) { entries.get(id)?.abort?.abort(); }
export function resumeIntakeRun(id: string) { const entry = entries.get(id); if (entry && entry.view.phase !== 'sending') void go(entry); }
/** Take a finished or paused run off the dock (a paused one stops being resumable from memory). */
export function dismissIntakeRun(id: string) {
  const entry = entries.get(id); if (!entry || entry.view.phase === 'sending') return;
  entries.delete(id); void forgetFolder(id); changed(true);
}
export function useIntakeRuns(): IntakeRun[] { return useSyncExternalStore(subscribe, () => snapshot, () => snapshot); }
export function useIntakeRun(id: string | null): IntakeRun | null { const runs = useIntakeRuns(); return id ? runs.find(run => run.id === id) ?? null : null; }
/** For tests: forget every run. */
export function resetIntakeRuns() { for (const entry of entries.values()) entry.abort?.abort(); entries.clear(); changed(true); }
