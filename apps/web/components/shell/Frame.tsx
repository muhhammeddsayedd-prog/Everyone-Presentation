'use client';

import Link from 'next/link';
import { createContext, useContext, useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { m as motion } from 'motion/react';
import { Icon, type IconName } from '../Icon';
import { ActionMenu } from '../ui/Menu';
import { glide } from '../motion/presets';
import { ProfileMenu } from './ProfileMenu';
import { ThemeToggle } from '../theme/ThemeToggle';
import { NotificationBell } from '../jobs/NotificationBell';
import type { RecentWorkspace } from '../recent-workspaces';

/* The everyone. frame (Latest design): a black top bar with the lockup, the environment label, the white
   navigation pill and the session; under it a project-frame band that pages fill (the workspace header and
   step bar), then the page. Pages place their own controls in the frame through slots, so every control
   still exists once in the DOM. On phones the navigation pill floats at the bottom as a tab bar. */

export type FrameSlot = 'rail' | 'top';
export type FrameSlots = Record<FrameSlot, HTMLElement | null>;
const SlotContext = createContext<FrameSlots>({ rail: null, top: null });
export const FrameSlotProvider = SlotContext.Provider;

/** Renders children into a frame slot (the project-frame band). Nothing renders until the slot exists. */
export function FramePortal({ slot, children }: { slot: FrameSlot; children: ReactNode }) {
  const target = useContext(SlotContext)[slot];
  return target ? createPortal(children, target) : null;
}

/** The navigation pill (owner reference 2026-12-06): Projects · Home · Library. Home is the round icon on the page
    centre; the two text destinations share the width either side of it, so the circle sits on the true centre. */
export const destinations: { path: string; label: string; icon: IconName; iconOnly?: boolean }[] = [
  { path: '/projects', label: 'Projects', icon: 'projects' },
  { path: '/home', label: 'Home', icon: 'home', iconOnly: true },
  { path: '/library', label: 'Library', icon: 'library' },
];
/** Page names for screens that are not in the pill (the main area's scope label and the empty-state heading). */
export const pageLabels: Record<string, string> = { '/presentations': 'Presentations', '/processing': 'Processing', '/settings': 'Settings', '/profile': 'Profile' };
export const pageLabel = (pathname: string) => destinations.find(item => pathname.startsWith(item.path))?.label ?? Object.entries(pageLabels).find(([path]) => pathname.startsWith(path))?.[1];

/** One navigation entry. The label is visible text and the link's accessible name; Home shows only its icon. */
export function RailLink({ href, icon, current, iconOnly, children }: { href: string; icon: IconName; current?: 'page' | 'step'; iconOnly?: boolean; children: ReactNode }) {
  return <Link className={iconOnly ? 'rail-link rail-home' : 'rail-link'} href={href} aria-current={current} data-tip={iconOnly ? String(children) : undefined}>
    {/* One green fill glides between the three destinations; a pixel radius lets it morph from pill to circle. */}
    {current && <motion.span layoutId="studio-nav-current" className="rail-current" style={{ borderRadius: 999 }} transition={glide} aria-hidden="true" />}
    <Icon name={icon} /><span className="rail-label">{children}</span>
  </Link>;
}

/** Guests (people invited from outside the organisation) have no Library or Settings (m47). */
export const GUEST_HIDDEN_DESTINATIONS = ['/library', '/settings'];
export function IconRail({ pathname, guest = false }: { pathname: string; guest?: boolean }) {
  const items = destinations.filter(item => !guest || !GUEST_HIDDEN_DESTINATIONS.includes(item.path));
  return <nav className="rail" aria-label="Main navigation">
    <ul className="rail-group" data-split={items.length === 3 ? '' : undefined}>
      {items.map(item => <li key={item.path} className={item.iconOnly ? 'rail-home-cell' : undefined}><RailLink href={item.path} icon={item.icon} iconOnly={item.iconOnly} current={pathname.startsWith(item.path) && !pathname.includes('/casting/') ? 'page' : undefined}>{item.label}</RailLink></li>)}
    </ul>
  </nav>;
}

/** The frame: top bar, the project-frame band pages fill, then the page. */
export function AppFrame({ layout, top, children, setSlot, setStepSlot }: { layout: 'workspace' | 'page'; top: ReactNode; children: ReactNode;
  setSlot: (node: HTMLElement | null) => void; setStepSlot: (node: HTMLElement | null) => void }) {
  const head = useRef<HTMLDivElement>(null);
  useBreadcrumbEnd(head);
  return <div className="app-frame bi-app" data-layout={layout}>
    {top}
    <div className="frame-head" ref={head}><div className="frame-top-slot" ref={setSlot} /><div className="rail-slot" ref={setStepSlot} /></div>
    <div className="frame-body">{children}</div>
  </div>;
}

/** A breadcrumb wider than the screen (phones) scrolls sideways: it opens scrolled to its end, so the current page
    is the crumb in view, and its edges fade where crumbs are hidden. Pages portal the breadcrumb into the frame head,
    so it is found there whenever the head's content changes (a route change), in either reading direction. */
function useBreadcrumbEnd(head: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    const root = head.current; if (!root) return;
    let crumb: HTMLElement | null = null; let label = '';
    const fade = () => {
      if (!crumb) return;
      const max = crumb.scrollWidth - crumb.clientWidth; const at = crumb.scrollLeft; const rtl = getComputedStyle(crumb).direction === 'rtl';
      // RTL scrolls from 0 (start, at the right) to -max.
      const left = max > 1 && (rtl ? at > -max + 1 : at > 1); const right = max > 1 && (rtl ? at < -1 : at < max - 1);
      crumb.style.setProperty('--crumb-fade-left', left ? '28px' : '0px'); crumb.style.setProperty('--crumb-fade-right', right ? '28px' : '0px');
    };
    const toEnd = () => {
      if (!crumb) return;
      const rtl = getComputedStyle(crumb).direction === 'rtl';
      crumb.scrollLeft = rtl ? -crumb.scrollWidth : crumb.scrollWidth; fade();
    };
    const sync = () => {
      const next = root.querySelector<HTMLElement>('.workspace-breadcrumb');
      if (next !== crumb) { crumb?.removeEventListener('scroll', fade); crumb = next; label = ''; crumb?.addEventListener('scroll', fade, { passive: true }); }
      // Only a new trail (another page) scrolls it back to the end; reading along it by hand is left alone.
      const text = crumb?.textContent ?? '';
      if (crumb && text !== label) { label = text; toEnd(); }
    };
    sync();
    const observer = new MutationObserver(sync); observer.observe(root, { childList: true, subtree: true, characterData: true });
    const resized = () => fade(); window.addEventListener('resize', resized);
    return () => { observer.disconnect(); window.removeEventListener('resize', resized); crumb?.removeEventListener('scroll', fade); };
  }, [head]);
}

export type TopBarSession = { name: string; email: string | null; initials: string; photoUrl: string | null; guest: boolean; signOutLabel: string; onSignOut: () => void };

/** Brand lockup; the navigation pill on the page centre; Help, recent workspaces, notifications, the theme button
    and the account (photo or initial, which also holds Settings) on the right. Navigation from the menus goes through `go`, which asks about
    unsaved changes first, like a link click. */
export function TopBar({ nav, recent, session, help, pathname, go }: { nav: ReactNode; recent: RecentWorkspace[]; help?: ReactNode;
  session: TopBarSession | null; pathname: string; go: (href: string) => void }) {
  return <header className="frame-top">
    <div className="frame-top-start">
    <Link className="frame-brand" href="/home">
      <img className="brand-mark" src="/brand/everyone-wordmark-white.png" alt="" aria-hidden="true" width={800} height={143} />
      <span className="brand-product" aria-hidden="true">Presentation Studio</span>
      <span className="sr-only">Everyone Presentation Studio home</span>
    </Link>
    </div>
    {nav}
    <div className="frame-top-end">
      {help}
      {recent.length > 0 && <ActionMenu label="Recent workspaces" align="end" triggerClassName="icon-button rail-button" trigger={<Icon name="history" />}
        items={[{ kind: 'label', label: 'Recent workspaces' }, ...recent.map(item => ({ label: item.name, onSelect: () => go(item.href) }))]} />}
      {/* Notifications where Settings was (package B); Settings moved into the account menu. */}
      {session && <NotificationBell />}
      {/* Light / dark (owner 2026-12-06): right beside the account. */}
      {session && <ThemeToggle />}
      {session && <ProfileMenu session={session} pathname={pathname} go={go} />}
    </div>
  </header>;
}
