'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { WorkspaceReview } from '../../../../packages/domain/src/review-types';
import { renderRegisteredReviewDocument } from '../../../../packages/templates/src/registered';
import { EDITORIAL_CSS, fontFaceCss, PUBLIC_FONT_FACES, renderPageMarkup } from '../../../../packages/templates/versions/1.2.0/html';
import { EDITORIAL_CSS as SLOT_CSS, renderPageMarkup as renderSlotPage } from '../../../../packages/templates/versions/1.3.0/html';
import { EDITORIAL_CSS as REFERENCE_CSS, renderPageMarkup as renderReferencePage } from '../../../../packages/templates/versions/1.4.0/html';
import type { Deck as ReferenceDeck } from '../../../../packages/templates/versions/1.4.0/deck';
import { EDITORIAL_CSS as CAPTIONED_CSS, renderPageMarkup as renderCaptionedPage } from '../../../../packages/templates/versions/1.4.1/html';
import type { Deck as CaptionedDeck } from '../../../../packages/templates/versions/1.4.1/deck';
import { EDITORIAL_CSS as AGENCY_CSS, renderPageMarkup as renderAgencyPage } from '../../../../packages/templates/versions/1.4.2/html';
import type { Deck as AgencyDeck } from '../../../../packages/templates/versions/1.4.2/deck';
import { EDITORIAL_CSS as FRAMED_CSS, renderPageMarkup as renderFramedPage } from '../../../../packages/templates/versions/1.4.3/html';
import type { Deck as FramedDeck } from '../../../../packages/templates/versions/1.4.3/deck';
import { EDITORIAL_CSS as GRID_CSS, renderPageMarkup as renderGridPage } from '../../../../packages/templates/versions/1.4.4/html';
import type { Deck as GridDeck } from '../../../../packages/templates/versions/1.4.4/deck';
import { EDITORIAL_CSS as COPIES_CSS, renderPageMarkup as renderCopiesPage } from '../../../../packages/templates/versions/1.4.5/html';
import { EVERYONE_WORDMARK_BLACK_DATA_URL } from '../brand-wordmark-data';
import type { Deck as CopiesDeck } from '../../../../packages/templates/versions/1.4.5/deck';
import { EDITORIAL_CSS as FIXED_GRID_CSS, renderPageMarkup as renderFixedGridPage } from '../../../../packages/templates/versions/1.4.6/html';
import type { Deck as FixedGridDeck } from '../../../../packages/templates/versions/1.4.6/deck';
import { EDITORIAL_CSS as FINAL_LABELS_CSS, renderPageMarkup as renderFinalLabelsPage } from '../../../../packages/templates/versions/1.4.7/html';
import type { Deck as FinalLabelsDeck } from '../../../../packages/templates/versions/1.4.7/deck';
import type { LoadedAsset } from '../EditorialSlide';
import type { StageDeck } from './stage-pages';

/** Public copies of the pinned print fonts. Older templates name their faces Latin/Arabic. */
const LEGACY_FONTS = ([['Latin', 'IBMPlexSans'], ['Arabic', 'IBMPlexSansArabic']] as const).flatMap(([family, file]) =>
  ([[400, 'Regular'], [500, 'Medium'], [600, 'SemiBold']] as const).map(([weight, name]) => ({ family, weight, source: `/fonts/${file}-${name}.woff2` })));
const CANVAS = { '1.0.0': [1600, 900], '1.1.0': [1600, 900], '1.2.0': [1920, 1080], '1.3.0': [1920, 1080], '1.4.0': [1920, 1080], '1.4.1': [1920, 1080], '1.4.2': [1920, 1080], '1.4.3': [1920, 1080], '1.4.4': [1920, 1080], '1.4.5': [1920, 1080], '1.4.6': [1920, 1080], '1.4.7': [1920, 1080] } as const;
export const canvasOf = (deck: StageDeck) => CANVAS[deck.template];

function ensureFonts(template: StageDeck['template']) {
  // @font-face must live in the document: browsers ignore font rules inside a shadow root.
  const editorial = template === '1.2.0' || template === '1.3.0' || template === '1.4.0' || template === '1.4.1' || template === '1.4.2' || template === '1.4.3' || template === '1.4.4' || template === '1.4.5' || template === '1.4.6' || template === '1.4.7';
  const id = editorial ? 'ef-editorial-fonts' : 'eps-legacy-template-fonts';
  if (document.getElementById(id)) return;
  const style = document.createElement('style'); style.id = id;
  style.textContent = editorial ? fontFaceCss(PUBLIC_FONT_FACES)
    : LEGACY_FONTS.map(font => `@font-face{font-family:${font.family};font-style:normal;font-weight:${font.weight};font-display:block;src:url("${font.source}") format("woff2")}`).join('');
  document.head.append(style);
}

export interface RenderedDeck { css: string; count: number; page: (index: number) => string }
/** Saved versions print with their own retained images, original-video links and version label. */
export interface RenderOptions { imageSources?: Record<string, string>; videoHrefs?: Record<string, string>; versionLabel?: string }
export type HighlightTone = 'edit' | 'issue' | 'overflow';
/** The registered renderer's own markup (what the worker prints), per page. 1.2.0 pages are rendered only when
 * shown and then cached for this deck, so a deck of hundreds of pages stays responsive while typing. */
export function useRenderedDeck(deck: StageDeck, assets: Record<string, LoadedAsset>): RenderedDeck {
  return useMemo(() => renderDeck(deck, assets), [deck, assets]);
}
export function renderDeck(deck: StageDeck, assets: Record<string, LoadedAsset>, options: RenderOptions = {}): RenderedDeck {
  if (deck.template === '1.2.0' || deck.template === '1.3.0' || deck.template === '1.4.0' || deck.template === '1.4.1' || deck.template === '1.4.2' || deck.template === '1.4.3' || deck.template === '1.4.4' || deck.template === '1.4.5' || deck.template === '1.4.6' || deck.template === '1.4.7') {
    const imageSources = Object.fromEntries(Object.entries(assets).map(([id, asset]) => [id, asset.url])); const cache = new Map<number, string>();
    const markup = (index: number) => deck.template === '1.4.7' ? renderFinalLabelsPage(deck.deck as unknown as FinalLabelsDeck, index, { imageSources, videoHrefs: options.videoHrefs, staticImages: { everyone_wordmark: EVERYONE_WORDMARK_BLACK_DATA_URL } })
      : deck.template === '1.4.6' ? renderFixedGridPage(deck.deck as unknown as FixedGridDeck, index, { imageSources, videoHrefs: options.videoHrefs, staticImages: { everyone_wordmark: EVERYONE_WORDMARK_BLACK_DATA_URL } })
      : deck.template === '1.4.5' ? renderCopiesPage(deck.deck as unknown as CopiesDeck, index, { imageSources, videoHrefs: options.videoHrefs, staticImages: { everyone_wordmark: EVERYONE_WORDMARK_BLACK_DATA_URL } })
      : deck.template === '1.4.4' ? renderGridPage(deck.deck as unknown as GridDeck, index, { imageSources, videoHrefs: options.videoHrefs })
      : deck.template === '1.4.3' ? renderFramedPage(deck.deck as unknown as FramedDeck, index, { imageSources, videoHrefs: options.videoHrefs })
      : deck.template === '1.4.2' ? renderAgencyPage(deck.deck as unknown as AgencyDeck, index, { imageSources, videoHrefs: options.videoHrefs })
      : deck.template === '1.4.1' ? renderCaptionedPage(deck.deck as unknown as CaptionedDeck, index, { imageSources, videoHrefs: options.videoHrefs })
      : deck.template === '1.4.0' ? renderReferencePage(deck.deck as unknown as ReferenceDeck, index, { imageSources, videoHrefs: options.videoHrefs })
      : deck.template === '1.3.0' ? renderSlotPage(deck.deck, index, { imageSources, videoHrefs: options.videoHrefs }) : renderPageMarkup(deck.deck as Parameters<typeof renderPageMarkup>[0], index, { imageSources, videoHrefs: options.videoHrefs });
    return { css: deck.template === '1.4.7' ? FINAL_LABELS_CSS : deck.template === '1.4.6' ? FIXED_GRID_CSS : deck.template === '1.4.5' ? COPIES_CSS : deck.template === '1.4.4' ? GRID_CSS : deck.template === '1.4.3' ? FRAMED_CSS : deck.template === '1.4.2' ? AGENCY_CSS : deck.template === '1.4.1' ? CAPTIONED_CSS : deck.template === '1.4.0' ? REFERENCE_CSS : deck.template === '1.3.0' ? SLOT_CSS : EDITORIAL_CSS, count: deck.deck.pages.length, page: index => {
      if (!cache.has(index)) cache.set(index, index < deck.deck.pages.length ? `<div class="ef-deck">${markup(index)}</div>` : '');
      return cache.get(index)!;
    } };
  }
  const ids = deck.review.slides.flatMap(slide => slide.frames.map(frame => frame.asset_id)).concat(deck.review.cover.logo_asset_id ? [deck.review.cover.logo_asset_id] : []);
  const imageSources = options.imageSources ?? Object.fromEntries(ids.filter(id => /^[a-f0-9-]{36}$/u.test(id)).map(id => [id, `/api/v1/media/${id}/content`]));
  const html = renderRegisteredReviewDocument(deck.review as WorkspaceReview, { imageSources, videoHrefs: options.videoHrefs, versionLabel: options.versionLabel ?? '' });
  // The renderer's pages are flat <article> siblings; the print body sets the page font, which the wrapper carries here.
  const style = /<style>([\s\S]*?)<\/style>/u.exec(html)?.[1] ?? '';
  const pages = html.match(/<article class="eps-page[\s\S]*?<\/article>/gu) ?? [];
  return { css: `${style}.eps-root{font-family:Latin,Arabic,sans-serif;color:#f7f7f7}`, count: pages.length, page: index => pages[index] ? `<div class="eps-root">${pages[index]}</div>` : '' };
}

const escapeAttribute = (value: string) => value.replace(/["\\]/gu, '\\$&');
const TONES: Record<HighlightTone, [string, string]> = { edit: ['#01bd68', 'rgba(1,189,104,.08)'], issue: ['#f5b544', 'rgba(245,181,68,.12)'], overflow: ['#ff6b6b', 'rgba(255,107,107,.12)'] };
/** Draws one page on a fixed canvas, scaled as one unit. Links are inert: this is a preview, not the shared deck. */
export function StageSlide({ deck, rendered, index, highlight, tone = 'edit', label, eager = true, onRender }: { deck: StageDeck; rendered: RenderedDeck; index: number; highlight?: string | null; tone?: HighlightTone; label?: string; eager?: boolean;
  /** Called after the page is drawn and whenever its scale changes (the slide editor measures its hit targets here). */
  onRender?: (root: ShadowRoot) => void }) {
  const [width, height] = canvasOf(deck);
  const frame = useRef<HTMLDivElement>(null); const host = useRef<HTMLDivElement>(null); const [scale, setScale] = useState(0);
  useEffect(() => { ensureFonts(deck.template); }, [deck.template]);
  useEffect(() => {
    const element = frame.current; if (!element) return;
    const observer = new ResizeObserver(([entry]) => setScale(entry.contentRect.width / width)); observer.observe(element);
    return () => observer.disconnect();
  }, [width]);
  const markup = eager ? rendered.page(index) : '';
  const target = highlight ? `[data-fit-field="${escapeAttribute(highlight)}"],[data-fit-field^="${escapeAttribute(highlight)}."]` : '';
  const mark = highlight ? `${target}{outline:6px solid ${TONES[tone][0]};outline-offset:8px;border-radius:6px;background:${TONES[tone][1]}}@media (prefers-reduced-motion:no-preference){:is(${target}){animation:eps-mark-in .2s cubic-bezier(0,0,0,1)}}@keyframes eps-mark-in{from{outline-color:transparent;outline-offset:20px}}` : '';
  useEffect(() => {
    const element = host.current; if (!element || !eager) return;
    const root = element.shadowRoot ?? element.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>:host{all:initial;display:block}a{pointer-events:none}${rendered.css}${mark}</style>${markup}`;
  }, [markup, rendered.css, mark, eager]);
  useEffect(() => { const root = host.current?.shadowRoot; if (root && eager && scale && onRender) onRender(root); }, [markup, rendered.css, mark, eager, scale, onRender]);
  const named = label !== '';
  return <div ref={frame} className="stage-slide" role={named ? 'img' : undefined} aria-hidden={named ? undefined : true} aria-label={named ? label ?? `Slide ${index + 1} of ${rendered.count}` : undefined} style={{ aspectRatio: `${width} / ${height}` }}>
    <div ref={host} className="stage-slide-canvas" aria-hidden="true" style={{ width, height, transform: `scale(${scale})`, visibility: scale && eager ? 'visible' : 'hidden' }} />
  </div>;
}
