import { CASTING_OUTPUTS, inCastingOutput, type CastingOutput } from '../../../../packages/domain/src/casting-types.ts';
import type { StagePage } from '../workspace/stage-pages.ts';

/* Project cast panel (package N, item 21): everyone in this project, with the slides of the open presentation they are
   drawn on. Pure data, tested without a browser.

   The count is read from the pages the slide strip draws (the same StagePage list, the same numbers), never from the
   assignments, so "3 slides" and the chips always match what is on screen: a person a scene repeats counts once per
   page, someone on a slide twice counts once, hidden slides count (they stay in the strip, greyed). */

/** One slide a person is on: its strip number (1-based print order), its key (for goTo) and its label. */
export interface SlideUse { key: string; number: number; label: string; hidden: boolean }
/** A project person (one pool row) as the panel lists them. */
export interface CastRow {
  poolId: string; candidateId: string;
  /** Slides of the open presentation this person is drawn on, in print order. */
  slides: SlideUse[];
  /** Every presentation (stored lane id) the person is in through an active casting choice, widest first. */
  lanes: CastingOutput[];
  /** Roles the person is cast in (any lane), for the role filter. */
  roleIds: string[];
}

interface PoolLike { id: string; candidate_id: string }
interface AssignmentLike { slot_id: string; workspace_candidate_id: string; archived: boolean; shortlist_included: boolean; final_included: boolean }
interface SlotLike { id: string; role_id: string; archived?: boolean; hidden?: boolean }

/** Pages that draw people. Cover, dividers, copy title pages and the closing page show nobody. */
const DRAWS_PEOPLE: ReadonlySet<StagePage['kind']> = new Set(['detail', 'overview']);
const slidesOf = (page: StagePage) => (page.slides ?? (page.slide ? [page.slide] : []));

/** Each project person's slides in print order. A page is hidden when every slot it shows is hidden (as the strip marks it). */
export function slideUses(pages: readonly StagePage[], hiddenSlots: ReadonlySet<string> = new Set()): Map<string, SlideUse[]> {
  const uses = new Map<string, SlideUse[]>();
  for (const page of pages) {
    if (!DRAWS_PEOPLE.has(page.kind)) continue;
    const slides = slidesOf(page);
    const slotIds = [...new Set(slides.map(slide => slide.slot_id).filter((id): id is string => Boolean(id)))];
    const hidden = slotIds.length > 0 && slotIds.every(id => hiddenSlots.has(id));
    const people = new Set(slides.filter(slide => slide.kind === 'candidate' && slide.workspace_candidate_id).map(slide => slide.workspace_candidate_id!));
    for (const poolId of people) {
      let list = uses.get(poolId); if (!list) uses.set(poolId, list = []);
      list.push({ key: page.key, number: page.index + 1, label: page.label, hidden });
    }
  }
  for (const list of uses.values()) list.sort((a, b) => a.number - b.number);
  return uses;
}

/** Everyone in the project (only the project's pool, never the library), with their slides, lanes and roles. */
export function projectCast(input: { pool: readonly PoolLike[]; assignments: readonly AssignmentLike[]; slots: readonly SlotLike[]; pages: readonly StagePage[] }): CastRow[] {
  const slotRole = new Map(input.slots.filter(slot => !slot.archived).map(slot => [slot.id, slot.role_id]));
  const hiddenSlots = new Set(input.slots.filter(slot => slot.hidden).map(slot => slot.id));
  const uses = slideUses(input.pages, hiddenSlots);
  const lanes = new Map<string, Set<CastingOutput>>(); const roles = new Map<string, Set<string>>();
  for (const row of input.assignments) {
    if (row.archived) continue;
    let mine = lanes.get(row.workspace_candidate_id); if (!mine) lanes.set(row.workspace_candidate_id, mine = new Set());
    for (const lane of CASTING_OUTPUTS) if (inCastingOutput(lane, row)) mine.add(lane);
    const roleId = slotRole.get(row.slot_id);
    if (roleId) { let set = roles.get(row.workspace_candidate_id); if (!set) roles.set(row.workspace_candidate_id, set = new Set()); set.add(roleId); }
  }
  const seen = new Set<string>();
  return input.pool.filter(row => !seen.has(row.id) && seen.add(row.id)).map(row => ({
    poolId: row.id, candidateId: row.candidate_id, slides: uses.get(row.id) ?? [],
    lanes: CASTING_OUTPUTS.filter(lane => lanes.get(row.id)?.has(lane)), roleIds: [...(roles.get(row.id) ?? [])],
  }));
}

/** "3 slides", "1 slide", "No slides". */
export const slideCountLabel = (count: number) => count === 0 ? 'No slides' : `${count} ${count === 1 ? 'slide' : 'slides'}`;

export type CastSort = 'name' | 'count';
export interface CastFilter { lane: CastingOutput | 'all'; roleId: string | 'all' }
export const NO_FILTER: CastFilter = { lane: 'all', roleId: 'all' };

/** Filters (lane, role and an optional name match) and sorts the rows. People on no slide always come last, in name
 * order; the rest by name, or by count (most slides first, then name). People without a name yet sort after named ones. */
export function arrangeCast<T extends { row: CastRow; name: string | null }>(items: readonly T[], filter: CastFilter, sort: CastSort, matches: (item: T) => boolean = () => true): T[] {
  const byName = (a: T, b: T) => (a.name === null ? 1 : 0) - (b.name === null ? 1 : 0) || (a.name ?? '').localeCompare(b.name ?? '', undefined, { sensitivity: 'base', numeric: true }) || a.row.poolId.localeCompare(b.row.poolId);
  const kept = items.filter(item => (filter.lane === 'all' || item.row.lanes.includes(filter.lane)) && (filter.roleId === 'all' || item.row.roleIds.includes(filter.roleId)) && matches(item));
  return kept.sort((a, b) => {
    const unused = (a.row.slides.length === 0 ? 1 : 0) - (b.row.slides.length === 0 ? 1 : 0); if (unused) return unused;
    if (sort === 'count') { const more = b.row.slides.length - a.row.slides.length; if (more) return more; }
    return byName(a, b);
  });
}
