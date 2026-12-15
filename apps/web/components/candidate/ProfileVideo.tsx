'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { api, errorMessage, mutation } from '../api';
import { Icon } from '../Icon';
import { SignedImg } from '../SignedImg';

/** The person's introduction, shown large above the frames on the profile (owner 2026-12-06).
 *
 * - Stopped by default: the picture is a real frame from this video (the first chosen one, else the first available).
 *   The playback link is short-lived, so it is asked for only on the first Play.
 * - A click on the picture plays or pauses it. Sound is on once the user presses Play; the speaker button mutes it.
 * - If the link expires while the video is in use, a fresh one is asked for once and playback continues where it was. */
type Playback = { url: string };

function clock(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const whole = Math.floor(seconds); return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

export function ProfileVideo({ assetId, posterAssetId, label }: { assetId: string; posterAssetId: string | null; label: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [playing, setPlaying] = useState(false);
  const [started, setStarted] = useState(false);
  const [muted, setMuted] = useState(false);
  const [time, setTime] = useState(0); const [duration, setDuration] = useState(0);
  const wantPlay = useRef(false); const retried = useRef(false); const resumeAt = useRef(0);

  async function link() {
    return (await api<Playback>(`/api/v1/media/${encodeURIComponent(assetId)}/playback`, mutation('POST'))).data.url;
  }
  async function play() {
    setError('');
    if (url) { void video.current?.play().catch(() => undefined); return; }
    setLoading(true); wantPlay.current = true;
    try { setUrl(await link()); } catch (reason) { wantPlay.current = false; setError(errorMessage(reason)); } finally { setLoading(false); }
  }
  function toggle() { if (playing) video.current?.pause(); else void play(); }
  async function expired() {
    const element = video.current;
    if (retried.current) { setError('Playback could not continue. Press Play to try again.'); setUrl(null); retried.current = false; return; }
    retried.current = true; resumeAt.current = element?.currentTime ?? 0; wantPlay.current = !!element && !element.paused;
    try { setUrl(await link()); } catch (reason) { setError(errorMessage(reason)); }
  }
  useEffect(() => { if (video.current) video.current.muted = muted; }, [muted, url]);

  const busy = loading;
  return <div className="profile-video" data-started={started || undefined} data-playing={playing || undefined}>
    <div className="profile-video-stage">
      {posterAssetId && !started && <SignedImg className="profile-video-poster" src={`/api/v1/media/${encodeURIComponent(posterAssetId)}/content`} alt="" aria-hidden="true" />}
      {url && <video ref={video} className="profile-video-media" src={url} playsInline preload="auto"
        onLoadedMetadata={event => {
          const element = event.currentTarget; setDuration(element.duration);
          if (resumeAt.current) { element.currentTime = resumeAt.current; resumeAt.current = 0; }
          if (wantPlay.current) { wantPlay.current = false; void element.play().catch(() => undefined); }
        }}
        onPlay={() => { setPlaying(true); setStarted(true); }} onPause={() => setPlaying(false)} onEnded={() => setPlaying(false)}
        onTimeUpdate={event => setTime(event.currentTarget.currentTime)} onDurationChange={event => setDuration(event.currentTarget.duration)}
        onError={() => void expired()} />}
      <button type="button" className="profile-video-toggle" aria-label={playing ? `Pause ${label}` : `Play ${label}`} aria-busy={busy || undefined} disabled={busy} onClick={toggle}>
        {!playing && <span className="profile-video-play" aria-hidden="true"><Icon name="play" /></span>}
      </button>
      <div className="profile-video-bar">
        <button type="button" className="profile-video-button" aria-label={playing ? 'Pause' : 'Play'} disabled={busy} onClick={toggle}>
          {playing ? <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1" /><rect x="14" y="5" width="4" height="14" rx="1" /></svg> : <Icon name="play" />}
        </button>
        {/* Before the first Play there is nothing to seek: the bar shows only Play and Mute. */}
        {url ? <input className="profile-video-seek" type="range" min={0} max={duration || 0} step={0.1} value={Math.min(time, duration || 0)} disabled={!duration}
          aria-label="Position in the video" aria-valuetext={`${clock(time)} of ${clock(duration)}`} style={{ '--seek': duration ? `${(time / duration) * 100}%` : '0%' } as CSSProperties}
          onChange={event => { const value = Number(event.target.value); setTime(value); if (video.current) video.current.currentTime = value; }} /> : <span className="profile-video-spacer" />}
        <span className="profile-video-time">{clock(time)}{duration ? ` / ${clock(duration)}` : ''}</span>
        <button type="button" className="profile-video-button" aria-pressed={muted} aria-label={muted ? 'Unmute' : 'Mute'} data-tip={muted ? 'Unmute' : 'Mute'} onClick={() => setMuted(value => !value)}>
          <Icon name={muted ? 'volume-off' : 'volume'} />
        </button>
      </div>
    </div>
    {error && <p className="field-error" role="alert">{error}</p>}
  </div>;
}
