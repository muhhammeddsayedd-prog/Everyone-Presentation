import type { WorkspaceReview } from '../../../../packages/domain/src/review-types';
import editorialRegistry from '../../../../packages/templates/versions/1.2.0/registry.json';
import slotRegistry from '../../../../packages/templates/versions/1.3.0/registry.json';
import referenceRegistry from '../../../../packages/templates/versions/1.4.0/registry.json';
import captionedRegistry from '../../../../packages/templates/versions/1.4.1/registry.json';
import agencyRegistry from '../../../../packages/templates/versions/1.4.2/registry.json';
import framedRegistry from '../../../../packages/templates/versions/1.4.3/registry.json';
import gridRegistry from '../../../../packages/templates/versions/1.4.4/registry.json';
import copiesRegistry from '../../../../packages/templates/versions/1.4.5/registry.json';
import fixedGridRegistry from '../../../../packages/templates/versions/1.4.6/registry.json';
import finalLabelsRegistry from '../../../../packages/templates/versions/1.4.7/registry.json';
import { composeCastingDeck as composeEditorial } from '../../../../packages/templates/versions/1.2.0/compose-casting';
import { composeCastingDeck as composeSlots } from '../../../../packages/templates/versions/1.3.0/compose-casting';
import { composeCastingDeck as composeReference } from '../../../../packages/templates/versions/1.4.0/compose-casting';
import { composeCastingDeck as composeCaptioned } from '../../../../packages/templates/versions/1.4.1/compose-casting';
import { composeCastingDeck as composeAgency } from '../../../../packages/templates/versions/1.4.2/compose-casting';
import { composeCastingDeck as composeFramed } from '../../../../packages/templates/versions/1.4.3/compose-casting';
import { composeCastingDeck as composeGrid } from '../../../../packages/templates/versions/1.4.4/compose-casting';
import { composeCastingDeck as composeCopies } from '../../../../packages/templates/versions/1.4.5/compose-casting';
import { composeCastingDeck as composeFixedGrid } from '../../../../packages/templates/versions/1.4.6/compose-casting';
import { composeCastingDeck as composeFinalLabels } from '../../../../packages/templates/versions/1.4.7/compose-casting';
import type { Deck, EditorialTemplate } from '../EditorialSlide';

type DeckInput = Pick<WorkspaceReview, 'cover' | 'slides' | 'output_type' | 'presentation'>;
/** Each composer ignores options it does not use (1.4.0 and later add the version number to the cover title; 1.4.2 and 1.4.3 size the agency logo). */
type Options = Parameters<typeof composeEditorial>[1] & { versionNumber?: number; agencyNatural?: readonly [number, number] };
/** Registered Everyone Film editorial templates a saved version can carry, each with its own composer.
 * `rolePortraits`: a portrait page shows several people of one role, so a page needs every portrait of that role. */
const TEMPLATES: { registry: typeof editorialRegistry; version: EditorialTemplate; rolePortraits: boolean; compose: (review: DeckInput, options?: Options) => Deck }[] = [
  { registry: editorialRegistry, version: '1.2.0', rolePortraits: false, compose: composeEditorial },
  { registry: slotRegistry, version: '1.3.0', rolePortraits: false, compose: composeSlots },
  { registry: referenceRegistry, version: '1.4.0', rolePortraits: true, compose: (review, options) => composeReference(review, options) as unknown as Deck },
  { registry: captionedRegistry, version: '1.4.1', rolePortraits: true, compose: (review, options) => composeCaptioned(review, options) as unknown as Deck },
  { registry: agencyRegistry, version: '1.4.2', rolePortraits: true, compose: (review, options) => composeAgency(review, options) as unknown as Deck },
  { registry: framedRegistry, version: '1.4.3', rolePortraits: true, compose: (review, options) => composeFramed(review, options) as unknown as Deck },
  { registry: gridRegistry, version: '1.4.4', rolePortraits: true, compose: (review, options) => composeGrid(review, options) as unknown as Deck },
  { registry: copiesRegistry, version: '1.4.5', rolePortraits: true, compose: (review, options) => composeCopies(review, options) as unknown as Deck },
  { registry: fixedGridRegistry, version: '1.4.6', rolePortraits: true, compose: (review, options) => composeFixedGrid(review, options) as unknown as Deck },
  { registry: finalLabelsRegistry, version: '1.4.7', rolePortraits: true, compose: (review, options) => composeFinalLabels(review, options) as unknown as Deck },
];
/** The editorial template matching a saved identity exactly (key, version and content hash), if any. */
export function editorialTemplateOf(identity: { key?: string; version?: string; content_sha256?: string } | null | undefined) {
  return TEMPLATES.find(item => identity?.key === item.registry.key && identity.version === item.registry.version && identity.content_sha256 === item.registry.content_sha256) ?? null;
}
/** Layouts that show a captured slide (the cover, a person or a Pending page), as opposed to dividers and the closing page. */
const SLIDE_LAYOUTS = ['cover_floward', 'cast_detail', 'cast_group_detail', 'cast_pending'];
/** 1.4.0/1.4.1/1.4.2/1.4.3 portrait pages (they always name their sources; 1.2.0 overview pages of the same layout names do not). */
const PORTRAIT_LAYOUTS = ['cast_main_backup', 'cast_group_strip', 'cast_single', 'cast_slot_grid'];
/** Pages that show captured slide `order` (0 = cover). In 1.3.0 a slot page shows up to three slides. */
export function pagesForSlide(deck: Deck, order: number) {
  return (deck.pages as { index: number; layout: string; source_index: number; sources?: number[] }[])
    .filter(page => (SLIDE_LAYOUTS.includes(page.layout) || PORTRAIT_LAYOUTS.includes(page.layout) && page.sources !== undefined) && (page.sources ?? [page.source_index]).includes(order)).map(page => page.index);
}
