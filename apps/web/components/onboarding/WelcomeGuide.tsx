'use client';

import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { m as motion, AnimatePresence, useReducedMotion } from 'motion/react';
import { Icon, type IconName } from '../Icon';
import { useFocusTrap } from '../ui/Overlay';
import { ease, seconds } from '../motion/presets';

/* The welcome guide: four short steps on the first sign-in (and from Help → Welcome guide). Skip is always one
   press away; finishing or skipping records it so it does not open again on its own. */

const FLOW: { icon: IconName; label: string; text: string }[] = [
  { icon: 'projects', label: 'Project', text: 'Open a central project' },
  { icon: 'file', label: 'Brief', text: 'Specs become roles and slots' },
  { icon: 'people', label: 'Cast', text: 'Upload or pick people' },
  { icon: 'slides', label: 'Presentation', text: 'Generate a saved version' },
  { icon: 'share', label: 'Share', text: 'Send a guest review link' },
];

function StepWelcome({ name }: { name: string }) {
  return <div className="wg-visual wg-visual-welcome" aria-hidden="true">
    <div className="wg-cover"><img src="/brand/everyone-wordmark-black.png" alt="" /><strong>{name}&rsquo;s first presentation.</strong><span>Casting · Shortlist</span></div>
    <div className="wg-cover wg-cover-back" /><div className="wg-cover wg-cover-back wg-cover-back-2" />
  </div>;
}

function StepFlow() {
  return <ol className="wg-flow">{FLOW.map((item, index) => <li key={item.label} style={{ '--i': index } as CSSProperties}>
    <span className="wg-flow-icon" aria-hidden="true"><Icon name={item.icon} /></span><strong>{item.label}</strong><span>{item.text}</span>
  </li>)}</ol>;
}

function StepLanes() {
  return <div className="wg-lanes" aria-hidden="true">
    <div className="wg-lane wg-lane-shortlist"><span>Selection</span>
      <div className="wg-lane wg-lane-selection"><span>Shortlist</span>
        <div className="wg-lane wg-lane-final"><span>Final</span></div>
      </div>
    </div>
  </div>;
}

function StepClaude() {
  return <div className="wg-visual wg-visual-claude" aria-hidden="true">
    <span className="wg-node">You</span><span className="wg-wire" /><span className="wg-node wg-node-studio">Studio</span><span className="wg-wire" /><span className="wg-node">Claude</span>
  </div>;
}

export function WelcomeGuide({ name, onClose }: { name: string; onClose: (completed: boolean) => void }) {
  const steps = [
    { kicker: 'Welcome', title: `Welcome to Presentation Studio, ${name}.`, body: 'Turn casting material into clear presentations your clients can review. Here is how it works, in under a minute.', visual: <StepWelcome name={name} /> },
    { kicker: 'How it works', title: 'From a brief to a shared presentation', body: 'Every presentation follows the same five steps. Missing facts and open slots are fine: the Studio shows them as Not provided and Pending, never invented.', visual: <StepFlow /> },
    { kicker: 'One cast, three presentations', title: 'Selection, Shortlist and Final', body: 'Place people once. The Selection shows everyone placed. Star someone to add them to the Shortlist, and star them again to push them to Final, where each person is Main or Backup.', visual: <StepLanes /> },
    { kicker: 'Working with Claude', title: 'Claude can do it with you', body: 'Everything here is also available to Claude through the Studio connector, acting as you with your permissions and never more. Ready prompts are under ? › Claude prompts.', visual: <StepClaude /> },
  ];
  const [index, setIndex] = useState(0);
  const [direction, setDirection] = useState(1);
  const ref = useRef<HTMLDivElement>(null); const primary = useRef<HTMLButtonElement>(null);
  const titleId = useId(); const bodyId = useId();
  const reduced = useReducedMotion() === true;
  useFocusTrap(ref, () => onClose(false), primary);
  useEffect(() => { primary.current?.focus(); }, [index]);
  const step = steps[index]; const last = index === steps.length - 1;
  const go = (next: number) => { setDirection(next > index ? 1 : -1); setIndex(next); };
  return createPortal(<div className="wg-layer">
    <motion.div ref={ref} className="wg-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={bodyId} tabIndex={-1}
      initial={reduced ? false : { opacity: 0, y: 12, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ duration: seconds.slow, ease: ease.enter }}>
      <div className="wg-stage">
        <AnimatePresence mode="wait" initial={false} custom={direction}>
          <motion.div key={index} className="wg-stage-in" custom={direction}
            initial={reduced ? false : { opacity: 0, x: 24 * direction }} animate={{ opacity: 1, x: 0 }} exit={reduced ? undefined : { opacity: 0, x: -24 * direction }}
            transition={{ duration: seconds.base, ease: ease.standard }}>{step.visual}</motion.div>
        </AnimatePresence>
      </div>
      <div className="wg-copy">
        <p className="wg-kicker">{step.kicker}</p>
        <h2 id={titleId} dir="auto">{step.title}</h2>
        <p id={bodyId}>{step.body}</p>
        <div className="wg-foot">
          <div className="wg-dots" role="group" aria-label="Guide steps">{steps.map((item, n) => <button key={item.kicker} type="button" aria-label={`Step ${n + 1} of ${steps.length}: ${item.kicker}`} aria-current={n === index ? 'step' : undefined} onClick={() => go(n)} />)}</div>
          <div className="wg-actions">
            {index === 0 ? <button type="button" className="button button-quiet" onClick={() => onClose(false)}>Skip</button> : <button type="button" className="button button-quiet" onClick={() => go(index - 1)}>Back</button>}
            <button ref={primary} type="button" className="button button-primary" onClick={() => last ? onClose(true) : go(index + 1)}>{last ? 'Start working' : 'Next'}<Icon name="arrow" /></button>
          </div>
        </div>
      </div>
    </motion.div>
  </div>, document.body);
}
