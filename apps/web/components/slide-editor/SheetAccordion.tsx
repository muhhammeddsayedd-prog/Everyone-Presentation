'use client';

import { useId, type ReactNode } from 'react';
import { Icon, type IconName } from '../Icon';

/** One collapsible chapter of a side sheet (owner 2026-12-03): opening one closes the others, so only one is open at a
 * time. Collapsed chapters stay mounted (inert), so unsaved edits and running uploads inside them survive. The header
 * carries a numbered mark, an icon, the title and a one-line summary of what the chapter holds. */
export function AccordionSection({ id, index, icon, title, summary, open, onToggle, children }: {
  id?: string; index: number; icon: IconName; title: string; summary?: ReactNode; open: boolean; onToggle: () => void; children: ReactNode;
}) {
  const headId = useId(); const panelId = useId();
  return <section className="sa-section" id={id} data-open={open || undefined}>
    <h2 className="sa-heading">
      <button type="button" id={headId} className="sa-trigger" aria-expanded={open} aria-controls={panelId} onClick={onToggle}>
        <span className="sa-index" aria-hidden="true">{String(index).padStart(2, '0')}</span>
        <span className="sa-icon" aria-hidden="true"><Icon name={icon} /></span>
        <span className="sa-text"><span className="sa-title">{title}</span>{summary !== undefined && <span className="sa-summary">{summary}</span>}</span>
        <span className="sa-chevron" aria-hidden="true"><Icon name="chevron-down" /></span>
      </button>
    </h2>
    <div id={panelId} role="region" aria-labelledby={headId} className="sa-panel" inert={!open || undefined}>
      <div className="sa-panel-clip"><div className="sa-panel-inner">{children}</div></div>
    </div>
  </section>;
}
