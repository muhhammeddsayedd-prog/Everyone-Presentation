'use client';

import Link from 'next/link';
import { m as motion } from 'motion/react';
import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import type { FolderColor } from '@eps/domain';
import { Icon } from '../Icon';
import { glide } from '../motion/presets';
import { BarMenu } from '../slide-editor/WorkspaceMenus';
import { ActionMenu, type MenuItem } from '../ui/Menu';
import { FOLDER_PALETTE } from './folder-api';

/* The folder action bar (owner 2026-12-05): one toolbar per folder with the folder actions. Arrow keys move between its
 * buttons (one tab stop). On devices with hover it appears when the folder is hovered or focused; on touch it stays. */

function Toolbar({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  const bar = useRef<HTMLDivElement>(null);
  function keys(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    const edge = event.key === 'Home' ? 'first' : event.key === 'End' ? 'last' : null;
    if (!step && !edge) return;
    const items = [...(bar.current?.querySelectorAll<HTMLElement>(':scope .fa-item:not([disabled]):not([aria-disabled="true"])') ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement); if (at < 0) return;
    event.preventDefault();
    items[edge === 'first' ? 0 : edge === 'last' ? items.length - 1 : (at + step + items.length) % items.length]?.focus();
  }
  return <div ref={bar} className={`fa-bar${className ? ` ${className}` : ''}`} role="toolbar" aria-label={label} onKeyDown={keys}>{children}</div>;
}

/** Colour swatches in a popup; `null` = the default look. */
export function ColorMenu({ value, onChange, disabled, name }: { value: FolderColor | null; onChange: (color: FolderColor | null) => void; disabled?: boolean; name: string }) {
  const pill = useId();
  if (disabled) return <button type="button" className="icon-button fa-item fa-color" disabled aria-label={`Folder colour for ${name}`} title="Folder colour"><span className="fa-swatch-glyph" data-color={value ?? 'neutral'} aria-hidden="true" /></button>;
  return <BarMenu icon="image" label={`Folder colour for ${name}`} popupLabel="Folder colour" title="Folder colour" className="fa-color-menu" triggerClassName="icon-button fa-item fa-color"
    glyph={<span className="fa-swatch-glyph" data-color={value ?? 'neutral'} aria-hidden="true" />}>
    {close => <div className="fa-colors">
      <p className="fa-colors-title">Folder colour <span>Everyone sees it</span></p>
      <div className="fa-swatches" role="radiogroup" aria-label="Folder colour">
        {[null, ...FOLDER_PALETTE.map(item => item.key)].map(key => { const on = value === key; const label = key === null ? 'Default' : FOLDER_PALETTE.find(item => item.key === key)!.name;
          return <button key={key ?? 'default'} type="button" role="radio" aria-checked={on} className="fa-swatch" data-color={key ?? 'default'} aria-label={label} title={label}
            onClick={() => { onChange(key); close(); }}>
            {on && <motion.span layoutId={pill} className="fa-swatch-ring" transition={glide} aria-hidden="true" />}
            <span className="fa-swatch-dot" aria-hidden="true">{key === null && <Icon name="close" />}</span>
          </button>; })}
      </div>
    </div>}
  </BarMenu>;
}

export interface FolderActionHandlers {
  onColor: (color: FolderColor | null) => void;
  onPin: () => void;
  onShare: (() => void) | null;
  onEdit: () => void;
  onMove: () => void;
  onMoveBy: (step: -1 | 1) => void;
  onArchive: () => void;
}

export function FolderActions({ name, projectId, color, pinned, archived, canWrite, canEdit, available, first, last, handlers, className }: {
  name: string; projectId: string; color: FolderColor | null; pinned: boolean; archived: boolean;
  /** projects.write */ canWrite: boolean; /** Write access to this project. */ canEdit: boolean;
  /** m42 is live (folder display can be saved). */ available: boolean; first: boolean; last: boolean;
  handlers: FolderActionHandlers; className?: string;
}) {
  const folderWrite = available && canWrite && canEdit;
  const why = !available ? 'Folder actions are not available yet' : !canEdit || !canWrite ? 'Needs write access to this project' : undefined;
  const items: MenuItem[] = [
    { label: 'Rename or change client', onSelect: handlers.onEdit, disabled: !canEdit, description: 'Edits the shared project record' },
    { kind: 'separator' },
    { label: 'Move to group…', onSelect: handlers.onMove, disabled: !folderWrite || archived },
    { label: 'Move earlier', onSelect: () => handlers.onMoveBy(-1), disabled: !folderWrite || archived || first },
    { label: 'Move later', onSelect: () => handlers.onMoveBy(1), disabled: !folderWrite || archived || last },
    { kind: 'separator' },
    archived ? { label: 'Restore to Projects', onSelect: handlers.onArchive, disabled: !folderWrite }
      : { label: 'Archive…', onSelect: handlers.onArchive, disabled: !folderWrite, danger: true, description: 'Hidden for everyone; restore it from Archived' },
  ];
  return <Toolbar label={`Actions for ${name}`} className={className}>
    <Link className="icon-button fa-item" href={`/projects/${encodeURIComponent(projectId)}`} aria-label={`Project overview for ${name}`} title="Project overview"><Icon name="external" /></Link>
    <button type="button" className="icon-button fa-item" onClick={handlers.onShare ?? undefined} disabled={!handlers.onShare} aria-label={`Share the latest presentation of ${name}`}
      title={handlers.onShare ? 'Share latest presentation' : 'No ready presentation to share yet'}><Icon name="share" /></button>
    <ColorMenu name={name} value={color} onChange={handlers.onColor} disabled={!folderWrite || archived} />
    <button type="button" className="icon-button fa-item fa-pin" onClick={handlers.onPin} disabled={!folderWrite || archived} aria-pressed={pinned}
      aria-label={`${pinned ? 'Unpin' : 'Pin'} ${name}`} title={why ?? (pinned ? 'Unpin' : 'Pin to the top')}><Icon name="pin" /></button>
    <ActionMenu label={`More actions for ${name}`} items={items} triggerClassName="icon-button fa-item" />
  </Toolbar>;
}

export function GroupActions({ name, color, archived, canWrite, available, first, last, onColor, onRename, onMoveBy, onArchive }: {
  name: string; color: FolderColor; archived: boolean; canWrite: boolean; available: boolean; first: boolean; last: boolean;
  onColor: (color: FolderColor) => void; onRename: () => void; onMoveBy: (step: -1 | 1) => void; onArchive: () => void;
}) {
  const write = available && canWrite;
  const items: MenuItem[] = [
    { label: 'Rename group…', onSelect: onRename, disabled: !write || archived },
    { label: 'Move earlier', onSelect: () => onMoveBy(-1), disabled: !write || archived || first },
    { label: 'Move later', onSelect: () => onMoveBy(1), disabled: !write || archived || last },
    { kind: 'separator' },
    archived ? { label: 'Restore group', onSelect: onArchive, disabled: !write }
      : { label: 'Archive group…', onSelect: onArchive, disabled: !write, danger: true, description: 'Its projects return to the top level' },
  ];
  return <Toolbar label={`Actions for group ${name}`} className="fc-actions">
    <ColorMenu name={name} value={color} onChange={next => onColor(next ?? 'neutral')} disabled={!write || archived} />
    <ActionMenu label={`More actions for group ${name}`} items={items} triggerClassName="icon-button fa-item" />
  </Toolbar>;
}
