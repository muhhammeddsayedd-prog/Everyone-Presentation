'use client';

import { useEffect, useId, useRef, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon, type IconName } from '../Icon';
import { raiseFocusTrap, useFocusTrap } from '../ui/Overlay';
import { emptySheetOrder, sheetDepth, sheetExtraWidth, sheetStack } from './sheet-stack';

/** The slide editor's side sheet: a wide paper panel that slides in over the deck. It carries the workspace panel scope
 * (`workspace-frame` + `config-panel`) so the reused step panels keep their full paper design, under an ink header with
 * the mode it belongs to.
 *
 * Sheets stack (owner 2026-12-02): a sheet opened from another opens in front of it; each sheet behind is a little wider,
 * so its edge shows, and a click on it brings it to the front. Every sheet renders into the page body and stays mounted
 * while open, so moving one forward or back keeps its search, scroll and drafts. Escape, the close button or the
 * backdrop closes the sheet in front only; focus stays inside the front sheet. */
/** Close callbacks by sheet, so the shared backdrop closes whichever sheet is in front. */
const closers = new Map<string, () => void>();

export function SideSheet({ mode, icon, title, description, onClose, children, footer, size = 'wide' }: {
  mode: string; icon: IconName; title: string; description?: string; onClose: () => void; children: ReactNode; footer?: ReactNode; size?: 'wide' | 'medium';
}) {
  const box = useRef<HTMLElement>(null); const titleId = useId(); const descriptionId = useId(); const id = useId();
  const order = useSyncExternalStore(sheetStack.subscribe, sheetStack.snapshot, emptySheetOrder);
  useEffect(() => { sheetStack.register(id); return () => sheetStack.unregister(id); }, [id]);
  useFocusTrap(box, onClose);
  useEffect(() => { closers.set(id, onClose); return () => { closers.delete(id); }; });
  const registered = order.includes(id); const depth = registered ? sheetDepth(order, id) : 0; const front = depth === 0;
  const bottom = !registered || order[0] === id;
  const wasFront = useRef(true);
  useEffect(() => {
    if (front && !wasFront.current && box.current) { raiseFocusTrap(box.current); box.current.focus(); }
    wasFront.current = front;
  }, [front]);
  if (typeof document === 'undefined') return null;
  // Behind: wider by one step per depth. Room: sheets further back still need their edge on a narrow screen.
  const style = { '--se-depth': depth, '--se-sheet-extra': `${sheetExtraWidth(depth)}px`, '--se-sheet-room': `${sheetExtraWidth(Math.max(0, order.length - 1 - depth))}px` } as CSSProperties;
  // One layer per sheet, ordered by the stack (all below confirm dialogs and popovers).
  const layer = { zIndex: `calc(var(--z-drawer, 400) + ${registered ? order.indexOf(id) : 0})` } as CSSProperties;
  return createPortal(<div className="se-sheet-layer" style={layer} data-depth={depth} data-front={front || undefined}>
    {bottom && <div className="se-sheet-scrim" aria-hidden="true" onMouseDown={() => { const top = sheetStack.snapshot().at(-1); (top ? closers.get(top) ?? onClose : onClose)(); }} />}
    <aside ref={box} tabIndex={-1} style={style} className={`se-sheet se-sheet-${size} workspace-frame${front ? '' : ' is-behind'}`} role="dialog" aria-modal={front || undefined} aria-labelledby={titleId} aria-describedby={description ? descriptionId : undefined}>
      <div className="config-panel config-panel-wide se-sheet-panel" inert={!front || undefined}>
        <header className="se-sheet-head">
          <div className="se-sheet-eyebrow"><span className="se-sheet-icon" aria-hidden="true"><Icon name={icon} /></span><span>{mode}</span></div>
          <h2 id={titleId}>{title}</h2>
          {description && <p id={descriptionId}>{description}</p>}
          <button type="button" className="se-sheet-close" aria-label="Close" onClick={onClose}><Icon name="close" /><span>Close</span></button>
        </header>
        <div className="config-panel-body se-sheet-body"><div className="step-reveal se-sheet-content">{children}</div></div>
        {footer && <footer className="config-panel-foot se-sheet-foot">{footer}</footer>}
      </div>
      {!front && <button type="button" className="se-sheet-raise" aria-label={`Show ${title}`} onClick={() => sheetStack.raise(id)}><span className="se-sheet-raise-label">{title}</span></button>}
    </aside>
  </div>, document.body);
}
