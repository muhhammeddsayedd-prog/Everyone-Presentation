'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Icon } from '../Icon';
import { GLOSSARY, type GlossaryKey } from '../onboarding/glossary';

/** A small ⓘ beside a heading or a number. Hover or focus shows the explanation after a short pause; a click or tap
 * pins it open; Escape, a second click or a press outside closes it. The text is the button's description, so
 * screen readers hear it with the button. Copy comes from the glossary unless `title`/`body` are given. */
export function InfoTip({ term, title, body, label, className, size }: { term?: GlossaryKey; title?: string; body?: string; label?: string; className?: string;
  /** `small`: a smaller ? and a compact note, for short hints beside headings in dense panels. */ size?: 'small' }) {
  const entry = term ? GLOSSARY[term] : null;
  const heading = title ?? entry?.title ?? '';
  const text = body ?? entry?.body ?? '';
  const id = useId();
  const wrap = useRef<HTMLSpanElement>(null);
  const [pinned, setPinned] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [place, setPlace] = useState<{ top: number; left: number; width: number; above: boolean } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const open = pinned || hovered;
  // Fixed to the viewport beside the button and kept fully on screen (phones included).
  useLayoutEffect(() => {
    if (!open || !wrap.current) { setPlace(null); return; }
    const rect = wrap.current.getBoundingClientRect();
    const width = Math.min(size === 'small' ? 240 : 300, window.innerWidth - 32);
    const above = rect.bottom + 180 > window.innerHeight && rect.top > 200;
    setPlace({ above, top: above ? rect.top - 8 : rect.bottom + 8, left: Math.min(Math.max(16, rect.left - 8), window.innerWidth - width - 16), width });
  }, [open, size]);
  useEffect(() => {
    if (!open) return;
    const close = () => { setPinned(false); setHovered(false); };
    window.addEventListener('scroll', close, true); window.addEventListener('resize', close);
    return () => { window.removeEventListener('scroll', close, true); window.removeEventListener('resize', close); };
  }, [open]);
  useEffect(() => {
    if (!pinned) return;
    const press = (event: PointerEvent) => { if (!wrap.current?.contains(event.target as Node)) setPinned(false); };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') { setPinned(false); setHovered(false); } };
    document.addEventListener('pointerdown', press); document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', press); document.removeEventListener('keydown', key); };
  }, [pinned]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const show = () => { if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(() => setHovered(true), size === 'small' ? 120 : 300); };
  const hide = () => { if (timer.current) clearTimeout(timer.current); setHovered(false); };
  return <span ref={wrap} className={`info-tip${size === 'small' ? ' info-tip-small' : ''}${className ? ` ${className}` : ''}`} data-open={open || undefined}
    onPointerEnter={event => { if (event.pointerType === 'mouse') show(); }} onPointerLeave={event => { if (event.pointerType === 'mouse') hide(); }}>
    <button type="button" className="info-tip-button" aria-label={label ?? `About ${heading}`} aria-describedby={id} aria-expanded={pinned}
      onClick={() => { hide(); setPinned(value => !value); }} onFocus={show} onBlur={() => { hide(); }}
      onKeyDown={event => { if (event.key === 'Escape' && open) { event.stopPropagation(); setPinned(false); hide(); } }}>
      <Icon name={size === 'small' ? 'help' : 'info'} />
    </button>
    <span id={id} role="tooltip" className="info-tip-bubble" hidden={!open} data-above={place?.above || undefined} style={place ? { top: place.top, left: place.left, width: place.width } : undefined}>
      {heading && <strong>{heading}</strong>}<span>{text}</span>
    </span>
  </span>;
}
