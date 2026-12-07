'use client';

import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { FRAMING, type FramingLimit } from '../../../../packages/templates/versions/1.4.4/framing';
import type { PortraitCrop, WorkspaceCandidate } from '../../../../packages/domain/src/candidate-types';
import { api, ApiError, errorMessage, mutation } from '../api';
import { Icon } from '../Icon';
import { pictureUrl } from '../ProjectPicture';
import { useToast } from '../ui/Toast';
import { framingSubject } from '../workspace/usePortraitFraming';
import { useWorkspaceDraft } from '../workspace/WorkspaceDraftProvider';
import { draftKey } from '../workspace/draft-review';
import { listAll } from './casting-ops';
import { useCommands } from './commands';
import { FrameSaver, sameCrop, type FrameSaveRow, type FrameSaveState } from './frame-autosave';
import { dragFocal, imageTransform, resolveFrame, slotOfPhoto, stepZoom, toCrop, zoomAround } from './frame-geometry';
import type { Rect } from './hit-map';
import { framingUndo } from './picture-commands';

const LIMIT_TEXT: Record<FramingLimit, string> = {
  close: 'The person fills this picture, so it cannot be zoomed out to match the others.',
  low_resolution: 'This picture is small, so it is enlarged only as far as it stays sharp.',
  edge: 'The face is near the edge of the picture, so it cannot be centred like the others.',
};
const box = (rect: Rect): CSSProperties => ({ left: rect.x, top: rect.y, width: rect.w, height: rect.h });
const encode = encodeURIComponent;
const BAR_WIDTH = 600; const BAR_HEIGHT = 44;
/** Hold − or + to keep zooming: the first repeat after this delay, then one step per interval. */
const HOLD_DELAY = 380; const HOLD_EVERY = 70;
/** Edits closer together than this are one step of the editor's own undo. */
const UNDO_GAP = 450;

/** Framing a person's picture inside its frame on the slide (owner 2026-12-03; package C 2026-12-07). The picture is
 * drawn with the deck's own crop rule, so what is shown is what prints. Drag to move it, scroll or pinch to zoom (never
 * past the whole picture), Auto returns to the house framing. Every change shows at once (a transform on the original
 * picture, at most one render per frame) and saves by itself in the background; clicking outside, Escape, Done or
 * opening something else saves and closes. One framing session is one Undo in the slide history. */
export interface ShownPicture { asset_id: string; source: NonNullable<WorkspaceCandidate['portrait_source']>; pinned: boolean }
/** The picture the slide draws for a person: the pinned project picture, else the first chosen video frame (the deck's
 * own fallback). Null when the slide shows the silhouette. Framing an unpinned frame pins it with its first save. */
export function shownPicture(pool: WorkspaceCandidate, frames: readonly { asset_id: string }[], placeholder: boolean | undefined): ShownPicture | null {
  if (pool.media_selection_state === 'intentionally_empty') return null;
  if (pool.portrait_asset_id && pool.portrait_source) return { asset_id: pool.portrait_asset_id, source: pool.portrait_source, pinned: true };
  const first = frames[0]; return first && !placeholder ? { asset_id: first.asset_id, source: 'frame', pinned: false } : null;
}

export function FrameMode({ photo, stage, pool, picture, name, onDone, onReplace }: {
  photo: Rect; stage: { width: number; height: number }; pool: WorkspaceCandidate; picture: ShownPicture;
  name: string; onDone: () => void; onReplace: () => void;
}) {
  const draft = useWorkspaceDraft()!; const commands = useCommands(); const toast = useToast(); const statusId = useId();
  const state = draft.source?.portraitSubjects?.find(item => item.asset_id === picture.asset_id);
  const subject = framingSubject(state);
  const [loaded, setLoaded] = useState<readonly [number, number] | null>(null); const [ready, setReady] = useState(false);
  const natural = state && state.width > 0 && state.height > 0 ? [state.width, state.height] as const : loaded;
  const [opened] = useState<PortraitCrop | null>(() => picture.pinned ? pool.portrait_crop ?? null : null);
  const [crop, setCrop] = useState<PortraitCrop | null>(opened);
  // Discrete changes (buttons, keys, undo) glide; drags, wheel and the slider follow the pointer exactly.
  const [animate, setAnimate] = useState(false);
  const [save, setSave] = useState<{ state: FrameSaveState; message: string }>({ state: 'idle', message: '' });
  const frame = useRef<HTMLDivElement>(null); const dock = useRef<HTMLDivElement>(null);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ focal: readonly [number, number]; zoom: number; x: number; y: number; spread: number | null } | null>(null);
  const src = pictureUrl(picture.asset_id, picture.source);
  const aspect = photo.w / photo.h; const slot = slotOfPhoto(photo, stage.width);
  const editable = commands.canWrite;
  const current = natural ? resolveFrame(natural, crop, subject, slot) : null;
  const manual = current?.mode === 'manual';

  // One autosave per opened editor. The row version comes from the last write, so no save re-reads the cast list.
  const [saver] = useState(() => new FrameSaver({ rowVersion: pool.row_version, assetId: picture.asset_id, source: picture.source, pinned: picture.pinned, crop: opened }, {
    patch: async body => (await api<FrameSaveRow>(`/api/v1/workspace-candidates/${encode(pool.id)}`, { ...mutation('PATCH', body), signal: AbortSignal.timeout(30000) })).data,
    reread: async () => (await listAll<WorkspaceCandidate>(`/api/v1/workspaces/${encode(pool.workspace_id)}/candidates`)).find(row => row.id === pool.id) ?? null,
    isConflict: reason => reason instanceof ApiError && reason.status === 409,
    describe: reason => reason instanceof ApiError && reason.status === 409 ? 'this picture was changed elsewhere.' : errorMessage(reason),
    onState: (next, message) => setSave({ state: next, message }),
  }));

  // The latest framing and inputs, ahead of React: handlers read them so several events within one frame never lose a step.
  const live = useRef<PortraitCrop | null>(opened); const frameRequest = useRef<number | null>(null);
  const inputs = useRef({ natural, subject, slot, aspect, editable, onDone });
  useEffect(() => { inputs.current = { natural, subject, slot, aspect, editable, onDone }; });
  const resolved = useCallback(() => { const { natural: size, subject: face, slot: cell } = inputs.current; return size ? resolveFrame(size, live.current, face, cell) : null; }, []);

  // Editor undo (Ctrl/Cmd+Z, Shift or Ctrl+Y for redo): one step per gesture or burst of keys.
  const past = useRef<(PortraitCrop | null)[]>([]); const future = useRef<(PortraitCrop | null)[]>([]); const lastMark = useRef(0);
  const checkpoint = useCallback((force = false) => {
    const now = Date.now(); const burst = !force && now - lastMark.current < UNDO_GAP; lastMark.current = now; if (burst) return;
    const top = past.current[past.current.length - 1];
    if (!past.current.length || !sameCrop(top ?? null, live.current)) past.current.push(live.current);
    if (past.current.length > 50) past.current.shift(); future.current = [];
  }, []);
  /** Shows a framing: discrete changes at once with a glide, pointer and wheel moves on the next animation frame, and the
   * slider ('now') in its own event, because a controlled range input must get its new value before React restores it. */
  function apply(next: PortraitCrop | null, glide: boolean | 'now') {
    live.current = next; saver.change(next);
    if (glide === 'now') { if (frameRequest.current !== null) { cancelAnimationFrame(frameRequest.current); frameRequest.current = null; } setAnimate(false); setCrop(next); return; }
    if (glide) {
      if (frameRequest.current !== null) { cancelAnimationFrame(frameRequest.current); frameRequest.current = null; }
      setAnimate(true); setCrop(next); return;
    }
    setAnimate(false);
    if (frameRequest.current === null) frameRequest.current = requestAnimationFrame(() => { frameRequest.current = null; setCrop(live.current); });
  }
  const setFrame = (focal: readonly [number, number], zoom: number, glide: boolean | 'now' = false) => apply(toCrop(focal, zoom), glide);

  useEffect(() => { frame.current?.focus(); }, []);
  useEffect(() => () => { if (frameRequest.current !== null) cancelAnimationFrame(frameRequest.current); }, []);
  // Wheel zoom needs a non-passive listener; it calls the latest handler through a ref.
  const wheel = useRef<(event: WheelEvent) => void>(() => undefined);
  useEffect(() => { wheel.current = event => {
    const element = frame.current; const size = inputs.current.natural; const now = resolved(); if (!element || !size || !now || !inputs.current.editable) return;
    event.preventDefault(); checkpoint(); const rect = element.getBoundingClientRect();
    const anchor = [(event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height] as const;
    const next = zoomAround(size, inputs.current.aspect, now.focal, now.zoom, now.zoom * Math.exp(-event.deltaY * 0.0015), anchor);
    setFrame(next.focal, next.zoom);
  }; });
  useEffect(() => {
    const element = frame.current; if (!element) return;
    const listener = (event: WheelEvent) => wheel.current(event);
    element.addEventListener('wheel', listener, { passive: false });
    return () => element.removeEventListener('wheel', listener);
  }, []);

  // The picture appears only once it is decoded, so it is never seen at a wrong size or half painted.
  function decoded(img: HTMLImageElement) {
    if (!(state && state.width > 0)) setLoaded([img.naturalWidth, img.naturalHeight]);
    void img.decode().catch(() => undefined).then(() => setReady(true));
  }

  // Closing in any way (Done, Escape, outside click, another panel, the person or slide changing) saves what is pending.
  const leaving = useRef<'replace' | null>(null);
  const session = useRef({ draft, commands, toast, pool, name, picture });
  useEffect(() => { session.current = { draft, commands, toast, pool, name, picture }; });
  useEffect(() => () => {
    const { draft: preview, commands: history, toast: say, pool: row, name: who, picture: shown } = session.current;
    if (!saver.changed) { saver.cancel(); return; }
    // The slide shows the new framing at once and keeps it until the saved row is read again (no flash back).
    const keys = [draftKey.portraitCrop(row.id), ...(saver.pinnedAtOpen ? [] : [draftKey.portraitPin(row.id)])];
    if (leaving.current !== 'replace') {
      preview.setDraft(keys[0], saver.crop);
      if (!saver.pinnedAtOpen) preview.setDraft(draftKey.portraitPin(row.id), { asset_id: shown.asset_id, source: shown.source });
    }
    void saver.flush().then(ok => {
      if (ok) history.record({ label: `Framing for ${who}`, done: saver.crop ? `${who}’s picture is framed by hand in this project.` : `${who}’s picture uses automatic framing again.`, undo: framingUndo(row, saver.pinnedAtOpen) });
      else say({ message: `The framing for ${who} could not be saved. The slide shows the last saved framing.`, tone: 'error', timeout: 10000 });
      preview.refresh(); for (const key of keys) preview.clearDraft(key);
    });
  }, [saver]);
  // A press anywhere outside the frame and its bar (the dimmed slide, a panel, the page) saves and closes.
  useEffect(() => {
    function outside(event: PointerEvent) {
      const target = event.target instanceof Element ? event.target : null; if (!target) return;
      if (frame.current?.contains(target) || dock.current?.contains(target) || target.closest('[role="dialog"], .toast, .toast-region')) return;
      inputs.current.onDone();
    }
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  }, []);

  const spread = () => { const [a, b] = [...pointers.current.values()]; return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : null; };
  function down(event: ReactPointerEvent<HTMLDivElement>) {
    const now = resolved(); if (!now || !editable) return; event.currentTarget.setPointerCapture(event.pointerId);
    if (pointers.current.size === 0) checkpoint(true);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    gesture.current = { focal: now.focal, zoom: now.zoom, x: event.clientX, y: event.clientY, spread: spread() };
  }
  function move(event: ReactPointerEvent<HTMLDivElement>) {
    const start = gesture.current; if (!start || !natural || !pointers.current.has(event.pointerId)) return;
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const rect = event.currentTarget.getBoundingClientRect(); const now = spread();
    if (start.spread && now) { setFrame(start.focal, start.zoom * now / start.spread); return; }
    setFrame(dragFocal(natural, aspect, start.focal, start.zoom, event.clientX - start.x, event.clientY - start.y, { w: rect.width, h: rect.height }), start.zoom);
  }
  function up(event: ReactPointerEvent<HTMLDivElement>) {
    pointers.current.delete(event.pointerId); const rest = [...pointers.current.values()][0]; const now = resolved();
    gesture.current = rest && now ? { focal: now.focal, zoom: now.zoom, x: rest.x, y: rest.y, spread: null } : null;
  }
  function zoomTo(value: number, glide: boolean | 'now' = false) { const now = resolved(); if (!now || !natural) return; const next = zoomAround(natural, aspect, now.focal, now.zoom, value); setFrame(next.focal, next.zoom, glide); }
  /** One − or + step; false once the limit is reached (stops a held button). */
  function step(direction: 1 | -1): boolean {
    const now = resolved(); if (!now || !editable) return false;
    const next = stepZoom(now.zoom, direction); if (next === now.zoom) return false;
    zoomTo(next, true); return direction > 0 ? next < FRAMING.maxZoom : next > FRAMING.minZoom;
  }
  function travel(direction: -1 | 1) {
    const from = direction < 0 ? past.current : future.current; const to = direction < 0 ? future.current : past.current;
    const target = from.pop(); if (target === undefined) return; to.push(live.current); lastMark.current = 0; apply(target, true);
  }
  function keys(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onDone(); return; }
    if ((event.metaKey || event.ctrlKey) && ['z', 'Z', 'y'].includes(event.key)) {
      if (!editable) return; event.preventDefault(); event.stopPropagation(); travel(event.key === 'y' || event.shiftKey ? 1 : -1); return;
    }
    const now = resolved(); if (!now || !editable) return;
    if (event.key === '+' || event.key === '=') { event.preventDefault(); checkpoint(); step(1); return; }
    if (event.key === '-' || event.key === '_') { event.preventDefault(); checkpoint(); step(-1); return; }
    if (event.target !== frame.current) return;
    if (event.key === 'Enter') { event.preventDefault(); onDone(); return; }
    const delta = event.shiftKey ? 0.05 : 0.01;
    const nudge: Record<string, [number, number]> = { ArrowLeft: [-delta, 0], ArrowRight: [delta, 0], ArrowUp: [0, -delta], ArrowDown: [0, delta] };
    if (nudge[event.key]) { event.preventDefault(); checkpoint(); setFrame([now.focal[0] + nudge[event.key][0], now.focal[1] + nudge[event.key][1]], now.zoom, true); }
  }
  async function replace() { leaving.current = 'replace'; await saver.flush(); onReplace(); }

  const whole = !current || current.zoom <= FRAMING.minZoom + 1e-3; const full = !current || current.zoom >= FRAMING.maxZoom - 1e-3;
  const message = !current ? 'Loading the picture…'
    : manual ? 'Framed by hand for this project. Drag to move, scroll or pinch to zoom. Changes save by themselves.'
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
  const drawn = natural && current ? imageTransform(natural, aspect, current.focal, current.zoom) : undefined;
  return <div className="se-frame-mode" onKeyDown={keys}>
    {scrim.map((rect, n) => <div key={n} className="se-frame-scrim" style={box(rect)} aria-hidden="true" />)}
    <div ref={frame} className="se-frame-window" style={box(photo)} tabIndex={0} role="group" aria-roledescription="picture frame" aria-describedby={statusId}
      aria-label={`Picture of ${name} in its frame. Drag to move, scroll to zoom; arrow keys move, plus and minus zoom, Control+Z undoes. Changes save by themselves; Enter or Escape closes`}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      <img src={src} alt="" draggable={false} decoding="async" data-ready={ready && drawn ? '' : undefined} data-animate={animate ? '' : undefined}
        style={drawn} ref={img => { if (img && !ready && img.complete && img.naturalWidth > 0 && !loaded) decoded(img); }}
        onLoad={event => decoded(event.currentTarget)} onTransitionEnd={() => setAnimate(false)} />
      <span className="se-frame-guide" aria-hidden="true" />
    </div>
    <div ref={dock} className="se-frame-dock" data-side={below ? 'below' : 'above'} style={dockStyle}>
    <div className="se-frame-bar" role="toolbar" aria-label={`Framing for ${name}`}>
      <div className="se-toolbar-group" role="group" aria-label="Framing">
        <button type="button" className="se-tool" aria-pressed={!manual} disabled={!editable || !current} title="Same face size and eye line as everyone else" onClick={() => { checkpoint(true); apply(null, true); }}>Auto</button>
        <button type="button" className="se-tool" aria-pressed={manual} disabled={!editable || !current} title="Move and zoom by hand" onClick={() => { if (current && !manual) { checkpoint(true); setFrame(current.focal, current.zoom); } }}>By hand</button>
      </div>
      <span className="se-toolbar-sep" aria-hidden="true" />
      <ZoomStep direction={-1} disabled={!editable || whole} label={whole ? 'Zoom out: this is the whole picture' : 'Zoom out'} title={whole ? 'This is the whole picture' : 'Zoom out (−)'} onStep={step} onStart={() => checkpoint(true)} />
      <input className="se-frame-zoom" type="range" aria-label="Zoom" min={FRAMING.minZoom} max={FRAMING.maxZoom} step={0.05} value={current?.zoom ?? 1} disabled={!editable || !current}
        onPointerDown={() => checkpoint(true)} onKeyDown={() => checkpoint()} onChange={event => zoomTo(Number(event.target.value), 'now')} />
      <ZoomStep direction={1} disabled={!editable || full} label="Zoom in" title="Zoom in (+)" onStep={step} onStart={() => checkpoint(true)} />
      <output className="se-frame-value" aria-label="Zoom level">{(current?.zoom ?? 1).toFixed(2)}×</output>
      <span className="se-toolbar-sep" aria-hidden="true" />
      <button type="button" className="se-tool" disabled={!editable} onClick={() => void replace()}><Icon name="image" />Replace</button>
      <button type="button" className="se-tool se-tool-icon" aria-label="Reset to how it was when opened" title="Reset to how it was when opened" disabled={!editable || sameCrop(crop, opened)}
        onClick={() => { checkpoint(true); apply(opened, true); }}><Icon name="refresh" /></button>
      <span className="se-bar-spacer" />
      <SaveState state={save.state} message={save.message} onRetry={() => void saver.retry()} />
      <button type="button" className="se-tool se-tool-save" onClick={onDone}><Icon name="check" />Done</button>
    </div>
    <p id={statusId} className="se-frame-status" role="status">
      {save.state === 'error' ? <span className="se-frame-limit">Couldn’t save: {save.message}</span> : <>{message}{!manual && current?.limits.map(limit => <span key={limit} className="se-frame-limit"> {LIMIT_TEXT[limit]}</span>)}</>}
    </p>
    </div>
  </div>;
}

/** Saving… / Saved / Couldn’t save · Retry, beside Done. */
function SaveState({ state, message, onRetry }: { state: FrameSaveState; message: string; onRetry: () => void }) {
  if (state === 'error') return <button type="button" className="se-tool se-frame-save is-error" title={message} onClick={onRetry}><Icon name="alert" />Couldn’t save · Retry</button>;
  return <span className="se-frame-save" data-state={state} aria-live="polite">{state === 'saving' ? 'Saving…' : state === 'saved' ? <><Icon name="check" />Saved</> : ''}</span>;
}

/** − or + at the ends of the zoom slider: a real button; each press is one 5% step and holding it keeps stepping. */
function ZoomStep({ direction, disabled, label, title, onStep, onStart }: { direction: 1 | -1; disabled: boolean; label: string; title: string; onStep: (direction: 1 | -1) => boolean; onStart: () => void }) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null); const pressed = useRef(false);
  const stop = useCallback(() => { if (timer.current !== null) { clearTimeout(timer.current); timer.current = null; } }, []);
  useEffect(() => { if (disabled) stop(); }, [disabled, stop]);
  useEffect(() => { window.addEventListener('pointerup', stop); window.addEventListener('blur', stop); return () => { stop(); window.removeEventListener('pointerup', stop); window.removeEventListener('blur', stop); }; }, [stop]);
  return <button type="button" className="se-tool se-tool-icon se-frame-step" aria-label={label} title={title} disabled={disabled}
    onPointerDown={event => {
      if (event.button !== 0) return; event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId); pressed.current = true; onStart(); stop();
      if (!onStep(direction)) return;
      const repeat = () => { timer.current = onStep(direction) ? setTimeout(repeat, HOLD_EVERY) : null; };
      timer.current = setTimeout(repeat, HOLD_DELAY);
    }}
    onPointerUp={stop} onPointerCancel={stop} onLostPointerCapture={stop}
    // Keyboard presses (Enter, Space) arrive as clicks only; a pointer press has already stepped.
    onClick={() => { if (pressed.current) { pressed.current = false; return; } onStart(); onStep(direction); }}>
    <Icon name={direction > 0 ? 'plus' : 'minus'} />
  </button>;
}
