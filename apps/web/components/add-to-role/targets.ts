import type { SheetState } from '../slide-editor/sheets/sheet-store';
import type { PersonIn } from './plan';

/** Which side panels go into the Add-to-role popup (package I): only cast profiles (`profile` panels, keyed by the
 * library person). Every other panel is counted as skipped and left exactly where it is: open, in its group, in order. */
export interface CastTargets { people: (PersonIn & { key: string })[]; skipped: number }

export function castTargets(state: SheetState, keys: readonly string[]): CastTargets {
  const people: CastTargets['people'] = []; const seen = new Set<string>(); let skipped = 0;
  for (const key of keys) {
    const entry = state.entries[key]; if (!entry) continue;
    if (entry.kind !== 'profile' || !entry.id) { skipped++; continue; }
    if (seen.has(entry.id)) continue; seen.add(entry.id);
    people.push({ key, candidateId: entry.id, name: entry.label });
  }
  return { people, skipped };
}

/** The action's name: "Add to role" for one profile alone, "Add 5 to role" when there are several or other panels. */
export function addToRoleLabel(targets: CastTargets): string {
  return targets.people.length === 1 && !targets.skipped ? 'Add to role' : `Add ${targets.people.length} to role`;
}
