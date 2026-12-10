import { ANATOMY, CANVAS, LINE_HEIGHT, TYPE, type TypeStyle } from './tokens.ts';
import type { Box, DeckElement, ImageElement, ImageSource, LayoutId, RunsElement, TextElement } from './deck.ts';
import { autoFraming, type FramingLimit, type Subject } from './framing.ts';

/** Pure geometry for every archetype. Coordinates come from design.md; adaptive
 * rules (counts the source never shows) are marked and kept inside the grammar. */
const round = (value: number) => Math.round(value * 10) / 10;
export const lineBox = (style: TypeStyle, lines = 1) => round(TYPE[style].size * ('lineHeight' in TYPE[style] ? TYPE[style].lineHeight as number : LINE_HEIGHT) * lines);
export const box = (x: number, y: number, width: number, height: number): Box => [round(x), round(y), round(width), round(height)];
const right = CANVAS.width - ANATOMY.heading.x;

export function text(boxValue: Box, style: TypeStyle, value: string, options: Omit<TextElement, 'kind' | 'box' | 'style' | 'text'> = {}): TextElement {
  return { kind: 'text', box: boxValue, style, text: value, region: true, ...options };
}
export function image(boxValue: Box, source: ImageSource, alt: string, role: ImageElement['role'], options: Partial<Pick<ImageElement, 'fit' | 'focal' | 'zoom' | 'natural' | 'align' | 'owner'>> = {}): ImageElement {
  return { kind: 'image', box: boxValue, source, alt, role, fit: options.fit ?? 'cover', ...options };
}

// ---- Universal anatomy -----------------------------------------------------
/** Content header: 74 Semibold title and 50 Light path on two rows (§6.1). */
export function header(title: string, subtitle: string | null, options: { width?: number; subtitleFit?: string } = {}): TextElement[] {
  const width = options.width ?? right - ANATOMY.heading.x;
  const result = [text(box(ANATOMY.heading.x, ANATOMY.heading.top, width, lineBox('heading')), 'heading', title)];
  if (subtitle !== null) result.push(text(box(ANATOMY.subtitle.x, ANATOMY.subtitle.top, width, lineBox('subtitle')), 'subtitle', subtitle, { dir: 'auto', fit: options.subtitleFit }));
  return result;
}
export function pageNumber(value: number): TextElement {
  // Centred on the reference axis; the box stays inside the canvas (three digits need 40 units).
  return text(box(ANATOMY.pageNumber.center - 30, ANATOMY.pageNumber.top, 60, lineBox('pageNumber')), 'pageNumber', String(value), { align: 'center' });
}
/** Yellow note that hugs its text, bottom-left outside the image band (§9). */
export function note(kind: 'small' | 'fitting' | 'ppm', message: string, prefix: string | null = 'Note:'): RunsElement {
  const anatomy = ANATOMY.notes[kind];
  const runs = kind === 'ppm' ? [{ text: prefix ? `${prefix} ${message}` : message, style: 'notePpm' as const }]
    : [...prefix ? [{ text: `${prefix} `, style: kind === 'small' ? 'noteSmallPrefix' as const : 'noteFittingPrefix' as const }] : [], { text: message, style: kind === 'small' ? 'noteSmall' as const : 'noteFitting' as const }];
  return { kind: 'runs', box: box(anatomy.x, anatomy.top, CANVAS.width * 0.75, anatomy.height), runs, highlight: kind === 'fitting' ? 'fittingNote' : 'note', region: true };
}
/** Object-attached caption note (BP-39/BP-99): highlighted text under an object. */
export function localNote(anchor: Box, message: string): RunsElement {
  return { kind: 'runs', box: box(anchor[0], anchor[1] + anchor[3] + 8, Math.max(anchor[2], 400), 32), runs: [{ text: message, style: 'noteSmall' }], highlight: 'note', region: true };
}

// ---- Foundation ---------------------------------------------------------------
export interface CoverContent { title: string; date: string | null; note?: string | null; noteFit?: string; client?: ImageSource | null; clientName?: string | null; agency?: ImageSource | null; partner?: ImageSource | null; titleFit?: string }
function coverStack(origin: { x: number; top: number }, gap: number, content: CoverContent) {
  const width = 1360; const items: (TextElement | RunsElement)[] = [text(box(origin.x, origin.top, width, lineBox('coverTitle', 2)), 'coverTitle', content.title, { wrap: true, dir: 'auto', fit: content.titleFit, separator: 'cap' })];
  const gaps: number[] = [];
  if (content.date) { items.push(text(box(origin.x, 0, width, lineBox('coverDate')), 'coverDate', content.date)); gaps.push(gap); }
  if (content.note) { const n = note('small', content.note); items.push({ ...n, box: box(origin.x + ANATOMY.coverFloward.noteShift, 0, width, ANATOMY.notes.small.height), ...content.noteFit ? { fit: content.noteFit } : {} }); gaps.push(ANATOMY.coverFloward.noteGap); }
  return { kind: 'stack' as const, box: box(origin.x, origin.top, width, 420), items, gaps };
}
/** Floward-family cover: Everyone upper right, title/date upper-middle left, the client mark lower right and (1.4.2)
 * an optional agency mark lower left, mirroring the client box and aligned with the title. */
export function coverFloward(content: CoverContent): DeckElement[] {
  const a = ANATOMY.coverFloward; const elements: DeckElement[] = [image(box(...a.everyone), { type: 'static', key: 'everyone_wordmark' }, 'everyone.', 'brand', { fit: 'contain', align: 'right' }), coverStack(a.title, a.dateGap, content)];
  if (content.agency) elements.push(image(box(...a.agency), content.agency, 'Agency logo', 'logo', { fit: 'contain', align: 'left' }));
  if (content.client) elements.push(image(box(...a.client), content.client, 'Client logo', 'logo', { fit: 'contain', align: 'right' }));
  else if (content.clientName) elements.push(text(box(a.client[0] - 600, a.client[1] + a.client[3] / 2 - lineBox('coverClient') / 2, a.client[2] + 600, lineBox('coverClient')), 'coverClient', content.clientName, { align: 'right', dir: 'auto', fit: 'client_name' }));
  return elements;
}
/** Multi-partner cover (BP-1): Everyone 26 units higher, client lower left, partner lower right. */
export function coverPartners(content: CoverContent): DeckElement[] {
  const a = ANATOMY.coverPartners; const elements: DeckElement[] = [image(box(...a.everyone), { type: 'static', key: 'everyone_wordmark' }, 'everyone.', 'brand', { fit: 'contain', align: 'right' }), coverStack(a.title, a.dateGap, content)];
  if (content.client) elements.push(image(box(...a.client), content.client, 'Client logo', 'logo', { fit: 'contain', align: 'left' }));
  if (content.partner) elements.push(image(box(...a.partner), content.partner, 'Partner logo', 'logo', { fit: 'contain', align: 'right' }));
  return elements;
}
export function sectionDivider(title: string, fit?: string): DeckElement[] {
  return [text(box(ANATOMY.section.x, ANATOMY.section.top, right - ANATOMY.section.x, lineBox('section')), 'section', title, { dir: 'auto', fit })];
}
/** 1.4.5 Copy title page: the scene divider's title (same style, left edge and top) with an optional subtitle line
 * under it. A top-anchored stack, so a title that wraps to its second line pushes the subtitle down; the title keeps
 * at most COPY_TITLE_LINES lines and the subtitle COPY_SUBTITLE_LINES, longer text ends in an ellipsis. */
export const COPY_TITLE_LINES = 2;
export const COPY_SUBTITLE_LINES = 2;
export const COPY_SUBTITLE_GAP = 12;
export function copyDivider(title: string, subtitle: string | null): DeckElement[] {
  const width = right - ANATOMY.section.x;
  const items: TextElement[] = [text(box(ANATOMY.section.x, ANATOMY.section.top, width, lineBox('section', COPY_TITLE_LINES)), 'section', title, { dir: 'auto', wrap: true, clamp: COPY_TITLE_LINES, fit: 'copy.title' })];
  if (subtitle !== null) items.push(text(box(ANATOMY.section.x, 0, width, lineBox('subtitle', COPY_SUBTITLE_LINES)), 'subtitle', subtitle, { dir: 'auto', wrap: true, clamp: COPY_SUBTITLE_LINES, fit: 'copy.subtitle' }));
  return [{ kind: 'stack', box: box(ANATOMY.section.x, ANATOMY.section.top, width, lineBox('section', COPY_TITLE_LINES) + COPY_SUBTITLE_GAP + lineBox('subtitle', COPY_SUBTITLE_LINES)), items, gaps: items.length > 1 ? [COPY_SUBTITLE_GAP] : [] }];
}
export function closing(): DeckElement[] { return [text(box(ANATOMY.closing.shift, ANATOMY.closing.top, CANVAS.width, lineBox('closing')), 'closing', 'THANK YOU!', { align: 'center' })]; }
/** BP-2: header slightly lower than content titles; rows advance 100 units. More
 * than seven rows continue on another agenda slide rather than shrinking. */
export function agenda(items: string[]): DeckElement[] {
  if (items.length > 7) throw new Error('AGENDA_ROWS_EXCEEDED');
  return [text(box(ANATOMY.heading.x, 73, 1400, lineBox('heading')), 'heading', 'Agenda.'),
    ...items.map((item, n): RunsElement => ({ kind: 'runs', box: box(ANATOMY.heading.x, 357 + n * 100, 1600, lineBox('agenda')), runs: [{ text: '//', style: 'agendaSlash' }, { text: ` ${item}`, style: 'agenda' }], region: true }))];
}

// ---- Casting -------------------------------------------------------------------
/** Visible portrait crop slots (FC-4/FC-8/FC-12/BP-46), measured on the supplied Floward
 * cast shortlist at 1920×1080: every portrait is 464×499 from y 367, pairs 6 units apart. */
export const CAST_SLOTS: Record<1 | 2 | 3, Box[]> = {
  1: [[728, 367, 464, 499]], 2: [[493, 367, 464, 499], [963, 367, 464, 499]],
  3: [[258, 367, 464, 499], [728, 367, 464, 499], [1198, 367, 464, 499]],
};
export const PORTRAIT_FOCAL = [0.5, 0.4] as const;
/** Main/Backup label baseline row above the portraits. */
export const CAST_LABEL_TOP = 306;
/** 1.4.1/1.4.2 caption under a person's portrait: the name, then one line with the age and the height. Each part is
 * present only when it was provided; a caption with neither part is not drawn. */
export interface PortraitCaption { name: string | null; details: string | null }
export interface Portrait { source: ImageSource | null; alt: string; natural?: readonly [number, number]; focal?: readonly [number, number]; label?: string | null; owner?: number; caption?: PortraitCaption | null;
  /** 1.4.3: a person-specific crop (focal + zoom), else automatic house framing from the detected face, else the default focus. */
  zoom?: number; subject?: Subject | null }
/** 1.4.3 crop of one portrait in one slot: the chosen crop when set, else the house framing when a face is known. */
export function portraitCrop(portrait: Portrait, slot: Box): { focal: readonly [number, number]; zoom: number; limits: FramingLimit[] } {
  if (portrait.zoom === undefined && portrait.subject && portrait.natural) return autoFraming(portrait.natural, slot[2] / slot[3], slot[3], portrait.subject);
  return { focal: portrait.focal ?? PORTRAIT_FOCAL, zoom: portrait.zoom ?? 1, limits: [] };
}
/** Caption anatomy (design.md §7.2, BP-46; 1.4.7: the name in Regular 30): the name in Regular 35 centred under the picture, line box from
 * y 883 (portraits end at 866); a long name wraps to at most two lines, then the age | height line in Light 30
 * follows directly. The tallest caption ends at y 1008, clear of the note row (y 1030). */
export const CAST_CAPTION_TOP = 883;
export const CAST_CAPTION_NAME_LINES = 2;
export function castCaption(slot: Box, caption: PortraitCaption, owner?: number): DeckElement[] {
  const items: TextElement[] = [];
  if (caption.name) items.push(text(box(slot[0], CAST_CAPTION_TOP, slot[2], lineBox('castName', CAST_CAPTION_NAME_LINES)), 'castName', caption.name, { align: 'center', wrap: true, dir: 'auto', fit: 'presentation.caption_name', owner }));
  if (caption.details) items.push(text(box(slot[0], 0, slot[2], lineBox('caption')), 'caption', caption.details, { align: 'center', dir: 'auto', fit: 'presentation.caption_details', owner }));
  if (!items.length) return [];
  return [{ kind: 'stack', box: box(slot[0], CAST_CAPTION_TOP, slot[2], lineBox('castName', CAST_CAPTION_NAME_LINES) + lineBox('caption')), items, gaps: items.slice(1).map(() => 0) }];
}
/** Main/Backup (labels) or an unranked group (no labels), one to three portraits.
 * A missing picture uses the source silhouette in the exact slot; a person (also one drawn as the silhouette)
 * is captioned under the slot, a missing Main or Backup is not. */
export function castPortraits(portraits: Portrait[], options: { labels: boolean }): DeckElement[] {
  const count = portraits.length as 1 | 2 | 3; if (!CAST_SLOTS[count]) throw new Error('CAST_PORTRAIT_COUNT');
  return CAST_SLOTS[count].flatMap((slot, n) => {
    const portrait = portraits[n]; const elements: DeckElement[] = [];
    if (options.labels && portrait.label) elements.push(text(box(slot[0], CAST_LABEL_TOP, slot[2], lineBox('castStatus')), 'castStatus', portrait.label, { align: 'center' }));
    const crop = portrait.source ? portraitCrop(portrait, slot) : null;
    elements.push(portrait.source && crop ? image(slot, portrait.source, portrait.alt, 'frame', { focal: crop.focal, ...(crop.zoom !== 1 ? { zoom: crop.zoom } : {}), natural: portrait.natural, owner: portrait.owner })
      : image(slot, { type: 'static', key: 'casting_placeholder' }, portrait.alt, 'placeholder', { owner: portrait.owner }));
    if (portrait.caption) elements.push(...castCaption(slot, portrait.caption, portrait.owner));
    return elements;
  });
}

// ---- 1.4.6/1.4.7 slot grid ---------------------------------------------------------------------------------------
/** Most people on one slot page (two rows of six); more continue on the next page with the same title. */
export const GRID_PAGE_CAPACITY = 12;
export const GRID_MAX_COLUMNS = 6;
/** Most people on one row; five or more take two balanced rows. */
export const GRID_ROW_LIMIT = 4;
/** One gap between neighbouring portraits, the same at every count. */
export const GRID_GAP = 6;
/** Portrait width on one row and on two rows (owner decision 2026-12-07: a small size change everywhere, two-row
 * portraits at least 85% of the one-row size). Every card keeps the 464×499 portrait shape. */
export const GRID_CARD_WIDTH = { 1: 300, 2: 257 } as const;
/** The area the card block is centred in: one row under the label row of earlier versions, two rows from just
 * under the subtitle; both end clear of the note row (y 1030). */
const GRID_ZONE = { left: 46, width: 1828, top: { 1: 290, 2: 247 }, bottom: 1022 } as const;
const PORTRAIT_RATIO = 499 / 464;
/** One tier per row count: label/name/caption styles and the vertical anatomy of one card row. `rowGap` is the space
 * from one row's caption box to the next row's label. */
const GRID_TIERS = {
  1: { label: 'castStatus', name: 'castName', caption: 'caption', nameLines: CAST_CAPTION_NAME_LINES, rowGap: 0, labelGap: 12, captionGap: 12 },
  2: { label: 'castStatusM', name: 'castNameM', caption: 'captionM', nameLines: 1, rowGap: 16, labelGap: 8, captionGap: 10 },
} as const satisfies Record<1 | 2, { label: TypeStyle; name: TypeStyle; caption: TypeStyle; nameLines: number; rowGap: number; labelGap: number; captionGap: number }>;
/** `label` is null on a page without position labels (1.4.7: every lane but Final). */
export interface GridCell { label: Box | null; portrait: Box; caption: Box }
export interface SlotGrid { rows: 1 | 2; columns: number; tier: typeof GRID_TIERS[1 | 2]; labels: boolean; cells: GridCell[] }
export interface SlotGridOptions { /** Reserve the position-label row above each portrait (1.4.7: only in the Final lane). Default true. */ labels?: boolean }
/** Pure geometry of one slot page with `count` people (1…12), used by the editor, client links, PDF, PowerPoint and
 * Keynote alike. One row up to four people, two balanced rows from five (5 → 3 + 2, 12 → 6 + 6). Columns are fixed
 * tracks of the card width with one fixed gap (never stretched to fill the slide); each row is centred and the block
 * is centred vertically, so spare room goes to the outer margins only. The editor calls this with count + 1 (and the
 * page's `labels`) to place its edit-only "+" card in the next cell.
 * 1.4.7: without labels (every lane but Final, owner 2026-12-10) the portrait takes the label row and its gap: it is
 * that much taller and, keeping the 464×499 portrait shape, proportionally wider (never wider than the zone allows),
 * so each card keeps the labelled card's height and the block sits where the labelled block sits. */
export function slotGrid(count: number, options: SlotGridOptions = {}): SlotGrid {
  if (!Number.isInteger(count) || count < 1 || count > GRID_PAGE_CAPACITY) throw new Error('GRID_PORTRAIT_COUNT');
  const labels = options.labels ?? true;
  const rows = (count <= GRID_ROW_LIMIT ? 1 : 2) as 1 | 2;
  const columns = Math.ceil(count / rows); const tier = GRID_TIERS[rows];
  const labelHeight = lineBox(tier.label); const labelRow = labels ? labelHeight + tier.labelGap : 0;
  const base = GRID_CARD_WIDTH[rows];
  const widest = (GRID_ZONE.width - (columns - 1) * GRID_GAP) / columns;
  const width = labels ? base : Math.min(Math.floor(widest), Math.round((base * PORTRAIT_RATIO + labelHeight + tier.labelGap) / PORTRAIT_RATIO));
  const height = round(width * PORTRAIT_RATIO);
  const captionHeight = lineBox(tier.name, tier.nameLines) + lineBox(tier.caption);
  const cardHeight = labelRow + height + tier.captionGap + captionHeight;
  const blockHeight = rows * cardHeight + (rows - 1) * tier.rowGap;
  const zoneTop = GRID_ZONE.top[rows]; const top = round(zoneTop + Math.max(0, (GRID_ZONE.bottom - zoneTop - blockHeight) / 2));
  const pitch = cardHeight + tier.rowGap; const column = width + GRID_GAP;
  const cells: GridCell[] = [];
  for (let row = 0; row < rows; row += 1) {
    const inRow = Math.min(columns, count - row * columns); if (inRow <= 0) break;
    const total = inRow * column - GRID_GAP; const left = (CANVAS.width - total) / 2; const y = top + row * pitch;
    for (let n = 0; n < inRow; n += 1) {
      const x = left + n * column;
      cells.push({ label: labels ? box(x, y, width, labelHeight) : null, portrait: box(x, y + labelRow, width, height), caption: box(x, y + labelRow + height + tier.captionGap, width, captionHeight) });
    }
  }
  return { rows, columns, tier, labels, cells };
}
/** 1.4.4 (1.4.7 geometry): everyone on one slot, each with their portrait and caption in the slot grid; with
 * `labels` (1.4.7: the Final lane only) each also has their position label above the portrait. */
export function castGrid(portraits: Portrait[], options: SlotGridOptions = {}): DeckElement[] {
  const grid = slotGrid(portraits.length, options); const tier = grid.tier;
  return grid.cells.flatMap((cell, n) => {
    const portrait = portraits[n]; const elements: DeckElement[] = []; const slot = cell.portrait;
    if (cell.label && portrait.label) elements.push(text(cell.label, tier.label, portrait.label, { align: 'center' }));
    const crop = portrait.source ? portraitCrop(portrait, slot) : null;
    elements.push(portrait.source && crop ? image(slot, portrait.source, portrait.alt, 'frame', { focal: crop.focal, ...(crop.zoom !== 1 ? { zoom: crop.zoom } : {}), natural: portrait.natural, owner: portrait.owner })
      : image(slot, { type: 'static', key: 'casting_placeholder' }, portrait.alt, 'placeholder', { owner: portrait.owner }));
    const caption = portrait.caption; if (!caption) return elements;
    const items: TextElement[] = [];
    const [cx, cy, cw] = cell.caption;
    if (caption.name) items.push(text(box(cx, cy, cw, lineBox(tier.name, tier.nameLines)), tier.name, caption.name, { align: 'center', wrap: tier.nameLines > 1, clamp: tier.nameLines, dir: 'auto', fit: 'presentation.caption_name', owner: portrait.owner }));
    if (caption.details) items.push(text(box(cx, 0, cw, lineBox(tier.caption)), tier.caption, caption.details, { align: 'center', dir: 'auto', fit: 'presentation.caption_details', owner: portrait.owner }));
    if (items.length) elements.push({ kind: 'stack', box: cell.caption, items, gaps: items.slice(1).map(() => 0) });
    return elements;
  });
}
/** BP-47: one wide audition still with the name below. */
export function castAuditionWide(source: ImageSource, alt: string, name: string, natural?: readonly [number, number]): DeckElement[] {
  const slot = box(338, 231, 1244, 700);
  return [image(slot, source, alt, 'frame', { focal: [0.5, 0.4], natural }), text(box(338, 951, 1244, lineBox('castName')), 'castName', name, { align: 'center', dir: 'auto' })];
}
/** BP-57: two-row headshot ensemble, rows of up to six 306×329 tiles, no captions. */
export function castEnsemble(portraits: Portrait[]): DeckElement[] {
  if (!portraits.length || portraits.length > 12) throw new Error('ENSEMBLE_COUNT');
  const [width, height, gap] = [306, 329, 5]; const rows = [portraits.slice(0, 6), portraits.slice(6)].filter(row => row.length);
  return rows.flatMap((row, r) => row.map((portrait, n) => {
    const start = (CANVAS.width - (row.length * width + (row.length - 1) * gap)) / 2;
    const slot = box(start + n * (width + gap), 279 + r * 380, width, height);
    return portrait.source ? image(slot, portrait.source, portrait.alt, 'frame', { focal: PORTRAIT_FOCAL, natural: portrait.natural }) : image(slot, { type: 'static', key: 'casting_placeholder' }, portrait.alt, 'placeholder');
  }));
}

// ---- Fitting and wardrobe ---------------------------------------------------------
/** FF fitting strips: one centered row, identical height y244–990. */
export const FITTING_SLOTS: Record<1 | 2 | 3 | 4 | 5, Box[]> = {
  1: [[780, 244, 360, 746]], 2: [[600, 244, 358, 746], [962, 244, 358, 746]],
  3: [[418, 244, 360, 746], [782, 244, 358, 746], [1144, 244, 358, 746]],
  4: [[236, 244, 360, 746], [600, 244, 358, 746], [962, 244, 358, 746], [1324, 244, 360, 746]],
  5: [[62, 244, 360, 746], [426, 244, 358, 746], [788, 244, 360, 746], [1152, 244, 358, 746], [1514, 244, 360, 746]],
};
export interface Media { source: ImageSource; alt: string; natural: readonly [number, number]; focal?: readonly [number, number]; caption?: string | null; label?: string | null }
/** Full height is never cropped: an image narrower than its strip narrows the strip
 * (centered) instead of losing head or shoes (design.md §7.8). */
export function fittingStrip(items: Media[]): DeckElement[] {
  const slots = FITTING_SLOTS[items.length as 1 | 2 | 3 | 4 | 5]; if (!slots) throw new Error('FITTING_COUNT');
  return items.map((item, n) => {
    const [x, y, w, h] = slots[n]; const width = Math.min(w, h * item.natural[0] / item.natural[1]);
    return image(box(x + (w - width) / 2, y, width, h), item.source, item.alt, 'media', { focal: item.focal ?? [0.5, 0.5], natural: item.natural });
  });
}
/** FW look rows: one aligned band; heights from the source examples per count. */
const LOOK_BANDS: Record<2 | 3 | 4 | 5, [number, number]> = { 2: [200, 816], 3: [216, 800], 4: [300, 632], 5: [289, 656] };
export function wardrobeLookRow(items: Media[]): DeckElement[] {
  const band = LOOK_BANDS[items.length as 2 | 3 | 4 | 5]; if (!band) throw new Error('LOOK_COUNT');
  const gap = 4; const maxWidth = 1872; const aspects = items.map(item => item.natural[0] / item.natural[1]);
  const height = Math.min(band[1], (maxWidth - gap * (items.length - 1)) / aspects.reduce((sum, value) => sum + value, 0));
  const total = aspects.reduce((sum, value) => sum + value * height, 0) + gap * (items.length - 1);
  let x = (CANVAS.width - total) / 2; const y = band[0] + (band[1] - height) / 2;
  return items.map((item, n) => { const element = image(box(x, y, aspects[n] * height, height), item.source, item.alt, 'media', { focal: item.focal, natural: item.natural }); x += aspects[n] * height + gap; return element; });
}
/** Stable rectangular collage: each row fills the zone width at a shared height,
 * then the whole block scales to fit and centers. No masonry staircases. */
export function justifiedRows(rows: (readonly [number, number])[][], zone: Box, gap = 8, rowGap = 14): Box[][] {
  const [zx, zy, zw, zh] = zone; const aspects = rows.map(row => row.map(([w, h]) => w / h));
  const natural = aspects.map(row => (zw - gap * (row.length - 1)) / row.reduce((sum, value) => sum + value, 0));
  const scale = Math.min(1, (zh - rowGap * (rows.length - 1)) / natural.reduce((sum, value) => sum + value, 0));
  const heights = natural.map(value => value * scale);
  let y = zy + (zh - (heights.reduce((sum, value) => sum + value, 0) + rowGap * (rows.length - 1))) / 2;
  return aspects.map((row, r) => {
    const width = row.reduce((sum, value) => sum + value * heights[r], 0) + gap * (row.length - 1); let x = zx + (zw - width) / 2;
    const boxes = row.map(aspect => { const result = box(x, y, aspect * heights[r], heights[r]); x += aspect * heights[r] + gap; return result; });
    y += heights[r] + rowGap; return boxes;
  });
}
export const MOSAIC_ZONE = box(ANATOMY.mediaZone.x, ANATOMY.mediaZone.y, ANATOMY.mediaZone.width, ANATOMY.mediaZone.height);
/** FW-8/FW-18 technical boards and BP-37/39/42 production mosaics. */
export function mosaic(rows: Media[][], options: { zone?: Box; captions?: boolean } = {}): DeckElement[] {
  const captionSpace = options.captions ? 48 : 0; const zone = options.zone ?? MOSAIC_ZONE;
  const boxes = justifiedRows(rows.map(row => row.map(item => item.natural)), box(zone[0], zone[1], zone[2], zone[3] - captionSpace * rows.length), 8, 14 + captionSpace);
  return rows.flatMap((row, r) => row.flatMap((item, n) => {
    const slot = boxes[r][n]; const elements: DeckElement[] = [image(slot, item.source, item.alt, 'media', { focal: item.focal, natural: item.natural })];
    if (item.caption) elements.push(text(box(slot[0] - 40, slot[1] + slot[3] + 8, slot[2] + 80, lineBox('caption')), 'caption', item.caption, { align: 'center', dir: 'auto' }));
    return elements;
  }));
}
/** BP-71/72/88: each inspiration (with a small `Mood Board` label) stays beside
 * the actual garments that implement it, one comparison group per row. */
export function referenceActuals(groups: { references: Media[]; actuals: Media[] }[]): DeckElement[] {
  if (!groups.length || groups.length > 3) throw new Error('REFERENCE_GROUP_COUNT');
  const top = 240; const bottom = 1018; const rowGap = 24; const label = lineBox('microLabel') + 4;
  const rowHeight = (bottom - top - rowGap * (groups.length - 1)) / groups.length;
  return groups.flatMap((group, g) => {
    const zone = box(ANATOMY.mediaZone.x, top + g * (rowHeight + rowGap) + label, ANATOMY.mediaZone.width, rowHeight - label);
    const items = [...group.references, ...group.actuals]; const [row] = justifiedRows([items.map(item => item.natural)], zone, 8, 0);
    // A wider seam separates inspiration from actuals so the pairing reads as a group.
    const shift = 24; const refs = group.references.length;
    return items.flatMap((item, n) => {
      const slot = box(row[n][0] + (n < refs ? -shift / 2 : shift / 2), row[n][1], row[n][2], row[n][3]);
      const elements: DeckElement[] = [image(slot, item.source, item.alt, 'media', { focal: item.focal, natural: item.natural })];
      if (n === 0) elements.push(text(box(slot[0], slot[1] - label, Math.max(slot[2], 200), lineBox('microLabel')), 'microLabel', 'Mood Board'));
      return elements;
    });
  });
}

// ---- Scripts and storyboards -------------------------------------------------------
export interface DialogueUnit { speaker: string; lines: string[]; lang?: string }
/** BP-4/BP-5: centered speaker/dialogue clusters, optically centered in y300–960. */
export function scriptDialogue(units: DialogueUnit[]): DeckElement[] {
  const width = 1310; const x = (CANVAS.width - width) / 2; const unitGap = 44;
  const heights = units.map(unit => lineBox('scriptSpeaker') + 6 + unit.lines.length * lineBox('dialogue'));
  const total = heights.reduce((sum, value) => sum + value, 0) + unitGap * (units.length - 1);
  if (total > 660) throw new Error('SCRIPT_OVERFLOW_SPLIT_SLIDE');
  let y = 300 + (660 - total) / 2;
  return units.flatMap((unit, n) => {
    const elements = [text(box(x, y, width, lineBox('scriptSpeaker')), 'scriptSpeaker', unit.speaker, { align: 'center', dir: 'auto' }),
      text(box(x, y + lineBox('scriptSpeaker') + 6, width, unit.lines.length * lineBox('dialogue')), 'dialogue', unit.lines.join('\n'), { align: 'center', wrap: true, dir: unit.lang === 'ar' ? 'rtl' : 'auto', lang: unit.lang })];
    y += heights[n] + unitGap; return elements;
  });
}
export interface StoryboardFrame { number: string; media: Media; action?: string | null; dialogue?: string[] }
export const STORYBOARD_TWO: Box[] = [[46.3, 307.3, 901.7, 507.3], [972, 307.3, 901.7, 507.3]];
export const STORYBOARD_ONE: Box = [509.1, 198.1, 901.8, 507.3];
function storyboardFrame(frame: StoryboardFrame, slot: Box, numberAt: readonly [number, number], textTop: number): DeckElement[] {
  const elements: DeckElement[] = [text(box(numberAt[0], numberAt[1], 200, lineBox('stbNumber')), 'stbNumber', frame.number),
    image(slot, frame.media.source, frame.media.alt, 'media', { focal: frame.media.focal, natural: frame.media.natural })];
  let y = textTop;
  if (frame.action) { elements.push(text(box(slot[0], y, slot[2], lineBox('stbAction', 2)), 'stbAction', frame.action, { align: 'center', wrap: true, dir: 'auto' })); y += lineBox('stbAction', 2) + 8; }
  if (frame.dialogue?.length) elements.push(text(box(slot[0], y, slot[2], frame.dialogue.length * lineBox('dialogue')), 'dialogue', frame.dialogue.join('\n'), { align: 'center', wrap: true, dir: 'rtl', lang: 'ar' }));
  return elements;
}
/** BP-14: two 16:9 frames, numbers above, action then blue dialogue below.
 * A shared caption (BP-25) spans both frames. Overflow splits slides upstream. */
export function storyboardTwo(frames: [StoryboardFrame, StoryboardFrame], shared?: string): DeckElement[] {
  const elements = frames.flatMap((frame, n) => storyboardFrame(shared ? { ...frame, action: null } : frame, STORYBOARD_TWO[n], [STORYBOARD_TWO[n][0] + 6.7, 263], 832));
  if (shared) elements.push(text(box(46.3, 832, 1827.4, lineBox('stbAction', 2)), 'stbAction', shared, { align: 'center', wrap: true, dir: 'auto' }));
  return elements;
}
export function storyboardOne(frame: StoryboardFrame): DeckElement[] { return storyboardFrame(frame, STORYBOARD_ONE, [517, 154], 717); }

// ---- Art direction and production ------------------------------------------------------
export function keyReference(media: Media): DeckElement[] { return [image(box(320, 256.2, 1280, 720), media.source, media.alt, 'media', { focal: media.focal, natural: media.natural })]; }
/** BP-35: one location image, whole, centered below the header. */
export function singleLocation(media: Media): DeckElement[] {
  const [maxWidth, maxHeight, top] = [1600, 790, 214]; const aspect = media.natural[0] / media.natural[1];
  const width = Math.min(maxWidth, maxHeight * aspect); const height = width / aspect;
  return [image(box((CANVAS.width - width) / 2, top + (maxHeight - height) / 2, width, height), media.source, media.alt, 'media', { natural: media.natural })];
}

// ---- Application extension: candidate detail ---------------------------------------------
/** Candidate frames keep their whole actual aspect ratio (no crop). One row or one
 * column, whichever gives the smaller frame more area; centered in the media zone. */
export const DETAIL_MEDIA_ZONE = box(34, 306, 970, 684);
export const DETAIL_FIELD_ZONE = box(1074, 244, 812, 756);
export function arrangeFrames(naturals: (readonly [number, number])[], zone: Box = DETAIL_MEDIA_ZONE, gap = 6): Box[] {
  if (!naturals.length) return [];
  const [zx, zy, zw, zh] = zone; const aspects = naturals.map(([w, h]) => w / h);
  const rowHeight = Math.min(zh, (zw - gap * (aspects.length - 1)) / aspects.reduce((sum, value) => sum + value, 0));
  const columnWidth = Math.min(zw, (zh - gap * (aspects.length - 1)) / aspects.reduce((sum, value) => sum + 1 / value, 0));
  const rowArea = Math.min(...aspects.map(aspect => rowHeight * rowHeight * aspect));
  const columnArea = Math.min(...aspects.map(aspect => columnWidth * columnWidth / aspect));
  if (rowArea >= columnArea) {
    const total = aspects.reduce((sum, value) => sum + value * rowHeight, 0) + gap * (aspects.length - 1);
    let x = zx + (zw - total) / 2; const y = zy + (zh - rowHeight) / 2;
    return aspects.map(aspect => { const result = box(x, y, aspect * rowHeight, rowHeight); x += aspect * rowHeight + gap; return result; });
  }
  const total = aspects.reduce((sum, value) => sum + columnWidth / value, 0) + gap * (aspects.length - 1);
  let y = zy + (zh - total) / 2; const x = zx + (zw - columnWidth) / 2;
  return aspects.map(aspect => { const result = box(x, y, columnWidth, columnWidth / aspect); y += columnWidth / aspect + gap; return result; });
}
/** Two columns of labelled values in the right field zone. Values wrap inside a
 * fixed number of lines; measured overflow blocks generation instead of clipping. */
export function fieldGrid(entries: { label: string; value: string; fit: string }[], rows: number, valueLines: number): DeckElement[] {
  const [zx, zy, zw, zh] = DETAIL_FIELD_ZONE; const gap = 30; const width = (zw - gap) / 2; const pitch = zh / rows;
  return entries.flatMap((entry, n) => {
    const x = zx + Math.floor(n / rows) * (width + gap); const y = zy + (n % rows) * pitch;
    return [text(box(x, y, width, lineBox('fieldLabel')), 'fieldLabel', entry.label),
      text(box(x, y + lineBox('fieldLabel') + 4, width, lineBox('fieldValue', valueLines)), 'fieldValue', entry.value, { wrap: true, dir: 'auto', fit: entry.fit })];
  });
}
export const EVERY_SLIDE_LOGO = box(1654, 47.3, 232, 92.5);

export type PageBuilder = { layout: LayoutId; elements: DeckElement[] };
