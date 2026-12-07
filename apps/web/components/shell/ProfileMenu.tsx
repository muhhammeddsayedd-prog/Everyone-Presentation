'use client';

import { useState } from 'react';
import { ActionMenu, type MenuItem } from '../ui/Menu';
import type { TopBarSession } from './Frame';

/** The account photo, or the initials when there is none (or it fails to load). The initials are drawn by CSS, so a
    button holding the avatar is named only by its label. */
export function Avatar({ name, initials, photoUrl, className }: { name: string; initials: string; photoUrl: string | null; className?: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  const showPhoto = photoUrl && failed !== photoUrl;
  return <span className={`avatar${className ? ` ${className}` : ''}`} aria-hidden="true" title={name}>
    {showPhoto ? <img src={photoUrl} alt="" width={80} height={80} onError={() => setFailed(photoUrl)} /> : <span className="avatar-initial" data-initials={initials} />}
  </span>;
}

/** The account button in the top bar (owner 2026-12-06): only the photo or initial; it opens Profile, Settings
    (package B: moved here from the top bar; guests have no Settings), Processing and Sign out, under a short summary
    of who is signed in. */
export function ProfileMenu({ session, pathname, go }: { session: TopBarSession; pathname: string; go: (href: string) => void }) {
  const items: MenuItem[] = [
    { label: 'Profile', icon: 'user', current: pathname === '/profile', onSelect: () => go('/profile') },
    ...(session.guest ? [] : [{ label: 'Settings', icon: 'gear', current: pathname.startsWith('/settings'), onSelect: () => go('/settings') } satisfies MenuItem]),
    { label: 'Processing', icon: 'processing', current: pathname === '/processing', onSelect: () => go('/processing') },
    { kind: 'separator' },
    { label: session.signOutLabel, icon: 'logout', danger: true, onSelect: session.onSignOut },
  ];
  return <ActionMenu label={`Account: ${session.name}`} align="end" triggerClassName="avatar-button" menuClassName="account-menu" triggerTip="Account"
    trigger={<Avatar name={session.name} initials={session.initials} photoUrl={session.photoUrl} />}
    head={<div className="account-head"><Avatar name={session.name} initials={session.initials} photoUrl={session.photoUrl} className="avatar-lg" />
      <span className="account-who"><strong dir="auto">{session.name}</strong>{session.email && session.email !== session.name && <span dir="auto">{session.email}</span>}</span></div>}
    items={items} />;
}
