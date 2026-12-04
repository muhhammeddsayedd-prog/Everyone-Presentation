/** Cast Library view preferences (owner 2026-12-05), kept in this browser. Pure parsing, tested without a browser. */

export type GridColumns = 'auto' | 2 | 3 | 4 | 5 | 6 | 7 | 8;
export type ListDensity = 1 | 2 | 3 | 4 | 5;

export const GRID_CHOICES: readonly GridColumns[] = ['auto', 2, 3, 4, 5, 6, 7, 8];
export const DEFAULT_COLUMNS: GridColumns = 'auto';
export const DEFAULT_DENSITY: ListDensity = 2;
/** The five list row templates, shortest first. */
export const DENSITIES: readonly { value: ListDensity; name: string; hint: string }[] = [
  { value: 1, name: 'Compact', hint: 'One line per person' },
  { value: 2, name: 'Cozy', hint: 'Name, key facts and tapes' },
  { value: 3, name: 'Detailed', hint: 'Both fact lines, languages and casting ID' },
  { value: 4, name: 'Large', hint: 'Playable picture and a fact grid' },
  { value: 5, name: 'Showcase', hint: 'Big picture and every supplied fact' },
];

export const GRID_KEY = 'eps.library.gridColumns';
export const DENSITY_KEY = 'eps.library.listDensity';

export function parseGridColumns(raw: unknown): GridColumns {
  if (raw === 'auto') return 'auto';
  const value = typeof raw === 'string' && /^[2-8]$/u.test(raw) ? Number(raw) : raw;
  return typeof value === 'number' && Number.isInteger(value) && value >= 2 && value <= 8 ? value as GridColumns : DEFAULT_COLUMNS;
}

export function parseListDensity(raw: unknown): ListDensity {
  const value = typeof raw === 'string' && /^[1-5]$/u.test(raw) ? Number(raw) : raw;
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 5 ? value as ListDensity : DEFAULT_DENSITY;
}
