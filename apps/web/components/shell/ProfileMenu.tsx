'use client';

import { useState } from 'react';
import { ActionMenu, type MenuItem } from '../ui/Menu';
import { ClaudeMark } from '../claude/ClaudeMark';
import { useClaudeConnection } from '../claude/useClaudeConnection';
import { useOnboarding } from '../onboarding/useOnboarding';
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
    of who is signed in.
    c18 (owner 2026-12-16): a Claude button sits right beside the photo in that summary, and a matching "Claude" row is in
    the list for the keyboard. Both open Connect Claude, which shows whether Claude is connected (read from the Studio).
    Guests have neither until the guest-MCP decision. */
export function ProfileMenu({ session, pathname, go }: { session: TopBarSession; pathname: string; go: (href: string) => void }) {
  const staff = !session.guest;
  const { openClaude } = useOnboarding();
  // Only reads what is already known: the Studio asks for the status when the menu opens (AccountClaudeButton).
  const { connected } = useClaudeConnection({ enabled: false });
  const items: MenuItem[] = [
    { label: 'Profile', icon: 'user', current: pathname === '/profile', onSelect: () => go('/profile') },
    ...(staff ? [{ label: connected ? 'Claude · connected' : 'Connect Claude', iconNode: <ClaudeMark size={18} />, onSelect: openClaude } satisfies MenuItem] : []),
    ...(session.guest ? [] : [{ label: 'Settings', icon: 'gear', current: pathname.startsWith('/settings'), onSelect: () => go('/settings') } satisfies MenuItem]),
    { label: 'Processing', icon: 'processing', current: pathname === '/processing', onSelect: () => go('/processing') },
    { kind: 'separator' },
    { label: session.signOutLabel, icon: 'logout', danger: true, onSelect: session.onSignOut },
  ];
  return <ActionMenu label={`Account: ${session.name}`} align="end" triggerClassName="avatar-button" menuClassName="account-menu" triggerTip="Account"
    trigger={<Avatar name={session.name} initials={session.initials} photoUrl={session.photoUrl} />}
    head={close => <div className="account-head"><span className="account-photo">
        <Avatar name={session.name} initials={session.initials} photoUrl={session.photoUrl} className="avatar-lg" />
        {staff && <AccountClaudeButton onOpen={() => { close(); openClaude(); }} />}
      </span>
      <span className="account-who"><strong dir="auto">{session.name}</strong>{session.email && session.email !== session.name && <span dir="auto">{session.email}</span>}</span></div>}
    items={items} />;
}

/** The Claude button beside the photo. It is mounted only while the account menu is open, so the status is asked for
    then and not on every page load. */
function AccountClaudeButton({ onOpen }: { onOpen: () => void }) {
  const { state, connected } = useClaudeConnection();
  const claudeState = connected ? 'connected' : state.status === 'ready' ? 'not-connected' : 'unknown';
  const claudeLabel = connected ? 'Claude is connected' : claudeState === 'not-connected' ? 'Connect Claude' : 'Claude connection';
  return <button type="button" tabIndex={-1} className="account-claude" data-state={claudeState} aria-label={claudeLabel} data-tip={claudeLabel} onClick={onOpen}>
    <ClaudeMark className="account-claude-mark" />
    <span className="account-claude-dot" aria-hidden="true" />
  </button>;
}
