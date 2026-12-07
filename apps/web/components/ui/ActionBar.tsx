'use client';

import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Icon, type IconName } from '../Icon';
import { useIsPhone } from './breakpoints';
import { ActionMenu } from './Menu';

/* Responsive action bar (package H). One list of actions, two layouts:
   - 600px and up: an inline toolbar where it is placed (icon + label buttons; `inline` of them visible, the rest in
     a More menu);
   - phone (< 600px): a bar fixed to the bottom of the window, above the home indicator, with up to `phone` actions as
     icon-over-label buttons (44 px or larger) and the rest in More. While it is shown, the root element carries
     --rsp-bottom-bar (its height) so pages pad their scroll area: `padding-bottom: var(--rsp-bottom-bar, 0px)`.
   Toolbar keyboard pattern: one tab stop, arrow keys move, Home/End jump.

   <ActionBar label="Selected people" actions={[
     { id: 'role', label: 'Add to role', icon: 'plus', onSelect: addToRole, primary: true },
     { id: 'remove', label: 'Remove', icon: 'trash', onSelect: remove, danger: true },
   ]} />
*/

export interface BarAction { id: string; label: string; icon: IconName; onSelect: () => void; primary?: boolean; danger?: boolean; disabled?: boolean;
  /** Shown as a small count on the button (for example the number of selected items it will act on). */ badge?: number | string }
export interface ActionBarProps { label: string; actions: BarAction[]; inline?: number; phone?: number;
  /** 'auto' follows the window; 'inline' or 'bottom' force one layout (tests, previews). */ mode?: 'auto' | 'inline' | 'bottom';
  /** Content before the buttons, such as "3 selected". */ lead?: ReactNode; className?: string }

function roving(event: KeyboardEvent<HTMLDivElement>) {
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>(':scope > .rsp-bar-items > button:not([disabled]), :scope > .rsp-bar-items > .rsp-bar-more button')];
  const index = items.indexOf(document.activeElement as HTMLElement); if (index < 0) return;
  const rtl = getComputedStyle(event.currentTarget).direction === 'rtl';
  const step = { ArrowRight: rtl ? -1 : 1, ArrowLeft: rtl ? 1 : -1, ArrowDown: 1, ArrowUp: -1 }[event.key];
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : step !== undefined ? (index + step + items.length) % items.length : -1;
  if (next < 0) return;
  event.preventDefault(); items[next].focus();
}

export function ActionBar({ label, actions, inline = 4, phone = 4, mode = 'auto', lead, className }: ActionBarProps) {
  const isPhone = useIsPhone();
  const bottom = mode === 'bottom' || (mode === 'auto' && isPhone);
  const limit = bottom ? phone : inline;
  // With an overflow, keep one slot for More.
  const visible = actions.length > limit ? actions.slice(0, Math.max(1, limit - 1)) : actions;
  const rest = actions.slice(visible.length);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!bottom || !ref.current) return;
    const root = document.documentElement; const node = ref.current;
    const set = () => root.style.setProperty('--rsp-bottom-bar', `${node.offsetHeight}px`);
    set(); const observer = new ResizeObserver(set); observer.observe(node);
    return () => { observer.disconnect(); root.style.removeProperty('--rsp-bottom-bar'); };
  }, [bottom]);
  const bar = <div ref={ref} role="toolbar" aria-label={label} className={`rsp-bar ${bottom ? 'rsp-bar-bottom' : 'rsp-bar-inline'}${className ? ` ${className}` : ''}`} onKeyDown={roving}>
    {lead && <div className="rsp-bar-lead">{lead}</div>}
    <div className="rsp-bar-items">
      {visible.map((action, n) => <button key={action.id} type="button" tabIndex={n === 0 ? 0 : -1} disabled={action.disabled}
        className={`rsp-bar-button${action.primary ? ' is-primary' : ''}${action.danger ? ' is-danger' : ''}`} onClick={action.onSelect}>
        <Icon name={action.icon} /><span className="rsp-bar-label">{action.label}</span>
        {action.badge !== undefined && <span className="rsp-bar-badge" aria-label={`(${action.badge})`}>{action.badge}</span>}
      </button>)}
      {rest.length > 0 && <div className="rsp-bar-more"><ActionMenu label={`More actions: ${label}`} align="end" triggerClassName="rsp-bar-button" trigger={<><Icon name="more" /><span className="rsp-bar-label">More</span></>}
        items={rest.map(action => ({ label: action.label, icon: action.icon, onSelect: action.onSelect, disabled: action.disabled, danger: action.danger }))} /></div>}
    </div>
  </div>;
  return bottom && typeof document !== 'undefined' ? createPortal(bar, document.body) : bar;
}
