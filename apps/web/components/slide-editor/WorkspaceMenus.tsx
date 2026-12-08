'use client';

import { AnimatePresence, m as motion, useReducedMotion } from 'motion/react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon, type IconName } from '../Icon';
import ClickSpark from '../motion/bits/ClickSpark';
import Magnet from '../motion/bits/Magnet';
import { motionAllowed } from '../motion/motion';
import { ease, list, listItem, seconds, settle } from '../motion/presets';
import GlareHover from '../ui/GlareHover';
import { useFocusTrap } from '../ui/Overlay';
import { useThemed } from '../theme/theme';

/* The workspace bar's two menus (owner 2026-12-04, sketch "cleaning UI workspace"): the header band is gone, and its
 * buttons live in two popups beside Slide / All pages. "Project settings" holds People & uploads, Brief & sources and
 * Project & logos; "Share" holds the version, Generate, Download, the review link and guest feedback.
 * Motion (scoped owner exception, see motion/README.md): the popup grows out of its button (scale + clip + blur), its
 * tiles stagger in, a glare sweeps a tile on hover, the buttons have a small magnetic pull and Generate sparks.
 * Under reduced motion all of it is off and the popup simply appears. */

/* Sparks and glare follow the theme: light stars and screen-blended glare on dark, deep greens and ink on light. */
const SPARKS = { dark: ['#00cd6d', '#7cf0b4', '#ffffff'], light: ['#176e45', '#00b460', '#0b0b0c'] };
const GAP = 10;

interface Place { top: number; right: number; maxHeight: number }

/** An icon button in the slide bar that opens an anchored popup. */
export function BarMenu({ icon, label, popupLabel, title, dot, dotLabel, className, triggerClassName = 'se-bar-tool', glyph, children }: {
  icon: IconName; label: string; /** The popup's own name (defaults to the button's). */ popupLabel?: string; title?: string; dot?: boolean; dotLabel?: string; className?: string;
  /** The button's class (the slide bar's tool by default) and, optionally, a drawn glyph in place of the icon. */
  triggerClassName?: string; glyph?: ReactNode;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const still = useReducedMotion() === true;
  const close = useCallback(() => setOpen(false), []);
  return <span className={`bar-menu${className ? ` ${className}` : ''}`}>
    <Magnet wrapperClassName="bar-menu-magnet" innerClassName="bar-menu-magnet-inner" padding={24} magnetStrength={5} maxOffset={5} disabled={still}>
      <button ref={trigger} type="button" className={triggerClassName} aria-label={dot && dotLabel ? `${label}, ${dotLabel}` : label} title={title ?? label} aria-haspopup="dialog" aria-expanded={open}
        data-open={open || undefined} onClick={() => setOpen(value => !value)}>
        {glyph ?? <Icon name={icon} />}
        {dot && <span className="se-bar-tool-dot" aria-hidden="true" />}
      </button>
    </Magnet>
    <AnimatePresence>{open && <BarPopover key="popover" label={popupLabel ?? label} trigger={trigger} onClose={close}>{children(close)}</BarPopover>}</AnimatePresence>
  </span>;
}

function BarPopover({ label, trigger, onClose, children }: { label: string; trigger: React.RefObject<HTMLButtonElement | null>; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const [place, setPlace] = useState<Place | null>(null);
  useFocusTrap(box, onClose);
  // Under the button, right edges aligned, inside the window.
  useLayoutEffect(() => {
    const measure = () => {
      const anchor = trigger.current?.getBoundingClientRect(); if (!anchor) return;
      // clientWidth, not innerWidth: the layout viewport without a scrollbar or a wider-than-window page (phones).
      const viewWidth = document.documentElement.clientWidth || window.innerWidth;
      const viewHeight = document.documentElement.clientHeight || window.innerHeight;
      const top = anchor.bottom + GAP; const width = Math.min(380, viewWidth - 16);
      // Right edges aligned with the button, but never past the window's left edge (phones).
      const right = Math.max(8, Math.min(Math.max(8, viewWidth - anchor.right), viewWidth - width - 8));
      setPlace({ top, right, maxHeight: Math.max(240, viewHeight - top - 12) });
    };
    measure(); window.addEventListener('resize', measure); window.addEventListener('scroll', measure, true);
    return () => { window.removeEventListener('resize', measure); window.removeEventListener('scroll', measure, true); };
  }, [trigger]);
  // A click outside closes it (the button toggles on its own; another dialog it opened does not count).
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; });
  useEffect(() => {
    function pointerdown(event: PointerEvent) {
      const target = event.target as Element | null; if (!target || box.current?.contains(target) || trigger.current?.contains(target)) return;
      if (target.closest?.('[role="dialog"], [role="alertdialog"]')) return;
      closeRef.current();
    }
    document.addEventListener('pointerdown', pointerdown, true);
    return () => document.removeEventListener('pointerdown', pointerdown, true);
  }, [trigger]);
  if (typeof document === 'undefined') return null;
  const hidden = reduced ? { opacity: 1 } : { opacity: 0, scale: 0.86, y: -8, filter: 'blur(10px)', clipPath: 'inset(0% 0% 100% 40% round 22px)' };
  const shown = { opacity: 1, scale: 1, y: 0, filter: 'blur(0px)', clipPath: 'inset(0% 0% 0% 0% round 22px)' };
  return createPortal(<motion.div ref={box} role="dialog" aria-label={label} tabIndex={-1} className="bar-popover"
    style={{ top: place?.top ?? -9999, right: place?.right ?? 0, maxHeight: place?.maxHeight, transformOrigin: 'top right' }}
    initial={hidden} animate={reduced ? { opacity: 1 } : shown}
    exit={reduced ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, scale: 0.94, y: -4, filter: 'blur(6px)', transition: { duration: seconds.fast, ease: ease.exit } }}
    transition={reduced ? { duration: 0 } : { ...settle, filter: { duration: seconds.slow, ease: ease.enter }, opacity: { duration: seconds.base, ease: ease.enter } }}>
    <motion.div className="bar-popover-body" variants={list} initial={reduced ? false : 'hidden'} animate="shown">{children}</motion.div>
  </motion.div>, document.body);
}

/** A row inside a popup that rises in with its siblings. */
export function PopItem({ children, className }: { children: ReactNode; className?: string }) {
  return <motion.div className={className} variants={listItem}>{children}</motion.div>;
}

/** A large action tile: icon, title, one line. A glare sweeps across it on hover or keyboard focus. */
export function PopTile({ icon, title, description, onSelect, disabled, tone, spark }: {
  icon: IconName; title: string; description: string; onSelect: () => void; disabled?: boolean; tone?: 'primary'; spark?: boolean;
}) {
  const still = useReducedMotion() === true;
  const sparks = useThemed(SPARKS);
  const glare = useThemed({ dark: { color: tone === 'primary' ? '#ffffff' : '#00cd6d', opacity: tone === 'primary' ? 0.5 : 0.28, blend: tone === 'primary' ? 'soft-light' as const : 'screen' as const },
    light: { color: tone === 'primary' ? '#ffffff' : '#176e45', opacity: tone === 'primary' ? 0.42 : 0.16, blend: tone === 'primary' ? 'soft-light' as const : 'multiply' as const } });
  const button = <button type="button" className="bar-tile" data-tone={tone} disabled={disabled} onClick={onSelect}>
    <span className="bar-tile-icon" aria-hidden="true"><Icon name={icon} /></span>
    <span className="bar-tile-text"><b>{title}</b><span>{description}</span></span>
    <Icon name="chevron-right" className="bar-tile-go" />
  </button>;
  return <PopItem className="bar-tile-wrap">
    <GlareHover className="bar-tile-glare" width="100%" borderRadius="16px" glareColor={glare.color} glareOpacity={glare.opacity}
      glareSize={60} rimGlint={false} blendMode={glare.blend}>
      {spark ? <ClickSpark sparkColor={sparks} disabled={still || disabled} sparkCount={12} sparkRadius={40} sparkSize={14} shape="star" ring>{button}</ClickSpark> : button}
    </GlareHover>
  </PopItem>;
}

/** Runs an action after a short beat when motion is on, so a click effect (spark) is seen before the popup closes. */
export function afterBeat(action: () => void) {
  if (motionAllowed()) window.setTimeout(action, 180); else action();
}
