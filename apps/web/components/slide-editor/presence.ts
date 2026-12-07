/** Where people already are in this presentation (item 11, m69d): a person is on a slide once, and may be on many slides.
 * Slide numbers are the printed page each slot starts on, so they match the strip and the PDF. */
export interface Presence { slotIds: Set<string>; slides: number[] }

/** The printed page number (1-based) each slot starts on. */
export function slotPageNumbers(pages: readonly { index: number }[], slotOf: (page: never) => string | null): Map<string, number> {
  const numbers = new Map<string, number>();
  for (const page of pages) { const slotId = slotOf(page as never); if (slotId && !numbers.has(slotId)) numbers.set(slotId, page.index + 1); }
  return numbers;
}

/** Every project person's slots and slide numbers, from the active casting choices of every lane. */
export function presenceByPerson(assignments: readonly { slot_id: string; workspace_candidate_id: string; archived?: boolean }[], pageOf: ReadonlyMap<string, number>): Map<string, Presence> {
  const result = new Map<string, Presence>();
  for (const row of assignments) {
    if (row.archived) continue;
    let entry = result.get(row.workspace_candidate_id); if (!entry) result.set(row.workspace_candidate_id, entry = { slotIds: new Set(), slides: [] });
    entry.slotIds.add(row.slot_id); const page = pageOf.get(row.slot_id); if (page !== undefined && !entry.slides.includes(page)) entry.slides.push(page);
  }
  for (const entry of result.values()) entry.slides.sort((a, b) => a - b);
  return result;
}

/** "On this slide", "In this presentation · slides 3, 7", or null when the person is on no slide. */
export function presenceLabel(entry: Presence | undefined, slotId: string | null): string | null {
  if (!entry || !entry.slotIds.size) return null;
  if (slotId && entry.slotIds.has(slotId)) return 'On this slide';
  const shown = entry.slides.slice(0, 6); const more = entry.slides.length - shown.length;
  return shown.length ? `In this presentation · ${shown.length === 1 && !more ? 'slide' : 'slides'} ${shown.join(', ')}${more > 0 ? ` +${more}` : ''}` : 'In this presentation';
}
