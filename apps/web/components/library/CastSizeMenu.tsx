'use client';

import { useId, useRef, type KeyboardEvent } from 'react';
import { AnimatePresence, m as motion, useReducedMotion } from 'motion/react';
import { Icon } from '../Icon';
import { glide, settle } from '../motion/presets';
import { BarMenu } from '../slide-editor/WorkspaceMenus';
import { DENSITIES, GRID_CHOICES, type GridColumns, type ListDensity } from './cast-view-prefs';

/** The Cast Library's size button (owner 2026-12-05), after Filters and Add manually. In Grid it sets how many
 * columns the cards use ("Card size"); in List it picks one of five row templates ("Row height"). Both choices apply
 * live behind the popup and are kept in this browser. */
export function CastSizeMenu({ layout, columns, onColumns, density, onDensity }: {
  layout: 'grid' | 'list'; columns: GridColumns; onColumns: (value: GridColumns) => void; density: ListDensity; onDensity: (value: ListDensity) => void;
}) {
  const label = layout === 'grid' ? 'Card size' : 'Row height';
  const reduced = useReducedMotion() === true;
  // The glyph turns over and cross-fades when the view changes.
  const glyph = <span className="cast-size-glyph" aria-hidden="true"><AnimatePresence mode="popLayout" initial={false}>
    <motion.span key={layout} className="cast-size-glyph-face" initial={reduced ? false : { opacity: 0, rotate: -90, scale: 0.6 }} animate={{ opacity: 1, rotate: 0, scale: 1 }}
      exit={reduced ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, rotate: 90, scale: 0.6 }} transition={settle}><Icon name={layout === 'grid' ? 'columns' : 'rows'} /></motion.span>
  </AnimatePresence></span>;
  return <BarMenu icon={layout === 'grid' ? 'columns' : 'rows'} label={label} title={label} className="cast-size-menu" triggerClassName="icon-button filter-toggle cast-size-toggle" glyph={glyph}>
    {() => layout === 'grid' ? <GridPicker value={columns} onChange={onColumns} /> : <DensityPicker value={density} onChange={onDensity} />}
  </BarMenu>;
}

/** Arrow keys move the choice inside a radio group (roving focus). */
function useRoving<T>(values: readonly T[], value: T, onChange: (value: T) => void) {
  const group = useRef<HTMLDivElement>(null);
  function keys(event: KeyboardEvent<HTMLDivElement>) {
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    const edge = event.key === 'Home' ? 0 : event.key === 'End' ? values.length - 1 : -1;
    if (!step && edge < 0) return;
    event.preventDefault();
    const at = values.indexOf(value); const next = edge >= 0 ? edge : (at + step + values.length) % values.length;
    onChange(values[next]);
    requestAnimationFrame(() => group.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next]?.focus());
  }
  return { group, keys };
}

const PREVIEW_TILES = 16;
function GridPicker({ value, onChange }: { value: GridColumns; onChange: (value: GridColumns) => void }) {
  const pill = useId(); const { group, keys } = useRoving(GRID_CHOICES, value, onChange);
  const shown = value === 'auto' ? 5 : value;
  return <div className="cast-size-pop">
    <div className="cast-size-head"><span className="cast-size-title">Card size</span>
      <span className="cast-size-note">{value === 'auto' ? 'Fits the screen' : `${value} across · the picture grows most`}</span></div>
    {/* A small live grid that reflows to the choice. */}
    <div className="cast-size-preview" aria-hidden="true" style={{ '--preview-cols': shown } as React.CSSProperties}>
      {Array.from({ length: PREVIEW_TILES }, (_, n) => <motion.span key={n} layout className="cast-size-tile" transition={{ ...settle, delay: n * 0.012 }}
        style={{ opacity: n < shown * 3 ? 1 : 0.18 }}><i /><b /></motion.span>)}
    </div>
    <div ref={group} className="cast-size-choices" role="radiogroup" aria-label="Cards across" onKeyDown={keys}>
      {GRID_CHOICES.map(choice => { const on = choice === value;
        return <button key={choice} type="button" role="radio" aria-checked={on} tabIndex={on ? 0 : -1} className="cast-size-choice"
          aria-label={choice === 'auto' ? 'Auto: fits the screen' : `${choice} across`} onClick={() => onChange(choice)}>
          {on && <motion.span layoutId={pill} className="cast-size-pill" transition={glide} aria-hidden="true" />}
          <span className="cast-size-choice-label">{choice === 'auto' ? 'Auto' : choice}</span>
        </button>; })}
    </div>
  </div>;
}

function DensityPicker({ value, onChange }: { value: ListDensity; onChange: (value: ListDensity) => void }) {
  const pill = useId(); const values = DENSITIES.map(item => item.value); const { group, keys } = useRoving(values, value, onChange);
  return <div className="cast-size-pop">
    <div className="cast-size-head"><span className="cast-size-title">Row height</span><span className="cast-size-note">Taller rows show more of each person</span></div>
    <div ref={group} className="cast-density-choices" role="radiogroup" aria-label="Row height" onKeyDown={keys}>
      {DENSITIES.map(item => { const on = item.value === value;
        return <button key={item.value} type="button" role="radio" aria-checked={on} tabIndex={on ? 0 : -1} className="cast-density-choice" data-density={item.value}
          aria-label={`${item.name}: ${item.hint}`} onClick={() => onChange(item.value)}>
          {on && <motion.span layoutId={pill} className="cast-size-pill" transition={glide} aria-hidden="true" />}
          {/* A tiny row in its real proportion. */}
          <span className="cast-density-skeleton" aria-hidden="true"><i className="sk-thumb" /><span className="sk-lines">{Array.from({ length: Math.min(item.value + 1, 5) }, (_, n) => <b key={n} />)}</span></span>
          <span className="cast-density-text"><span className="cast-density-name">{item.name}</span><span className="cast-density-hint">{item.hint}</span></span>
        </button>; })}
    </div>
  </div>;
}
