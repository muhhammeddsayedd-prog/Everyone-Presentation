'use client';

import { useCallback, useDeferredValue, useEffect, useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from 'react';
import { ErrorNotice } from '../Feedback';
import { Icon } from '../Icon';
import { SegmentIndicator } from '../motion/SegmentIndicator';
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
}
export interface RailDrop { accepts: (page: StagePage) => boolean; onDrop: (page: StagePage, payload: string) => void }
export const DRAG_TYPE = 'application/x-eps-assignment';

/** The workspace is the deck: a vertical slide strip, the live slide with the mode's handles drawn over it, and the
 * save status. Modes decide what can be clicked; the slide itself is always the registered template's markup. */
export function SlideEditor({ modeLabel, layer, railFooter, badge, drop, hint }: {
  modeLabel: string; layer?: (context: LayerContext) => ReactNode; railFooter?: ReactNode;
  badge?: (page: StagePage) => string | undefined; drop?: RailDrop; hint?: ReactNode;
}) {
  const draft = useWorkspaceDraft(); const { deck, rendered, paused, notes, failedImages } = useDraftDeck();
  const [currentKey, setCurrentKey] = useState('cover'); const [lastIndex, setLastIndex] = useState(0);
  const [view, setView] = useState<'slide' | 'pages'>('slide');
  const found = deck ? deck.pages.findIndex(page => page.key === currentKey) : -1;
  const index = deck ? (found >= 0 ? found : Math.min(lastIndex, deck.pages.length - 1)) : 0;
  if (deck && index !== lastIndex) setLastIndex(index);
  const goTo = useCallback((key: string) => { setCurrentKey(key); setView('slide'); }, []);

  if (!draft?.enabled) return <section className="slide-editor slide-editor-empty" aria-label="Slides"><div className="empty-state"><Icon name="slides" /><h2>The slides need the central connection</h2><p>Sign in to the connected Studio to edit this workspace on its slides.</p></div></section>;
  if (!deck || !rendered) return <section className="slide-editor slide-editor-empty" aria-label="Slides" aria-busy={draft.status === 'loading'}>
    {draft.status === 'error' ? <ErrorNotice message={`The slides could not be opened. ${draft.error}`} retry={() => draft.refresh(true)} />
      : paused ? <ErrorNotice message={`Slides paused. ${paused}`} retry={() => draft.refresh(true)} />
      : <div className="stage-loading" role="status"><span className="stage-loading-slide" aria-hidden="true" /><p>Opening the slides…</p></div>}
  </section>;
  const page = deck.pages[index];
  const go = (next: number) => { const target = deck.pages[Math.max(0, Math.min(deck.pages.length - 1, next))]; if (target) setCurrentKey(target.key); };
  return <section className="slide-editor" aria-label={`${modeLabel} · slides`}>
    <SlideRail deck={deck} rendered={rendered} current={index} onPick={n => { go(n); setView('slide'); }} badge={badge} drop={drop} footer={railFooter} />
    <div className="se-main">
      <header className="se-bar">
        <SaveStatus refreshing={draft.refreshing} />
        <span className="se-meta">Slide {index + 1} of {deck.pages.length}{page?.label ? ` · ${page.label}` : ''}</span>
        <span className="se-bar-spacer" />
        {hint && <span className="se-hint small"><Icon name="info" />{hint}</span>}
        <div className="segmented" role="group" aria-label="Stage layout"><SegmentIndicator />
          <button type="button" aria-pressed={view === 'slide'} onClick={() => setView('slide')}>Slide</button>
          <button type="button" aria-pressed={view === 'pages'} onClick={() => setView('pages')}>All pages</button></div>
      </header>
      {paused && <div className="notice notice-warning se-notice" role="status"><p><strong>Slides paused.</strong> {paused}</p><button className="button button-small" type="button" onClick={() => draft.refresh(true)}>Reload slides</button></div>}
      {draft.stale && <div className="notice se-notice"><p>{draft.stale}</p><button className="button button-small" type="button" disabled={draft.refreshing} onClick={() => draft.refresh(true)}>Retry</button></div>}
      {(failedImages > 0 || notes.includes('frames')) && <p className="stage-note small"><Icon name="info" />{failedImages > 0 ? `${failedImages} image${failedImages === 1 ? '' : 's'} could not be opened. ` : ''}{notes.includes('frames') ? 'Frames that are not part of the selected introduction are left out, as generation would.' : ''}</p>}
      {view === 'slide' && page ? <SlideCanvas key={deck.template} deck={deck} rendered={rendered} page={page} index={index} onGo={go} goTo={goTo} layer={layer} />
        : <ol className="se-pages" aria-label="All pages in print order">{deck.pages.map((item, n) => <li key={item.key}>
          <button type="button" className="se-page" aria-current={n === index ? 'true' : undefined} aria-label={`Slide ${n + 1} of ${deck.pages.length}: ${item.label}`} onClick={() => { go(n); setView('slide'); }}>
            <StageSlide deck={deck} rendered={rendered} index={n} label="" /><span className="se-page-label"><b>{n + 1}</b> {item.label}{badge?.(item) && <span className="se-badge">{badge(item)}</span>}</span></button></li>)}</ol>}
    </div>
  </section>;
}

function SaveStatus({ refreshing }: { refreshing: boolean }) {
  const { status, error, failed, retry, dismiss, history } = useCommands();
  const text = status === 'saving' ? 'Saving…' : status === 'uncertain' ? 'Change may not have saved' : status === 'error' ? 'Change not saved' : refreshing ? 'Updating…' : history.length ? 'All changes saved' : 'Live · every change saves as you go';
  return <span className="se-status-wrap">
    <span className={`stage-chip stage-chip-${status === 'error' || status === 'uncertain' ? 'error' : status === 'saving' || refreshing ? 'info' : 'ok'}`} role="status" title={error || undefined}><span className="stage-chip-dot" aria-hidden="true" />{text}</span>
    {failed && <><button type="button" className="button button-small button-primary" onClick={() => { void retry(); }}>Retry same change</button><button type="button" className="button button-small button-quiet" onClick={dismiss}>Dismiss</button></>}
  </span>;
}

function SlideCanvas({ deck, rendered, page, index, onGo, goTo, layer }: { deck: StageDeck; rendered: RenderedDeck; page: StagePage; index: number; onGo: (next: number) => void; goTo: (key: string) => void; layer?: (context: LayerContext) => ReactNode }) {
  const box = useRef<HTMLDivElement>(null); const [targets, setTargets] = useState<SlideTargets | null>(null);
  const [stage, setStage] = useState({ width: 0, height: 0 }); const [reveal, setReveal] = useState(false);
  const measure = useCallback((root: ShadowRoot) => {
    const element = box.current; if (!element) return;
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
    <div ref={box} className="se-slide" data-reveal={reveal || undefined}>
      <StageSlide deck={deck} rendered={rendered} index={index} label={label} onRender={measure} />
      {layer && stage.width > 0 && <div className="se-layer">{layer({ deck, page, index, targets, stage, goTo })}</div>}
    </div>
    <div className="stage-pager"><button type="button" className="icon-button" aria-label="Previous slide" disabled={index === 0} onClick={() => onGo(index - 1)}><Icon name="chevron-left" /></button>
      <span className="stage-count" aria-hidden="true">{index + 1} / {deck.pages.length}</span>
      <button type="button" className="icon-button" aria-label="Next slide" disabled={index >= deck.pages.length - 1} onClick={() => onGo(index + 1)}><Icon name="chevron-right" /></button></div>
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

/** The vertical slide strip: every page in print order; pages can also be drop targets (Cast: drop a person on a slot). */
function SlideRail({ deck, rendered, current, onPick, badge, drop, footer }: { deck: StageDeck; rendered: RenderedDeck; current: number; onPick: (index: number) => void; badge?: (page: StagePage) => string | undefined; drop?: RailDrop; footer?: ReactNode }) {
  const lagged = useDeferredValue(rendered); const list = useRef<HTMLOListElement>(null);
  useEffect(() => { list.current?.querySelector<HTMLElement>(`[data-index="${current}"]`)?.scrollIntoView({ block: 'nearest' }); }, [current]);
  function keys(event: KeyboardEvent<HTMLOListElement>) {
    const step = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0; if (!step) return;
    event.preventDefault(); const next = Math.max(0, Math.min(deck.pages.length - 1, current + step)); onPick(next);
    requestAnimationFrame(() => list.current?.querySelector<HTMLElement>(`[data-index="${next}"]`)?.focus());
  }
  return <nav className="se-rail" aria-label="Slides"><div className="se-rail-head"><b>Slides</b><span>{deck.pages.length}</span></div>
    <ol ref={list} className="se-rail-list" onKeyDown={keys}>{deck.pages.map((page, n) => <li key={page.key}>
      <RailThumb deck={deck} rendered={lagged} page={page} index={n} total={deck.pages.length} current={n === current} badge={badge?.(page)} onPick={onPick} drop={drop} />
    </li>)}</ol>{footer}</nav>;
}
function RailThumb({ deck, rendered, page, index, total, current, badge, onPick, drop }: { deck: StageDeck; rendered: RenderedDeck; page: StagePage; index: number; total: number; current: boolean; badge?: string; onPick: (index: number) => void; drop?: RailDrop }) {
  const [ref, near] = useNear<HTMLButtonElement>('.se-rail-list'); const [over, setOver] = useState(false);
  const accepts = drop?.accepts(page) ?? false;
  const onDragOver = (event: DragEvent) => { if (!accepts || !event.dataTransfer.types.includes(DRAG_TYPE)) return; event.preventDefault(); event.dataTransfer.dropEffect = 'move'; setOver(true); };
  const onDrop = (event: DragEvent) => { if (!accepts) return; const payload = event.dataTransfer.getData(DRAG_TYPE); setOver(false); if (payload) { event.preventDefault(); drop!.onDrop(page, payload); } };
  return <button ref={ref} type="button" className="se-thumb" data-index={index} data-drop={over || undefined} aria-current={current ? 'true' : undefined} tabIndex={current ? 0 : -1} onClick={() => onPick(index)}
    onDragOver={onDragOver} onDragLeave={() => setOver(false)} onDrop={onDrop}>
    <span className="se-thumb-title"><span className="sr-only">Slide </span><b>{index + 1}</b><span className="sr-only"> of {total}:</span> <span className="se-thumb-name">{page.label}</span>{badge && <span className="se-badge"><span className="sr-only">, </span>{badge}</span>}</span>
    <StageSlide deck={deck} rendered={rendered} index={index} eager={near} label="" />
  </button>;
}
