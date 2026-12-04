'use client';

import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { api, mutation } from '../api';
import { readCandidateMedia } from '../candidate-pages';
import { CandidatePortrait, type PortraitHint } from '../CandidatePortrait';
import { Icon } from '../Icon';

/** Cast Library card picture that plays the person's introduction (owner 2026-12-05).
 *
 * - Every video is stopped by default (owner 2026-12-05): the card shows the portrait. A click on the picture plays it
 *   muted (the link is asked for only then); another click stops it. Scrolled off screen it pauses until it is back.
 * - The speaker button (bottom right) unmutes it. Only one card is heard at a time: unmuting one mutes the rest.
 * - The playback link is short-lived (90 s). If the video stops loading because it expired, a fresh link is asked for
 *   once and the video continues where it was. Anything else leaves the portrait: nothing is invented, no error shown. */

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
  const instance = useId();
  const box = useRef<HTMLSpanElement>(null); const video = useRef<HTMLVideoElement>(null);
  const [status, setStatus] = useState<Status>(tapeCount === 0 ? 'none' : 'idle');
  const [url, setUrl] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  // Stopped until the user clicks the picture.
  const [paused, setPaused] = useState(true);
  const [shown, setShown] = useState(false);
  const heard = useSyncExternalStore(audibleStore.subscribe, () => audibleStore.get() === instance, () => false);
  const retried = useRef(false); const resumeAt = useRef(0); const asset = useRef<string | null>(null);
  const label = name ?? 'this person';

  // Only a video that was started needs to know whether it is on screen.
  const started = status === 'loading' || status === 'ready';
  useEffect(() => {
    const node = box.current; if (!node || !started) return;
    const onScreen = new IntersectionObserver(entries => setVisible(entries.some(entry => entry.isIntersecting)), { threshold: 0.15 });
    onScreen.observe(node);
    return () => onScreen.disconnect();
  }, [started]);

  // The first click on the picture reads the link.
  const [wanted, setWanted] = useState(false); const loadStarted = useRef(false);
  useEffect(() => {
    if (!wanted || loadStarted.current || tapeCount === 0) return;
    loadStarted.current = true; const controller = new AbortController(); setStatus('loading');
    void (async () => {
      try {
        const found = await queued(() => playableAsset(candidateId, controller.signal), controller.signal);
        if (!found) { setStatus('none'); return; }
        asset.current = found;
        const link = await queued(() => playbackLink(found, controller.signal), controller.signal);
        setUrl(link); setStatus('ready');
      } catch {
        if (!controller.signal.aborted) setStatus('none');
      }
    })();
    // Cleared at once, so a remount (or React's development double run) can ask again.
    return () => { controller.abort(); loadStarted.current = false; };
  }, [wanted, candidateId, tapeCount]);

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

  const playing = started && !paused;
  function toggle() { if (status === 'idle') { setWanted(true); setPaused(false); } else setPaused(!paused); }
  return <span ref={box} className="card-video" data-shown={shown || undefined} data-paused={status === 'ready' && paused ? '' : undefined}>
    <CandidatePortrait candidateId={candidateId} name={name} size={size} hint={hint} />
    {status === 'ready' && url && <video ref={video} className="card-video-media" src={url} muted={!heard} loop playsInline preload="metadata" aria-hidden="true"
      onPlaying={() => setShown(true)}
      onLoadedMetadata={event => { if (resumeAt.current) { event.currentTarget.currentTime = resumeAt.current; resumeAt.current = 0; } }}
      onError={() => void expired()} />}
    {children}
    {status !== 'none' && <button type="button" className="card-video-toggle" aria-label={playing ? `Stop ${label}’s video` : `Play ${label}’s video`}
      aria-busy={status === 'loading' || undefined} onClick={event => { event.stopPropagation(); toggle(); }}>
      {!playing && <span className="card-video-play" aria-hidden="true"><Icon name="play" /></span>}
    </button>}
    {status === 'ready' && !compact && <button type="button" className="card-video-sound" aria-pressed={heard} aria-label={heard ? `Mute ${label}’s video` : `Unmute ${label}’s video`}
      data-tip={heard ? 'Mute' : 'Unmute'} onClick={event => { event.stopPropagation(); audibleStore.set(heard ? null : instance); if (!heard) setPaused(false); }}>
      <Icon name={heard ? 'volume' : 'volume-off'} />
    </button>}
  </span>;
}
