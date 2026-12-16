'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Deck as EditorialDeckModel } from '../../../packages/templates/versions/1.2.0/deck';
import type { Deck as SlotDeckModel } from '../../../packages/templates/versions/1.3.0/deck';
import { EDITORIAL_CSS, fontFaceCss, PUBLIC_FONT_FACES, renderPageMarkup } from '../../../packages/templates/versions/1.2.0/html';
import { EDITORIAL_CSS as SLOT_CSS, renderPageMarkup as renderSlotPage } from '../../../packages/templates/versions/1.3.0/html';
import type { Deck as ReferenceDeckModel } from '../../../packages/templates/versions/1.4.0/deck';
import { EDITORIAL_CSS as REFERENCE_CSS, renderPageMarkup as renderReferencePage } from '../../../packages/templates/versions/1.4.0/html';
import type { Deck as CaptionedDeckModel } from '../../../packages/templates/versions/1.4.1/deck';
import { EDITORIAL_CSS as CAPTIONED_CSS, renderPageMarkup as renderCaptionedPage } from '../../../packages/templates/versions/1.4.1/html';
import type { Deck as AgencyDeckModel } from '../../../packages/templates/versions/1.4.2/deck';
import { EDITORIAL_CSS as AGENCY_CSS, renderPageMarkup as renderAgencyPage } from '../../../packages/templates/versions/1.4.2/html';
import type { Deck as FramedDeckModel } from '../../../packages/templates/versions/1.4.3/deck';
import { EDITORIAL_CSS as FRAMED_CSS, renderPageMarkup as renderFramedPage } from '../../../packages/templates/versions/1.4.3/html';
import type { Deck as GridDeckModel } from '../../../packages/templates/versions/1.4.4/deck';
import { EDITORIAL_CSS as GRID_CSS, renderPageMarkup as renderGridPage } from '../../../packages/templates/versions/1.4.4/html';
import type { Deck as CopiesDeckModel } from '../../../packages/templates/versions/1.4.5/deck';
import { EDITORIAL_CSS as COPIES_CSS, renderPageMarkup as renderCopiesPage } from '../../../packages/templates/versions/1.4.5/html';
import type { Deck as FixedGridDeckModel } from '../../../packages/templates/versions/1.4.6/deck';
import { EDITORIAL_CSS as FIXED_GRID_CSS, renderPageMarkup as renderFixedGridPage } from '../../../packages/templates/versions/1.4.6/html';
import type { Deck as FinalLabelsDeckModel } from '../../../packages/templates/versions/1.4.7/deck';
import { EDITORIAL_CSS as FINAL_LABELS_CSS, renderPageMarkup as renderFinalLabelsPage } from '../../../packages/templates/versions/1.4.7/html';

/** A composed Everyone Film deck with the version whose registered markup draws it. */
export type Deck = EditorialDeckModel | SlotDeckModel | ReferenceDeckModel | CaptionedDeckModel | AgencyDeckModel | FramedDeckModel | GridDeckModel | CopiesDeckModel | FixedGridDeckModel | FinalLabelsDeckModel;
export type EditorialTemplate = '1.2.0' | '1.3.0' | '1.4.0' | '1.4.1' | '1.4.2' | '1.4.3' | '1.4.4' | '1.4.5' | '1.4.6' | '1.4.7';
const RENDERERS = {
  '1.2.0': { css: EDITORIAL_CSS, page: (deck: Deck, index: number, options: Parameters<typeof renderPageMarkup>[2]) => renderPageMarkup(deck as EditorialDeckModel, index, options) },
  '1.3.0': { css: SLOT_CSS, page: (deck: Deck, index: number, options: Parameters<typeof renderSlotPage>[2]) => renderSlotPage(deck as SlotDeckModel, index, options) },
  '1.4.0': { css: REFERENCE_CSS, page: (deck: Deck, index: number, options: Parameters<typeof renderReferencePage>[2]) => renderReferencePage(deck as ReferenceDeckModel, index, options) },
  '1.4.1': { css: CAPTIONED_CSS, page: (deck: Deck, index: number, options: Parameters<typeof renderCaptionedPage>[2]) => renderCaptionedPage(deck as CaptionedDeckModel, index, options) },
  '1.4.2': { css: AGENCY_CSS, page: (deck: Deck, index: number, options: Parameters<typeof renderAgencyPage>[2]) => renderAgencyPage(deck as AgencyDeckModel, index, options) },
  '1.4.3': { css: FRAMED_CSS, page: (deck: Deck, index: number, options: Parameters<typeof renderFramedPage>[2]) => renderFramedPage(deck as FramedDeckModel, index, options) },
  '1.4.4': { css: GRID_CSS, page: (deck: Deck, index: number, options: Parameters<typeof renderGridPage>[2]) => renderGridPage(deck as GridDeckModel, index, options) },
  '1.4.5': { css: COPIES_CSS, page: (deck: Deck, index: number, options: Parameters<typeof renderCopiesPage>[2]) => renderCopiesPage(deck as CopiesDeckModel, index, options) },
  '1.4.6': { css: FIXED_GRID_CSS, page: (deck: Deck, index: number, options: Parameters<typeof renderFixedGridPage>[2]) => renderFixedGridPage(deck as FixedGridDeckModel, index, options) },
  '1.4.7': { css: FINAL_LABELS_CSS, page: (deck: Deck, index: number, options: Parameters<typeof renderFinalLabelsPage>[2]) => renderFinalLabelsPage(deck as FinalLabelsDeckModel, index, options) },
} as const;

/** In-app preview of the Everyone Film editorial template. It renders the exact
 * page markup and stylesheet the PDF worker prints, inside a Shadow DOM so app
 * styles cannot reach the slide, on a fixed 1920×1080 stage scaled as one unit. */
export type AssetFetch = (assetId: string, signal: AbortSignal) => Promise<Response>;
export interface LoadedAsset { url: string; width: number; height: number }
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml'];

/** Retained-asset bytes become object URLs; the template accepts only those, data URIs and its fixed public files. */
/** c20: how many pictures load at once, how long one may take (counted from its own start, not from the first), and how
 * often the stage shows what has arrived. A deck of 150 people used to ask for every picture at once with one 30 s
 * clock for all, so most timed out on large projects. */
const ASSET_LIMIT = 8;
const ASSET_TIMEOUT_MS = 30_000;
const ASSET_SHOW_MS = 250;
async function loadAsset(id: string, fetchAsset: AssetFetch, signal: AbortSignal): Promise<LoadedAsset | null> {
  // One retry after a short pause: a busy server or a dropped connection gets a second chance before it is reported.
  for (let attempt = 0; attempt < 2; attempt++) {
    if (signal.aborted) return null;
    try {
      const response = await fetchAsset(id, AbortSignal.any([signal, AbortSignal.timeout(ASSET_TIMEOUT_MS)]));
      const mime = response.headers.get('content-type')?.split(';')[0].trim();
      if (!response.ok || !mime || !IMAGE_TYPES.includes(mime)) throw new Error('IMAGE_UNAVAILABLE');
      const blob = await response.blob(); if (!blob.size || blob.size > 20 * 1024 * 1024) throw new Error('IMAGE_UNAVAILABLE');
      const bitmap = await createImageBitmap(blob); const size = [bitmap.width, bitmap.height]; bitmap.close();
      return { url: URL.createObjectURL(new Blob([blob], { type: mime })), width: size[0], height: size[1] };
    } catch {
      if (signal.aborted) return null;
      if (attempt === 0) await new Promise(resolve => setTimeout(resolve, 800));
    }
  }
  return null;
}
export function useEditorialAssets(assetIds: readonly string[], fetchAsset: AssetFetch) {
  const key = [...new Set(assetIds)].sort().join(',');
  const [assets, setAssets] = useState<Record<string, LoadedAsset>>({}); const [failed, setFailed] = useState<string[]>([]);
  // Pictures already read stay while the deck still uses them: a new person or a swapped picture loads only what changed.
  // An asset id names the same bytes whichever route reads it, so the kept pictures survive a new fetcher too.
  const held = useRef(new Map<string, LoadedAsset>());
  useEffect(() => { const kept = held.current; return () => { for (const asset of kept.values()) URL.revokeObjectURL(asset.url); kept.clear(); }; }, []);
  useEffect(() => {
    const wanted = key ? key.split(',') : []; const want = new Set(wanted); const kept = held.current;
    for (const [id, asset] of kept) if (!want.has(id)) { URL.revokeObjectURL(asset.url); kept.delete(id); }
    const controller = new AbortController(); let live = true; let timer: ReturnType<typeof setTimeout> | null = null;
    const publish = () => { if (live) setAssets(Object.fromEntries(wanted.filter(id => kept.has(id)).map(id => [id, kept.get(id)!]))); };
    const soon = () => { timer ??= setTimeout(() => { timer = null; publish(); }, ASSET_SHOW_MS); };
    publish();
    const todo = wanted.filter(id => !kept.has(id)); const lost: string[] = []; let next = 0;
    const work = async () => {
      while (live && next < todo.length) {
        const id = todo[next++]; const loaded = await loadAsset(id, fetchAsset, controller.signal);
        if (!live) { if (loaded) URL.revokeObjectURL(loaded.url); return; }
        if (loaded) { kept.set(id, loaded); soon(); } else lost.push(id);
      }
    };
    void Promise.all(Array.from({ length: Math.min(ASSET_LIMIT, todo.length) }, work)).then(() => {
      if (!live) return; if (timer) { clearTimeout(timer); timer = null; }
      publish(); setFailed(lost.sort());
    });
    return () => { live = false; controller.abort(); if (timer) clearTimeout(timer); };
  }, [key, fetchAsset]);
  return { assets, failed };
}

function useEditorialFonts() {
  useEffect(() => {
    // @font-face must live in the document; Shadow DOM font rules are ignored by browsers.
    if (document.getElementById('ef-editorial-fonts')) return;
    const style = document.createElement('style'); style.id = 'ef-editorial-fonts'; style.textContent = fontFaceCss(PUBLIC_FONT_FACES); document.head.append(style);
  }, []);
}

export function EditorialPage({ deck, index, assets, videoHrefs, label, template = '1.2.0' }: { deck: Deck; index: number; assets: Record<string, LoadedAsset>; videoHrefs?: Record<string, string>; label?: string; template?: EditorialTemplate }) {
  const renderer = RENDERERS[template];
  useEditorialFonts();
  const frame = useRef<HTMLDivElement>(null); const host = useRef<HTMLDivElement>(null); const [scale, setScale] = useState(0);
  const markup = useMemo(() => renderer.page(deck, index, { imageSources: Object.fromEntries(Object.entries(assets).map(([id, asset]) => [id, asset.url])), videoHrefs }), [renderer, deck, index, assets, videoHrefs]);
  useEffect(() => {
    const element = frame.current; if (!element) return;
    const observer = new ResizeObserver(([entry]) => setScale(entry.contentRect.width / deck.canvas.width)); observer.observe(element);
    return () => observer.disconnect();
  }, [deck.canvas.width]);
  useEffect(() => {
    const element = host.current; if (!element) return;
    const root = element.shadowRoot ?? element.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>${renderer.css}</style><div class="ef-deck">${markup}</div>`;
  }, [markup, renderer]);
  const page = deck.pages[index];
  return <div ref={frame} className="ef-preview-frame" role="group" aria-roledescription="slide" aria-label={label ?? `Slide ${index + 1} of ${deck.pages.length}`} data-layout={page?.layout}>
    <div ref={host} className="ef-preview-stage" style={{ transform: `scale(${scale})`, visibility: scale ? 'visible' : 'hidden' }} />
  </div>;
}

/** Every composed page in print order — what the downloaded PDF contains. */
export function EditorialDeck({ deck, assets, videoHrefs, pages, template = '1.2.0' }: { deck: Deck; assets: Record<string, LoadedAsset>; videoHrefs?: Record<string, string>; pages?: number[]; template?: EditorialTemplate }) {
  const shown = pages ?? deck.pages.map(page => page.index);
  return <ol className="ef-preview-deck">{shown.map(index => <li key={index}><EditorialPage deck={deck} index={index} assets={assets} videoHrefs={videoHrefs} template={template} /></li>)}</ol>;
}

/** Retained images a composed editorial deck (1.2.0, 1.3.0, 1.4.0, 1.4.1, 1.4.2, 1.4.3 or 1.4.4) draws. */
interface AssetElementLike { kind: string; source?: { type: string; asset_id?: string } }
export function deckAssetIds(deck: { pages: readonly { index: number; elements: readonly AssetElementLike[] }[] }, pages?: number[]) {
  const selected = pages ? deck.pages.filter(page => pages.includes(page.index)) : deck.pages;
  return selected.flatMap(page => page.elements.flatMap(element => element.kind === 'image' && element.source?.type === 'asset' && element.source.asset_id ? [element.source.asset_id] : []));
}
