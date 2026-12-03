'use client';

import { useCallback, useDeferredValue, useEffect, useRef, useState, useSyncExternalStore, type DragEvent, type KeyboardEvent, type ReactNode } from 'react';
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
const BASE_SHORTCUTS: Shortcut[] = [{ keys: '← →  ·  PgUp PgDn', does: 'Previous / next slide' }, { keys: 'Alt (hold)', does: 'Show everything you can click' }, { keys: 'Ctrl Z', does: 'Undo the last change' }, { keys: '?', does: 'This list' }];

/** The workspace is the deck: a collapsible slide strip, the live slide with the mode's handles drawn over it, and the
 * save status. It fills the window under the phases bar. Modes decide what can be clicked and what sits below the slide;
 * the slide itself is always the registered template's markup. */
export function SlideEditor({ modeLabel, layer, railFooter, badge, drop, hint, aside, shortcuts = [] }: {
  modeLabel: string; layer?: (context: LayerContext) => ReactNode; railFooter?: ReactNode;
  badge?: (page: StagePage) => string | undefined; drop?: RailDrop; hint?: ReactNode;
  /** Mode content in the collapsible panel on the right, mirroring the slide strip (Cast: the people tray). */
  aside?: (context: { page: StagePage | null; collapsed: boolean; toggle: () => void }) => ReactNode;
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
  return <section ref={root} className="slide-editor" data-rail={collapsed ? 'collapsed' : 'open'} data-side={aside ? (sideCollapsed ? 'collapsed' : 'open') : undefined} aria-label={`${modeLabel} · slides`}>
    <SlideRail deck={deck} rendered={rendered} current={index} onPick={n => { go(n); setView('slide'); }} badge={badge} drop={drop} footer={railFooter} collapsed={collapsed} />
    <div className="se-main" data-view={view}>
      <header className="se-bar">
        <SaveStatus refreshing={draft.refreshing} />
        <div className="se-title"><b>{page?.label || `Slide ${index + 1}`}</b><span>Slide {index + 1} of {deck.pages.length}{page && (page.kind === 'detail' || page.kind === 'pending') ? ` · ${people ? `${people} ${people === 1 ? 'person' : 'people'}` : 'nobody yet'}` : ''}</span></div>
        <span className="se-bar-spacer" />
        {hint && <span className="se-hint"><Icon name="info" />{hint}</span>}
        <button type="button" className="se-bar-icon" aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)" onClick={() => setHelp(true)}>?</button>
        <div className="segmented se-view" role="group" aria-label="Stage layout"><SegmentIndicator />
          <button type="button" aria-pressed={view === 'slide'} onClick={() => setView('slide')}><Icon name="slides" />Slide</button>
          <button type="button" aria-pressed={view === 'pages'} onClick={() => setView('pages')}><Icon name="layers" />All pages</button></div>
      </header>
      {paused && <div className="notice notice-warning se-notice" role="status"><p><strong>Slides paused.</strong> {paused}</p><button className="button button-small" type="button" onClick={() => draft.refresh(true)}>Reload slides</button></div>}
      {draft.stale && <div className="notice se-notice"><p>{draft.stale}</p><button className="button button-small" type="button" disabled={draft.refreshing} onClick={() => draft.refresh(true)}>Retry</button></div>}
      {(failedImages > 0 || notes.includes('frames')) && <p className="stage-note small se-notice"><Icon name="info" />{failedImages > 0 ? `${failedImages} image${failedImages === 1 ? '' : 's'} could not be opened. ` : ''}{notes.includes('frames') ? 'Frames that are not part of the selected introduction are left out, as generation would.' : ''}</p>}
      {view === 'slide' && page ? <SlideCanvas key={deck.template} deck={deck} rendered={rendered} page={page} index={index} onGo={go} goTo={goTo} layer={layer} />
        : <AllPages deck={deck} rendered={rendered} current={index} badge={badge} onPick={n => { go(n); setView('slide'); }} />}
    </div>
    {aside && <div className="se-side">{aside({ page, collapsed: sideCollapsed, toggle: () => SIDE.set(!sideCollapsed) })}</div>}
    {help && <Modal title="Keyboard shortcuts" description={`${modeLabel} mode. Every action also has a button.`} onClose={() => setHelp(false)} footer={<button type="button" className="button button-primary" onClick={() => setHelp(false)}>Done</button>}>
      <dl className="se-keys">{[...BASE_SHORTCUTS, ...shortcuts].map(item => <div key={item.keys}><dt>{item.keys.split('  ·  ').map(part => <kbd key={part}>{part}</kbd>)}</dt><dd>{item.does}</dd></div>)}</dl>
    </Modal>}
  </section>;
}

function SaveStatus({ refreshing }: { refreshing: boolean }) {
  const { status, error, failed, retry, dismiss, history, undo, busy } = useCommands(); const [open, setOpen] = useState(false);
  const text = status === 'saving' ? 'Saving…' : status === 'uncertain' ? 'Change may not have saved' : status === 'error' ? 'Change not saved' : refreshing ? 'Updating…' : history.length ? 'All changes saved' : 'Live · every change saves as you go';
  const time = (at: number) => new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' }).format(at);
  return <span className="se-status-wrap">
    <button type="button" className={`stage-chip se-status stage-chip-${status === 'error' || status === 'uncertain' ? 'error' : status === 'saving' || refreshing ? 'info' : 'ok'}`} aria-expanded={open} aria-haspopup="true" title={error || 'Your recent changes'} onClick={() => setOpen(!open)}>
      <span className="stage-chip-dot" aria-hidden="true" /><span role="status">{text}</span>{history.length > 0 && <Icon name="chevron-down" />}</button>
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

function SlideCanvas({ deck, rendered, page, index, onGo, goTo, layer }: { deck: StageDeck; rendered: RenderedDeck; page: StagePage; index: number; onGo: (next: number) => void; goTo: (key: string) => void; layer?: (context: LayerContext) => ReactNode }) {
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
  }
  const label = `Slide ${index + 1} of ${deck.pages.length}: ${page.label}`;
  return <div className="se-canvas" tabIndex={0} role="region" aria-roledescription="slide" aria-label={`${label}. Use the arrow keys to change slides; hold Alt to show everything you can click.`} onKeyDown={keys}>
    <button type="button" className="se-nav se-nav-prev" aria-label="Previous slide" disabled={index === 0} onClick={() => onGo(index - 1)}><Icon name="chevron-left" /></button>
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

/** Every page in print order, as a gallery: same-size cards, page number and name, people count and the mode's badge. */
function AllPages({ deck, rendered, current, badge, onPick }: { deck: StageDeck; rendered: RenderedDeck; current: number; badge?: (page: StagePage) => string | undefined; onPick: (index: number) => void }) {
  return <div className="se-pages-wrap"><ol className="se-pages" aria-label="All pages in print order">{deck.pages.map((item, n) => <li key={item.key}>
    <PageCard deck={deck} rendered={rendered} page={item} index={n} total={deck.pages.length} current={n === current} badge={badge?.(item)} onPick={onPick} /></li>)}</ol></div>;
}
function PageCard({ deck, rendered, page, index, total, current, badge, onPick }: { deck: StageDeck; rendered: RenderedDeck; page: StagePage; index: number; total: number; current: boolean; badge?: string; onPick: (index: number) => void }) {
  const [ref, near] = useNear<HTMLButtonElement>('.se-pages-wrap'); const people = peopleOn(page);
  const kind = page.kind === 'cover' ? 'Cover' : page.kind === 'closing' ? 'Closing' : page.kind === 'divider' ? 'Scene' : people ? `${people} ${people === 1 ? 'person' : 'people'}` : 'Nobody yet';
  return <button ref={ref} type="button" className="se-page" aria-current={current ? 'true' : undefined} aria-label={`Slide ${index + 1} of ${total}: ${page.label}`} onClick={() => onPick(index)}>
    <span className="se-page-frame"><StageSlide deck={deck} rendered={rendered} index={index} eager={near} label="" /></span>
    <span className="se-page-meta"><span className="se-page-num">{index + 1}</span><span className="se-page-text"><b>{page.label}</b><small>{kind}</small></span>{badge && <span className="se-badge">{badge}</span>}</span>
  </button>;
}

/** The slide strip: every page in print order (pages can be drop targets). Collapsed, it is a slim numbered column. */
function SlideRail({ deck, rendered, current, onPick, badge, drop, footer, collapsed }: { deck: StageDeck; rendered: RenderedDeck; current: number; onPick: (index: number) => void; badge?: (page: StagePage) => string | undefined; drop?: RailDrop; footer?: ReactNode; collapsed: boolean }) {
  const lagged = useDeferredValue(rendered); const list = useRef<HTMLOListElement>(null);
  useEffect(() => { list.current?.querySelector<HTMLElement>(`[data-index="${current}"]`)?.scrollIntoView({ block: 'nearest' }); }, [current, collapsed]);
  function keys(event: KeyboardEvent<HTMLOListElement>) {
    const step = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0; if (!step) return;
    event.preventDefault(); const next = Math.max(0, Math.min(deck.pages.length - 1, current + step)); onPick(next);
    requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-index="${next}"]`)?.focus());
  }
  return <nav className="se-rail" aria-label="Slides">
    <div className="se-rail-head">{!collapsed && <><b>Slides</b><span className="se-rail-count">{deck.pages.length}</span></>}
      <button type="button" className="se-rail-toggle" aria-expanded={!collapsed} aria-label={collapsed ? 'Show the slide strip' : 'Hide the slide strip'} title={collapsed ? 'Show slides' : 'Hide slides'} onClick={() => setRail(!collapsed)}><Icon name="panel-left" /></button></div>
    <ol ref={list} className="se-rail-list" onKeyDown={keys}>{deck.pages.map((page, n) => <li key={page.key}>
      {collapsed ? <MiniThumb page={page} index={n} total={deck.pages.length} current={n === current} badge={badge?.(page)} onPick={onPick} drop={drop} />
        : <RailThumb deck={deck} rendered={lagged} page={page} index={n} total={deck.pages.length} current={n === current} badge={badge?.(page)} onPick={onPick} drop={drop} />}
    </li>)}</ol>{!collapsed && footer}</nav>;
}
function useDropTarget(page: StagePage, drop?: RailDrop) {
  const [over, setOver] = useState(false); const accepts = drop?.accepts(page) ?? false;
  return { over, handlers: {
    onDragOver: (event: DragEvent) => { if (!accepts || !event.dataTransfer.types.includes(DRAG_TYPE)) return; event.preventDefault(); event.dataTransfer.dropEffect = 'move'; setOver(true); },
    onDragLeave: () => setOver(false),
    onDrop: (event: DragEvent) => { if (!accepts) return; const payload = event.dataTransfer.getData(DRAG_TYPE); setOver(false); if (payload) { event.preventDefault(); drop!.onDrop(page, payload); } },
  } };
}
function MiniThumb({ page, index, total, current, badge, onPick, drop }: { page: StagePage; index: number; total: number; current: boolean; badge?: string; onPick: (index: number) => void; drop?: RailDrop }) {
  const { over, handlers } = useDropTarget(page, drop);
  return <button type="button" className="se-mini" data-index={index} data-drop={over || undefined} data-flag={badge ? '' : undefined} aria-current={current ? 'true' : undefined} tabIndex={current ? 0 : -1}
    aria-label={`Slide ${index + 1} of ${total}: ${page.label}${badge ? `, ${badge}` : ''}`} title={page.label} onClick={() => onPick(index)} {...handlers}>{index + 1}</button>;
}
function RailThumb({ deck, rendered, page, index, total, current, badge, onPick, drop }: { deck: StageDeck; rendered: RenderedDeck; page: StagePage; index: number; total: number; current: boolean; badge?: string; onPick: (index: number) => void; drop?: RailDrop }) {
  const [ref, near] = useNear<HTMLButtonElement>('.se-rail-list'); const { over, handlers } = useDropTarget(page, drop); const people = peopleOn(page);
  return <button ref={ref} type="button" className="se-thumb" data-index={index} data-drop={over || undefined} aria-current={current ? 'true' : undefined} tabIndex={current ? 0 : -1} onClick={() => onPick(index)} {...handlers}>
    <span className="se-thumb-title"><span className="sr-only">Slide </span><b>{index + 1}</b><span className="sr-only"> of {total}:</span> <span className="se-thumb-name">{page.label}</span>{badge && <span className="se-badge"><span className="sr-only">, </span>{badge}</span>}</span>
    <StageSlide deck={deck} rendered={rendered} index={index} eager={near} label="" />
    {(page.kind === 'detail' || page.kind === 'pending') && <span className="se-thumb-meta">{people ? `${people} ${people === 1 ? 'person' : 'people'}` : 'Nobody yet'}</span>}
  </button>;
}
