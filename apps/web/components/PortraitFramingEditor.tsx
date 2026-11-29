'use client';
import { useId, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { autoFraming, cropRect, FRAMING, type FramingLimit, type Subject } from '../../../packages/templates/versions/1.4.3/framing';
import type { PortraitCrop, PortraitSource } from '../../../packages/domain/src/candidate-types';
import { pictureUrl } from './ProjectPicture';

/** The 1.4.3 portrait slot (Main/Backup and group pages share it): framing previews use exactly this shape and size. */
const SLOT = { width: 464, height: 499 } as const;
const ASPECT = SLOT.width / SLOT.height;
const LIMIT_TEXT: Record<FramingLimit, string> = {
  close: 'The person fills this picture, so it cannot be zoomed out to match the others.',
  low_resolution: 'This picture is small, so it is enlarged only as far as it stays sharp; the face is drawn a little smaller.',
  edge: 'The face is near the edge of the picture, so it cannot be centred like the others.',
};
const round = (value: number, places = 3) => Math.round(value * 10 ** places) / 10 ** places;

export type FramingStatus = 'found' | 'none' | 'pending' | 'unavailable';
/** The crop this person's portrait gets on 1.4.3 slides: the chosen crop, else house framing from the face, else the default focus. */
export function resolvedFraming(natural: readonly [number, number], crop: PortraitCrop | null, subject: Subject | null) {
  if (crop) return { focal: [crop.focal_x, crop.focal_y] as const, zoom: crop.zoom ?? 1, limits: [] as FramingLimit[], mode: 'manual' as const };
  if (subject) return { ...autoFraming(natural, ASPECT, SLOT.height, subject), mode: 'auto' as const };
  return { focal: [0.5, 0.4] as const, zoom: 1, limits: [] as FramingLimit[], mode: 'default' as const };
}

/** Exactly the portrait the slide will show, drawn with the template's own crop rule. */
export function FramedPortrait({ src, natural, focal, zoom, width = SLOT.width / 2, label }: { src: string; natural: readonly [number, number]; focal: readonly [number, number]; zoom: number; width?: number; label?: string }) {
  const crop = cropRect(natural, ASPECT, focal, zoom); const pct = (value: number) => `${round(value * 100, 4)}%`;
  return <div className="framed-portrait" style={{ width, aspectRatio: `${SLOT.width} / ${SLOT.height}` }} role={label ? 'img' : undefined} aria-label={label}>
    <img src={src} alt="" draggable={false} style={{ left: pct(-crop.x / crop.w), top: pct(-crop.y / crop.h), width: pct(natural[0] / crop.w), height: pct(natural[1] / crop.h) }} />
  </div>;
}

/** Framing of a pinned presentation picture for template 1.4.3: automatic (face-based) by default; adjustable by hand
 * with position and zoom; "Use automatic framing" clears the person-specific crop. */
export function PortraitFramingEditor({ assetId, source, crop, subject, status, natural: knownNatural, disabled, onChange }: {
  assetId: string; source: PortraitSource; crop: PortraitCrop | null; subject: Subject | null; status: FramingStatus;
  natural: readonly [number, number] | null; disabled?: boolean; onChange: (crop: PortraitCrop | null) => void;
}) {
  const id = useId(); const [loaded, setLoaded] = useState<readonly [number, number] | null>(null);
  const natural = knownNatural ?? loaded; const src = pictureUrl(assetId, source);
  const drag = useRef<{ x: number; y: number; focal: readonly [number, number] } | null>(null);
  if (!natural) return <div className="framing-editor"><img className="sr-only" src={src} alt="" onLoad={event => setLoaded([event.currentTarget.naturalWidth, event.currentTarget.naturalHeight])} /><p className="small muted">Loading the picture…</p></div>;
  const current = resolvedFraming(natural, crop, subject);
  const manual = current.mode === 'manual';
  const set = (next: Partial<PortraitCrop>) => onChange({ focal_x: round(next.focal_x ?? current.focal[0]), focal_y: round(next.focal_y ?? current.focal[1]), zoom: round(Math.min(FRAMING.maxZoom, Math.max(FRAMING.minZoom, next.zoom ?? current.zoom)), 2) });
  // Dragging moves the picture under the frame: a pointer move of the whole preview width shifts the crop by its width.
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => { if (disabled) return; event.currentTarget.setPointerCapture(event.pointerId); drag.current = { x: event.clientX, y: event.clientY, focal: current.focal }; };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = drag.current; if (!start) return; const box = event.currentTarget.getBoundingClientRect();
    const rect = cropRect(natural, ASPECT, start.focal, current.zoom); const spareX = natural[0] - rect.w; const spareY = natural[1] - rect.h;
    const dx = (event.clientX - start.x) / box.width * rect.w; const dy = (event.clientY - start.y) / box.height * rect.h;
    set({ focal_x: spareX > 0 ? Math.min(1, Math.max(0, start.focal[0] - dx / spareX)) : 0.5, focal_y: spareY > 0 ? Math.min(1, Math.max(0, start.focal[1] - dy / spareY)) : 0.5 });
  };
  const message = manual ? 'Framed by hand for this project.'
    : status === 'found' ? current.limits.length ? null : 'Framed automatically: same face size and eye line as everyone else (template 1.4.3).'
    : status === 'pending' ? 'Finding the face… the default crop is used until then.'
    : status === 'none' ? 'No face was found in this picture, so it uses the default crop. Adjust it by hand, or pin a clearer picture.'
    : 'Automatic framing is not available yet; the default crop is used.';
  return <div className="framing-editor" aria-labelledby={`${id}-title`}>
    <div className="framing-editor-preview"
      onPointerDown={manual ? onPointerDown : undefined} onPointerMove={manual ? onPointerMove : undefined} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}
      data-draggable={manual && !disabled ? '' : undefined}>
      <FramedPortrait src={src} natural={natural} focal={current.focal} zoom={current.zoom} label="Slide portrait preview" />
    </div>
    <div className="stack-sm">
      <p id={`${id}-title`} className="eyebrow">Slide framing</p>
      {message && <p className="small" role="status">{message}</p>}
      {!manual && current.limits.map(limit => <p key={limit} className="small text-warn" role="status">{LIMIT_TEXT[limit]}</p>)}
      {manual && <div className="framing-editor-controls">
        <label className="field-inline" htmlFor={`${id}-zoom`}>Zoom <input id={`${id}-zoom`} type="range" min={FRAMING.minZoom} max={FRAMING.maxZoom} step={0.01} value={current.zoom} disabled={disabled} onChange={event => set({ zoom: Number(event.target.value) })} /><output htmlFor={`${id}-zoom`}>{current.zoom.toFixed(2)}×</output></label>
        <label className="field-inline" htmlFor={`${id}-x`}>Left–right <input id={`${id}-x`} type="range" min={0} max={1} step={0.005} value={current.focal[0]} disabled={disabled} onChange={event => set({ focal_x: Number(event.target.value) })} /></label>
        <label className="field-inline" htmlFor={`${id}-y`}>Up–down <input id={`${id}-y`} type="range" min={0} max={1} step={0.005} value={current.focal[1]} disabled={disabled} onChange={event => set({ focal_y: Number(event.target.value) })} /></label>
        <p className="small muted">Drag the picture to move it.</p>
      </div>}
      <div className="button-row">
        {manual
          ? <button type="button" className="button button-small" disabled={disabled} onClick={() => onChange(null)}>Use automatic framing</button>
          : <button type="button" className="button button-small" disabled={disabled} onClick={() => set({})}>Adjust by hand</button>}
      </div>
    </div>
  </div>;
}
