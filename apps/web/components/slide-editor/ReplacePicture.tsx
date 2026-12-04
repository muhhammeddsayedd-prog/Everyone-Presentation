'use client';

import { useEffect, useId, useRef, useState } from 'react';
import type { CandidateMedia, PortraitSource, WorkspaceCandidate } from '../../../../packages/domain/src/candidate-types';
import { api, ApiError, errorMessage, mutation } from '../api';
import { readCandidateMedia } from '../candidate-pages';
import { Icon } from '../Icon';
import { pictureUrl } from '../ProjectPicture';
import { useWorkspaceDraft } from '../workspace/WorkspaceDraftProvider';
import { useCommands } from './commands';
import { clock, frameAt, parseSecond } from './frame-geometry';
import { pinPicture } from './picture-commands';
import { SideSheet, type SheetPlace } from './SideSheet';

interface Photo { id: string; position: number; cover: boolean; asset_id: string; thumb_asset_id: string }
interface Playback { url: string; expires_at: string }
interface Job { id: string; status: string; error?: { code?: string; message?: string } | null; frame_extraction?: { extracted_count: number; unavailable_timestamps_ms: number[]; warnings: string[] } | null }
const encode = encodeURIComponent;
const ACTIVE = ['queued', 'running', 'waiting_for_input'];
const wait = (ms: number, signal: AbortSignal) => new Promise<void>((done, fail) => { const timer = setTimeout(done, ms); signal.addEventListener('abort', () => { clearTimeout(timer); fail(signal.reason); }, { once: true }); });

/** Replace a person's picture for this project, from the slide (owner 2026-12-03): a frame or archive photo already on
 * their profile, or a frame taken at the exact second chosen in their video. The new picture starts with automatic
 * framing; `onPinned` hands back to framing on the slide. Nothing is changed until a picture is chosen. */
export function ReplacePicture({ pool, name, onClose, onPinned, place }: { pool: WorkspaceCandidate; name: string; onClose: () => void; onPinned: () => void; place?: SheetPlace }) {
  const [tab, setTab] = useState<'profile' | 'video'>('profile');
  const [media, setMedia] = useState<CandidateMedia[] | null>(null); const [photos, setPhotos] = useState<Photo[] | null>(null); const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const draft = useWorkspaceDraft(); const commands = useCommands();
  useEffect(() => {
    const controller = new AbortController();
    readCandidateMedia(pool.candidate_id, { signal: controller.signal }).then(result => setMedia(result.data)).catch(reason => { if (!controller.signal.aborted) { setMedia([]); setError(errorMessage(reason)); } });
    api<Photo[]>(`/api/v1/candidates/${encode(pool.candidate_id)}/photos`, { signal: controller.signal }).then(result => setPhotos(Array.isArray(result.data) ? result.data : [])).catch(() => { if (!controller.signal.aborted) setPhotos([]); });
    return () => controller.abort();
  }, [pool.candidate_id, reload]);
  async function pin(assetId: string, source: PortraitSource) {
    if (pool.portrait_asset_id === assetId && pool.portrait_source === source) { onPinned(); return; }
    const ok = await commands.run(pinPicture(pool, assetId, source, name));
    if (ok) { draft?.refreshFraming(); draft?.refresh(true); onPinned(); }
  }
  const busy = commands.busy || !commands.canWrite;
  return <SideSheet mode="Picture" icon="image" title={`Replace picture · ${name}`} description="For this project only. The Cast Library keeps its own pictures. A new picture starts with automatic framing." onClose={onClose} place={place}>
    <div className="se-replace">
      <div className="segmented" role="tablist" aria-label="Where the picture comes from">
        <button type="button" role="tab" aria-selected={tab === 'profile'} aria-pressed={tab === 'profile'} onClick={() => setTab('profile')}><Icon name="image" />From profile</button>
        <button type="button" role="tab" aria-selected={tab === 'video'} aria-pressed={tab === 'video'} onClick={() => setTab('video')}><Icon name="film" />From video</button>
      </div>
      {error && <p className="small text-warn" role="alert">{error}</p>}
      {tab === 'profile' ? <ProfilePictures pool={pool} media={media} photos={photos} busy={busy} onPick={(asset, source) => void pin(asset, source)} />
        : <VideoFrame pool={pool} media={media} busy={busy} onTaken={async asset => { setReload(value => value + 1); await pin(asset, 'frame'); }} />}
    </div>
  </SideSheet>;
}

function ProfilePictures({ pool, media, photos, busy, onPick }: { pool: WorkspaceCandidate; media: CandidateMedia[] | null; photos: Photo[] | null; busy: boolean; onPick: (asset: string, source: PortraitSource) => void }) {
  if (!media || !photos) return <p className="small muted" role="status">Loading the profile’s pictures…</p>;
  const frames = media.flatMap((item, n) => item.available_frames.map(frame => ({ asset: frame.asset_id, label: `${media.length > 1 ? `Introduction ${n + 1} · ` : ''}${clock(frame.timestamp_ms)}` })));
  const chosen = (asset: string, source: PortraitSource) => pool.portrait_asset_id === asset && pool.portrait_source === source;
  if (!frames.length && !photos.length) return <p className="small muted">This profile has no frames or archive photos yet. Take a frame from the video, or upload under People &amp; uploads.</p>;
  return <>
    {photos.length > 0 && <section aria-label="Archive photos"><p className="se-band-label">Archive photos</p>
      <ul className="se-frames se-frames-wide">{photos.map(photo => <li key={photo.id}><button type="button" className="se-frame" aria-pressed={chosen(photo.asset_id, 'photo')} disabled={busy}
        aria-label={`${chosen(photo.asset_id, 'photo') ? 'Current picture: ' : 'Use '}archive photo ${photo.position}${photo.cover ? ' (cover)' : ''}`} onClick={() => onPick(photo.asset_id, 'photo')}>
        <img src={pictureUrl(photo.thumb_asset_id, 'photo')} alt="" loading="lazy" /></button><span className="se-frame-label">Photo {photo.position}{photo.cover ? ' · cover' : ''}</span></li>)}</ul></section>}
    {frames.length > 0 && <section aria-label="Video frames"><p className="se-band-label">Video frames</p>
      <ul className="se-frames se-frames-wide">{frames.map(frame => <li key={frame.asset}><button type="button" className="se-frame" aria-pressed={chosen(frame.asset, 'frame')} disabled={busy}
        aria-label={`${chosen(frame.asset, 'frame') ? 'Current picture: ' : 'Use '}frame at ${frame.label}`} onClick={() => onPick(frame.asset, 'frame')}>
        <img src={pictureUrl(frame.asset, 'frame')} alt="" loading="lazy" /></button><span className="se-frame-label">{frame.label}</span></li>)}</ul></section>}
  </>;
}

/** Pick the exact second in the person's video; the worker takes that real frame (frame_extract), then it is pinned. */
function VideoFrame({ pool, media, busy, onTaken }: { pool: WorkspaceCandidate; media: CandidateMedia[] | null; busy: boolean; onTaken: (asset: string) => Promise<void> }) {
  const [chosen, setChosen] = useState<string | null>(null); const [opened, setOpened] = useState<{ asset: string; url?: string; error?: string } | null>(null);
  const [time, setTime] = useState(0); const [duration, setDuration] = useState<number | null>(null); const [typed, setTyped] = useState('');
  const [state, setState] = useState<'idle' | 'taking' | 'error'>('idle'); const [message, setMessage] = useState(''); const [jobId, setJobId] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement>(null); const intents = useRef(new Map<string, RequestInit>()); const request = useRef<AbortController | null>(null); const inputId = useId();
  const intro = media?.find(item => item.id === chosen) ?? media?.[0] ?? null;
  useEffect(() => () => request.current?.abort(), []);
  // One playback link per introduction (the browser-friendly preview when there is one; it keeps the original's timeline).
  const playable = intro ? intro.preview_asset_id ?? intro.source_asset_id : null;
  useEffect(() => {
    if (!playable) return; const controller = new AbortController();
    api<Playback>(`/api/v1/media/${encode(playable)}/playback`, { ...mutation('POST'), signal: controller.signal })
      .then(result => setOpened({ asset: playable, url: result.data.url }))
      .catch(reason => { if (!controller.signal.aborted) setOpened({ asset: playable, error: `The video could not be opened. ${errorMessage(reason)}` }); });
    return () => controller.abort();
  }, [playable]);
  const link = opened && opened.asset === playable ? opened : null; const playback = link?.url ? { url: link.url } : null;
  if (!media) return <p className="small muted" role="status">Loading the videos…</p>;
  if (!media.length || !intro) return <p className="small muted">This person has no video in the Cast Library. Upload an introduction under People &amp; uploads.</p>;
  const ms = Math.round(time * 1000);
  const seek = (seconds: number) => { const player = video.current; if (!player) return; player.pause(); const end = duration ?? player.duration; player.currentTime = Math.max(0, Number.isFinite(end) ? Math.min(seconds, end) : seconds); setTime(player.currentTime); };
  async function take() {
    if (!intro) return; const at = ms; if (at >= 1_800_000) { setState('error'); setMessage('Frames can be taken from the first 30 minutes of a video.'); return; }
    // A frame already taken at this moment is used as it is.
    const existing = frameAt(intro.available_frames, intro.source_asset_id, at, 40); if (existing) { await onTaken(existing.asset_id); return; }
    request.current?.abort(); const controller = new AbortController(); request.current = controller;
    setState('taking'); setMessage(`Taking the frame at ${clock(at)}…`); setJobId(null);
    // The same moment of the same video keeps its Idempotency-Key, so asking again never takes it twice.
    const key = `${intro.id}:${at}`; const init = intents.current.get(key) ?? mutation('POST', { source_asset_id: intro.source_asset_id, timestamps_ms: [at] }); intents.current.set(key, init);
    try {
      const asset = await takeFrame(pool.candidate_id, intro, at, init, controller.signal, setJobId, () => intents.current.delete(key));
      setState('idle'); setMessage(''); await onTaken(asset);
    } catch (reason) {
      if (controller.signal.aborted) return;
      setState('error'); setMessage(reason instanceof ApiError ? `The frame could not be taken. ${errorMessage(reason)} The current picture is kept.` : errorMessage(reason));
    }
  }
  const typedMs = typed.trim() ? parseSecond(typed) : null;
  const shownMessage = message || link?.error || '';
  return <div className="se-video">
    {media.length > 1 && <div className="segmented" role="group" aria-label="Introduction">{media.map((item, n) => <button key={item.id} type="button" aria-pressed={item.id === intro.id} disabled={state === 'taking'} onClick={() => { setChosen(item.id); setTime(0); setDuration(null); setMessage(''); setState('idle'); }}>Introduction {n + 1}</button>)}</div>}
    <div className="se-video-player">{playback ? <video ref={video} controls preload="metadata" playsInline src={playback.url} aria-label="Introduction video"
      onTimeUpdate={event => setTime(event.currentTarget.currentTime)} onSeeked={event => setTime(event.currentTarget.currentTime)} onLoadedMetadata={event => setDuration(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : null)}
      onError={() => { setState('error'); setMessage('The video could not play. Close and open this again for a fresh link.'); }} />
      : <p className="small muted" role="status">{link?.error ? 'The video is not available.' : 'Opening the video…'}</p>}</div>
    <div className="se-video-controls">
      <output className="se-video-time" aria-live="off" aria-label="Chosen moment">{clock(ms)}{duration ? <span className="muted"> / {clock(duration * 1000)}</span> : null}</output>
      <div className="se-video-steps" role="group" aria-label="Step through the video">
        <button type="button" className="button button-small button-quiet" disabled={!playback} aria-label="Back one second" onClick={() => seek(time - 1)}>−1 s</button>
        <button type="button" className="button button-small button-quiet" disabled={!playback} aria-label="Back a tenth of a second" onClick={() => seek(time - 0.1)}>−0.1</button>
        <button type="button" className="button button-small button-quiet" disabled={!playback} aria-label="Forward a tenth of a second" onClick={() => seek(time + 0.1)}>+0.1</button>
        <button type="button" className="button button-small button-quiet" disabled={!playback} aria-label="Forward one second" onClick={() => seek(time + 1)}>+1 s</button>
      </div>
      <form className="se-video-go" onSubmit={event => { event.preventDefault(); if (typedMs !== null) seek(typedMs / 1000); }}>
        <label htmlFor={inputId} className="small muted">Go to second</label>
        <input id={inputId} inputMode="decimal" value={typed} placeholder="12.4" maxLength={12} disabled={!playback} aria-invalid={typed.trim() !== '' && typedMs === null} onChange={event => setTyped(event.target.value)} />
        <button type="submit" className="button button-small" disabled={!playback || typedMs === null}>Go</button>
      </form>
    </div>
    <div className="se-pop-actions">
      <button type="button" className="button button-primary" disabled={!playback || busy || state === 'taking'} onClick={() => void take()}><Icon name="image" />{state === 'taking' ? 'Taking the frame…' : `Use this frame (${clock(ms)})`}</button>
    </div>
    {shownMessage && <p className={`small ${state === 'error' || link?.error ? 'text-warn' : 'muted'}`} role={state === 'error' || link?.error ? 'alert' : 'status'}>{shownMessage}{jobId && state === 'error' && <> <a href={`/processing?job=${encode(jobId)}`}>Open the job</a></>}</p>}
    <p className="small muted">The frame is taken from the original video at this exact moment and added to the profile’s frames.</p>
  </div>;
}

/** Takes one real frame at `at` ms (frame_extract on the worker), waits for it (at most three minutes) and finds it on
 * the profile. Throws with a message for people when it cannot; nothing is pinned here. */
async function takeFrame(candidateId: string, intro: CandidateMedia, at: number, init: RequestInit, signal: AbortSignal, onJob: (id: string) => void, forget: () => void): Promise<string> {
  const accepted = (await api<{ job_id: string; status: string }>(`/api/v1/candidate-media/${encode(intro.id)}/frames/extract`, { ...init, signal })).data;
  onJob(accepted.job_id); let job: Job = { id: accepted.job_id, status: accepted.status }; const started = Date.now();
  while (ACTIVE.includes(job.status)) {
    if (Date.now() - started > 180_000) throw new Error('The frame is taking longer than expected. Check the job under Processing; the current picture is kept.');
    await wait(2000, signal); job = (await api<Job>(`/api/v1/jobs/${encode(job.id)}`, { signal })).data;
  }
  if (job.status !== 'succeeded') { forget(); throw new Error(`The frame could not be taken${job.error?.message ? `: ${job.error.message}` : '.'} The current picture is kept.`); }
  if (!job.frame_extraction) job = (await api<Job>(`/api/v1/jobs/${encode(job.id)}`, { signal })).data;
  if (job.frame_extraction?.unavailable_timestamps_ms.includes(at)) throw new Error(`The video has no usable frame at ${clock(at)}. Try a moment nearby; the current picture is kept.`);
  const fresh = (await readCandidateMedia(candidateId, { signal })).data.find(item => item.id === intro.id);
  const frame = fresh ? frameAt(fresh.available_frames, intro.source_asset_id, at) : null;
  if (!frame) throw new Error(`The frame at ${clock(at)} was taken but is not on the profile yet. Open From profile in a moment; the current picture is kept.`);
  return frame.asset_id;
}
