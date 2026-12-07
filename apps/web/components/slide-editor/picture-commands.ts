import type { PortraitCrop, PortraitSource, WorkspaceCandidate } from '../../../../packages/domain/src/candidate-types';
import { listAll } from './casting-ops';
import type { Command, Send, Undo } from './commands';

/** Writes to one person's presentation picture in this project (PATCH /workspace-candidates/:id, the same call as the
 * candidate sheet and MCP update_workspace_candidate). Each write re-reads the row version first; each can be undone. */
const encode = encodeURIComponent;
function writer(pool: WorkspaceCandidate) {
  return (body: Record<string, unknown>, key: string) => async (send: Send) => {
    const row = (await listAll<WorkspaceCandidate>(`/api/v1/workspaces/${encode(pool.workspace_id)}/candidates`)).find(item => item.id === pool.id) ?? pool;
    await send(key, `/api/v1/workspace-candidates/${encode(pool.id)}`, 'PATCH', { row_version: row.row_version, ...body });
  };
}

/** The framing of the pinned picture: a crop by hand, or null for automatic framing. */
export function frameCommand(pool: WorkspaceCandidate, crop: PortraitCrop | null, name: string): Command {
  const write = writer(pool); const before = pool.portrait_crop ?? null;
  return { label: crop ? `Framing for ${name}` : `Automatic framing for ${name}`, done: crop ? `${name}’s picture is framed by hand in this project.` : `${name}’s picture uses automatic framing again.`,
    run: async send => { await write({ portrait_crop: crop }, 'frame')(send); return { run: write({ portrait_crop: before }, 'undo-frame') }; } };
}

/** A new picture for this project (an archive photo or a video frame). It starts with automatic framing unless a crop
 * is given (framing the first chosen frame shown on the slide pins that frame with the crop in one write). */
export function pinPicture(pool: WorkspaceCandidate, assetId: string, source: PortraitSource, name: string, crop: PortraitCrop | null = null): Command {
  const write = writer(pool);
  return { label: crop ? `Framing for ${name}` : `Picture for ${name}`,
    done: crop ? `${name}’s picture is framed by hand in this project.` : `New picture for ${name} in this project. It is framed automatically; adjust it on the slide.`, run: async send => {
    await write({ portrait_asset_id: assetId, portrait_source: source, media_selection_state: 'pinned', portrait_crop: crop }, 'picture')(send);
    if (pool.portrait_asset_id && pool.portrait_source) return { run: write({ portrait_asset_id: pool.portrait_asset_id, portrait_source: pool.portrait_source, media_selection_state: 'pinned', portrait_crop: pool.portrait_crop ?? null }, 'undo-picture') };
    // Nothing was pinned before: undo returns to the slide's default (the first chosen frame, unpinned).
    return { run: write({ portrait_asset_id: null, portrait_source: null, portrait_crop: null }, 'undo-picture') };
  } };
}

/** Undo for one framing session on the slide (autosaved while it was open): back to the crop it opened with, or, when the
 * session pinned the picture it framed, back to the slide's default (nothing pinned), as `pinPicture` does. */
export function framingUndo(pool: WorkspaceCandidate, pinnedAtOpen: boolean): Undo {
  const write = writer(pool);
  return { run: async send => { await (pinnedAtOpen ? write({ portrait_crop: pool.portrait_crop ?? null }, 'undo-frame') : write({ portrait_asset_id: null, portrait_source: null, portrait_crop: null }, 'undo-picture'))(send); } };
}
