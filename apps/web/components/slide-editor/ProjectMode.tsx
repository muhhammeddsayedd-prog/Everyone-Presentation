'use client';

import { useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import type { PresentationSeries } from '../../../../packages/domain/src/review-types';
import { api, type Actor, type Project, type Workspace } from '../api';
import { Icon } from '../Icon';
import { LogoPanel } from '../LogoPanel';
import { ProjectDetails } from '../ProjectDetails';
import { useWorkspaceDraft } from '../workspace/WorkspaceDraftProvider';
import { useCommands, type Command, type Send } from './commands';
import type { Rect } from './hit-map';
import { Popover } from './Popover';
import { SideSheet } from './SideSheet';
import { SlideEditor, type LayerContext } from './SlideEditor';

const encode = encodeURIComponent;
const box = (rect: Rect): CSSProperties => ({ left: rect.x, top: rect.y, width: rect.w, height: rect.h });
type Open = { kind: 'project' | 'logo' | 'note'; anchor: Rect } | null;

function coverNote(seriesId: string, from: string | null, to: string | null): Command {
  const write = (value: string | null, key: string) => async (send: Send) => {
    const series = (await api<PresentationSeries>(`/api/v1/presentation-series/${encode(seriesId)}`)).data;
    await send(key, `/api/v1/presentation-series/${encode(seriesId)}`, 'PATCH', { row_version: series.row_version, cover_note: value });
  };
  return { label: to ? 'Cover note' : 'Remove cover note', done: to ? 'Cover note saved. It prints in the yellow highlight.' : 'Cover note removed.', run: async send => { await write(to, 'cover-note')(send); return { run: write(from, 'undo-cover-note') }; } };
}

/** Project mode: the cover is the project form. Title and client open the central project record; the logos open the
 * logo choices; the cover note is the series' own. Nothing else on the page moves. */
export function ProjectMode({ project, workspace, actor, canWrite, onProjectSaved, onWorkspaceSaved, nextSteps }: {
  project: Project; workspace: Workspace; actor: Actor; canWrite: boolean;
  onProjectSaved: (project: Project) => void | Promise<void>; onWorkspaceSaved: (workspace: Workspace) => void; nextSteps: ReactNode;
}) {
  const [sheet, setSheet] = useState(false);
  const canUpload = canWrite && (actor.upload_purposes?.includes('client_logo') ?? false);
  const logos = <LogoPanel key={workspace.id} actorId={actor.id} workspace={workspace} clientLogoAssetId={project.client_logo_asset_id} canWrite={canWrite} canUpload={canUpload} onSaved={onWorkspaceSaved} onDirtyChange={() => undefined} />;
  return <>
    <SlideEditor modeLabel="Project" hint="Click the cover's title, note or logo to edit it"
      railFooter={<button type="button" className="se-rail-action" onClick={() => setSheet(true)}><Icon name="brief" />Project &amp; logos</button>}
      layer={layer => layer.page.kind === 'cover' ? <CoverLayer layer={layer} project={project} logos={logos} onProjectSaved={onProjectSaved} /> : null} />
    {sheet && <SideSheet mode="Project" icon="brief" title="Project & logos" description="The central project record and the logos on the cover." onClose={() => setSheet(false)}>
      <div className="project-step"><ProjectDetails key={project.id} project={project} onSaved={onProjectSaved} onDirtyChange={() => undefined} />{logos}{nextSteps}</div>
    </SideSheet>}
  </>;
}

function CoverLayer({ layer, project, logos, onProjectSaved }: { layer: LayerContext; project: Project; logos: ReactNode; onProjectSaved: (project: Project) => void | Promise<void> }) {
  const draft = useWorkspaceDraft()!; const commands = useCommands(); const [open, setOpen] = useState<Open>(null);
  const fields = layer.targets?.fields ?? []; const title = fields.find(field => field.field === 'project_name')?.rect ?? null;
  const client = fields.find(field => field.field === 'client_name')?.rect ?? null; const note = fields.find(field => field.field === 'cover_note')?.rect ?? null;
  const logoRects = layer.targets?.logos ?? [];
  const outputs = draft.series.filter(row => row.output_type === draft.output && !row.archived);
  const series = outputs.find(row => row.template_version === '1.4.4') ?? outputs[0] ?? null;
  // "+ Cover note" sits under the title when there is no note yet (edit-only, never printed).
  const notePlace = note ?? (title ? { x: title.x, y: title.y + title.h + layer.stage.height * 0.09, w: Math.min(220, layer.stage.width * 0.25), h: 26 } : null);
  const logoPlace = logoRects.at(-1) ?? { x: layer.stage.width * 0.78, y: layer.stage.height * 0.8, w: layer.stage.width * 0.17, h: layer.stage.height * 0.1 };
  return <>
    {title && <button type="button" className="se-hit se-field" style={box(title)} aria-label={`Cover title: ${project.name}. Edit the project`} onClick={() => setOpen({ kind: 'project', anchor: title })} />}
    {client && <button type="button" className="se-hit se-field" style={box(client)} aria-label="Client name. Edit the project" onClick={() => setOpen({ kind: 'project', anchor: client })} />}
    {notePlace && (note ? <button type="button" className="se-hit se-field" style={box(note)} aria-label="Cover note. Edit" onClick={() => setOpen({ kind: 'note', anchor: note })} />
      : <button type="button" className="se-hit se-plus-pill" style={box(notePlace)} onClick={() => setOpen({ kind: 'note', anchor: notePlace })}><span aria-hidden="true">+</span>Cover note</button>)}
    <button type="button" className="se-hit se-field" style={box(logoPlace)} aria-label={logoRects.length ? 'Logos on the cover. Edit' : 'Add a logo to the cover'} onClick={() => setOpen({ kind: 'logo', anchor: logoPlace })}>
      {!logoRects.length && <span className="se-plus-inline"><span aria-hidden="true">+</span> Logo</span>}</button>
    {open?.kind === 'project' && <Popover anchor={open.anchor} bounds={layer.stage} label="Project record" onClose={() => setOpen(null)} width={420}>
      <div className="se-pop-body"><h3>Project record</h3><p className="small muted"><Icon name="info" />Saved to the central project that every Everyone app uses, not only this deck.</p>
        <ProjectDetails key={project.id} project={project} onSaved={async next => { await onProjectSaved(next); }} onDirtyChange={() => undefined} /></div>
    </Popover>}
    {open?.kind === 'logo' && <Popover anchor={open.anchor} bounds={layer.stage} label="Logos on the cover" onClose={() => setOpen(null)} width={440}><div className="se-pop-body"><h3>Logos on the cover</h3>{logos}</div></Popover>}
    {open?.kind === 'note' && <Popover anchor={open.anchor} bounds={layer.stage} label="Cover note" onClose={() => setOpen(null)} width={360} placement="below">
      {series ? <NoteForm initial={series.cover_note ?? ''} busy={commands.busy || !commands.canWrite} onSave={value => { setOpen(null); void commands.run(coverNote(series.id, series.cover_note ?? null, value)); }} />
        : <div className="se-pop-body"><h3>Cover note</h3><p className="small muted">A cover note belongs to the presentation series. Open Presentation once to create this output’s series, then add the note here.</p></div>}
    </Popover>}
  </>;
}

function NoteForm({ initial, busy, onSave }: { initial: string; busy: boolean; onSave: (value: string | null) => void }) {
  const [value, setValue] = useState(initial);
  function submit(event: FormEvent) { event.preventDefault(); const next = value.trim(); onSave(next ? next : null); }
  return <form className="se-pop-body" onSubmit={submit}><h3>Cover note</h3>
    <label className="field"><span>Prints highlighted under the date</span><input value={value} onChange={event => setValue(event.target.value)} maxLength={300} autoFocus disabled={busy} /></label>
    <div className="se-pop-actions"><button type="submit" className="button button-primary button-small" disabled={busy}>Save note</button>
      {initial && <button type="button" className="button button-small" disabled={busy} onClick={() => onSave(null)}>Remove note</button>}</div></form>;
}
