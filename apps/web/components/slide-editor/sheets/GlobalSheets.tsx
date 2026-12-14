'use client';

import Link from 'next/link';
import { AddToRoleButton, AddToRoleProvider } from '../../add-to-role/AddToRole';
import type { Actor } from '../../api';
import { CandidateDetailView } from '../../CandidateDetailView';
import { Icon } from '../../Icon';
import { SideSheet } from '../SideSheet';
import { ProfileLabel } from './ProfileLabel';
import { SheetHost } from './WorkspaceSheets';

/** The Studio-wide side panels (owner 2026-12-06): profiles open and stay open on every page, and the minimized
 * panels button with its list is on every signed-in page whenever something is minimized. Project panels are drawn by
 * their own workspace editor. */
export function GlobalSheets({ actor }: { actor: Actor }) {
  // Package I: Add to role from a profile panel, a group or a selection of minimized panels (one popup for all of them).
  return <AddToRoleProvider actor={actor}><SheetHost chrome render={(entry, place, close) => entry.kind === 'profile' && entry.id
    ? <SideSheet place={place} mode="Cast Library" icon="people" title="Profile" description="Facts here are Cast Library facts, shared with every project." descriptionTip onClose={close}
      actions={<AddToRoleButton entryKey={entry.key} name={entry.label} />}
      // The full page replaces the panel, so the panel does not cover the page it opened. People outside the company
      // have no Cast Library pages, so their panel has no full-page link.
      footer={actor.kind === 'external' ? undefined : <Link className="button button-small" href={`/library/cast/${encodeURIComponent(entry.id)}`} onClick={close}>Open full page<Icon name="arrow" /></Link>}>
      {!entry.label && <ProfileLabel candidateId={entry.id} entryKey={entry.key} />}
      <CandidateDetailView candidateId={entry.id} actor={actor} onDirtyChange={() => undefined} />
    </SideSheet> : null} /></AddToRoleProvider>;
}
