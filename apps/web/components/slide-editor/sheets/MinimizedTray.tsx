'use client';

import { m as motion, useIsPresent, useReducedMotion } from 'motion/react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent, type MouseEvent } from 'react';
import { useRouter } from 'next/navigation';
import { createPortal } from 'react-dom';
import { Icon, type IconName } from '../../Icon';
import { SegmentIndicator } from '../../motion/SegmentIndicator';
import { settle } from '../../motion/presets';
import { useFocusTrap } from '../../ui/Overlay';
import { useToast } from '../../ui/Toast';
import { useUnsavedChanges } from '../../ui/UnsavedChanges';
import { Modal } from '../../ui/Overlay';
import { AvailabilityEditor, type AvailabilityPerson } from '../../availability/Availability';
import { useActiveProject, useProjectAvailability } from '../../availability/availability-store';
import { useGroupShortcuts } from '../../shortcuts/ShortcutLayer';
import { SlideActionBar, type SlideAction } from '../SlideActionBar';
import { EMPTY_SELECTION, extendSlide, pickSlide, pruneSelection, selectAll, type SlideSelection } from '../slide-selection';
import { mountSnapshot, snapshotSheet } from './sheet-snapshot';
import {
  arrangeDock, dockUnits, groupLabel, groupUnits, moveDockUnit, renameGroup, ungroup, unitKeys, type DockUnit, type SheetEntry, type SheetKind,
} from './sheet-store';
import { drawable, useSheets, useSheetState } from './WorkspaceSheets';
import { ADD_TO_ROLE_SHORTCUT, addToRoleLabel, isAddToRoleShortcut, useAddToRole } from '../../add-to-role/AddToRole';

const KIND_ICON: Record<SheetKind, IconName> = { people: 'people', brief: 'file', project: 'brief', generate: 'sparkle', profile: 'people', role: 'edit', manual: 'plus', replace: 'image' };
const KIND_TITLE: Record<SheetKind, string> = { people: 'People in this project', brief: 'Brief & sources', project: 'Project & logos', generate: 'Generate', profile: 'Profile', role: 'Role', manual: 'Add manually', replace: 'Replace picture' };

/** What a card says about a panel: read from the real panel (its title and mode) when it is on this page, so it always
 * matches; a project panel from another page says which project it belongs to. */
function describe(entry: SheetEntry, element: HTMLElement | null) {
  const title = element?.dataset.sheetTitle || (entry.label ? `${KIND_TITLE[entry.kind]} · ${entry.label}` : KIND_TITLE[entry.kind]);
  const mode = element?.querySelector('.se-sheet-eyebrow > span:last-child')?.textContent?.trim() || (entry.kind === 'profile' ? 'Cast Library' : entry.workspace ? 'Project panel' : '');
  const project = entry.workspace ? entry.workspace.project ?? 'Project' : null;
  return { title, mode, icon: KIND_ICON[entry.kind], project };
}

/** The minimized panels list (owner sketch 2026-12-04). It rises from the dock over every open panel.
 * - Grid or list view.
 * - Each card is a live copy of its panel.
 * - Click opens a panel in front of the others. Ctrl/Cmd-click and Shift-click select several.
 * - Right-click (or the context-menu key, or Shift+F10) shows the action bar: open, arrange, group, rename, close.
 * - Two or more selected: a bar to open them together, group them or close them.
 * - Drag a card to arrange. */
export function MinimizedTray() {
  const api = useSheets()!; const state = useSheetState(api.store); const present = useIsPresent(); const reduced = useReducedMotion() === true;
  const router = useRouter(); const toast = useToast(); const { confirmLeave } = useUnsavedChanges(); const addToRole = useAddToRole();
  const tray = useRef<HTMLElement>(null); const list = useRef<HTMLDivElement>(null); const titleId = useId(); const hintId = useId();
  useFocusTrap(tray, () => api.setTrayOpen(false), undefined, present);
  const units = dockUnits(state); const order = units.map(unit => unit.id);
  const [selection, setSelection] = useState<SlideSelection>(EMPTY_SELECTION);
  const [focus, setFocus] = useState(0); const [menu, setMenu] = useState<{ title: string; at: { x: number; y: number }; actions: SlideAction[] } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null); const [dragging, setDragging] = useState<string | null>(null);
  const live = pruneSelection(selection, order); if (live !== selection) setSelection(live);
  const focused = Math.min(focus, Math.max(0, units.length - 1));
  // The first card takes focus when the list opens; later moves follow the roving focus.
  useEffect(() => { list.current?.querySelector<HTMLElement>(`[data-unit-index="${focused}"]`)?.focus(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const cardRect = (unitId: string) => list.current?.querySelector<HTMLElement>(`[data-unit="${CSS.escape(unitId)}"] .sp-card-preview`)?.getBoundingClientRect() ?? null;
  /** Opens panels in front. Profiles and this page's project panels open here. A project panel from another page
   * takes you to its workspace first (owner 2026-12-06); panels of further projects stay minimized. */
  async function open(unitIds: readonly string[]) {
    const from: Record<string, DOMRect> = {};
    for (const unit of units.filter(item => unitIds.includes(item.id))) { const rect = cardRect(unit.id); if (rect) for (const key of unit.keys) from[key] = rect; }
    const keys = unitKeys(state, unitIds);
    const away = keys.map(key => state.entries[key]).filter(entry => entry && !drawable(entry, api.mounted));
    if (!away.length) { api.restore(keys, from); api.setTrayOpen(false); return; }
    const target = away[0].workspace!; const left = away.filter(entry => entry.workspace?.id !== target.id);
    if (!await confirmLeave()) return;
    api.restore(keys.filter(key => !left.some(entry => entry.key === key)), from); api.setTrayOpen(false);
    router.push(target.href);
    if (left.length) toast({ message: `Opening ${target.project ?? 'the project'}. ${left.length === 1 ? 'One panel from another project stays' : `${left.length} panels from other projects stay`} minimized.` });
  }
  const close = (unitIds: readonly string[]) => { const keys = unitKeys(state, unitIds); setSelection(EMPTY_SELECTION); api.closeWithUndo(keys); };
  const group = (unitIds: readonly string[]) => { api.store.set(current => groupUnits(current, unitIds)); setSelection(EMPTY_SELECTION); };
  const move = (unitId: string, step: -1 | 1) => { api.store.set(current => moveDockUnit(current, unitId, step)); setFocus(Math.max(0, Math.min(units.length - 1, order.indexOf(unitId) + step))); };
  const chosen = selection.keys;
  // Package K: availability of the cast profiles among the chosen panels, for the project open on this page. Not shown at
  // all for panels with no profile; profiles outside the project are left out (the label counts them).
  const project = useActiveProject(); const availability = useProjectAvailability(project?.workspaceId ?? null);
  const [availFor, setAvailFor] = useState<AvailabilityPerson[] | null>(null);
  function availabilityAction(unitIds: readonly string[]): SlideAction | null {
    const profiles = unitKeys(state, unitIds).map(key => state.entries[key]).filter(entry => entry?.kind === 'profile' && entry.id);
    if (!profiles.length) return null;
    const people = profiles.flatMap(entry => { const id = project?.poolByCandidate.get(entry.id!); return id ? [{ id, name: entry.label ?? 'Unnamed person' }] : []; });
    const outside = profiles.length - people.length;
    const label = outside ? `Availability · ${people.length} of ${profiles.length} ${profiles.length === 1 ? 'person' : 'people'}` : people.length > 1 ? `Availability · ${people.length} people` : 'Availability';
    return { key: 'availability', icon: 'clock', label,
      disabled: !project ? 'Open a project to set availability (it is per project)' : !people.length ? `Not in ${project.name ?? 'this project'}` : false,
      onSelect: () => setAvailFor(people) };
  }

  /** Package I: "Add to role" only where there is at least one cast profile; other panels are not touched. */
  function roleAction(unitIds: readonly string[]): SlideAction[] {
    if (!addToRole) return [];
    const keys = unitKeys(state, unitIds); const targets = addToRole.targets(keys);
    if (!targets.people.length) return [];
    const label = addToRoleLabel(targets);
    return [{ key: 'add-to-role', icon: 'user-plus', label: targets.skipped ? `${label} (${targets.skipped} other ${targets.skipped === 1 ? 'panel stays' : 'panels stay'})` : `${label} · ${ADD_TO_ROLE_SHORTCUT}`,
      onSelect: () => { setSelection(EMPTY_SELECTION); addToRole.openFor(keys); }, split: true }];
  }
  function actionsFor(unit: DockUnit, picked: readonly string[]): SlideAction[] {
    const at = order.indexOf(unit.id); const others = picked.filter(id => id !== unit.id);
    const name = unit.kind === 'group' ? groupLabel(unit.group) : describe(state.entries[unit.id], api.element(unit.id)).title;
    const list: SlideAction[] = [
      { key: 'open', icon: 'eye', label: unit.kind === 'group' ? `Open ${name} (${unit.keys.length} panels)` : `Open ${name}`, onSelect: () => void open([unit.id]) },
      ...roleAction([unit.id]),
      { key: 'earlier', icon: 'arrow-up', label: 'Move earlier', disabled: at === 0 && 'Already first', onSelect: () => move(unit.id, -1), split: true },
      { key: 'later', icon: 'arrow-down', label: 'Move later', disabled: at === units.length - 1 && 'Already last', onSelect: () => move(unit.id, 1) },
      { key: 'group', icon: 'group', label: others.length ? `Group with ${others.length} selected` : 'Group with selected', disabled: !others.length && 'Select other panels first (Ctrl or Shift + click)',
        onSelect: () => group([unit.id, ...others]), split: true },
    ];
    if (unit.kind === 'group') list.push(
      { key: 'rename', icon: 'edit', label: 'Rename group', onSelect: () => setRenaming(unit.group.id) },
      { key: 'ungroup', icon: 'ungroup', label: 'Ungroup', onSelect: () => api.store.set(current => ungroup(current, unit.group.id)) });
    const avail = availabilityAction([unit.id]); if (avail) list.push(avail);
    list.push(
      { key: 'close', icon: 'trash', label: unit.kind === 'group' ? `Close ${name}` : 'Close', danger: true, onSelect: () => close([unit.id]), split: true },
      { key: 'others', icon: 'close', label: 'Close the others', disabled: units.length < 2 && 'Nothing else is minimized', onSelect: () => close(order.filter(id => id !== unit.id)) });
    return list;
  }
  const multi: SlideAction[] = [
    { key: 'open', icon: 'eye', label: `Open ${chosen.length} together`, onSelect: () => void open(chosen) },
    ...roleAction(chosen),
    { key: 'group', icon: 'group', label: `Group ${chosen.length}`, onSelect: () => group(chosen) },
    ...(() => { const groups = units.filter(unit => chosen.includes(unit.id) && unit.kind === 'group');
      return groups.length ? [{ key: 'ungroup', icon: 'ungroup' as const, label: groups.length === 1 ? 'Ungroup' : `Ungroup ${groups.length} groups`,
        onSelect: () => { api.store.set(current => groups.reduce((next, unit) => unit.kind === 'group' ? ungroup(next, unit.group.id) : next, current)); setSelection(EMPTY_SELECTION); } }] : []; })(),
    ...(() => { const avail = availabilityAction(chosen); return avail ? [avail] : []; })(),
    { key: 'close', icon: 'trash', label: `Close ${chosen.length}`, danger: true, onSelect: () => close(chosen), split: true },
    { key: 'clear', icon: 'close', label: 'Clear selection', onSelect: () => setSelection(EMPTY_SELECTION) },
  ];

  // Package K: Cmd/Ctrl+G groups the selected panels, Cmd/Ctrl+Shift+G ungroups (a selection, or the focused card).
  const focusedUnit = units[focused];
  useGroupShortcuts('panels', { label: 'panels', selection: chosen.length ? chosen : focusedUnit ? [focusedUnit.id] : [],
    actions: () => chosen.length > 1 ? multi : focusedUnit ? actionsFor(units.find(unit => unit.id === chosen[0]) ?? focusedUnit, chosen) : [], root: () => tray.current });
  function click(event: MouseEvent, unit: DockUnit, index: number) {
    setFocus(index);
    const toggle = event.ctrlKey || event.metaKey; const range = event.shiftKey;
    if (toggle || range) { event.preventDefault(); setSelection(current => pickSlide(current, order, unit.id, { toggle, range })); return; }
    void open([unit.id]);
  }
  function menuAt(unit: DockUnit, index: number, at: { x: number; y: number }) {
    setFocus(index);
    // Right-click on a card outside the selection works on that card alone (with the others still selected, it
    // offers to group with them).
    const title = unit.kind === 'group' ? groupLabel(unit.group) : describe(state.entries[unit.id], api.element(unit.id)).title;
    setMenu({ title, at, actions: actionsFor(unit, chosen) });
  }
  function keys(event: KeyboardEvent<HTMLDivElement>) {
    if (renaming || !units.length) return;
    const unit = units[focused]; const go = (next: number) => { const index = Math.max(0, Math.min(units.length - 1, next)); setFocus(index);
      list.current?.querySelector<HTMLElement>(`[data-unit-index="${index}"]`)?.focus(); return index; };
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    if (step) { event.preventDefault();
      if (event.shiftKey) { const { selection: next, focus: at } = extendSlide(selection, order, unit.id, step as -1 | 1); setSelection(next); go(order.indexOf(at)); } else go(focused + step); return; }
    if (event.key === 'Home' || event.key === 'End') { event.preventDefault(); go(event.key === 'Home' ? 0 : units.length - 1); return; }
    if (event.key === 'Enter') { event.preventDefault(); void open(chosen.length > 1 && chosen.includes(unit.id) ? chosen : [unit.id]); return; }
    if (event.key === ' ') { event.preventDefault(); setSelection(current => pickSlide(current, order, unit.id, { toggle: true })); return; }
    if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); close(chosen.includes(unit.id) ? chosen : [unit.id]); return; }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') { event.preventDefault(); setSelection(selectAll(order)); return; }
    if (isAddToRoleShortcut(event) && addToRole) { const ids = chosen.length > 1 && chosen.includes(unit.id) ? chosen : [unit.id];
      const keys = unitKeys(state, ids); if (addToRole.targets(keys).people.length) { event.preventDefault(); setSelection(EMPTY_SELECTION); addToRole.openFor(keys); } return; }
    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) { event.preventDefault();
      const rect = list.current?.querySelector<HTMLElement>(`[data-unit-index="${focused}"]`)?.getBoundingClientRect();
      menuAt(unit, focused, rect ? { x: rect.left + 12, y: rect.top + 24 } : { x: 40, y: 40 }); return; }
    if (event.key === 'Escape' && chosen.length) { event.preventDefault(); setSelection(EMPTY_SELECTION); }
  }
  // Drag to arrange: the card under the pointer swaps places live, and the others glide aside.
  function dragOver(event: DragEvent, unit: DockUnit) {
    if (!dragging || dragging === unit.id) return; event.preventDefault();
    const next = order.filter(id => id !== dragging); const at = next.indexOf(unit.id); const after = order.indexOf(dragging) < order.indexOf(unit.id);
    next.splice(after ? at + 1 : at, 0, dragging); api.store.set(current => arrangeDock(current, next));
  }

  const count = state.dock.length;
  if (typeof document === 'undefined') return null;
  return createPortal(<div className="sp-tray-layer">
    <motion.div className="sp-tray-scrim" aria-hidden="true" onMouseDown={() => api.setTrayOpen(false)}
      initial={reduced ? false : { opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} />
    <motion.section ref={tray} className="sp-tray" role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={hintId} tabIndex={-1} data-view={api.view}
      initial={reduced ? false : { opacity: 0, scale: 0.9, y: 24 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 0.94, y: 18, transition: { duration: 0.16 } }}
      transition={settle} style={{ transformOrigin: '100% 100%' }}>
      <header className="sp-tray-head">
        <div className="sp-tray-title">
          <span className="sp-tray-eyebrow"><span className="sp-tray-eyebrow-icon" aria-hidden="true"><Icon name="layers" /></span>Side panels</span>
          <h2 id={titleId}>Minimized <span className="sp-tray-count">{count}</span></h2>
        </div>
        <div className="segmented sp-tray-view" role="group" aria-label="Show as"><SegmentIndicator />
          <button type="button" aria-pressed={api.view === 'grid'} onClick={() => api.setView('grid')}><Icon name="board" />Grid</button>
          <button type="button" aria-pressed={api.view === 'list'} onClick={() => api.setView('list')}><Icon name="menu" />List</button>
        </div>
        <button type="button" className="sp-tray-close" aria-label="Close the list" onClick={() => api.setTrayOpen(false)}><Icon name="close" /></button>
      </header>
      <p id={hintId} className="sp-tray-hint">Click to open · Ctrl or Shift + click to select several · right-click for actions · drag to arrange</p>
      <motion.div ref={list} layout className="sp-cards" role="listbox" aria-multiselectable="true" aria-label="Minimized panels" data-view={api.view} onKeyDown={keys}>
        {units.map((unit, index) => <Card key={unit.id} unit={unit} index={index} selected={chosen.includes(unit.id)} focused={index === focused} dragging={dragging === unit.id}
          renaming={unit.kind === 'group' && renaming === unit.group.id} reduced={reduced}
          onRename={name => { if (unit.kind === 'group' && name !== null) api.store.set(current => renameGroup(current, unit.group.id, name)); setRenaming(null);
            requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-unit-index="${index}"]`)?.focus()); }}
          onClick={event => click(event, unit, index)} onMenu={at => menuAt(unit, index, at)} onFocus={() => setFocus(index)}
          onDragStart={() => { setDragging(unit.id); setMenu(null); }} onDragEnd={() => setDragging(null)} onDragOver={event => dragOver(event, unit)} />)}
      </motion.div>
      {chosen.length > 1 && <div className="sp-tray-bar"><SlideActionBar docked title={`${chosen.length} panels selected`} actions={multi} /></div>}
    </motion.section>
    {menu && <SlideActionBar title={menu.title} at={menu.at} actions={menu.actions} onClose={() => setMenu(null)} />}
    {availFor && project && <Modal title={availFor.length === 1 ? `Availability · ${availFor[0].name}` : `Availability · ${availFor.length} people`}
      description={project.name ? `In ${project.name}` : undefined} onClose={() => setAvailFor(null)}>
      <AvailabilityEditor workspaceId={project.workspaceId} people={availFor} saved={availability.items} canWrite={project.canWrite}
        onDone={message => { setAvailFor(null); if (message) toast({ message }); }} /></Modal>}
  </div>, document.body);
}

function Card({ unit, index, selected, focused, dragging, renaming, reduced, onRename, onClick, onMenu, onFocus, onDragStart, onDragEnd, onDragOver }: {
  unit: DockUnit; index: number; selected: boolean; focused: boolean; dragging: boolean; renaming: boolean; reduced: boolean;
  onRename: (name: string | null) => void; onClick: (event: MouseEvent) => void; onMenu: (at: { x: number; y: number }) => void; onFocus: () => void;
  onDragStart: () => void; onDragEnd: () => void; onDragOver: (event: DragEvent) => void;
}) {
  const api = useSheets()!; const state = useSheetState(api.store);
  const entries = unit.keys.map(key => state.entries[key]).filter(Boolean);
  const facts = entries.map(entry => describe(entry, api.element(entry.key)));
  const name = unit.kind === 'group' ? groupLabel(unit.group) : facts[0]?.title ?? 'Panel';
  const projects = [...new Set(facts.map(fact => fact.project).filter(Boolean) as string[])];
  const away = entries.some(entry => !drawable(entry, api.mounted));
  const place = projects.length ? `${projects.length === 1 ? projects[0] : `${projects.length} projects`}${away ? ', opens in the project' : ''}` : '';
  const label = (unit.kind === 'group' ? `${name}, group of ${entries.length}: ${facts.map(fact => fact.title).join(', ')}` : `${name}${facts[0]?.mode ? `, ${facts[0].mode}` : ''}`) + (place ? `, ${place}` : '');
  // The shell animates position (Motion); the card inside is a plain element so native drag and drop work.
  return <motion.div layout layoutId={`sp-unit-${unit.id}`} transition={settle} className="sp-card-shell"
    initial={reduced ? false : { opacity: 0, y: 14, scale: 0.94 }} animate={{ opacity: 1, y: 0, scale: 1, transition: { ...settle, delay: Math.min(index, 10) * 0.035 } }}>
   <div className="sp-card" data-unit={unit.id} data-unit-index={index} data-kind={unit.kind} data-selected={selected || undefined} data-dragging={dragging || undefined}
    role="option" aria-selected={selected} aria-label={label} tabIndex={focused ? 0 : -1} draggable={!renaming}
    onClick={event => { if (!renaming) onClick(event); }} onFocus={onFocus}
    onContextMenu={event => { event.preventDefault(); onMenu({ x: event.clientX, y: event.clientY }); }}
    onDragStart={event => { event.dataTransfer.setData('text/plain', unit.id); event.dataTransfer.effectAllowed = 'move'; onDragStart(); }} onDragEnd={onDragEnd}
    onDragOver={onDragOver} onDrop={event => event.preventDefault()}>
    <div className="sp-card-preview" data-count={Math.min(entries.length, 3)}>
      {unit.kind === 'group'
        ? entries.slice(0, 3).map((entry, n) => <motion.div key={entry.key} layoutId={`sp-snap-${entry.key}`} transition={settle} className="sp-card-layer" style={{ zIndex: 3 - n }}>
          <div className="sp-card-paper" style={{ '--n': n } as CSSProperties}><Snapshot entry={entry} /></div></motion.div>)
        : entries[0] && <motion.div layoutId={`sp-snap-${entries[0].key}`} transition={settle} className="sp-card-layer"><div className="sp-card-paper"><Snapshot entry={entries[0]} /></div></motion.div>}
      <span className="sp-card-check" aria-hidden="true"><Icon name="check" /></span>
      {unit.kind === 'group' && <span className="sp-card-stackcount" aria-hidden="true">{entries.length}</span>}
    </div>
    <div className="sp-card-text">
      <span className="sp-card-eyebrow" aria-hidden="true"><Icon name={unit.kind === 'group' ? 'group' : facts[0]?.icon ?? 'layers'} />{unit.kind === 'group' ? `Group · ${entries.length} panels` : facts[0]?.mode || 'Panel'}</span>
      {renaming ? <RenameField initial={unit.kind === 'group' ? unit.group.name ?? '' : ''} placeholder={name} onDone={onRename} />
        : <strong className="sp-card-title">{name}</strong>}
      {unit.kind === 'group' && !renaming && <span className="sp-card-members">{facts.map(fact => fact.title).join(' · ')}</span>}
      {projects.length > 0 && <span className="sp-card-project" title={away ? 'Opens in its project' : undefined} aria-hidden="true">
        <Icon name="brief" /><span>{projects.length === 1 ? projects[0] : `${projects.length} projects`}</span>{away && <Icon name="arrow" />}</span>}
    </div>
   </div>
  </motion.div>;
}

function RenameField({ initial, placeholder, onDone }: { initial: string; placeholder: string; onDone: (name: string | null) => void }) {
  const [value, setValue] = useState(initial); const field = useRef<HTMLInputElement>(null);
  useEffect(() => { field.current?.focus(); field.current?.select(); }, []);
  return <input ref={field} className="sp-card-rename" aria-label="Group name" value={value} placeholder={placeholder} maxLength={60}
    onClick={event => event.stopPropagation()} onChange={event => setValue(event.target.value)} onBlur={() => onDone(value)}
    onKeyDown={event => { event.stopPropagation(); if (event.key === 'Enter') { event.preventDefault(); onDone(value); } if (event.key === 'Escape') { event.preventDefault(); onDone(null); } }} />;
}

/** A live copy of the minimized panel, refreshed each time the list opens. A panel that is not on this page (a project
 * panel seen from elsewhere) has nothing to copy, so its card shows what it is and where it opens instead. */
function Snapshot({ entry }: { entry: SheetEntry }) {
  const api = useSheets()!; const host = useRef<HTMLDivElement>(null); const [live, setLive] = useState(true);
  useLayoutEffect(() => {
    const element = api.element(entry.key); const box = host.current;
    const snapshot = element && box ? snapshotSheet(element) : null;
    setLive(Boolean(snapshot)); return snapshot && box ? mountSnapshot(box, snapshot) : undefined;
  }, [api, entry.key]);
  const facts = describe(entry, null);
  return <>
    <div ref={host} className="sp-snap" aria-hidden="true" hidden={!live} />
    {!live && <div className="sp-snap-static" aria-hidden="true">
      <span className="sp-snap-static-bar"><span className="sp-snap-static-dot" /><span className="sp-snap-static-mode">{facts.project || facts.mode || 'Panel'}</span></span>
      <span className="sp-snap-static-icon"><Icon name={facts.icon} /></span>
      <strong className="sp-snap-static-title">{facts.title}</strong>
      {facts.project && <span className="sp-snap-static-where">Opens in {facts.project}</span>}
    </div>}
  </>;
}
