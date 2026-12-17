'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { useReducedMotion } from 'motion/react';
import { Icon } from '../Icon';
import { flowVideoPoster, flowVideoSrc, type FlowVideo } from './flow-videos';

/* A screen recording of a real flow with its steps (owner 2026-12-17: recordings instead of motion graphics).
   The step list follows the video: the step on screen is marked, and choosing a step plays from there.
   Recordings have no sound. Autoplay is muted and off under reduced motion, where the controls are the way in. */

export function useFlowVideo(video: FlowVideo) {
  const ref = useRef<HTMLVideoElement>(null);
  const [active, setActive] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const sync = () => {
      let current = 0;
      video.chapters.forEach((chapter, index) => { if (element.currentTime + 0.05 >= chapter.at) current = index; });
      setActive(current);
    };
    sync();
    element.addEventListener('timeupdate', sync);
    element.addEventListener('seeked', sync);
    return () => { element.removeEventListener('timeupdate', sync); element.removeEventListener('seeked', sync); };
  }, [video]);
  const seek = useCallback((index: number) => {
    const element = ref.current; const chapter = video.chapters[index];
    if (!element || !chapter) return;
    element.currentTime = chapter.at; setActive(index);
    void element.play().catch(() => undefined);
  }, [video]);
  return { ref, active, seek };
}

export function FlowVideoFrame({ video, videoRef, autoPlay = false, loop = false }: {
  video: FlowVideo; videoRef: RefObject<HTMLVideoElement | null>; autoPlay?: boolean; loop?: boolean;
}) {
  const reduced = useReducedMotion() === true;
  return <div className="fv-frame">
    <video key={video.id} ref={videoRef} className="fv-video" src={flowVideoSrc(video.id)} poster={flowVideoPoster(video.id)} controls playsInline muted
      preload={autoPlay && !reduced ? 'auto' : 'metadata'} autoPlay={autoPlay && !reduced} loop={loop} aria-label={`Screen recording: ${video.title}`} />
  </div>;
}

export function FlowSteps({ video, active, onSeek, label }: { video: FlowVideo; active: number; onSeek: (index: number) => void; label?: string }) {
  return <ol className="fv-steps" aria-label={label ?? `Steps in ${video.title}`}>
    {video.chapters.map((chapter, index) => <li key={`${chapter.at}-${chapter.label}`} data-active={index === active || undefined}>
      <button type="button" onClick={() => onSeek(index)} aria-current={index === active ? 'step' : undefined}>
        <span className="fv-step-num" aria-hidden="true">{index + 1}</span>
        <span className="fv-step-label" dir="auto">{chapter.label}</span>
        <span className="fv-step-time">{formatTime(chapter.at)}</span>
        <Icon name="play" />
      </button>
    </li>)}
  </ol>;
}

/** Video and steps together: side by side when there is room (`layout="side"`), else the steps under the video. */
export function FlowVideoPlayer({ video, autoPlay = false, loop = false, layout = 'stack' }: { video: FlowVideo; autoPlay?: boolean; loop?: boolean; layout?: 'stack' | 'side' }) {
  const { ref, active, seek } = useFlowVideo(video);
  return <div className="fv" data-layout={layout}>
    <FlowVideoFrame video={video} videoRef={ref} autoPlay={autoPlay} loop={loop} />
    <FlowSteps video={video} active={active} onSeek={seek} />
  </div>;
}

export function formatTime(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}
