'use client';

import { useEffect } from 'react';
import { registerJobResult, useJobCenter } from '../jobs/JobCenter';
import { requestAutoFrames, trackAutoFrames } from './useAutoFrames';

/** Package J, mounted once inside the job centre. When a tape the person uploaded has been processed, its auto-frames
 * run starts at once (and shows in notifications) rather than waiting for someone to open the profile. Also writes the
 * finished line for frame jobs. */
export function AutoFramesWatcher() {
  const center = useJobCenter();
  useEffect(() => {
    registerJobResult('candidate_scan', async (task, job) => {
      const candidateId = job.candidate_result?.candidate_id;
      if (candidateId) {
        try { trackAutoFrames(center, (await requestAutoFrames(candidateId)).items, task.fileName); }
        catch { /* opening the profile asks again */ }
      }
      return 'Tape processed. Finding good frames in it next.';
    });
    registerJobResult('frame_extract', async (_task, job) => {
      const outcome = job.frame_extraction; if (!outcome) return null;
      const n = outcome.extracted_count;
      if (outcome.auto) return n ? `Found ${n} good ${n === 1 ? 'frame' : 'frames'}, marked Auto in the frame grid` : 'No frame with a clear, sharp face was found. You can cut one at an exact moment.';
      return n ? `${n === 1 ? 'Frame' : `${n} frames`} taken from the video` : 'No frame could be taken at that moment.';
    });
  }, [center]);
  return null;
}
