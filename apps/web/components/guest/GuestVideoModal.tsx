'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { VersionMediaPlayback } from '@eps/domain';
import { ErrorNotice } from '../Feedback';
import { Icon } from '../Icon';
import { reviewError, reviewRequest, sameOriginReviewUrl } from '../review-client';
import { useFocusTrap } from '../ui/Overlay';
import type { PersonRef } from './live-model';

/** A person's introduction video on its own: a dark modal that opens playing, with only Mute/Unmute and Close.
 * The playback link comes from the guest session's grant; an expired link is renewed once. When the browser refuses
 * sound without a fresh tap, the video plays muted and the Unmute button says so. */
export function GuestVideoModal({ person, snapshotId, context, onClose }: { person: PersonRef; snapshotId: string; context: string; onClose: () => void }) {
  const assetId = person.video_asset_id ?? '';
  const ref = useRef<HTMLDivElement>(null), closeButton = useRef<HTMLButtonElement>(null), video = useRef<HTMLVideoElement>(null), renewed = useRef(false);
  const titleId = useId();
  const [url, setUrl] = useState(''), [error, setError] = useState(''), [attempt, setAttempt] = useState(0);
  const [muted, setMuted] = useState(false), [ended, setEnded] = useState(false), [waiting, setWaiting] = useState(true);
  useFocusTrap(ref, onClose, closeButton);

  useEffect(() => {
    if (!assetId) return;
    let current = true; const controller = new AbortController();
    (async () => {
      try {
        const result = (await reviewRequest<VersionMediaPlayback>(`/api/v1/review/versions/${snapshotId}/media/${assetId}`, context, { method: 'POST', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]) })).data;
        if (result.source_version_id !== snapshotId || result.asset_id !== assetId) throw new Error('Video identity could not be confirmed.');
        if (current) setUrl(sameOriginReviewUrl(result.url, `/api/v1/review/versions/${snapshotId}/media/${assetId}/content`, context));
      } catch (reason) { if (current) { setError(reviewError(reason)); setWaiting(false); } }
    })();
    return () => { current = false; controller.abort(); };
  }, [assetId, snapshotId, context, attempt]);

  // Plays as soon as the link is ready: with sound when the browser allows it, else muted.
  useEffect(() => {
    const element = video.current; if (!url || !element) return;
    element.muted = false;
    element.play().then(() => setMuted(false)).catch(() => { element.muted = true; setMuted(true); void element.play().catch(() => undefined); });
  }, [url]);
  useEffect(() => { if (video.current) video.current.muted = muted; }, [muted]);

  const toggleMute = useCallback(() => setMuted(value => !value), []);
  const replay = () => { const element = video.current; if (!element) return; element.currentTime = 0; setEnded(false); void element.play().catch(() => undefined); };
  const failed = () => {
    setUrl('');
    if (!renewed.current) { renewed.current = true; setWaiting(true); setAttempt(value => value + 1); return; }
    setWaiting(false); setError('The video could not be played. Please try again later.');
  };

  return <div className="gv-sheet-layer gv-video-layer">
    <div className="gv-scrim gv-video-scrim" aria-hidden="true" onClick={onClose} />
    <div ref={ref} className="gv-video-modal" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}>
      <h2 id={titleId} className="sr-only">Video of {person.name}</h2>
      <div className="gv-video-frame" data-state={error ? 'error' : waiting ? 'loading' : ended ? 'ended' : 'playing'}>
        {url && <video ref={video} src={url} playsInline autoPlay preload="auto" aria-label={`Video of ${person.name}`}
          onPlaying={() => { setWaiting(false); setEnded(false); }} onWaiting={() => setWaiting(true)} onEnded={() => setEnded(true)} onError={failed} />}
        {waiting && !error && <span className="gv-video-spinner" role="status" aria-label="Opening video…" />}
        {error && <div className="gv-video-error"><ErrorNotice message={error} retry={() => { renewed.current = false; setError(''); setWaiting(true); setAttempt(value => value + 1); }} /></div>}
        {ended && !error && <button type="button" className="gv-video-replay" aria-label="Play again" onClick={replay}><Icon name="refresh" /></button>}
        <div className="gv-video-controls">
          <button type="button" className="gv-action" aria-pressed={muted} aria-label={muted ? 'Unmute' : 'Mute'} data-tip={muted ? 'Unmute' : 'Mute'} disabled={!url} onClick={toggleMute}>
            <Icon name={muted ? 'volume-off' : 'volume'} /></button>
        </div>
        <button ref={closeButton} type="button" className="gv-action gv-video-close" aria-label="Close video" data-tip="Close (Esc)" onClick={onClose}><Icon name="close" /></button>
      </div>
    </div>
  </div>;
}
