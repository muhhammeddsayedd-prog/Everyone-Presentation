/* Copies (cycle 11, m41): a named group of slot slides in a workspace's presentation. The deck prints a Copy title slide
   (title + subtitle) before the group's first slide and pulls the group's slides together there. A slot belongs to at
   most one active copy. Copies are workspace-wide, so all three lanes (Shortlist, Selection, Final) share them.
   `title: null` means the automatic name "Copy N", N being the copy's order of appearance in the deck, so numbering
   follows every add, remove and reorder until someone renames it. Templates before 1.4.5 ignore copies. */

export const COPY_TITLE_LIMIT = 120;
export const COPY_SUBTITLE_LIMIT = 240;
export const COPY_SLOT_LIMIT = 200;

/** A copy as the API lists it. `slot_ids` are active slots of the workspace, in no particular order (the deck orders them). */
export interface PresentationCopy {
  id: string;
  workspace_id: string;
  title: string | null;
  subtitle: string | null;
  slot_ids: string[];
  row_version: number;
  created_at: string;
  updated_at: string;
}
/** Every write answers with the workspace's new `row_version` and the full list of active copies. */
export interface CopyList { workspace_id: string; workspace_row_version: number; copies: PresentationCopy[] }
export interface CopyCreate { row_version: number; slot_ids: string[]; title?: string | null; subtitle?: string | null }
export interface CopyCreated extends CopyList { copy_id: string }
export interface CopyPatch { row_version: number; title?: string | null; subtitle?: string | null }
export interface CopySlotsSet { row_version: number; slot_ids: string[] }
export interface CopyUngroup { row_version: number }

/** Hidden slides (m49): hide or show slides by slot id. A hidden slide stays in the editor but every review and generated
 * version leaves it out, in every lane. Fenced by the WORKSPACE row_version like the copy writes. */
export interface SlidesHiddenSet { row_version: number; slot_ids: string[]; hidden: boolean }
export interface SlidesHiddenResult { workspace_id: string; workspace_row_version: number; hidden: boolean; slots: import('./specs-types.ts').Slot[] }

/** What a 1.4.5 snapshot freezes (`presentation.copies`): active copies with at least one active slot, ordered by id. */
export interface PresentationCopyContext { copy_id: string; title: string | null; subtitle: string | null; slot_ids: string[] }
