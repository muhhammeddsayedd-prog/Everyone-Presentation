/**
 * m73 (owner decision 2026-12-10): a person's main picture is the very first frame (0:00) of their newest tape. The
 * database stores that frame as an ordinary extracted frame at 0-100 ms; it is a real frame of the tape, never generated.
 * Tape lists from the API come oldest first, so the newest tape is the last row. Returns null while the newest tape has
 * no 0:00 frame yet (callers then fall back to the archive photo, exactly as before).
 */
export const FRAME_ZERO_MAX_MS = 100;

export interface TapeFrames { available_frames: readonly { asset_id: string; timestamp_ms: number }[] }

export function mainFrameOf(tapesOldestFirst: readonly TapeFrames[] | null | undefined): string | null {
  const newest = tapesOldestFirst?.at(-1);
  if (!newest) return null;
  let best: { asset_id: string; timestamp_ms: number } | null = null;
  for (const frame of newest.available_frames) {
    if (frame.timestamp_ms < 0 || frame.timestamp_ms > FRAME_ZERO_MAX_MS) continue;
    if (!best || frame.timestamp_ms < best.timestamp_ms || frame.timestamp_ms === best.timestamp_ms && frame.asset_id < best.asset_id) best = frame;
  }
  return best?.asset_id ?? null;
}
