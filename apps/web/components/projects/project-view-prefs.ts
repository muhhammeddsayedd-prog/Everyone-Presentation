/** Projects page view preferences (owner 2026-12-05), kept in this browser. Pure parsing, tested without a browser. */

export type ProjectLayout = 'grid' | 'list';
export type ProjectColumns = 'auto' | 2 | 3 | 4 | 5 | 6;
export type ProjectDensity = 1 | 2 | 3 | 4;

export const PROJECT_COLUMN_CHOICES: readonly ProjectColumns[] = ['auto', 2, 3, 4, 5, 6];
export const DEFAULT_PROJECT_LAYOUT: ProjectLayout = 'grid';
export const DEFAULT_PROJECT_COLUMNS: ProjectColumns = 'auto';
export const DEFAULT_PROJECT_DENSITY: ProjectDensity = 2;
/** The four list row templates, shortest first. */
export const PROJECT_DENSITIES: readonly { value: ProjectDensity; name: string; hint: string }[] = [
  { value: 1, name: 'Compact', hint: 'One line per project' },
  { value: 2, name: 'Cozy', hint: 'Name, client, status and presentations' },
  { value: 3, name: 'Detailed', hint: 'Presentation chips and last update' },
  { value: 4, name: 'Large', hint: 'A small folder with its papers' },
];

export const PROJECT_LAYOUT_KEY = 'eps.projects.layout';
export const PROJECT_COLUMNS_KEY = 'eps.projects.gridColumns';
export const PROJECT_DENSITY_KEY = 'eps.projects.listDensity';

export function parseProjectLayout(raw: unknown): ProjectLayout { return raw === 'list' || raw === 'grid' ? raw : DEFAULT_PROJECT_LAYOUT; }

export function parseProjectColumns(raw: unknown): ProjectColumns {
  if (raw === 'auto') return 'auto';
  const value = typeof raw === 'string' && /^[2-6]$/u.test(raw) ? Number(raw) : raw;
  return typeof value === 'number' && Number.isInteger(value) && value >= 2 && value <= 6 ? value as ProjectColumns : DEFAULT_PROJECT_COLUMNS;
}

export function parseProjectDensity(raw: unknown): ProjectDensity {
  const value = typeof raw === 'string' && /^[1-4]$/u.test(raw) ? Number(raw) : raw;
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 4 ? value as ProjectDensity : DEFAULT_PROJECT_DENSITY;
}
