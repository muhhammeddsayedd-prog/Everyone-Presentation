'use client';

import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { useReducedMotion } from 'motion/react';
import { api, mutation } from '../api';
import { readCandidateMedia } from '../candidate-pages';
import { CandidatePortrait, type PortraitHint } from '../CandidatePortrait';
import { Icon } from '../Icon';

/** Cast Library card picture that plays the person's introduction (owner 2026-12-05).
 *
 * - Every card plays its video muted as soon as it is on screen; off screen it pauses, so a long page never plays
 *   dozens of videos at once. The portrait stays underneath as the poster and as the fallback.
 * - A click on the picture pauses the video; another click plays it again.
 * - The speaker button (bottom right) unmutes it. Only one card is heard at a time: unmuting one mutes the rest.
 * - The playback link is short-lived (90 s). If the video stops loading because it expired, a fresh link is asked for
 *   once and the video continues where it was. Anything else leaves the portrait: nothing is invented, no error shown.
 * - With reduced motion the videos wait to be clicked. */

// ── One card heard at a time ─────────────────────────────────────────────────────────────────────────────────────────
let audible: string | null = null; const listeners = new Set<() => void>();
const audibleStore = {
  get: () => audible,
  set: (id: string | null) => { if (audible === id) return; audible = id; for (const listener of [...listeners]) listener(); },
  subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
};

// ── At most four link requests at a time ─────────────────────────────────────────────────────────────────────────────
const LIMIT = 4; let running = 0; const waiting: (() => void)[] = [];
async function queued<T>(task: () => Promise<T>, signal: AbortSignal): Promise<T> {
  if (running >= LIMIT) await new Promise<void>((resolve, reject) => {
    const go = () => { signal.removeEventListener('abort', stop); resolve(); };
    const stop = () => { const at = waiting.indexOf(go); if (at >= 0) waiting.splice(at, 1); reject(signal.reason); };
    waiting.push(go); signal.addEventListener('abort', stop, { once: true });
  });
  running += 1;
  try { return await task(); } finally { running -= 1; waiting.shift()?.(); }
}

/** Which video a person's card plays: the browser-friendly preview of their first introduction, else the original.
 * Kept for the session, so switching between grid and list does not read the media again. */
const playable = new Map<string, string | null>();
async function playableAsset(candidateId: string, signal: AbortSignal) {
  if (playable.has(candidateId)) return playable.get(candidateId)!;
  const result = await readCandidateMedia(candidateId, { signal });
  const media = result.data.find(item => item.preview_asset_id || item.source_asset_id);
  const asset = media ? media.preview_asset_id ?? media.source_asset_id : null;
  playable.set(candidateId, asset); return asset;
}
async function playbackLink(asset: string, signal: AbortSignal) {
  return (await api<{ url: string }>(`/api/v1/media/${encodeURIComponent(asset)}/playback`, { ...mutation('POST'), signal })).data.url;
}

type Status = 'idle' | 'loading' | 'ready' | 'none';

export function CardVideo({ candidateId, name, hint, tapeCount, size = 'thumb', compact = false, children }: {
  candidateId: string; name: string | null; hint?: PortraitHint; tapeCount?: number; size?: 'thumb' | 'large';
  /** Small list rows: no speaker button (the row is too small); a click still pauses and plays. */
  compact?: boolean; children?: ReactNode;
}) {
  const instance = useId(); const reduced = useReducedMotion();
  const box = useRef<HTMLSpanElement>(null); const video = useRef<HTMLVideoElement>(null);
  const [status, setStatus] = useState<Status>(tapeCount === 0 ? 'none' : 'idle');
  const [url, setUrl] = useState<string | null>(null);
  const [near, setNear] = useState(false); const [visible, setVisible] = useState(false);
  // Until the user clicks, a video plays; with reduced motion it waits to be clicked.
  const [chosen, setPaused] = useState<boolean | null>(null); const paused = chosen ?? Boolean(reduced);
  const [shown, setShown] = useState(false);
  const heard = useSyncExternalStore(audibleStore.subscribe, () => audibleStore.get() === instance, () => false);
  const retried = useRef(false); const resumeAt = useRef(0); const asset = useRef<string | null>(null);
  const label = name ?? 'this person';

  // Near the screen: read the link. On screen: play.
  const none = status === 'none';
  useEffect(() => {
    const node = box.current; if (!node || none) return;
    const nearby = new IntersectionObserver(entries => setNear(entries.some(entry => entry.isIntersecting)), { rootMargin: '200px 0px' });
    const onScreen = new IntersectionObserver(entries => setVisible(entries.some(entry => entry.isIntersecting)), { threshold: 0.15 });
    nearby.observe(node); onScreen.observe(node);
    return () => { nearby.disconnect(); onScreen.disconnect(); };
  }, [none]);

  const started = useRef(false);
  useEffect(() => {
    if (!near || started.current || tapeCount === 0) return;
    started.current = true; const controller = new AbortController(); setStatus('loading');
    void (async () => {
      try {
        const found = await queued(() => playableAsset(candidateId, controller.signal), controller.signal);
        if (!found) { setStatus('none'); return; }
        asset.current = found;
        const link = await queued(() => playbackLink(found, controller.signal), controller.signal);
        setUrl(link); setStatus('ready');
      } catch {
        // Scrolled away (or unmounted) before the link came: try again when it is near the screen again.
        if (controller.signal.aborted) { started.current = false; setStatus('idle'); } else setStatus('none');
      }
    })();
    return () => controller.abort();
  }, [near, candidateId, tapeCount]);

  // Play while on screen and not paused by the user; pause otherwise.
  useEffect(() => {
    const element = video.current; if (!element || status !== 'ready') return;
    if (visible && !paused) void element.play().catch(() => undefined); else element.pause();
  }, [visible, paused, status, url]);

  useEffect(() => { if (video.current) video.current.muted = !heard; }, [heard, url]);
  // A card that goes away is not left as the one heard.
  useEffect(() => () => { if (audibleStore.get() === instance) audibleStore.set(null); }, [instance]);

  async function expired() {
    const element = video.current; const current = asset.current;
    if (retried.current || !current) { setStatus('none'); return; }
    retried.current = true; resumeAt.current = element?.currentTime ?? 0;
    try { setUrl(await playbackLink(current, new AbortController().signal)); } catch { setStatus('none'); }
  }

  const playing = status === 'ready' && !paused;
  return <span ref={box} className="card-video" data-shown={shown || undefined} data-paused={status === 'ready' && paused ? '' : undefined}>
    <CandidatePortrait candidateId={candidateId} name={name} size={size} hint={hint} />
    {status === 'ready' && url && <video ref={video} className="card-video-media" src={url} muted={!heard} loop playsInline preload="metadata" aria-hidden="true"
      onPlaying={() => setShown(true)}
      onLoadedMetadata={event => { if (resumeAt.current) { event.currentTarget.currentTime = resumeAt.current; resumeAt.current = 0; } }}
      onError={() => void expired()} />}
    {children}
    {status === 'ready' && <button type="button" className="card-video-toggle" aria-label={playing ? `Pause ${label}’s video` : `Play ${label}’s video`}
      onClick={event => { event.stopPropagation(); setPaused(!paused); }}>
      {!playing && <span className="card-video-play" aria-hidden="true"><Icon name="play" /></span>}
    </button>}
    {status === 'ready' && !compact && <button type="button" className="card-video-sound" aria-pressed={heard} aria-label={heard ? `Mute ${label}’s video` : `Unmute ${label}’s video`}
      data-tip={heard ? 'Mute' : 'Unmute'} onClick={event => { event.stopPropagation(); audibleStore.set(heard ? null : instance); if (!heard) setPaused(false); }}>
      <Icon name={heard ? 'volume' : 'volume-off'} />
    </button>}
  </span>;
}
