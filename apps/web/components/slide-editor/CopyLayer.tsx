'use client';

import { useEffect, useId, useState, type CSSProperties, type FormEvent } from 'react';
import { COPY_SUBTITLE_LIMIT, COPY_TITLE_LIMIT, type PresentationCopy } from '../../../../packages/domain/src/copies-types';
import { Icon } from '../Icon';
import { draftKey } from '../workspace/draft-review';
import { copiesPrint } from '../workspace/template-names';
import { useWorkspaceDraft } from '../workspace/WorkspaceDraftProvider';
import { useCommands } from './commands';
import { renameCopy, ungroupCopy } from './copy-ops';
import type { Rect } from './hit-map';
import { Popover } from './Popover';
import type { LayerContext } from './SlideEditor';

const box = (rect: Rect): CSSProperties => ({ left: rect.x, top: rect.y, width: rect.w, height: rect.h });
export const COPY_EDIT_EVENT = 'eps-copy-edit';
/** Asks the copy title slide to open its name card (from the action bar's Rename or F2 in the strip). */
let pendingEdit: string | null = null;
export function requestCopyEdit(copyId: string) { pendingEdit = copyId; window.dispatchEvent(new CustomEvent(COPY_EDIT_EVENT, { detail: copyId })); }

/** The Copy title slide: click the title or the subtitle to name the copy. Typing shows on the slide at once (unsaved
 * until Save); an empty title goes back to the automatic "Copy N", which renumbers itself. */
export function CopyLayer({ layer, workspaceId, copy, shown }: { layer: LayerContext; workspaceId: string; copy: PresentationCopy; shown: string }) {
  // A rename asked for before this slide was on screen (Rename in the action bar, F2) opens as soon as it is.
  // The card keeps the name it opened with (typing renames the slide live, but never the open card).
  const [open, setOpen] = useState<string | null>(() => { if (pendingEdit !== copy.id) return null; pendingEdit = null; return shown; });
  const title = layer.targets?.fields.find(item => item.field === 'copy.title')?.rect ?? null;
  const subtitle = layer.targets?.fields.find(item => item.field === 'copy.subtitle')?.rect ?? null;
  // Without a measured title (still drawing) the hotspot covers the middle of the page.
  const titleBox = title ?? { x: layer.stage.width * 0.1, y: layer.stage.height * 0.38, w: layer.stage.width * 0.8, h: layer.stage.height * 0.14 };
  const subtitleBox = subtitle ?? { x: titleBox.x, y: titleBox.y + titleBox.h + layer.stage.height * 0.02, w: Math.min(titleBox.w, layer.stage.width * 0.36), h: Math.max(28, layer.stage.height * 0.05) };
  useEffect(() => {
    const edit = (event: Event) => { if ((event as CustomEvent<string>).detail === copy.id) { pendingEdit = null; setOpen(shown); } };
    window.addEventListener(COPY_EDIT_EVENT, edit); return () => window.removeEventListener(COPY_EDIT_EVENT, edit);
  }, [copy.id, shown]);
  return <>
    <button type="button" className="se-hit se-field se-copy-hit" style={box(titleBox)} aria-label={`Copy title: ${shown}. Edit`} onClick={() => setOpen(shown)} />
    {subtitle ? <button type="button" className="se-hit se-field se-copy-hit" style={box(subtitle)} aria-label={`Copy subtitle: ${copy.subtitle ?? ''}. Edit`} onClick={() => setOpen(shown)} />
      : <button type="button" className="se-hit se-plus-pill" style={box(subtitleBox)} onClick={() => setOpen(shown)}><span aria-hidden="true">+</span>Subtitle</button>}
    {open && <Popover anchor={titleBox} bounds={layer.stage} label={`Name ${open}`} onClose={() => setOpen(null)} width={400} placement="below">
      <CopyNameForm workspaceId={workspaceId} copy={copy} shown={open} onDone={() => setOpen(null)} />
    </Popover>}
  </>;
}

function CopyNameForm({ workspaceId, copy, shown, onDone }: { workspaceId: string; copy: PresentationCopy; shown: string; onDone: () => void }) {
  const draft = useWorkspaceDraft(); const commands = useCommands(); const id = useId();
  const [title, setTitle] = useState(copy.title ?? ''); const [subtitle, setSubtitle] = useState(copy.subtitle ?? '');
  const automatic = copy.title === null ? shown : 'Copy N';
  const setDraft = draft?.setDraft; const clearDraft = draft?.clearDraft;
  // The slide follows the typing; leaving without saving puts the saved name back.
  useEffect(() => { setDraft?.(draftKey.copyTitle(copy.id), title.trim() ? title : null); setDraft?.(draftKey.copySubtitle(copy.id), subtitle.trim() ? subtitle : null); }, [title, subtitle, copy.id, setDraft]);
  useEffect(() => () => { clearDraft?.(draftKey.copyTitle(copy.id)); clearDraft?.(draftKey.copySubtitle(copy.id)); }, [copy.id, clearDraft]);
  const next = { title: title.trim() || null, subtitle: subtitle.trim() || null };
  const changed = next.title !== copy.title || next.subtitle !== copy.subtitle;
  async function submit(event: FormEvent) {
    event.preventDefault(); if (!changed) { onDone(); return; }
    if (await commands.run(renameCopy(workspaceId, copy, next, shown))) onDone();
  }
  return <form className="se-form se-copy-form" onSubmit={event => void submit(event)}>
    <div className="field"><label htmlFor={`${id}-t`}>Title</label>
      <input id={`${id}-t`} value={title} maxLength={COPY_TITLE_LIMIT} placeholder={automatic} autoFocus onChange={event => setTitle(event.target.value)} />
      <p className="small muted">{title.trim() ? 'Clear it to go back to the automatic number.' : `Left empty, it reads “${shown}” and renumbers itself.`}</p></div>
    <div className="field"><label htmlFor={`${id}-s`}>Subtitle <span className="muted">(optional)</span></label>
      <input id={`${id}-s`} value={subtitle} maxLength={COPY_SUBTITLE_LIMIT} placeholder="Add a subtitle" onChange={event => setSubtitle(event.target.value)} /></div>
    {!copiesPrint() && <p className="small muted se-copy-note"><Icon name="info" />Copies show here now. Saved PDFs print them once template 1.4.5 is released.</p>}
    <div className="button-row se-form-actions">
      <button type="button" className="button button-small button-quiet se-copy-ungroup" disabled={commands.busy} onClick={() => { void commands.run(ungroupCopy(workspaceId, copy, shown)).then(ok => { if (ok) onDone(); }); }}><Icon name="ungroup" />Ungroup</button>
      <span className="se-bar-spacer" />
      <button type="button" className="button button-small" onClick={onDone}>Cancel</button>
      <button type="submit" className="button button-small button-primary" disabled={commands.busy || !changed}>Save</button></div>
  </form>;
}
