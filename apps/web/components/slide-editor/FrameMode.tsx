'use client';

import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { FRAMING, type FramingLimit } from '../../../../packages/templates/versions/1.4.4/framing';
import type { PortraitCrop, WorkspaceCandidate } from '../../../../packages/domain/src/candidate-types';
import { Icon } from '../Icon';
import { pictureUrl } from '../ProjectPicture';
import { framingSubject } from '../workspace/usePortraitFraming';
import { useWorkspaceDraft } from '../workspace/WorkspaceDraftProvider';
import { draftKey } from '../workspace/draft-review';
import { useCommands } from './commands';
import { dragFocal, imageStyle, resolveFrame, slotOfPhoto, toCrop, zoomAround } from './frame-geometry';
import type { Rect } from './hit-map';
import { frameCommand, pinPicture } from './picture-commands';

const LIMIT_TEXT: Record<FramingLimit, string> = {
  close: 'The person fills this picture, so it cannot be zoomed out to match the others.',
  low_resolution: 'This picture is small, so it is enlarged only as far as it stays sharp.',
  edge: 'The face is near the edge of the picture, so it cannot be centred like the others.',
};
const same = (a: PortraitCrop | null, b: PortraitCrop | null) => JSON.stringify(a) === JSON.stringify(b);
const box = (rect: Rect): CSSProperties => ({ left: rect.x, top: rect.y, width: rect.w, height: rect.h });
const BAR_WIDTH = 600; const BAR_HEIGHT = 44;

/** Framing a person's picture inside its frame on the slide (owner 2026-12-03). The picture is drawn with the deck's own
 * crop rule, so what is shown is what prints. Drag to move it, scroll or pinch to zoom (never past the whole picture),
 * Auto returns to the house framing. Save writes the crop for this project (with Undo); Cancel or Escape leaves it. */
export interface ShownPicture { asset_id: string; source: NonNullable<WorkspaceCandidate['portrait_source']>; pinned: boolean }
/** The picture the slide draws for a person: the pinned project picture, else the first chosen video frame (the deck's
 * own fallback). Null when the slide shows the silhouette. Framing an unpinned frame pins it on Save. */
export function shownPicture(pool: WorkspaceCandidate, frames: readonly { asset_id: string }[], placeholder: boolean | undefined): ShownPicture | null {
  if (pool.media_selection_state === 'intentionally_empty') return null;
  if (pool.portrait_asset_id && pool.portrait_source) return { asset_id: pool.portrait_asset_id, source: pool.portrait_source, pinned: true };
  const first = frames[0]; return first && !placeholder ? { asset_id: first.asset_id, source: 'frame', pinned: false } : null;
}

export function FrameMode({ photo, stage, pool, picture, name, onDone, onReplace }: {
  photo: Rect; stage: { width: number; height: number }; pool: WorkspaceCandidate; picture: ShownPicture;
  name: string; onDone: () => void; onReplace: () => void;
}) {
  const draft = useWorkspaceDraft()!; const commands = useCommands(); const statusId = useId();
  const state = draft.source?.portraitSubjects?.find(item => item.asset_id === picture.asset_id);
  const subject = framingSubject(state);
  const [loaded, setLoaded] = useState<readonly [number, number] | null>(null);
  const natural = state && state.width > 0 && state.height > 0 ? [state.width, state.height] as const : loaded;
  const saved = picture.pinned ? pool.portrait_crop ?? null : null; const [crop, setCrop] = useState<PortraitCrop | null>(saved);
  const frame = useRef<HTMLDivElement>(null); const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ focal: readonly [number, number]; zoom: number; x: number; y: number; spread: number | null } | null>(null);
  const src = pictureUrl(picture.asset_id, picture.source);
  const aspect = photo.w / photo.h; const slot = slotOfPhoto(photo, stage.width);
  const current = natural ? resolveFrame(natural, crop, subject, slot) : null;
  const manual = current?.mode === 'manual';
  const editable = commands.canWrite;
  // Refs keep the wheel handler (a native, non-passive listener) on the latest framing.
  const latest = useRef({ natural, current, aspect, editable });
  useEffect(() => { latest.current = { natural, current, aspect, editable }; });
  const setFrame = (focal: readonly [number, number], zoom: number) => setCrop(toCrop(focal, zoom));
  useEffect(() => { frame.current?.focus(); }, []);
  useEffect(() => {
    const element = frame.current; if (!element) return;
    function wheel(event: WheelEvent) {
      const { natural: size, current: now, aspect: ratio, editable: can } = latest.current; if (!size || !now || !can) return;
      event.preventDefault(); const rect = element!.getBoundingClientRect();
      const anchor = [(event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height] as const;
      const next = zoomAround(size, ratio, now.focal, now.zoom, now.zoom * Math.exp(-event.deltaY * 0.0015), anchor);
      setCrop(toCrop(next.focal, next.zoom));
    }
    element.addEventListener('wheel', wheel, { passive: false });
    return () => element.removeEventListener('wheel', wheel);
  }, []);

  function save() {
    if (same(crop, saved)) { onDone(); return; }
    if (!picture.pinned) { onDone(); void commands.run(pinPicture(pool, picture.asset_id, picture.source, name, crop)); return; }
    const key = draftKey.portraitCrop(pool.id); draft.setDraft(key, crop); onDone();
    void commands.run(frameCommand(pool, crop, name)).finally(() => draft.clearDraft(key));
  }
  const spread = () => { const [a, b] = [...pointers.current.values()]; return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : null; };
  function down(event: ReactPointerEvent<HTMLDivElement>) {
    if (!current || !editable) return; event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    gesture.current = { focal: current.focal, zoom: current.zoom, x: event.clientX, y: event.clientY, spread: spread() };
  }
  function move(event: ReactPointerEvent<HTMLDivElement>) {
    const start = gesture.current; if (!start || !natural || !pointers.current.has(event.pointerId)) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const rect = event.currentTarget.getBoundingClientRect(); const now = spread();
    if (start.spread && now) { setFrame(start.focal, start.zoom * now / start.spread); return; }
    setFrame(dragFocal(natural, aspect, start.focal, start.zoom, event.clientX - start.x, event.clientY - start.y, { w: rect.width, h: rect.height }), start.zoom);
  }
  function up(event: ReactPointerEvent<HTMLDivElement>) {
    pointers.current.delete(event.pointerId); const rest = [...pointers.current.values()][0];
    gesture.current = rest && current ? { focal: current.focal, zoom: current.zoom, x: rest.x, y: rest.y, spread: null } : null;
  }
  function keys(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onDone(); return; }
    if (event.target !== frame.current || !current || !natural || !editable) return;
    if (event.key === 'Enter') { event.preventDefault(); save(); return; }
    const step = event.shiftKey ? 0.05 : 0.01;
    const nudge: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (nudge[event.key]) { event.preventDefault(); setFrame([current.focal[0] + nudge[event.key][0], current.focal[1] + nudge[event.key][1]], current.zoom); return; }
    if (event.key === '+' || event.key === '=') { event.preventDefault(); zoomBy(1.1); }
    if (event.key === '-' || event.key === '_') { event.preventDefault(); zoomBy(1 / 1.1); }
  }
  function zoomBy(factor: number) { if (!current || !natural) return; const next = zoomAround(natural, aspect, current.focal, current.zoom, current.zoom * factor); setFrame(next.focal, next.zoom); }
  function zoomTo(value: number) { if (!current || !natural) return; const next = zoomAround(natural, aspect, current.focal, current.zoom, value); setFrame(next.focal, next.zoom); }

  const whole = !current || current.zoom <= FRAMING.minZoom + 1e-3;
  const message = !current ? 'Loading the picture…'
    : manual ? 'Framed by hand for this project. Drag to move, scroll or pinch to zoom.'
    : state?.status === 'found' ? current.limits.length ? null : 'Automatic framing: same face size and eye line as everyone else. Drag or zoom to adjust by hand.'
    : state?.status === 'pending' ? 'Finding the face… Drag or zoom to frame it by hand now.'
    : state?.status === 'none' ? 'No face was found in this picture. Drag or zoom to frame it by hand, or replace the picture.'
    : 'Automatic framing is not available for this picture yet. Drag or zoom to frame it by hand.';
  // The bar sits under the picture when there is room, else above it (the status line grows away from the picture).
  const below = photo.y + photo.h + 12 + BAR_HEIGHT * 2 <= stage.height || photo.y - 12 - BAR_HEIGHT < 0;
  const left = Math.max(0, Math.min(photo.x + photo.w / 2 - BAR_WIDTH / 2, stage.width - BAR_WIDTH));
  const dockStyle: CSSProperties = below ? { left, top: photo.y + photo.h + 12, width: BAR_WIDTH } : { left, bottom: `calc(100% - ${photo.y - 12}px)`, width: BAR_WIDTH };
  const scrim = [{ x: 0, y: 0, w: stage.width, h: photo.y }, { x: 0, y: photo.y + photo.h, w: stage.width, h: Math.max(0, stage.height - photo.y - photo.h) },
    { x: 0, y: photo.y, w: photo.x, h: photo.h }, { x: photo.x + photo.w, y: photo.y, w: Math.max(0, stage.width - photo.x - photo.w), h: photo.h }];
  return <div className="se-frame-mode" onKeyDown={keys}>
    {scrim.map((rect, n) => <div key={n} className="se-frame-scrim" style={box(rect)} aria-hidden="true" />)}
    <div ref={frame} className="se-frame-window" style={box(photo)} tabIndex={0} role="group" aria-roledescription="picture frame" aria-describedby={statusId}
      aria-label={`Picture of ${name} in its frame. Drag to move, scroll to zoom; arrow keys move, plus and minus zoom, Enter saves, Escape cancels`}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      {natural && current ? <img src={src} alt="" draggable={false} style={imageStyle(natural, aspect, current.focal, current.zoom)} />
        : <img className="se-frame-probe" src={src} alt="" onLoad={event => setLoaded([event.currentTarget.naturalWidth, event.currentTarget.naturalHeight])} />}
      <span className="se-frame-guide" aria-hidden="true" />
    </div>
    <div className="se-frame-dock" data-side={below ? 'below' : 'above'} style={dockStyle}>
    <div className="se-frame-bar" role="toolbar" aria-label={`Framing for ${name}`}>
      <div className="se-toolbar-group" role="group" aria-label="Framing">
        <button type="button" className="se-tool" aria-pressed={!manual} disabled={!editable || !current} title="Same face size and eye line as everyone else" onClick={() => setCrop(null)}>Auto</button>
        <button type="button" className="se-tool" aria-pressed={manual} disabled={!editable || !current} title="Move and zoom by hand" onClick={() => { if (current && !manual) setFrame(current.focal, current.zoom); }}>By hand</button>
      </div>
      <span className="se-toolbar-sep" aria-hidden="true" />
      <button type="button" className="se-tool se-tool-icon" aria-label={whole ? 'Zoom out: this is the whole picture' : 'Zoom out'} title={whole ? 'This is the whole picture' : 'Zoom out'} disabled={!editable || whole} onClick={() => zoomBy(1 / 1.15)}><Icon name="minus" /></button>
      <input className="se-frame-zoom" type="range" aria-label="Zoom" min={FRAMING.minZoom} max={FRAMING.maxZoom} step={0.01} value={current?.zoom ?? 1} disabled={!editable || !current} onChange={event => zoomTo(Number(event.target.value))} />
      <button type="button" className="se-tool se-tool-icon" aria-label="Zoom in" title="Zoom in" disabled={!editable || !current || current.zoom >= FRAMING.maxZoom - 1e-3} onClick={() => zoomBy(1.15)}><Icon name="plus" /></button>
      <output className="se-frame-value" aria-label="Zoom level">{(current?.zoom ?? 1).toFixed(2)}×</output>
      <span className="se-toolbar-sep" aria-hidden="true" />
      <button type="button" className="se-tool" disabled={!editable} onClick={onReplace}><Icon name="image" />Replace</button>
      <span className="se-bar-spacer" />
      <button type="button" className="se-tool" onClick={onDone}>Cancel</button>
      <button type="button" className="se-tool se-tool-save" disabled={!editable || !current} onClick={save}><Icon name="check" />Save</button>
    </div>
    <p id={statusId} className="se-frame-status" role="status">
      {message}{!manual && current?.limits.map(limit => <span key={limit} className="se-frame-limit"> {LIMIT_TEXT[limit]}</span>)}
    </p>
    </div>
  </div>;
}
