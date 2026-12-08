/* Package J (2026-12-08): background "Auto" frames. When a tape is uploaded or opened, one background job per tape
 * finds 6-12 real frames with a sharp, clear face and adds them to the person's frames, marked auto. These are the
 * shapes the API and the app share; nothing here imports Node modules, so client components may import this file. */
export type AutoFramesStatus = 'queued' | 'running' | 'waiting_for_input' | 'succeeded' | 'failed' | 'cancelled' | 'not_started' | 'unavailable';
export interface AutoFramesItem {
  candidate_media_id: string;
  /** not_started: nobody who may start it asked yet (or the tape cannot be read); unavailable: extraction is switched off. */
  status: AutoFramesStatus;
  /** True when this request started the job. */
  created: boolean;
  /** Only for the person who started the job (they follow it in notifications); others see the status. */
  job_id: string | null;
  progress_completed: number;
  progress_total: number | null;
}
export interface AutoFramesResult { candidate_id: string; items: AutoFramesItem[] }
export const AUTO_FRAMES_STATUSES: readonly AutoFramesStatus[] = ['queued', 'running', 'waiting_for_input', 'succeeded', 'failed', 'cancelled', 'not_started', 'unavailable'];
export const autoFramesActive = (status: AutoFramesStatus) => status === 'queued' || status === 'running';
