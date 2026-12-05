'use client';

import { useStoredChoice } from '../ui/useStoredChoice';
import { DENSITY_KEY, GRID_KEY, parseGridColumns, parseListDensity, type GridColumns, type ListDensity } from './cast-view-prefs';

export function useGridColumns(): [GridColumns, (value: GridColumns) => void] { return useStoredChoice(GRID_KEY, parseGridColumns); }

export function useListDensity(): [ListDensity, (value: ListDensity) => void] { return useStoredChoice(DENSITY_KEY, parseListDensity); }
