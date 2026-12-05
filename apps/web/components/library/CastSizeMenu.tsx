'use client';

import { ViewSizeMenu } from '../ui/ViewSizeMenu';
import { DENSITIES, GRID_CHOICES, type GridColumns, type ListDensity } from './cast-view-prefs';

/** The Cast Library's size button (owner 2026-12-05), after Filters and Add manually. In Grid it sets how many
 * columns the cards use ("Card size"); in List it picks one of five row templates ("Row height"). Both choices apply
 * live behind the popup and are kept in this browser. */
export function CastSizeMenu({ layout, columns, onColumns, density, onDensity }: {
  layout: 'grid' | 'list'; columns: GridColumns; onColumns: (value: GridColumns) => void; density: ListDensity; onDensity: (value: ListDensity) => void;
}) {
  return <ViewSizeMenu layout={layout} columns={columns} columnChoices={GRID_CHOICES} onColumns={onColumns} density={density} densities={DENSITIES} onDensity={onDensity}
    gridNote={across => `${across} across · the picture grows most`} densityNote="Taller rows show more of each person" />;
}
