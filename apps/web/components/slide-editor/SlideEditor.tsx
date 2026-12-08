'use client';

import { useCallback, useDeferredValue, useEffect, useRef, useState, useSyncExternalStore, type DragEvent, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { ErrorNotice } from '../Feedback';
import { Icon } from '../Icon';
import { SegmentIndicator } from '../motion/SegmentIndicator';
import { Modal } from '../ui/Overlay';
import type { StageDeck, StagePage } from '../workspace/stage-pages';
import { StageSlide, type RenderedDeck } from '../workspace/StageSlide';
import { useWorkspaceDraft } from '../workspace/WorkspaceDraftProvider';
import { useCommands } from './commands';
import { buildTargets, collectHits, type SlideTargets } from './hit-map';
import { useDraftDeck } from './useDraftDeck';
import { groupShortcutEntries } from '../shortcuts/group-shortcuts';
import { SlideActionBar, type SlideAction } from './SlideActionBar';
import { railBlocks, useSlideOrganizer, type SlideOrganizer } from './useSlideOrganizer';
import { useFocusRole } from '../claude-prompts/prompt-focus';

/** What a mode draws over the current slide. Coordinates are stage pixels of the drawn slide. */
export interface LayerContext {
  deck: StageDeck; page: StagePage; index: number; targets: SlideTargets | null;
  stage: { width: number; height: number }; goTo: (key: string) => void;
  /** The drawn page (StageSlide's shadow root). Only the Add person preview touches it, and only with transient transforms. */
  root?: ShadowRoot | null;
}
export interface RailDrop { accepts: (page: StagePage) => boolean; onDrop: (page: StagePage, payload: string) => void }
export const DRAG_TYPE = 'application/x-eps-assignment';
export interface Shortcut { keys: string; does: string }

// Each side panel's collapsed state is a per-browser convenience (never required): read through useSyncExternalStore so
// the server render and the first client render agree, and storage failures just mean "expanded".
function panelStore(key: string, eventName: string) {
  return {
    read: () => { try { return window.localStorage.getItem(key) === '1'; } catch { return false; } },
    subscribe: (change: () => void) => { window.addEventListener(eventName, change); window.addEventListener('storage', change); return () => { window.removeEventListener(eventName, change); window.removeEventListener('storage', change); }; },
    set: (collapsed: boolean) => { try { window.localStorage.setItem(key, collapsed ? '1' : '0'); } catch { /* per-browser convenience only */ } window.dispatchEvent(new Event(eventName)); },
  };
}
const RAIL = panelStore('eps.slideEditor.railCollapsed', 'eps-rail-change');
const SIDE = panelStore('eps.slideEditor.trayCollapsed', 'eps-side-change');
const setRail = RAIL.set;
const peopleOn = (page: StagePage) => (page.slides ?? [page.slide]).filter(slide => slide?.kind === 'candidate').length;
const BASE_SHORTCUTS: Shortcut[] = [{ keys: '← →  ·  PgUp PgDn', does: 'Previous / next slide' },
  { keys: 'Ctrl click  ·  Shift click', does: 'Choose several slides in the strip or All pages (Shift: a range)' }, { keys: 'Ctrl A  ·  Esc', does: 'Choose every slide / clear the choice (in the strip or All pages)' },
  { keys: 'Right click  ·  Shift F10', does: 'Slide actions: hide or show, move, add a slide above or below, group into a copy, delete' }, { keys: 'Ctrl Shift H', does: 'Hide or show the chosen slides (hidden slides stay here but leave the PDF)' }, { keys: 'F2', does: 'Rename the copy (on its title slide in the strip)' }, { keys: 'Alt (hold)', does: 'Show everything you can click' }, { keys: 'Ctrl Z', does: 'Undo the last change' }, { keys: '?', does: 'This list' }];

/** The workspace is the deck: a collapsible slide strip, the live slide with the mode's handles drawn over it, and the
 * save status. It fills the window under the phases bar. Modes decide what can be clicked and what sits below the slide;
 * the slide itself is always the registered template's markup. */
export function SlideEditor({ modeLabel, heading, layer, railFooter, badge, drop, hint, aside, center, tools, shortcuts = [] }: {
  modeLabel: string; layer?: (context: LayerContext) => ReactNode; railFooter?: ReactNode | ((collapsed: boolean) => ReactNode);
  /** The page heading (the project name), kept for screen readers now that the header band is gone. */
  heading?: string;
  badge?: (page: StagePage) => string | undefined; drop?: RailDrop;
  /** How editing works, shown at the top of the shortcuts dialog. */
  hint?: ReactNode;
  /** Centred in the slide bar (the workspace: Selection · Shortlist · Final). */
  center?: ReactNode;
  /** At the end of the slide bar, after Slide / All pages (the workspace: Project settings and Share). */
  tools?: ReactNode;
  /** Mode content in the collapsible panel on the right, mirroring the slide strip (Cast: the people tray). */
  aside?: (context: { page: StagePage | null; pages: readonly StagePage[]; goTo: (key: string) => void; collapsed: boolean; toggle: () => void }) => ReactNode;
  shortcuts?: Shortcut[];
}) {
  const draft = useWorkspaceDraft(); const commands = useCommands(); const { deck, rendered, paused, notes, failedImages } = useDraftDeck();
  const [currentKey, setCurrentKey] = useState('cover'); const [lastIndex, setLastIndex] = useState(0);
  const [view, setView] = useState<'slide' | 'pages'>('slide'); const [help, setHelp] = useState(false);
  const collapsed = useSyncExternalStore(RAIL.subscribe, RAIL.read, () => false);
  const sideCollapsed = useSyncExternalStore(SIDE.subscribe, SIDE.read, () => false);
  const root = useRef<HTMLElement>(null); const ready = Boolean(deck && rendered);
  const found = deck ? deck.pages.findIndex(page => page.key === currentKey) : -1;
  const index = deck ? (found >= 0 ? found : Math.min(lastIndex, deck.pages.length - 1)) : 0;
  if (deck && index !== lastIndex) setLastIndex(index);
  const goTo = useCallback((key: string) => { setCurrentKey(key); setView('slide'); }, []);
  const open = useCallback((key: string) => setCurrentKey(key), []);
  const organizer = useSlideOrganizer({ deck, currentKey: deck?.pages[index]?.key ?? currentKey, goTo: open, show: goTo });
  // Claude prompts: the role on screen is "open now" (a suggestion in the prompt blanks).
  const onScreen = deck?.pages[index]?.slide ?? null;
  useFocusRole(onScreen?.role_id ? { id: onScreen.role_id, name: onScreen.role_name } : null);
  // The editor fills the window below wherever it starts (under the phases bar); measured, never guessed.
  useEffect(() => {
    const node = root.current; if (!node) return;
    const place = () => node.style.setProperty('--se-top', `${Math.max(0, node.getBoundingClientRect().top + window.scrollY)}px`);
    place(); const observer = new ResizeObserver(place); observer.observe(document.body); window.addEventListener('resize', place);
    return () => { observer.disconnect(); window.removeEventListener('resize', place); };
  }, [ready]);
  useEffect(() => {
    const key = (event: globalThis.KeyboardEvent) => {
      const target = event.target as HTMLElement | null; if (target?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]')) return;
      if (event.key === '?') { event.preventDefault(); setHelp(true); }
      if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 'z' && commands.history.some(item => item.undo)) { event.preventDefault(); void commands.undo(); }
    };
    window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key);
  }, [commands]);

  if (!draft?.enabled) return <section className="slide-editor slide-editor-empty" aria-label="Slides"><div className="empty-state"><Icon name="slides" /><h2>The slides need the central connection</h2><p>Sign in to the connected Studio to edit this workspace on its slides.</p></div></section>;
  if (!deck || !rendered) return <section ref={root} className="slide-editor slide-editor-empty" aria-label="Slides" aria-busy={draft.status === 'loading'}>
    {draft.status === 'error' ? <ErrorNotice message={`The slides could not be opened. ${draft.error}`} retry={() => draft.refresh(true)} />
      : paused ? <ErrorNotice message={`Slides paused. ${paused}`} retry={() => draft.refresh(true)} />
      : <div className="stage-loading" role="status"><span className="stage-loading-slide" aria-hidden="true" /><p>Opening the slides…</p></div>}
  </section>;
  const page = deck.pages[index] ?? null;
  const go = (next: number) => { const target = deck.pages[Math.max(0, Math.min(deck.pages.length - 1, next))]; if (target) setCurrentKey(target.key); };
  const people = page ? peopleOn(page) : 0;
  return <section ref={root} className="slide-editor" data-own-shortcuts="" data-enter="" data-rail={collapsed ? 'collapsed' : 'open'} data-side={aside ? (sideCollapsed ? 'collapsed' : 'open') : undefined} aria-label={`${modeLabel} · slides`}>
    {heading && <h1 className="sr-only">{heading}</h1>}
    <SlideRail deck={deck} rendered={rendered} current={index} onPick={n => { go(n); setView('slide'); }} badge={badge} drop={drop} footer={typeof railFooter === 'function' ? railFooter(collapsed) : collapsed ? null : railFooter} collapsed={collapsed} organizer={organizer} onOpen={goTo} />
    <div className="se-main" data-view={view}>
      <header className="se-bar" data-center={center ? '' : undefined}>
        <div className="se-bar-start">
          <SaveStatus refreshing={draft.refreshing} />
          <div className="se-title"><b>{page?.label || `Slide ${index + 1}`}</b><span>Slide {index + 1} of {deck.pages.length}{page && (page.kind === 'detail' || page.kind === 'pending') ? ` · ${people ? `${people} ${people === 1 ? 'person' : 'people'}` : 'nobody yet'}` : ''}</span></div>
        </div>
        {center && <div className="se-bar-center">{center}</div>}
        <div className="se-bar-end">
          <button type="button" className="se-bar-icon" aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)" onClick={() => setHelp(true)}>?</button>
          <div className="segmented se-view" role="group" aria-label="Stage layout"><SegmentIndicator />
            <button type="button" aria-pressed={view === 'slide'} onClick={() => setView('slide')}><Icon name="slides" />Slide</button>
            <button type="button" aria-pressed={view === 'pages'} onClick={() => setView('pages')}><Icon name="layers" />All pages</button></div>
          {tools && <div className="se-bar-tools" role="toolbar" aria-label="Project and sharing">{tools}</div>}
        </div>
      </header>
      {paused && <div className="notice notice-warning se-notice" role="status"><p><strong>Slides paused.</strong> {paused}</p><button className="button button-small" type="button" onClick={() => draft.refresh(true)}>Reload slides</button></div>}
      {draft.stale && <div className="notice se-notice"><p>{draft.stale}</p><button className="button button-small" type="button" disabled={draft.refreshing} onClick={() => draft.refresh(true)}>Retry</button></div>}
      {(failedImages > 0 || notes.includes('frames')) && <p className="stage-note small se-notice"><Icon name="info" />{failedImages > 0 ? `${failedImages} image${failedImages === 1 ? '' : 's'} could not be opened. ` : ''}{notes.includes('frames') ? 'Frames that are not part of the selected introduction are left out, as generation would.' : ''}</p>}
      {view === 'slide' && page ? <SlideCanvas key={deck.template} deck={deck} rendered={rendered} page={page} index={index} onGo={go} goTo={goTo} layer={layer} hidden={organizer.isHidden(page) ? organizer.showAction(page) : null} />
        : <AllPages deck={deck} rendered={rendered} current={index} badge={badge} organizer={organizer} onOpen={goTo} />}
    </div>
    {organizer.bar && organizer.chosen.length > 0 && <SlideActionBar title={organizer.title} actions={organizer.actions()} at={organizer.bar.at} onClose={organizer.closeBar} />}
    {organizer.deleteDialog}
    {organizer.carryDialog}
    <span className="sr-only" role="status" aria-live="polite">{organizer.announce}</span>
    {aside && <div className="se-side">{aside({ page, pages: deck.pages, goTo, collapsed: sideCollapsed, toggle: () => SIDE.set(!sideCollapsed) })}</div>}
    {help && <Modal title="Keyboard shortcuts" description={`${modeLabel} mode. Every action also has a button.`} onClose={() => setHelp(false)} footer={<button type="button" className="button button-primary" onClick={() => setHelp(false)}>Done</button>}>
      {hint && <p className="se-keys-hint"><Icon name="info" />{hint}</p>}
      <dl className="se-keys">{[...BASE_SHORTCUTS, ...groupShortcutEntries(), ...shortcuts].map(item => <div key={item.keys}><dt>{item.keys.split('  ·  ').map(part => <kbd key={part}>{part}</kbd>)}</dt><dd>{item.does}</dd></div>)}</dl>
    </Modal>}
  </section>;
}

function SaveStatus({ refreshing }: { refreshing: boolean }) {
  const { status, error, failed, retry, dismiss, history, undo, busy } = useCommands(); const [open, setOpen] = useState(false);
  const text = status === 'saving' ? 'Saving…' : status === 'uncertain' ? 'Change may not have saved' : status === 'error' ? 'Change not saved' : refreshing ? 'Updating…' : history.length ? 'All changes saved' : 'Live · every change saves as you go';
  const tone = status === 'error' || status === 'uncertain' ? 'error' : status === 'saving' || refreshing ? 'info' : 'ok';
  const state = status === 'saving' || refreshing ? 'saving' : tone === 'error' ? 'error' : 'saved';
  // A new key replays the one-shot ripple each time a change lands.
  const [pulse, setPulse] = useState(0); const [seen, setSeen] = useState(state);
  if (seen !== state) { setSeen(state); if (state !== 'saving') setPulse(pulse + 1); }
  const time = (at: number) => new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(at);
  return <span className="se-status-wrap">
    {/* Only the dot and the arrow show (owner 2026-12-04); the words are the button's name, its tooltip and a live
        region, so the state is still announced and testable. */}
    <button type="button" className={`stage-chip se-status stage-chip-${tone}`} data-state={state} aria-expanded={open} aria-haspopup="true" aria-label={text}
      title={error ? `${text}: ${error}` : `${text} · your recent changes`} onClick={() => setOpen(!open)}>
      <span className="se-status-dot" aria-hidden="true"><span key={pulse} className={pulse ? 'stage-chip-dot se-status-ripple' : 'stage-chip-dot'} /></span><Icon name="chevron-down" /></button>
    <span className="sr-only" role="status">{text}</span>
    {failed && <><button type="button" className="button button-small button-primary" onClick={() => { void retry(); }}>Retry same change</button><button type="button" className="button button-small button-quiet" onClick={dismiss}>Dismiss</button></>}
    {open && <div className="se-history" role="dialog" aria-label="Your recent changes">
      <div className="se-history-head"><b>Your recent changes</b><button type="button" className="icon-button icon-button-small" aria-label="Close" onClick={() => setOpen(false)}><Icon name="close" /></button></div>
      {history.length ? <ol>{history.map((item, n) => <li key={item.id}><span className="se-history-label">{item.label}</span><span className="small muted">{time(item.at)}</span>
        {item.undo ? <button type="button" className="button button-small" disabled={busy} onClick={() => { void undo(item); }}>{n === 0 ? 'Undo' : 'Undo this'}</button> : <span className="small muted">—</span>}</li>)}</ol>
        : <p className="small muted">Nothing changed yet in this visit.</p>}
      <p className="small muted">Undo puts the slide back as it was. Saved versions are never affected.</p>
    </div>}
  </span>;
}

function SlideCanvas({ deck, rendered, page, index, onGo, goTo, layer, hidden }: { deck: StageDeck; rendered: RenderedDeck; page: StagePage; index: number; onGo: (next: number) => void; goTo: (key: string) => void; layer?: (context: LayerContext) => ReactNode;
  /** A hidden slide: its Show action (the slide is greyed and marked; the PDF leaves it out). */
  hidden?: SlideAction | null }) {
  const box = useRef<HTMLDivElement>(null); const [targets, setTargets] = useState<SlideTargets | null>(null);
  const [stage, setStage] = useState({ width: 0, height: 0 }); const [reveal, setReveal] = useState(false); const [root, setRoot] = useState<ShadowRoot | null>(null);
  const measure = useCallback((root: ShadowRoot) => {
    const element = box.current; if (!element) return; setRoot(root);
    const size = element.getBoundingClientRect(); setStage({ width: size.width, height: size.height });
    setTargets(buildTargets(collectHits(root, element), deck.review.slides));
  }, [deck]);
  useEffect(() => {
    const down = (event: globalThis.KeyboardEvent) => { if (event.key === 'Alt') setReveal(true); };
    const up = (event: globalThis.KeyboardEvent) => { if (event.key === 'Alt') setReveal(false); };
    const blur = () => setReveal(false);
    window.addEventListener('keydown', down); window.addEventListener('keyup', up); window.addEventListener('blur', blur);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); window.removeEventListener('blur', blur); };
  }, []);
  function keys(event: KeyboardEvent<HTMLDivElement>) {
    if (event.target !== event.currentTarget) return;
    const step = event.key === 'ArrowLeft' || event.key === 'PageUp' ? -1 : event.key === 'ArrowRight' || event.key === 'PageDown' ? 1 : 0;
    if (step) { event.preventDefault(); onGo(index + step); }
    // Home / End jump to the first and last page, as the earlier live stage did (DeckStage).
    else if (event.key === 'Home') { event.preventDefault(); onGo(0); } else if (event.key === 'End') { event.preventDefault(); onGo(deck.pages.length - 1); }
  }
  const label = `Slide ${index + 1} of ${deck.pages.length}: ${page.label}${hidden ? ' (hidden, left out of the PDF)' : ''}`;
  return <div className="se-canvas" data-hidden={hidden ? '' : undefined} tabIndex={0} role="region" aria-roledescription="slide" aria-label={`${label}. Use the arrow keys to change slides; hold Alt to show everything you can click.`} onKeyDown={keys}>
    <button type="button" className="se-nav se-nav-prev" aria-label="Previous slide" disabled={index === 0} onClick={() => onGo(index - 1)}><Icon name="chevron-left" /></button>
    {hidden && <div className="se-hidden-chip" role="status"><Icon name="eye-closed" /><span><b>Hidden</b> · left out of the PDF</span>
      <button type="button" className="button button-small" aria-disabled={hidden.disabled ? 'true' : undefined} title={hidden.disabled || undefined} onClick={() => { if (!hidden.disabled) hidden.onSelect(); }}><Icon name="eye" />{hidden.label}</button></div>}
    <div ref={box} className="se-slide" data-reveal={reveal || undefined}>
      <StageSlide deck={deck} rendered={rendered} index={index} label={label} onRender={measure} />
      {layer && stage.width > 0 && <div className="se-layer">{layer({ deck, page, index, targets, stage, goTo, root })}</div>}
    </div>
    <button type="button" className="se-nav se-nav-next" aria-label="Next slide" disabled={index >= deck.pages.length - 1} onClick={() => onGo(index + 1)}><Icon name="chevron-right" /></button>
    <span className="se-count" aria-hidden="true">{index + 1} / {deck.pages.length}</span>
  </div>;
}

function useNear<T extends HTMLElement>(rootSelector: string) {
  const ref = useRef<T>(null); const [near, setNear] = useState(false);
  useEffect(() => {
    const node = ref.current; if (!node || near) return;
    const observer = new IntersectionObserver(entries => { if (entries.some(entry => entry.isIntersecting)) { setNear(true); observer.disconnect(); } }, { root: node.closest(rootSelector), rootMargin: '300px' });
    observer.observe(node); return () => observer.disconnect();
  }, [near, rootSelector]);
  return [ref, near] as const;
}


/** What a thumbnail needs from the organizer: chosen or not, and its click / right-click handlers. */
interface Pickable { selected: boolean; hidden: boolean; onSelect: (event: MouseEvent) => void; onContext: (event: MouseEvent) => void }
const pickable = (organizer: SlideOrganizer, page: StagePage, onOpen?: (key: string) => void): Pickable => ({
  selected: organizer.selected.has(page.key) && organizer.selection.keys.length > 1,
  hidden: organizer.isHidden(page),
  onSelect: event => { organizer.pick(page.key, event); if (onOpen && !event.ctrlKey && !event.metaKey && !event.shiftKey) onOpen(page.key); },
  onContext: organizer.onContext(page.key),
});
const focusedKey = (list: HTMLElement | null) => (document.activeElement instanceof HTMLElement && list?.contains(document.activeElement) ? document.activeElement.closest<HTMLElement>('[data-key]')?.dataset.key : null) ?? null;
const membersRange = (members: StagePage[]) => !members.length ? 'No slides' : members.length === 1 ? `Slide ${members[0].index + 1}` : `Slides ${members[0].index + 1}–${members[members.length - 1].index + 1}`;
const pageKind = (page: StagePage, people: number) => page.kind === 'cover' ? 'Cover' : page.kind === 'closing' ? 'Closing' : page.kind === 'divider' ? 'Scene' : page.kind === 'copy' ? 'Copy title' : people ? `${people} ${people === 1 ? 'person' : 'people'}` : 'Nobody yet';

/** The "Hidden" mark on a thumbnail (closed eye + word); the slide stays here, the PDF leaves it out. */
const HiddenMark = () => <span className="se-hidden-mark" title="Hidden: left out of the PDF"><Icon name="eye-closed" /><span><span className="sr-only">, </span>Hidden</span></span>;

/** Every page in print order, as a gallery: same-size cards, page number and name, people count and the mode's badge.
 * Copies are bands (title, subtitle, slide count) that fold away from their header. Ctrl/Shift click chooses several
 * slides; two or more chosen dock the action bar under the gallery. */
function AllPages({ deck, rendered, current, badge, organizer, onOpen }: { deck: StageDeck; rendered: RenderedDeck; current: number; badge?: (page: StagePage) => string | undefined; organizer: SlideOrganizer; onOpen: (key: string) => void }) {
  const [closed, setClosed] = useState<string[]>([]); const list = useRef<HTMLDivElement>(null);
  const card = (item: StagePage) => <li key={item.key}><PageCard deck={deck} rendered={rendered} page={item} total={deck.pages.length} current={item.index === current} badge={badge?.(item)} pick={pickable(organizer, item, onOpen)} /></li>;
  function keys(event: KeyboardEvent<HTMLDivElement>) { organizer.onKey(event, focusedKey(list.current), () => list.current?.querySelector(`[data-key="${CSS.escape(focusedKey(list.current) ?? '')}"]`)?.getBoundingClientRect() ?? null); }
  const many = organizer.selection.keys.length > 1;
  return <div ref={list} className="se-pages-wrap" onKeyDown={keys}><ol className="se-pages" aria-label="All pages in print order">{railBlocks(deck.pages).map(block => {
    if (block.kind === 'page') return card(block.page);
    const open = !closed.includes(block.copyId); const copy = organizer.copies.get(block.copyId);
    return <li key={block.head.key} className="se-pages-copy" data-open={open || undefined}>
      <button type="button" className="se-pages-copy-head" aria-expanded={open} onClick={() => setClosed(list => open ? [...list, block.copyId] : list.filter(id => id !== block.copyId))}>
        <Icon name="group" /><b>{block.head.label}</b>{copy?.subtitle && <span className="se-pages-copy-sub">{copy.subtitle}</span>}
        <span className="se-pages-copy-count">{membersRange(block.members)}</span><Icon name="chevron-down" className="se-pages-copy-chevron" /></button>
      <ol className="se-pages se-pages-inner" aria-label={`${block.head.label}: ${membersRange(block.members)}`}>{card(block.head)}{open && block.members.map(card)}</ol>
    </li>;
  })}</ol>
    {many && <div className="se-dock se-dock-pages"><SlideActionBar docked title={organizer.title} actions={organizer.actions()} /></div>}
  </div>;
}
function PageCard({ deck, rendered, page, total, current, badge, pick }: { deck: StageDeck; rendered: RenderedDeck; page: StagePage; total: number; current: boolean; badge?: string; pick: Pickable }) {
  const [ref, near] = useNear<HTMLButtonElement>('.se-pages-wrap'); const people = peopleOn(page);
  return <button ref={ref} type="button" className="se-page" data-key={page.key} data-kind={page.kind} data-selected={pick.selected || undefined} data-hidden={pick.hidden || undefined} aria-current={current ? 'true' : undefined}
    onClick={pick.onSelect} onContextMenu={pick.onContext}>
    <span className="se-page-frame"><StageSlide deck={deck} rendered={rendered} index={page.index} eager={near} label="" />{pick.selected && <span className="se-check" aria-hidden="true"><Icon name="check" /></span>}</span>
    <span className="se-page-meta"><span className="se-page-num"><span className="sr-only">Slide </span>{page.index + 1}<span className="sr-only"> of {total}:</span></span><span className="se-page-text"><b>{page.label}</b><small>{pageKind(page, people)}</small></span>{pick.hidden && <HiddenMark />}{badge && <span className="se-badge">{badge}</span>}{pick.selected && <span className="sr-only">, chosen</span>}</span>
  </button>;
}

/** The slide strip: every page in print order (pages can be drop targets). Collapsed, it is a slim numbered column.
 * A copy shows as its title slide with its slides folded underneath: they open while the pointer is over the copy (or
 * the current slide is in it) and stay open after a click on the copy. Ctrl/Shift click chooses several slides; two or
 * more chosen dock the action bar at the foot of the strip. Right click opens the actions for the slide or the choice. */
function SlideRail({ deck, rendered, current, onPick, badge, drop, footer, collapsed, organizer, onOpen }: { deck: StageDeck; rendered: RenderedDeck; current: number; onPick: (index: number) => void; badge?: (page: StagePage) => string | undefined; drop?: RailDrop; footer?: ReactNode; collapsed: boolean; organizer: SlideOrganizer; onOpen: (key: string) => void }) {
  const lagged = useDeferredValue(rendered); const list = useRef<HTMLOListElement>(null);
  useEffect(() => { list.current?.querySelector<HTMLElement>(`[data-index="${current}"]`)?.scrollIntoView({ block: 'nearest' }); }, [current, collapsed]);
  function keys(event: KeyboardEvent<HTMLOListElement>) {
    const focus = focusedKey(list.current);
    if (organizer.onKey(event, focus, () => list.current?.querySelector(`[data-key="${CSS.escape(focus ?? '')}"]`)?.getBoundingClientRect() ?? null)) {
      if (event.shiftKey) requestAnimationFrame(() => list.current?.querySelector<HTMLElement>('[aria-current="true"]')?.focus());
      return;
    }
    const step = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0; if (!step) return;
    event.preventDefault(); const next = Math.max(0, Math.min(deck.pages.length - 1, current + step)); onPick(next);
    requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-index="${next}"]`)?.focus());
  }
  const thumb = (page: StagePage, extra?: { copy?: { range: string; open: boolean; pinned: boolean; count: number } }) => collapsed
    ? <MiniThumb page={page} total={deck.pages.length} current={page.index === current} badge={badge?.(page)} drop={drop} pick={pickable(organizer, page, onOpen)} copy={extra?.copy} />
    : <RailThumb deck={deck} rendered={lagged} page={page} total={deck.pages.length} current={page.index === current} badge={badge?.(page)} drop={drop} pick={pickable(organizer, page, onOpen)} copy={extra?.copy} />;
  const many = organizer.selection.keys.length > 1;
  return <nav className="se-rail" aria-label="Slides">
    <div className="se-rail-head">{!collapsed && <><b>Slides</b><span className="se-rail-count">{deck.pages.length}</span></>}
      <button type="button" className="se-rail-toggle" aria-expanded={!collapsed} aria-label={collapsed ? 'Show the slide strip' : 'Hide the slide strip'} title={collapsed ? 'Show slides' : 'Hide slides'} onClick={() => setRail(!collapsed)}><Icon name="panel-left" /></button></div>
    <ol ref={list} className="se-rail-list" onKeyDown={keys}>{railBlocks(deck.pages).map(block => {
      if (block.kind === 'page') return <li key={block.page.key} className="se-rail-item">{thumb(block.page)}{!collapsed && <InsertButtons page={block.page} current={block.page.index === current} organizer={organizer} />}</li>;
      const open = organizer.isOpen(block.copyId); const pinned = organizer.pinned.includes(block.copyId);
      const head = { ...pickable(organizer, block.head), onSelect: (event: MouseEvent) => {
        // A plain click on the copy opens its title slide and keeps its slides open (a second click folds them again).
        organizer.pick(block.head.key, event); if (!event.ctrlKey && !event.metaKey && !event.shiftKey) { organizer.togglePin(block.copyId); onOpen(block.head.key); }
      } };
      return <li key={block.head.key} className="se-copy" data-open={open || undefined} data-pinned={pinned || undefined}
        onPointerEnter={event => { if (event.pointerType === 'mouse') organizer.setHover(block.copyId); }} onPointerLeave={() => organizer.setHover(null)}>
        {collapsed ? <MiniThumb page={block.head} total={deck.pages.length} current={block.head.index === current} pick={head} copy={{ range: membersRange(block.members), open, pinned, count: block.members.length }} />
          : <RailThumb deck={deck} rendered={lagged} page={block.head} total={deck.pages.length} current={block.head.index === current} pick={head} copy={{ range: membersRange(block.members), open, pinned, count: block.members.length }} />}
        <div className="se-copy-members" inert={!open}><ol aria-label={`${block.head.label}: ${membersRange(block.members)}`}>{block.members.map(page => <li key={page.key} className="se-rail-item">{thumb(page)}{!collapsed && open && <InsertButtons page={page} current={page.index === current} organizer={organizer} />}</li>)}</ol></div>
      </li>;
    })}</ol>
    {many && !collapsed && <div className="se-dock se-dock-rail"><SlideActionBar docked title={organizer.title} actions={organizer.actions()} /></div>}
    {footer}</nav>;
}
/** Package M (item 13): the + above and below a slide of the strip (shown on hover or focus). Above adds a slide of the
 * same role before this one, below after it. Only the current slide's two are in the Tab order (after its thumbnail);
 * touch screens use Add slide above / below in the slide action bar. */
function InsertButtons({ page, current, organizer }: { page: StagePage; current: boolean; organizer: SlideOrganizer }) {
  if (!organizer.canInsert || !organizer.insertable(page)) return null;
  const name = page.label || `slide ${page.index + 1}`;
  return <>
    <button type="button" className="se-insert" data-edge="top" tabIndex={current ? 0 : -1} aria-label={`Add a slide above ${name}`} title="Add slide above" onClick={() => organizer.insert(page, 'before')}><Icon name="plus" /></button>
    <button type="button" className="se-insert" data-edge="bottom" tabIndex={current ? 0 : -1} aria-label={`Add a slide below ${name}`} title="Add slide below" onClick={() => organizer.insert(page, 'after')}><Icon name="plus" /></button>
  </>;
}
function useDropTarget(page: StagePage, drop?: RailDrop) {
  const [over, setOver] = useState(false); const accepts = drop?.accepts(page) ?? false;
  return { over, handlers: {
    onDragOver: (event: DragEvent) => { if (!accepts || !event.dataTransfer.types.includes(DRAG_TYPE)) return; event.preventDefault(); event.dataTransfer.dropEffect = 'move'; setOver(true); },
    onDragLeave: () => setOver(false),
    onDrop: (event: DragEvent) => { if (!accepts) return; const payload = event.dataTransfer.getData(DRAG_TYPE); setOver(false); if (payload) { event.preventDefault(); drop!.onDrop(page, payload); } },
  } };
}
type CopyInfo = { range: string; open: boolean; pinned: boolean; count: number };
function MiniThumb({ page, total, current, badge, drop, pick, copy }: { page: StagePage; total: number; current: boolean; badge?: string; drop?: RailDrop; pick: Pickable; copy?: CopyInfo }) {
  const { over, handlers } = useDropTarget(page, drop);
  return <button type="button" className="se-mini" data-index={page.index} data-key={page.key} data-kind={page.kind} data-drop={over || undefined} data-flag={badge ? '' : undefined} data-selected={pick.selected || undefined} data-hidden={pick.hidden || undefined} aria-current={current ? 'true' : undefined} tabIndex={current ? 0 : -1}
    aria-expanded={copy ? copy.open : undefined}
    aria-label={`Slide ${page.index + 1} of ${total}: ${page.label}${copy ? `, copy of ${copy.count} ${copy.count === 1 ? 'slide' : 'slides'}` : ''}${pick.hidden ? ', hidden' : ''}${badge ? `, ${badge}` : ''}${pick.selected ? ', chosen' : ''}`} title={pick.hidden ? `${page.label} (hidden)` : page.label} onClick={pick.onSelect} onContextMenu={pick.onContext} {...handlers}>{page.index + 1}</button>;
}
function RailThumb({ deck, rendered, page, total, current, badge, drop, pick, copy }: { deck: StageDeck; rendered: RenderedDeck; page: StagePage; total: number; current: boolean; badge?: string; drop?: RailDrop; pick: Pickable; copy?: CopyInfo }) {
  const [ref, near] = useNear<HTMLButtonElement>('.se-rail-list'); const { over, handlers } = useDropTarget(page, drop); const people = peopleOn(page);
  return <button ref={ref} type="button" className="se-thumb" data-index={page.index} data-key={page.key} data-kind={page.kind} data-drop={over || undefined} data-selected={pick.selected || undefined} data-hidden={pick.hidden || undefined} aria-current={current ? 'true' : undefined} tabIndex={current ? 0 : -1}
    aria-expanded={copy ? copy.open : undefined} onClick={pick.onSelect} onContextMenu={pick.onContext} {...handlers}>
    <span className="se-thumb-title"><span className="sr-only">Slide </span><b>{page.index + 1}</b><span className="sr-only"> of {total}:</span> <span className="se-thumb-name">{page.label}</span>{pick.hidden && <HiddenMark />}{badge && <span className="se-badge"><span className="sr-only">, </span>{badge}</span>}{pick.selected && <span className="sr-only">, chosen</span>}</span>
    <span className="se-thumb-frame"><StageSlide deck={deck} rendered={rendered} index={page.index} eager={near} label="" />{pick.selected && <span className="se-check" aria-hidden="true"><Icon name="check" /></span>}</span>
    {copy ? <span className="se-thumb-meta se-copy-meta"><Icon name="group" /><span>{copy.range}</span><span className="se-copy-count" aria-hidden="true">{copy.count}</span>{copy.pinned && <Icon name="pin" className="se-copy-pin" />}<Icon name="chevron-down" className="se-copy-chevron" /></span>
      : (page.kind === 'detail' || page.kind === 'pending') && <span className="se-thumb-meta">{people ? `${people} ${people === 1 ? 'person' : 'people'}` : 'Nobody yet'}</span>}
  </button>;
}
