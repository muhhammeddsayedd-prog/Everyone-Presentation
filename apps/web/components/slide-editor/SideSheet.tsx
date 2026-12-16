'use client';

import { useEffect, useId, useLayoutEffect, useRef, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon, type IconName } from '../Icon';
import { raiseFocusTrap, useFocusTrap } from '../ui/Overlay';
import { InfoTip } from '../ui/InfoTip';
import { emptySheetOrder, sheetDepth, sheetExtraWidth, sheetStack } from './sheet-stack';
import { dockRect, growFrom } from './sheets/sheet-motion';

/** The slide editor's side sheet: a wide paper panel that slides in over the deck. It carries the workspace panel scope
 * (`workspace-frame` + `config-panel`) so the reused step panels keep their full paper design, under an ink header with
 * the mode it belongs to.
 *
 * Sheets stack (owner 2026-12-02): a sheet opened from another opens in front of it; each sheet behind is a little wider,
 * so its edge shows, and a click on it brings it to the front. Every sheet renders into the page body and stays mounted
 * while open, so moving one forward or back keeps its search, scroll and drafts. Escape, the close button or the
 * backdrop closes the sheet in front only; focus stays inside the front sheet.
 *
 * Managed sheets (owner 2026-12-04, `place`): the workspace's panel registry decides the order, and the sheet can be
 * minimized. A minimized sheet stays mounted but hidden and inert, so its drafts and scroll survive; it flies into the
 * dock at the bottom right and grows back from where it is restored. */
/** Close callbacks by sheet, so the shared backdrop closes whichever sheet is in front. */
const closers = new Map<string, () => void>();

export interface SheetPlace {
  /** Position among the open managed sheets, bottom first, and how many are open. */
  index: number; count: number; minimized: boolean;
  /** Flying into the dock right now: inert, and out of the focus trap. */
  leaving?: boolean;
  /** Shown after the title (for example the person's name on a profile), so stacked sheets can be told apart. */
  label?: string | null;
  onRaise: () => void; onMinimize: () => void; onScrim: () => void;
  /** Where a restored sheet grows from (a card in the list or the dock); read once per restore. */
  takeEnterFrom?: () => DOMRect | null;
  /** The sheet element, for live previews in the minimized list. */
  bind?: (element: HTMLElement | null) => void;
}

export function SideSheet({ mode, icon, iconNode, title, description, descriptionTip = false, onClose, children, footer, size = 'wide', place, actions }: {
  mode: string; icon: IconName; title: string; description?: string;
  /** Drawn instead of `icon` when the sheet needs a mark that is not a line icon (the Claude mark, c18). */ iconNode?: ReactNode;
  /** Extra icon buttons in the header, before Minimize (package I: Add to role on a profile). */ actions?: ReactNode;
  /** Show the description as a small ? beside the title instead of a line under the title. */ descriptionTip?: boolean;
  onClose: () => void; children: ReactNode; footer?: ReactNode; size?: 'wide' | 'medium';
  place?: SheetPlace;
}) {
  const box = useRef<HTMLElement>(null); const titleId = useId(); const descriptionId = useId(); const id = useId();
  const managed = Boolean(place);
  const order = useSyncExternalStore(sheetStack.subscribe, sheetStack.snapshot, emptySheetOrder);
  useEffect(() => { if (managed) return; sheetStack.register(id); return () => sheetStack.unregister(id); }, [id, managed]);
  const minimized = Boolean(place?.minimized); const leaving = Boolean(place?.leaving);
  let depth: number; let bottom: boolean; let layerIndex: number; let behindCount: number;
  if (place) {
    depth = minimized ? 0 : Math.max(0, place.count - 1 - place.index); bottom = !minimized && place.index === 0;
    layerIndex = place.index; behindCount = Math.max(0, place.count - 1);
  } else {
    const registered = order.includes(id); depth = registered ? sheetDepth(order, id) : 0; bottom = !registered || order[0] === id;
    layerIndex = registered ? order.indexOf(id) : 0; behindCount = Math.max(0, order.length - 1);
  }
  const front = !minimized && depth === 0;
  useFocusTrap(box, onClose, undefined, managed ? front && !leaving : true);
  useEffect(() => { if (managed) return; closers.set(id, onClose); return () => { closers.delete(id); }; });
  // Unmanaged sheets share one trap stack in mount order; the one brought forward takes it back.
  const wasFront = useRef(true);
  useEffect(() => {
    if (!managed && front && !wasFront.current && box.current) { raiseFocusTrap(box.current); box.current.focus(); }
    wasFront.current = front;
  }, [front, managed]);
  // A restored sheet grows back from where it was shown.
  const wasMinimized = useRef(minimized);
  useLayoutEffect(() => {
    if (wasMinimized.current && !minimized && box.current) growFrom(box.current, place?.takeEnterFrom?.() ?? dockRect());
    wasMinimized.current = minimized;
  }, [minimized, place]);
  const bind = place?.bind;
  useLayoutEffect(() => { bind?.(box.current); return () => bind?.(null); }, [bind]);

  if (typeof document === 'undefined') return null;
  const name = place?.label ? `${title} · ${place.label}` : title;
  // Behind: wider by one step per depth. Room: sheets further back still need their edge on a narrow screen.
  const style = { '--se-depth': depth, '--se-sheet-extra': `${sheetExtraWidth(depth)}px`, '--se-sheet-room': `${sheetExtraWidth(Math.max(0, behindCount - depth))}px` } as CSSProperties;
  // One layer per sheet, ordered by the stack (all below confirm dialogs and popovers).
  const layer = { zIndex: `calc(var(--z-drawer, 400) + ${layerIndex})` } as CSSProperties;
  const scrim = () => {
    if (place) { place.onScrim(); return; }
    const top = sheetStack.snapshot().at(-1); (top ? closers.get(top) ?? onClose : onClose)();
  };
  return createPortal(<div className="se-sheet-layer" style={layer} data-depth={depth} data-front={front || undefined} data-minimized={minimized || undefined} data-leaving={leaving || undefined}>
    {bottom && <div className="se-sheet-scrim" aria-hidden="true" onMouseDown={scrim} />}
    <aside ref={box} tabIndex={-1} style={style} className={`se-sheet se-sheet-${size} workspace-frame${front ? '' : ' is-behind'}${managed ? ' is-managed' : ''}`} role="dialog"
      aria-modal={front || undefined} aria-labelledby={titleId} aria-describedby={description && !descriptionTip ? descriptionId : undefined} aria-hidden={minimized || undefined} inert={minimized || leaving || undefined}
      data-sheet-title={name}>
      <div className="config-panel config-panel-wide se-sheet-panel" inert={!front || undefined}>
        <header className="se-sheet-head">
          <div className="se-sheet-eyebrow"><span className="se-sheet-icon" aria-hidden="true">{iconNode ?? <Icon name={icon} />}</span><span>{mode}</span></div>
          {(() => {
            const heading = <h2 id={titleId}>{title}{place?.label && <span className="se-sheet-title-label"> · {place.label}</span>}</h2>;
            return description && descriptionTip
              ? <div className="se-sheet-title-row">{heading}<InfoTip size="small" className="se-sheet-tip" body={description} label={`About ${title}`} /></div>
              : heading;
          })()}
          {description && !descriptionTip && <p id={descriptionId}>{description}</p>}
          <div className="se-sheet-controls">
            {actions}
            {place && <button type="button" className="se-sheet-minimize" aria-label={`Minimize ${name}`} title="Minimize: keep it in the panels list at the bottom right" onClick={() => { if (!leaving) place.onMinimize(); }}>
              <Icon name="minus" /></button>}
            <button type="button" className="se-sheet-close" aria-label="Close" onClick={onClose}><Icon name="close" /><span>Close</span></button>
          </div>
        </header>
        <div className="config-panel-body se-sheet-body"><div className="step-reveal se-sheet-content">{children}</div></div>
        {footer && <footer className="config-panel-foot se-sheet-foot">{footer}</footer>}
      </div>
      {!front && !minimized && <button type="button" className="se-sheet-raise" aria-label={`Show ${name}`} onClick={() => (place ? place.onRaise() : sheetStack.raise(id))}><span className="se-sheet-raise-label">{name}</span></button>}
    </aside>
  </div>, document.body);
}
