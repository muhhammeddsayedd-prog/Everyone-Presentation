'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { LoadedAsset } from '../EditorialSlide';

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml'];

/** Retained images of a guest presentation, opened through the guest session and kept for the page: an asset's bytes
 * never change, so pages already seen (and the next page, prefetched) show at once, and a live update reuses every
 * image it still draws. Object URLs are released when the view closes. */
export function useGuestAssets(ids: readonly string[], snapshotId: string, context: string) {
  const [assets, setAssets] = useState<Record<string, LoadedAsset>>({});
  const [failed, setFailed] = useState<string[]>([]), [attempt, setAttempt] = useState(0);
  const known = useRef(new Set<string>()), urls = useRef<string[]>([]), alive = useRef(true);
  useEffect(() => { alive.current = true; const created = urls.current; return () => { alive.current = false; for (const url of created) URL.revokeObjectURL(url); }; }, []);
  const key = [...new Set(ids)].sort().join(',');
  useEffect(() => {
    for (const id of key ? key.split(',') : []) {
      if (known.current.has(id)) continue;
      known.current.add(id);
      void (async () => {
        try {
          const response = await fetch(`/api/v1/review/versions/${snapshotId}/media/${id}/content`, { cache: 'no-store', headers: { 'X-Review-Context': context, Accept: 'image/*' }, signal: AbortSignal.timeout(30000) });
          const mime = response.headers.get('content-type')?.split(';')[0].trim();
          if (!response.ok || !mime || !IMAGE_TYPES.includes(mime)) { await response.body?.cancel(); throw new Error('IMAGE_UNAVAILABLE'); }
          const blob = await response.blob(); if (!blob.size || blob.size > 20 * 1024 * 1024) throw new Error('IMAGE_UNAVAILABLE');
          const bitmap = await createImageBitmap(blob); const size = { width: bitmap.width, height: bitmap.height }; bitmap.close();
          const url = URL.createObjectURL(new Blob([blob], { type: mime }));
          if (!alive.current) { URL.revokeObjectURL(url); return; }
          urls.current.push(url); setAssets(current => ({ ...current, [id]: { url, ...size } }));
        } catch { if (alive.current) setFailed(current => current.includes(id) ? current : [...current, id]); }
      })();
    }
  }, [key, snapshotId, context, attempt]);
  /** Try the failed images again (a retry button). */
  const retry = useCallback((which: readonly string[]) => {
    for (const id of which) known.current.delete(id);
    setFailed(current => current.filter(id => !which.includes(id))); setAttempt(value => value + 1);
  }, []);
  return { assets, failed, retry };
}
