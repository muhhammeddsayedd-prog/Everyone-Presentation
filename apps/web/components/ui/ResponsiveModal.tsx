'use client';

import { useId, useRef, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../Icon';
import { useExitMotion } from '../motion/motion';
import { useFocusTrap } from './Overlay';

/* Responsive modal (package H). One dialog that adapts to the window:
   - laptop and up: centred, at most 90% of the window height (`size` caps the width: sm 440, md 640, lg 880);
   - phone (< 600px): a full-screen sheet; alert dialogs (confirms) become a bottom sheet instead.
   The header (title, optional actions, close) and the footer stay fixed; only the body scrolls. The footer keeps
   clear of the phone's home indicator. Entry motion uses transform and opacity only, and none under reduced motion.

   <ResponsiveModal title="Invite people" onClose={close} size="md"
     footer={<><button className="button" onClick={close}>Cancel</button><button className="button button-primary">Invite</button></>}>
     …form…
   </ResponsiveModal>
*/

export type ModalSize = 'sm' | 'md' | 'lg';
export interface ResponsiveModalProps {
  title: string; description?: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode;
  /** Controls beside the title (a breadcrumb toggle, a help button). */
  headerActions?: ReactNode; size?: ModalSize; role?: 'dialog' | 'alertdialog';
  /** While busy the dialog cannot be closed (a request is in flight). */
  busy?: boolean; initialFocus?: RefObject<HTMLElement | null>; closeLabel?: string; className?: string;
  /** Pressing the backdrop closes the dialog (default true; alert dialogs never close this way). */
  dismissOnBackdrop?: boolean;
}

export function ResponsiveModal({ title, description, onClose, children, footer, headerActions, size = 'md', role = 'dialog', busy, initialFocus, closeLabel = 'Close', className, dismissOnBackdrop = true }: ResponsiveModalProps) {
  const ref = useRef<HTMLElement>(null); const layer = useRef<HTMLDivElement>(null);
  const titleId = useId(); const descriptionId = useId();
  useFocusTrap(ref, busy ? undefined : onClose, initialFocus);
  useExitMotion([[layer, 'fade']]);
  if (typeof document === 'undefined') return null;
  const backdrop = dismissOnBackdrop && role === 'dialog';
  return createPortal(<div ref={layer} className="rsp-modal-layer" data-role={role} onMouseDown={event => { if (backdrop && !busy && event.target === event.currentTarget) onClose(); }}>
    <section ref={ref} className={`rsp-modal rsp-modal-${size}${className ? ` ${className}` : ''}`} role={role} aria-modal="true" aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined} aria-busy={busy || undefined} tabIndex={-1}>
      <header className="rsp-modal-head">
        <div className="rsp-modal-titles"><h2 id={titleId}>{title}</h2>{description && <p id={descriptionId}>{description}</p>}</div>
        {headerActions && <div className="rsp-modal-actions">{headerActions}</div>}
        {role === 'dialog' && <button type="button" className="icon-button rsp-modal-close" onClick={onClose} disabled={busy} aria-label={closeLabel}><Icon name="close" /></button>}
      </header>
      <div className="rsp-modal-body">{children}</div>
      {footer && <footer className="rsp-modal-foot">{footer}</footer>}
    </section>
  </div>, document.body);
}
