'use client';

import { useSyncExternalStore } from 'react';
import type { LayerContext } from '../slide-editor/SlideEditor';

/* Package N: a slide-number chip in the project cast panel jumps to that slide and briefly rings the person on it.
   The panel and the slide layer are siblings, so the request goes through this small store. */

export const FLASH_MS = 1800;
interface Flash { pageKey: string; poolId: string; at: number }
let flash: Flash | null = null; let timer: ReturnType<typeof setTimeout> | null = null;
const listeners = new Set<() => void>();
const emit = () => { for (const listener of listeners) listener(); };
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

/** Rings `poolId` (a project person) on the page `pageKey` for a moment. A new request replaces the one showing. */
export function flashPerson(pageKey: string, poolId: string) {
  flash = { pageKey, poolId, at: Date.now() }; emit();
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => { flash = null; timer = null; emit(); }, FLASH_MS);
}

/** Drawn in the slide layer: a ring over each card of the person on this page while the flash lasts. Nothing until the
 * page has been measured (the targets arrive a frame after the jump). */
export function CastFlash({ layer }: { layer: LayerContext }) {
  const current = useSyncExternalStore(subscribe, () => flash, () => null);
  if (!current || current.pageKey !== layer.page.key || !layer.targets) return null;
  const cards = layer.targets.people.filter(target => target.slide.workspace_candidate_id === current.poolId);
  return <>{cards.map(target => <span key={`${current.at}:${target.source}`} className="pc-flash" aria-hidden="true"
    style={{ left: target.card.x, top: target.card.y, width: target.card.w, height: target.card.h }} />)}</>;
}
