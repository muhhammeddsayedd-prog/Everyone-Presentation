'use client';

import { useState, type CSSProperties, type FormEvent } from 'react';
import type { Role } from '../../../../packages/domain/src/specs-types';
import { api, errorMessage, type Workspace } from '../api';
import { Icon } from '../Icon';
import { RoleEditor } from '../RoleEditor';
import { roleCreate } from '../specs-form';
import { SpecsView } from '../SpecsView';
import { Modal } from '../ui/Overlay';
import type { StagePage } from '../workspace/stage-pages';
import { useWorkspaceDraft } from '../workspace/WorkspaceDraftProvider';
import { useCommands, type Command, type Send } from './commands';
import type { Rect } from './hit-map';
import { Popover } from './Popover';
import { SideSheet } from './SideSheet';
import { SlideEditor, type LayerContext } from './SlideEditor';
import { hasRoleCastFilters, roleFilterSummary } from '../../../../packages/domain/src/role-cast-filters';

const encode = encodeURIComponent;
const box = (rect: Rect): CSSProperties => ({ left: rect.x, top: rect.y, width: rect.w, height: rect.h });
const roleOf = (page: StagePage) => page.kind === 'detail' || page.kind === 'pending' ? (page.slides ?? [page.slide]).find(slide => slide?.role_id)?.role_id ?? null : null;

async function freshRoles(workspaceId: string) {
  const rows: Role[] = []; let cursor: string | null = null;
  do { const result: { data: Role[]; page?: { next_cursor: string | null } } = await api<Role[]>(`/api/v1/workspaces/${encode(workspaceId)}/roles?limit=100${cursor ? `&cursor=${encode(cursor)}` : ''}`); rows.push(...result.data); cursor = result.page?.next_cursor ?? null; } while (cursor);
  return rows.filter(role => !role.archived).sort((a, b) => a.sort_order - b.sort_order);
}
function renameRole(workspaceId: string, roleId: string, from: string, to: string): Command {
  const write = (name: string, key: string) => async (send: Send) => {
    const role = (await freshRoles(workspaceId)).find(row => row.id === roleId); if (!role) throw new Error('This role is no longer in the workspace.');
    await send(key, `/api/v1/roles/${encode(roleId)}`, 'PATCH', { row_version: role.row_version, name });
  };
  return { label: `Rename ${from}`, done: `Role renamed to ${to}. Every slide of the role uses the new name.`, run: async send => { await write(to, 'rename')(send); return { run: write(from, 'undo-rename') }; } };
}
function moveRole(workspaceId: string, roleId: string, direction: -1 | 1, name: string): Command {
  const write = (ids: string[], key: string) => async (send: Send) => {
    const workspace = (await api<Workspace>(`/api/v1/workspaces/${encode(workspaceId)}`)).data;
    await send(key, `/api/v1/workspaces/${encode(workspaceId)}/order`, 'PUT', { row_version: workspace.row_version, role_ids: ids });
  };
  return { label: `Move ${name} ${direction < 0 ? 'earlier' : 'later'}`, done: `${name} moved ${direction < 0 ? 'earlier' : 'later'} in the deck.`, run: async send => {
    const before = (await freshRoles(workspaceId)).map(role => role.id); const at = before.indexOf(roleId); const target = at + direction;
    if (at < 0 || target < 0 || target >= before.length) throw new Error(`${name} is already ${direction < 0 ? 'first' : 'last'}.`);
    const after = [...before]; [after[at], after[target]] = [after[target], after[at]];
    await write(after, 'role-order')(send); return { run: write(before, 'undo-role-order') };
  } };
}
function addRole(workspaceId: string, name: string, count: string): Command {
  return { label: `Add role ${name}`, done: `${name} added at the end of the deck.`, run: async send => {
    const role = await send<Role>('add-role', `/api/v1/workspaces/${encode(workspaceId)}/roles`, 'POST', roleCreate(name, count, ''));
    return { label: `Remove ${name}`, run: async inner => { const now = (await freshRoles(workspaceId)).find(row => row.id === role.id); if (now) await inner('undo-add-role', `/api/v1/roles/${encode(role.id)}/archive`, 'POST', { row_version: now.row_version }); } };
  } };
}

/** The requirement chips shown (edit-only) under the role name: the cast filters when set, else what the brief asks
 * for; never invented. */
export function requirementChips(role: Role): string[] {
  if (role.cast_filters && hasRoleCastFilters(role.cast_filters)) return roleFilterSummary(role.cast_filters).map(item => item.text);
  const r = role.requirements;
  return [r.gender_requirement, r.age_range, r.appearance_performance, ...r.languages, ...r.accents, ...r.skills, r.location, r.availability_requirements]
    .filter((value): value is string => typeof value === 'string' && value.trim() !== '').map(value => value.trim());
}

/** Specs mode: role names and requirements are edited where the role prints; slot counts and the brief open beside the deck. */
export function SpecsMode({ workspaceId, projectId, canWrite, uploadPurposes, storageOrigin, onWorkspaceChanged }: { workspaceId: string; projectId: string; canWrite: boolean; uploadPurposes: string[]; storageOrigin?: string; onWorkspaceChanged: () => void }) {
  const draft = useWorkspaceDraft(); const commands = useCommands();
  const [brief, setBrief] = useState(false); const [details, setDetails] = useState<string | null>(null); const [adding, setAdding] = useState(false);
  const role = details ? draft?.source?.roles.find(row => row.id === details) ?? null : null;
  return <>
    <SlideEditor modeLabel="Specs" hint="Click a role name to rename it or edit its requirements and slots"
      badge={page => page.kind === 'pending' ? 'Open' : undefined}
      railFooter={<div className="se-rail-actions">
        {canWrite && <button type="button" className="se-rail-action" onClick={() => setAdding(true)}><Icon name="plus" />Role</button>}
        <button type="button" className="se-rail-action" onClick={() => setBrief(true)}><Icon name="file" />Brief &amp; sources</button></div>}
      layer={layer => <SpecsLayer key={roleOf(layer.page) ?? layer.page.key} layer={layer} workspaceId={workspaceId} onDetails={setDetails} />} />
    {adding && <AddRole workspaceId={workspaceId} onClose={() => setAdding(false)} />}
    {brief && <SideSheet mode="Specs" icon="file" title="Brief & sources" description="The brief, source documents, general instructions, roles and scenes. Changes show on the slides." onClose={() => { setBrief(false); draft?.refresh(true); }}>
      <SpecsView workspaceId={workspaceId} projectId={projectId} canWrite={canWrite} uploadPurposes={uploadPurposes} storageOrigin={storageOrigin} onDirtyChange={() => undefined} onWorkspaceChanged={() => { onWorkspaceChanged(); draft?.refresh(); }} />
    </SideSheet>}
    {role && <SideSheet mode="Specs" icon="edit" title={`Role · ${role.name}`} description="Who fits this role, its notes and individual slots. One slide per slot." onClose={() => { setDetails(null); draft?.refresh(true); }}>
      <RoleEditor role={role} canWrite={canWrite && !commands.busy} onSaved={() => draft?.refresh()} onArchived={() => { setDetails(null); onWorkspaceChanged(); draft?.refresh(true); }}
        onWorkspaceChanged={() => { onWorkspaceChanged(); draft?.refresh(); }} onDirtyChange={() => undefined} onReload={() => draft?.refresh(true)} />
    </SideSheet>}
  </>;
}

function AddRole({ workspaceId, onClose }: { workspaceId: string; onClose: () => void }) {
  const commands = useCommands(); const [name, setName] = useState(''); const [count, setCount] = useState('1'); const [error, setError] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault(); if (!name.trim()) { setError('Enter the role name.'); return; }
    try { roleCreate(name.trim(), count, ''); } catch (reason) { setError(errorMessage(reason)); return; }
    onClose(); await commands.run(addRole(workspaceId, name.trim(), count));
  }
  return <Modal title="Add a role" description="The role gets one slide per slot at the end of the deck." onClose={onClose}
    footer={<><button type="button" className="button" onClick={onClose}>Cancel</button><button type="submit" form="se-add-role" className="button button-primary">Add role</button></>}>
    <form id="se-add-role" className="se-form" onSubmit={submit}>
      <label className="field"><span>Role name</span><input value={name} onChange={event => setName(event.target.value)} autoFocus maxLength={200} /></label>
      <label className="field"><span>Slots (people needed)</span><input value={count} onChange={event => setCount(event.target.value)} inputMode="numeric" /><small className="muted">Leave blank when the headcount is unknown.</small></label>
      {error && <p className="small text-warn" role="alert">{error}</p>}
    </form>
  </Modal>;
}

function SpecsLayer({ layer, workspaceId, onDetails }: { layer: LayerContext; workspaceId: string; onDetails: (roleId: string) => void }) {
  const draft = useWorkspaceDraft()!; const commands = useCommands(); const [open, setOpen] = useState(false);
  const roleId = roleOf(layer.page); const role = roleId ? draft.source?.roles.find(row => row.id === roleId) ?? null : null;
  const subtitle = layer.targets?.fields.find(field => field.field === 'presentation.subtitle') ?? null;
  if (!role || !subtitle || !layer.targets) return null;
  const chips = requirementChips(role); const band = { x: subtitle.rect.x, y: subtitle.rect.y + subtitle.rect.h + 6, w: layer.stage.width * 0.8, h: 28 };
  return <>
    {layer.targets.people.map(person => <span key={person.source} className="se-dim" style={box(person.card)} aria-hidden="true" />)}
    <button type="button" className="se-hit se-field" style={box(subtitle.rect)} aria-label={`Role: ${role.name}. Edit`} aria-expanded={open} onClick={() => setOpen(!open)} />
    <div className="se-band" style={{ left: band.x, top: band.y, maxWidth: band.w }}>
      <span className="se-band-label">Requirements</span>
      {chips.length ? chips.slice(0, 6).map(chip => <span key={chip} className="se-chip">{chip}</span>) : <span className="se-chip se-chip-empty">None given yet</span>}
      {chips.length > 6 && <span className="se-chip">+{chips.length - 6}</span>}
      <button type="button" className="se-chip se-chip-action" onClick={() => onDetails(role.id)}><Icon name="edit" />Requirements &amp; slots</button>
      <span className="se-edit-only"><Icon name="eye" />Edit only · not printed</span>
    </div>
    {open && <Popover anchor={subtitle.rect} bounds={layer.stage} label={`Role ${role.name}`} onClose={() => setOpen(false)} width={360} placement="below">
      <RoleQuick role={role} workspaceId={workspaceId} onDone={() => setOpen(false)} onDetails={() => { setOpen(false); onDetails(role.id); }} busy={commands.busy || !commands.canWrite} />
    </Popover>}
  </>;
}

function RoleQuick({ role, workspaceId, onDone, onDetails, busy }: { role: Role; workspaceId: string; onDone: () => void; onDetails: () => void; busy: boolean }) {
  const commands = useCommands(); const [name, setName] = useState(role.name);
  const roles = useWorkspaceDraft()?.source?.roles ?? []; const at = roles.findIndex(row => row.id === role.id);
  function save(event: FormEvent) { event.preventDefault(); const next = name.trim(); if (!next || next === role.name) { onDone(); return; } onDone(); void commands.run(renameRole(workspaceId, role.id, role.name, next)); }
  return <form className="se-pop-body" onSubmit={save}><h3>Role</h3>
    <label className="field"><span>Name on every slide of this role</span><input value={name} onChange={event => setName(event.target.value)} maxLength={200} autoFocus disabled={busy} /></label>
    <div className="se-pop-actions"><button type="submit" className="button button-primary button-small" disabled={busy}>Save name</button>
      <button type="button" className="button button-small" disabled={busy || at <= 0} onClick={() => { onDone(); void commands.run(moveRole(workspaceId, role.id, -1, role.name)); }}><Icon name="chevron-up" />Earlier</button>
      <button type="button" className="button button-small" disabled={busy || at < 0 || at >= roles.length - 1} onClick={() => { onDone(); void commands.run(moveRole(workspaceId, role.id, 1, role.name)); }}><Icon name="chevron-down" />Later</button></div>
    <button type="button" className="button button-quiet button-small" onClick={onDetails}><Icon name="edit" />Requirements, slots and archive…</button>
  </form>;
}
