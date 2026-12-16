// c18 upload speed: before deciding which photos of people already in the library are new, the library's own photos of
// those people get their fingerprint (once; archive photos were stored without one). The browser reads each thumbnail
// through a signed link, hashes it with the same method as the folder's photos, and stores the hashes.
import type { CastIntakeCheckResult } from '../../../../packages/domain/src/cast-intake';
import { api } from '../../components/api';
import { photoHashOffPage } from './photo-pool';

type Target = { candidate_id: string; photo_id: string; asset_id: string; thumb_asset_id: string };
type Signed = { kind: 'frame' | 'photo'; asset_id: string; url: string };

/** Known people with photos the check called new: only their library photos can make a difference. */
export function peopleToFingerprint(result: CastIntakeCheckResult): string[] {
  return [...new Set(result.people.filter(row => row.verdict === 'known' && row.candidate_id && row.files.some(file => file.kind === 'photo' && file.verdict === 'new_photo'))
    .map(row => row.candidate_id!))];
}

/** Fingerprints the library photos of these people that have none. Returns how many were stored (0: nothing to do). */
export async function fingerprintLibraryPhotos(candidateIds: string[], onProgress?: (done: number, total: number) => void, signal?: AbortSignal): Promise<number> {
  const targets: Target[] = [];
  for (let n = 0; n < candidateIds.length; n += 200) {
    targets.push(...(await api<Target[]>('/api/v1/cast-intake/fingerprint-targets', { method: 'POST', signal, body: JSON.stringify({ candidate_ids: candidateIds.slice(n, n + 200) }) })).data);
  }
  if (!targets.length) return 0;
  const hashes: { asset_id: string; perceptual_hash: string }[] = []; let done = 0;
  onProgress?.(0, targets.length);
  for (let n = 0; n < targets.length; n += 100) {
    signal?.throwIfAborted();
    const chunk = targets.slice(n, n + 100);
    const signed = (await api<Signed[]>('/api/v1/media/sign', { method: 'POST', signal, body: JSON.stringify({ photos: chunk.map(t => t.thumb_asset_id) }) })).data;
    const urls = new Map(signed.filter(item => item.kind === 'photo').map(item => [item.asset_id, item.url]));
    let next = 0;
    await Promise.all(Array.from({ length: 12 }, async () => {
      while (next < chunk.length) {
        const target = chunk[next++]!; const url = urls.get(target.thumb_asset_id);
        try {
          if (url) {
            const response = await fetch(url, { signal, credentials: 'omit' });
            if (response.ok) { const hash = await photoHashOffPage(await response.blob()); if (hash) hashes.push({ asset_id: target.asset_id, perceptual_hash: hash }); }
          }
        } catch (error) { if (signal?.aborted) throw error; }
        onProgress?.(++done, targets.length);
      }
    }));
  }
  let stored = 0;
  for (let n = 0; n < hashes.length; n += 500) {
    stored += (await api<{ updated: number }>('/api/v1/cast-intake/photo-fingerprints', { method: 'POST', signal, body: JSON.stringify({ items: hashes.slice(n, n + 500) }) })).data.updated;
  }
  return stored;
}
