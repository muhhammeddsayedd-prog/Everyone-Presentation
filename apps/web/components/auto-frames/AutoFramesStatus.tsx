'use client';

import type { AutoFramesView } from './useAutoFrames';

/** One quiet line above a frame grid while auto frames are being found, or after a tape gave none. */
export function AutoFramesStatus({ view }: { view: AutoFramesView }) {
  if (view.active) return <p className="auto-frames-status small muted" role="status" aria-live="polite">
    <span className="auto-frames-spinner" aria-hidden="true" />
    {`Finding good frames in the ${view.items.length > 1 ? 'videos' : 'video'}${view.percent !== null ? ` · ${view.percent}%` : '…'} New ones appear here marked Auto.`}
  </p>;
  if (view.items.some(item => item.status === 'failed')) return <p className="auto-frames-status small muted" role="status">Finding frames automatically did not finish for this video. You can still cut a frame at an exact moment.</p>;
  return null;
}

/** The "Auto" marker on a frame found by the background run. */
export function AutoBadge() {
  return <span className="auto-badge" title="Found automatically: a real frame from the video with a sharp, clear face">Auto</span>;
}
