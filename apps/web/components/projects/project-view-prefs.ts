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

/* c25 (owner 2026-12-24): which projects (My projects / Shared with me / All / Hidden) and the sort, kept in this browser. */
export type ProjectWhose = 'all' | 'mine' | 'shared' | 'hidden';
export type ProjectSort = 'last_edited' | 'created' | 'name' | 'client' | 'manual';
export const PROJECT_WHOSE_KEY = 'eps.projects.whose';
export const PROJECT_SORT_KEY = 'eps.projects.sort';
export const PROJECT_WHOSE: readonly { value: ProjectWhose; label: string }[] = [
  { value: 'mine', label: 'My projects' }, { value: 'shared', label: 'Shared with me' }, { value: 'all', label: 'All' }, { value: 'hidden', label: 'Hidden' },
];
export const PROJECT_SORTS: readonly { value: ProjectSort; label: string }[] = [
  { value: 'last_edited', label: 'Last edited' }, { value: 'created', label: 'Created' }, { value: 'name', label: 'Name A–Z' }, { value: 'client', label: 'Client' }, { value: 'manual', label: 'My order' },
];
export function parseProjectWhose(raw: unknown): ProjectWhose { return PROJECT_WHOSE.some(item => item.value === raw) ? raw as ProjectWhose : 'all'; }
export function parseProjectSort(raw: unknown): ProjectSort { return PROJECT_SORTS.some(item => item.value === raw) ? raw as ProjectSort : 'last_edited'; }
