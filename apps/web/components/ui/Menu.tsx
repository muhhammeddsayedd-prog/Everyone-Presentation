'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Icon, type IconName } from '../Icon';

export type MenuItem =
  | { kind?: 'action'; label: string; onSelect: () => void; disabled?: boolean; danger?: boolean; checked?: boolean; description?: string; icon?: IconName; current?: boolean;
    /** Drawn instead of `icon` when an item needs a mark that is not a line icon (the Claude mark). */
    iconNode?: ReactNode }
  | { kind: 'separator' }
  | { kind: 'label'; label: string };

/** Per-item action menu (menu button pattern): arrow keys move, Enter/Space select, Escape closes and refocuses the trigger. */
/** `head` is a non-focusable block above the items (an account summary); `menuClassName` styles one menu. A function
    head receives `close`, for a pointer shortcut inside it (the account menu's Claude button); anything reachable there
    must also be an item, because arrow keys move between items only. */
export function ActionMenu({ label, items, trigger, disabled, align = 'end', triggerClassName, head, menuClassName, triggerTip }: { label: string; items: MenuItem[]; trigger?: ReactNode; disabled?: boolean; align?: 'start' | 'end' | 'side'; triggerClassName?: string;
  head?: ReactNode | ((close: () => void) => ReactNode); menuClassName?: string; triggerTip?: string }) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<CSSProperties | null>(null);
  const [follow, setFollow] = useState(0); const focusedOnOpen = useRef(false);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const id = useId();
  // The open menu is fixed to the viewport next to its button, so a scrolling list, a sticky panel or the
  // sticky action bar never clips it. It opens upward when there is no room below and stays on screen.
  useLayoutEffect(() => {
    if (!open || !button.current || !menu.current) { setPlace(null); return; }
    const anchor = button.current.getBoundingClientRect(); const box = menu.current.getBoundingClientRect();
    const gap = 4; const edge = 8;
    const below = window.innerHeight - anchor.bottom - edge; const above = anchor.top - edge;
    if (align === 'side') {
      // Beside the trigger (the icon rail): to its right, aligned to its top and kept on screen.
      setPlace({ position: 'fixed', top: Math.max(edge, Math.min(anchor.top, window.innerHeight - edge - box.height)), left: anchor.right + 3 * gap, right: 'auto', maxHeight: `${window.innerHeight - 2 * edge}px`, overflowY: 'auto' });
      return;
    }
    const up = box.height + gap > below && above > below;
    const top = up ? Math.max(edge, anchor.top - gap - box.height) : Math.min(anchor.bottom + gap, window.innerHeight - edge - box.height);
    const left = align === 'start' ? anchor.left : anchor.right - box.width;
    setPlace({ position: 'fixed', top: Math.max(edge, top), left: Math.min(Math.max(edge, left), window.innerWidth - edge - box.width), right: 'auto', maxHeight: `${(up ? above : below) - gap}px`, overflowY: 'auto' });
  }, [open, align, follow]);
  useEffect(() => {
    if (!open) return;
    // The fixed menu follows its button when the page or a container holding the button scrolls, and closes once the
    // button leaves the screen. Scrolling inside the menu, or an unrelated region (such as the slide strip), is ignored.
    function scroll(event: Event) {
      const target = event.target;
      if (!(target === document || target === document.documentElement || target instanceof Node && !menu.current?.contains(target) && target.contains(button.current))) return;
      const anchor = button.current?.getBoundingClientRect();
      if (!anchor || anchor.bottom < 0 || anchor.top > window.innerHeight) setOpen(false); else setFollow(value => value + 1);
    }
    function resize() { setOpen(false); }
    window.addEventListener('scroll', scroll, true); window.addEventListener('resize', resize);
    return () => { window.removeEventListener('scroll', scroll, true); window.removeEventListener('resize', resize); };
  }, [open]);
  const entries = () => [...(menu.current?.querySelectorAll<HTMLButtonElement>('[role^="menuitem"]:not(:disabled)') ?? [])];
  // Focus the first item once the menu is placed (it is hidden for the one frame it takes to measure it).
  // Only once per opening: a menu that repositions while scrolling keeps the item the viewer moved to.
  useEffect(() => { if (!open) { focusedOnOpen.current = false; return; } if (place && !focusedOnOpen.current) { focusedOnOpen.current = true; entries()[0]?.focus({ preventScroll: true }); } }, [open, place]);
  useEffect(() => {
    if (!open) return;
    function outside(event: MouseEvent) { if (!menu.current?.contains(event.target as Node) && !button.current?.contains(event.target as Node)) setOpen(false); }
    document.addEventListener('mousedown', outside);
    return () => document.removeEventListener('mousedown', outside);
  }, [open]);
  function close(refocus = true) { setOpen(false); if (refocus) button.current?.focus(); }
  /** For a function head: closes without moving focus (the action it runs opens something else). */
  const dismiss = () => setOpen(false);
  function keydown(event: React.KeyboardEvent) {
    const list = entries(); const index = list.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'ArrowDown') { event.preventDefault(); list[(index + 1) % list.length]?.focus(); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); list[(index - 1 + list.length) % list.length]?.focus(); }
    else if (event.key === 'Home') { event.preventDefault(); list[0]?.focus(); }
    else if (event.key === 'End') { event.preventDefault(); list[list.length - 1]?.focus(); }
    else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close(); }
    else if (event.key === 'Tab') close(false);
  }
  return <span className="menu-anchor">
    <button ref={button} type="button" className={triggerClassName ?? (trigger ? 'button button-small' : 'icon-button icon-button-small')} aria-label={trigger && !triggerClassName ? undefined : label} aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} disabled={disabled} data-tip={triggerTip && !open ? triggerTip : undefined} data-tip-side={triggerTip ? 'end' : undefined}
      onClick={() => setOpen(value => !value)} onKeyDown={event => { if (event.key === 'ArrowDown' && !open) { event.preventDefault(); setOpen(true); } }}>
      {trigger ?? <Icon name="more" />}
    </button>
    {open && <div ref={menu} id={id} className={menuClassName ? `menu ${menuClassName}` : 'menu'} role="menu" aria-label={label} onKeyDown={keydown} style={place ?? { visibility: 'hidden', ...(align === 'start' ? { left: 0, right: 'auto' } : {}) }}>
      {head && <div className="menu-head" role="presentation">{typeof head === 'function' ? head(dismiss) : head}</div>}
      {items.map((item, index) => item.kind === 'separator' ? <hr key={index} /> : item.kind === 'label' ? <div key={index} className="menu-label" role="presentation">{item.label}</div>
        : <button key={index} type="button" tabIndex={-1} role={item.checked === undefined ? 'menuitem' : 'menuitemradio'} aria-checked={item.checked} aria-current={item.current ? 'page' : undefined} className={item.danger ? 'menu-danger' : undefined} disabled={item.disabled}
          onClick={() => { close(); item.onSelect(); }}>{item.iconNode ? <span className="menu-icon" aria-hidden="true">{item.iconNode}</span> : item.icon && <Icon name={item.icon} className="menu-icon" />}{item.label}</button>)}
    </div>}
  </span>;
}
