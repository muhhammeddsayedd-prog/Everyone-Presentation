'use client';

import { useId, useRef, type KeyboardEvent } from 'react';
import { AnimatePresence, m as motion, useReducedMotion } from 'motion/react';
import { Icon } from '../Icon';
import { glide, settle } from '../motion/presets';
import { BarMenu } from '../slide-editor/WorkspaceMenus';

export type ColumnChoice = 'auto' | number;
export interface DensityChoice<D extends number> { value: D; name: string; hint: string }

/** The size button beside Grid/List (Cast Library and Projects, owner 2026-12-05). In Grid it sets how many cards go
 * across ("Card size"); in List it picks a row template ("Row height"). Choices apply live behind the popup. */
export function ViewSizeMenu<C extends ColumnChoice, D extends number>({ layout, columns, columnChoices, onColumns, density, densities, onDensity,
  gridNote, densityNote, className }: {
  layout: 'grid' | 'list';
  columns: C; columnChoices: readonly C[]; onColumns: (value: C) => void;
  density: D; densities: readonly DensityChoice<D>[]; onDensity: (value: D) => void;
  /** The note under "Card size" for a fixed number across. */ gridNote: (across: number) => string;
  densityNote: string; className?: string;
}) {
  const label = layout === 'grid' ? 'Card size' : 'Row height';
  const reduced = useReducedMotion() === true;
  // The glyph turns over and cross-fades when the view changes.
  const glyph = <span className="cast-size-glyph" aria-hidden="true"><AnimatePresence mode="popLayout" initial={false}>
    <motion.span key={layout} className="cast-size-glyph-face" initial={reduced ? false : { opacity: 0, rotate: -90, scale: 0.6 }} animate={{ opacity: 1, rotate: 0, scale: 1 }}
      exit={reduced ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, rotate: 90, scale: 0.6 }} transition={settle}><Icon name={layout === 'grid' ? 'columns' : 'rows'} /></motion.span>
  </AnimatePresence></span>;
  return <BarMenu icon={layout === 'grid' ? 'columns' : 'rows'} label={label} title={label} className={`cast-size-menu${className ? ` ${className}` : ''}`} triggerClassName="icon-button filter-toggle cast-size-toggle" glyph={glyph}>
    {() => layout === 'grid' ? <GridPicker value={columns} choices={columnChoices} onChange={onColumns} note={gridNote} />
      : <DensityPicker value={density} densities={densities} onChange={onDensity} note={densityNote} />}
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
function GridPicker<C extends ColumnChoice>({ value, choices, onChange, note }: { value: C; choices: readonly C[]; onChange: (value: C) => void; note: (across: number) => string }) {
  const pill = useId(); const { group, keys } = useRoving(choices, value, onChange);
  const shown = value === 'auto' ? 5 : Number(value);
  return <div className="cast-size-pop">
    <div className="cast-size-head"><span className="cast-size-title">Card size</span>
      <span className="cast-size-note">{value === 'auto' ? 'Fits the screen' : note(shown)}</span></div>
    {/* A small live grid that reflows to the choice. */}
    <div className="cast-size-preview" aria-hidden="true" style={{ '--preview-cols': shown } as React.CSSProperties}>
      {Array.from({ length: PREVIEW_TILES }, (_, n) => <motion.span key={n} layout className="cast-size-tile" transition={{ ...settle, delay: n * 0.012 }}
        style={{ opacity: n < shown * 3 ? 1 : 0.18 }}><i /><b /></motion.span>)}
    </div>
    <div ref={group} className="cast-size-choices" role="radiogroup" aria-label="Cards across" onKeyDown={keys}>
      {choices.map(choice => { const on = choice === value;
        return <button key={choice} type="button" role="radio" aria-checked={on} tabIndex={on ? 0 : -1} className="cast-size-choice"
          aria-label={choice === 'auto' ? 'Auto: fits the screen' : `${choice} across`} onClick={() => onChange(choice)}>
          {on && <motion.span layoutId={pill} className="cast-size-pill" transition={glide} aria-hidden="true" />}
          <span className="cast-size-choice-label">{choice === 'auto' ? 'Auto' : choice}</span>
        </button>; })}
    </div>
  </div>;
}

function DensityPicker<D extends number>({ value, densities, onChange, note }: { value: D; densities: readonly DensityChoice<D>[]; onChange: (value: D) => void; note: string }) {
  const pill = useId(); const values = densities.map(item => item.value); const { group, keys } = useRoving(values, value, onChange);
  return <div className="cast-size-pop">
    <div className="cast-size-head"><span className="cast-size-title">Row height</span><span className="cast-size-note">{note}</span></div>
    <div ref={group} className="cast-density-choices" role="radiogroup" aria-label="Row height" onKeyDown={keys}>
      {densities.map(item => { const on = item.value === value;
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
