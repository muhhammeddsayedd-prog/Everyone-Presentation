'use client';

import { useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { m as motion, useReducedMotion } from 'motion/react';
import { Icon } from '../Icon';
import { useFocusTrap } from '../ui/Overlay';
import { ease, seconds } from '../motion/presets';
import { ClaudeMark } from '../claude/ClaudeMark';
import { FLOW_VIDEO_GROUPS, flowVideoPoster, flowVideosFor, type FlowVideo } from './flow-videos';
import { FlowSteps, FlowVideoFrame, formatTime, useFlowVideo } from './FlowVideoPlayer';

/* Help → Video tutorials (owner 2026-12-17): every recorded flow in one place, grouped by where it happens.
   The list picks a recording; the player shows it with its steps, and choosing a step plays from there. */

function Player({ video }: { video: FlowVideo }) {
  const { ref, active, seek } = useFlowVideo(video);
  return <div className="vt-player">
    <FlowVideoFrame video={video} videoRef={ref} autoPlay />
    <div className="vt-player-copy">
      <h3 dir="auto">{video.title}</h3>
      <p>{video.summary}</p>
    </div>
    <FlowSteps video={video} active={active} onSeek={seek} />
  </div>;
}

export function VideoTutorialsDialog({ guest = false, initial, onClose }: { guest?: boolean; initial?: string | null; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null); const closer = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const reduced = useReducedMotion() === true;
  const videos = useMemo(() => flowVideosFor(guest), [guest]);
  const [current, setCurrent] = useState<string>(() => videos.find(video => video.id === initial)?.id ?? videos[0]?.id ?? '');
  const video = videos.find(item => item.id === current) ?? videos[0];
  useFocusTrap(ref, onClose, closer);
  return createPortal(<div className="wg-layer vt-layer" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <motion.div ref={ref} className="vt-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1}
      initial={reduced ? false : { opacity: 0, y: 12, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: seconds.slow, ease: ease.enter }}>
      <header className="vt-head">
        <div><h2 id={titleId}>Video tutorials</h2><p>Short recordings of the Studio at work. Pick a step to jump to it.</p></div>
        <button ref={closer} type="button" className="icon-button" aria-label="Close" onClick={onClose}><Icon name="close" /></button>
      </header>
      <div className="vt-body">
        <nav className="vt-list" aria-label="Tutorials">
          {FLOW_VIDEO_GROUPS.map(group => {
            const items = videos.filter(item => item.group === group.key);
            if (!items.length) return null;
            return <section key={group.key} className="vt-group">
              <h3 className="vt-group-title">{group.key === 'claude' && <ClaudeMark size={14} />}{group.label}</h3>
              <ul>{items.map(item => <li key={item.id}>
                <button type="button" className="vt-item" aria-current={item.id === video?.id ? 'true' : undefined} onClick={() => setCurrent(item.id)}>
                  <img src={flowVideoPoster(item.id)} alt="" loading="lazy" />
                  <span className="vt-item-text"><strong dir="auto">{item.title}</strong><span>{formatTime(item.length)}</span></span>
                </button>
              </li>)}</ul>
            </section>;
          })}
        </nav>
        {video && <Player key={video.id} video={video} />}
      </div>
    </motion.div>
  </div>, document.body);
}
