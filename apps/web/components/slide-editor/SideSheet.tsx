'use client';

import { useId, useRef, type ReactNode } from 'react';
import { Icon, type IconName } from '../Icon';
import { useFocusTrap } from '../ui/Overlay';

/** The slide editor's side sheet: a wide paper panel that slides in over the deck. It carries the workspace panel scope
 * (`workspace-frame` + `config-panel`) so the reused step panels keep their full paper design, under an ink header with
 * the mode it belongs to. Escape, the close button or the backdrop closes it; focus stays inside while open. */
export function SideSheet({ mode, icon, title, description, onClose, children, footer, size = 'wide' }: {
  mode: string; icon: IconName; title: string; description?: string; onClose: () => void; children: ReactNode; footer?: ReactNode; size?: 'wide' | 'medium';
}) {
  const box = useRef<HTMLElement>(null); const titleId = useId(); const descriptionId = useId();
  useFocusTrap(box, onClose);
  return <div className="se-sheet-layer">
    <div className="se-sheet-scrim" aria-hidden="true" onMouseDown={onClose} />
    <aside ref={box} className={`se-sheet se-sheet-${size} workspace-frame`} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={description ? descriptionId : undefined}>
      <div className="config-panel config-panel-wide se-sheet-panel">
        <header className="se-sheet-head">
          <div className="se-sheet-eyebrow"><span className="se-sheet-icon" aria-hidden="true"><Icon name={icon} /></span><span>{mode}</span></div>
          <h2 id={titleId}>{title}</h2>
          {description && <p id={descriptionId}>{description}</p>}
          <button type="button" className="se-sheet-close" aria-label="Close" onClick={onClose}><Icon name="close" /><span>Close</span></button>
        </header>
        <div className="config-panel-body se-sheet-body"><div className="step-reveal se-sheet-content">{children}</div></div>
        {footer && <footer className="config-panel-foot se-sheet-foot">{footer}</footer>}
      </div>
    </aside>
  </div>;
}
