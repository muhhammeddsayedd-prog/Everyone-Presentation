import type { TypeStyle } from './tokens.ts';

/** The twenty source-derived archetypes (design.md §10) plus documented application
 * extensions. 1.4.1 (and 1.4.2, which adds an optional agency logo to the cover) keeps the 1.4.0 Floward cast shortlist pages: labelled Main/Backup
 * pages (`cast_main_backup`), unlabelled option pages of one to three portraits
 * (`cast_single`, `cast_group_strip`) and one placeholder page for an open role
 * (`cast_pending`). Under each person only the name, age and height (when provided); other facts stay in the app.
 * 1.4.4 replaces those cast pages with one `cast_slot_grid` page per slot: everyone on the slot (Main, Options,
 * Backups, each labelled), in rows of up to six; more than eighteen people continue on a second page.
 * 1.4.5 adds `copy_divider`: the title page of a Copy (a named group of slot pages), the scene divider's title with an
 * optional subtitle line under it. */
export const SOURCE_LAYOUTS = ['cover_floward', 'cover_partners', 'agenda_slash', 'section_divider', 'closing_thank_you',
  'cast_main_backup', 'cast_group_strip', 'cast_single', 'cast_profile', 'cast_ensemble',
  'fitting_strip', 'wardrobe_look_row', 'wardrobe_technical_board', 'wardrobe_reference_actuals',
  'script_dialogue', 'storyboard_two', 'storyboard_one',
  'key_reference_16x9', 'single_location_reference', 'production_mosaic'] as const;
export const EXTENSION_LAYOUTS = ['cast_detail', 'cast_group_detail', 'cast_pending', 'cast_slot_grid', 'copy_divider'] as const;
export type LayoutId = typeof SOURCE_LAYOUTS[number] | typeof EXTENSION_LAYOUTS[number];

/** [x, y, width, height] in native 1920×1080 units. */
export type Box = readonly [number, number, number, number];
export type ImageSource = { type: 'asset'; asset_id: string } | { type: 'static'; key: StaticImage };
export type StaticImage = 'everyone_wordmark' | 'casting_placeholder';
/** Runs share one line box; the first run's style sets the line height. */
export interface Run { text: string; style: TypeStyle }

export interface TextElement {
  kind: 'text'; box: Box; style: TypeStyle; text: string; align?: 'left' | 'center' | 'right';
  /** Single-line text never wraps; multi-line text wraps inside the fixed box. */
  wrap?: boolean; dir?: 'auto' | 'rtl'; lang?: string;
  /** 1.4.4: at most this many lines; longer text ends in an ellipsis and never paints over the next line. */
  clamp?: number;
  /** Fit-measured region. Its key is reported with the page's source slide. */
  fit?: string; region?: boolean;
  /** Captured slide this fit region belongs to, when a page shows several people. */
  owner?: number;
  /** `cap`: each ` | ` is drawn as the cover title's baseline-to-cap-height stem. */
  separator?: 'cap';
}
export interface RunsElement { kind: 'runs'; box: Box; runs: Run[]; highlight?: 'note' | 'fittingNote'; region?: boolean; fit?: string; owner?: number }
/** Top-anchored flowing column (cover title/date/note) so a wrapped title pushes the date down. */
export interface StackElement { kind: 'stack'; box: Box; items: (TextElement | RunsElement)[]; gaps: number[] }
export interface ImageElement {
  kind: 'image'; box: Box; source: ImageSource; alt: string;
  /** cover = crop to fill at the focal point; contain = whole image inside the box. `focal` places the crop like
   * object-position percentages; `zoom` (1.4.3, 1-4) shows 1/zoom of the cover crop (framing.ts cropRect). */
  fit: 'cover' | 'contain'; focal?: readonly [number, number]; zoom?: number; align?: 'left' | 'right' | 'center';
  /** Natural pixel size when known (frames); required for exact PowerPoint crops. */
  natural?: readonly [number, number]; role: 'frame' | 'logo' | 'brand' | 'placeholder' | 'media';
  /** Captured slide (assignment) this portrait belongs to, so feedback maps to the right person. */
  owner?: number;
}
export interface LinkElement { kind: 'link'; box: Box; style: TypeStyle; text: string; target: { type: 'video'; asset_id: string } }
export type DeckElement = TextElement | RunsElement | StackElement | ImageElement | LinkElement;

export interface DeckPage {
  index: number; layout: LayoutId;
  /** Physical slide number, or null on the cover and closing page. */
  number: number | null;
  /** Fit/validation attribution: 0 = cover, n = n-th captured slide. */
  source_index: number;
  /** Every captured slide drawn on this page (a slot page shows up to three people). */
  sources?: number[];
  /** 1.4.5: the copy (`presentation.copies[].copy_id`) a Copy title page or a body page belongs to. */
  copy?: string;
  elements: DeckElement[];
}
export interface Deck { canvas: { width: 1920; height: 1080 }; title: string; pages: DeckPage[] }
