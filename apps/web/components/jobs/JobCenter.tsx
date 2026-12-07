'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ApiError, api, mutation } from '../api';
import { readProcessingJob, type ProcessingJob } from '../processing-view';
import { applyJob, newJobTask, pollDelay, pruneTasks, readStoredTasks, type JobKind, type TrackedTask, type TrackJobInput } from './job-progress';

/* The job centre (package B): one place in the app that follows every long task the person started, so the work keeps
 * going and stays visible while they move between pages or projects. Server jobs are read from GET /api/v1/jobs/{id}
 * every 2 s while active; browser uploads report their own progress. Tasks are kept per signed-in person in this
 * browser, so the bell still shows them after a reload or a closed tab.
 *
 * Reuse (frame extraction, exports): after starting a job, call `trackJob({ jobId, jobKind, title, ... })`; read it back
 * with `useTrackedTask(jobId)`; optionally register a finished line with `registerJobResult(kind, describe)`. */

type ResultDescriber = (task: TrackedTask, job: ProcessingJob) => Promise<string | null>;
const describers = new Map<JobKind, ResultDescriber>();
/** Adds the finished line for one job kind ("Breakdown read: 8 roles, 2 open questions"). Last registration wins. */
export function registerJobResult(kind: JobKind, describe: ResultDescriber) { describers.set(kind, describe); }

export type UploadReport = (progress: { percent: number | null; step: string }) => void;
type UploadRecord = { promise: Promise<unknown>; status: 'running' | 'done' | 'failed'; file: File | null; result?: unknown; error?: unknown };
export type UploadInput = { key: string; title: string; file?: File | null; fileName?: string | null; projectName?: string | null; href?: string | null; workspaceId?: string | null };

export interface JobCenter {
  tasks: TrackedTask[];
  active: TrackedTask[];
  unread: number;
  /** Follow a server job the person just started. Safe to call twice for the same job. */
  trackJob(input: TrackJobInput): void;
  /** Runs work (an upload) in the app rather than in the screen that started it, so leaving the screen does not stop it.
   * The same key returns the run already in progress. `success` is the finished line, or null to drop the task. */
  runUpload<T>(input: UploadInput, run: (report: UploadReport) => Promise<T>, finish?: { success?: (result: T) => string | null; failure?: (error: unknown) => string }): Promise<T>;
  /** An upload run by key, for a screen that comes back to it. */
  upload(key: string): UploadRecord | null;
  retry(taskId: string): Promise<void>;
  dismiss(taskId: string): void;
  markAllRead(): void;
}

const noop = () => undefined;
const JobCenterContext = createContext<JobCenter>({ tasks: [], active: [], unread: 0, trackJob: noop, runUpload: (_input, run) => run(noop), upload: () => null, retry: async () => undefined, dismiss: noop, markAllRead: noop });
export const useJobCenter = () => useContext(JobCenterContext);
export const useTrackedTask = (id: string | null) => { const { tasks } = useJobCenter(); return id ? tasks.find(task => task.id === id) ?? null : null; };

const storageKey = (owner: string) => `eps.jobs.v1.${owner}`;

function loadTasks(owner: string | null): TrackedTask[] {
  if (!owner || typeof window === 'undefined') return [];
  try { return readStoredTasks(JSON.parse(window.localStorage.getItem(storageKey(owner)) ?? 'null'), Date.now()); } catch { return []; }
}

export function JobCenterProvider({ owner, children }: { owner: string | null; children: ReactNode }) {
  // Tasks belong to one signed-in person; another person on the same browser starts from their own list.
  const [state, setState] = useState<{ owner: string | null; tasks: TrackedTask[] }>({ owner: null, tasks: [] });
  if (state.owner !== owner) setState({ owner, tasks: loadTasks(owner) });
  const tasks = state.tasks;
  const setTasks = useCallback((change: (current: TrackedTask[]) => TrackedTask[]) => setState(current => {
    const next = change(current.tasks); return next === current.tasks ? current : { ...current, tasks: next };
  }), []);
  const uploads = useRef(new Map<string, UploadRecord>());
  const describing = useRef(new Set<string>());
  const tasksRef = useRef(tasks);
  useEffect(() => { tasksRef.current = tasks; });
  useEffect(() => { uploads.current.clear(); }, [owner]);
  useEffect(() => {
    if (!owner || state.owner !== owner) return;
    try { window.localStorage.setItem(storageKey(owner), JSON.stringify(state.tasks)); } catch { /* storage full or blocked: the list still works for this visit */ }
  }, [owner, state]);
  // Another tab of the same person started or finished something.
  useEffect(() => {
    if (!owner) return;
    const sync = (event: StorageEvent) => {
      if (event.key !== storageKey(owner) || event.newValue === null) return;
      try { const incoming = readStoredTasks(JSON.parse(event.newValue), Date.now()).filter(task => task.source === 'job');
        setTasks(current => pruneTasks([...current.filter(task => !incoming.some(other => other.id === task.id)), ...incoming], Date.now())); } catch { /* ignore */ }
    };
    window.addEventListener('storage', sync); return () => window.removeEventListener('storage', sync);
  }, [owner, setTasks]);

  const update = useCallback((id: string, change: (task: TrackedTask) => TrackedTask) => setTasks(current => {
    const index = current.findIndex(task => task.id === id); if (index < 0) return current;
    const next = change(current[index]); if (next === current[index]) return current;
    const copy = [...current]; copy[index] = next; return copy;
  }), [setTasks]);

  const describe = useCallback(async (id: string, job: ProcessingJob) => {
    const task = tasksRef.current.find(item => item.id === id); const describer = describers.get(job.kind);
    if (!task || !describer || describing.current.has(id)) return;
    describing.current.add(id);
    try { const line = await describer(task, job); if (line) update(id, current => ({ ...current, message: line })); }
    catch { /* the task still shows Done; the line is extra */ }
    finally { describing.current.delete(id); }
  }, [update]);

  // Read every active job. One loop for all of them; 2 s while the page is visible, slower in a background tab.
  const activeJobIds = tasks.filter(task => task.source === 'job' && task.state === 'active').map(task => task.id).sort().join(',');
  useEffect(() => {
    if (!activeJobIds) return;
    let live = true; let timer: ReturnType<typeof setTimeout> | undefined; let failures = 0;
    const ids = activeJobIds.split(',');
    const read = async () => {
      let failed = false;
      await Promise.all(ids.map(async id => {
        try {
          const job = readProcessingJob((await api<unknown>(`/api/v1/jobs/${encodeURIComponent(id)}`)).data, id);
          if (!live) return;
          update(id, task => applyJob(task, job, Date.now()));
          if (job.status === 'succeeded') void describe(id, job);
        } catch (reason) {
          // A job this person can no longer see is not theirs to follow any more.
          if (live && reason instanceof ApiError && [403, 404].includes(reason.status)) {
            update(id, task => ({ ...task, state: 'failed', percent: null, message: 'This job is no longer available with your access.', finishedAt: Date.now(), read: false, canRetry: false }));
          } else failed = true;
        }
      }));
      failures = failed ? failures + 1 : 0;
      if (live) timer = setTimeout(() => { void read(); }, pollDelay(document.visibilityState === 'visible', failures));
    };
    const wake = () => { if (document.visibilityState === 'visible') { clearTimeout(timer); void read(); } };
    void read(); document.addEventListener('visibilitychange', wake);
    return () => { live = false; clearTimeout(timer); document.removeEventListener('visibilitychange', wake); };
  }, [activeJobIds, update, describe]);


  const trackJob = useCallback((input: TrackJobInput) => setTasks(current => current.some(task => task.id === input.jobId) ? current
    : pruneTasks([newJobTask(input, Date.now()), ...current], Date.now())), [setTasks]);

  const runUpload = useCallback(<T,>(input: UploadInput, run: (report: UploadReport) => Promise<T>, finish: { success?: (result: T) => string | null; failure?: (error: unknown) => string } = {}): Promise<T> => {
    const existing = uploads.current.get(input.key);
    if (existing?.status === 'running') return existing.promise as Promise<T>;
    const id = `upload:${input.key}`; const now = Date.now();
    setTasks(current => pruneTasks([{ id, source: 'upload', jobKind: null, title: input.title, fileName: input.fileName ?? null, projectName: input.projectName ?? null,
      href: input.href ?? null, workspaceId: input.workspaceId ?? null, startedAt: now, state: 'active', percent: 0, step: 'Uploading', message: null,
      canRetry: false, finishedAt: null, read: true, rowVersion: null, stage: null, stageSince: null }, ...current.filter(task => task.id !== id)], now));
    let last = 0;
    const report: UploadReport = progress => {
      // At most a few renders a second for byte progress.
      const at = Date.now(); if (at - last < 150 && progress.percent !== 100) return; last = at;
      update(id, task => task.state === 'active' ? { ...task, percent: progress.percent, step: progress.step } : task);
    };
    const record: UploadRecord = { status: 'running', promise: Promise.resolve(), file: input.file ?? null };
    record.promise = run(report).then(result => {
      record.status = 'done'; record.result = result;
      const line = finish.success ? finish.success(result) : null;
      if (line === null) setTasks(current => current.filter(task => task.id !== id));
      else update(id, task => ({ ...task, state: 'succeeded', percent: 100, step: 'Uploaded', message: line, finishedAt: Date.now(), read: false }));
      return result;
    }, error => {
      record.status = 'failed'; record.error = error;
      update(id, task => ({ ...task, state: 'failed', percent: null, message: finish.failure?.(error) ?? 'The upload did not finish. Drop the file again.', finishedAt: Date.now(), read: false }));
      throw error;
    });
    uploads.current.set(input.key, record);
    return record.promise as Promise<T>;
  }, [update, setTasks]);

  const retry = useCallback(async (taskId: string) => {
    const task = tasksRef.current.find(item => item.id === taskId);
    if (!task || task.source !== 'job' || !task.canRetry || task.rowVersion === null) return;
    update(taskId, current => ({ ...current, canRetry: false }));
    try {
      await api(`/api/v1/jobs/${encodeURIComponent(taskId)}/retry`, mutation('POST', { row_version: task.rowVersion }));
      update(taskId, current => ({ ...current, state: 'active', percent: null, step: 'Waiting to start', message: null, finishedAt: null, read: true, stageSince: Date.now() }));
    } catch {
      update(taskId, current => ({ ...current, canRetry: true, message: 'Retry could not start. Try again in a moment.' }));
    }
  }, [update]);
  const dismiss = useCallback((taskId: string) => setTasks(current => current.filter(task => task.id !== taskId || task.state === 'active')), [setTasks]);
  const markAllRead = useCallback(() => setTasks(current => current.some(task => !task.read) ? current.map(task => task.read ? task : { ...task, read: true }) : current), [setTasks]);
  const upload = useCallback((key: string) => uploads.current.get(key) ?? null, []);

  const value = useMemo<JobCenter>(() => {
    const active = tasks.filter(task => task.state === 'active');
    return { tasks, active, unread: tasks.filter(task => !task.read).length, trackJob, runUpload, upload, retry, dismiss, markAllRead };
  }, [tasks, trackJob, runUpload, upload, retry, dismiss, markAllRead]);
  // Closing the tab while an upload is still sending loses it; ask first.
  const uploading = tasks.some(task => task.source === 'upload' && task.state === 'active');
  useEffect(() => {
    if (!uploading) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn); return () => window.removeEventListener('beforeunload', warn);
  }, [uploading]);
  return <JobCenterContext.Provider value={value}>{children}</JobCenterContext.Provider>;
}
