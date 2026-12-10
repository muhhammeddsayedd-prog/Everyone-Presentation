import type { PresentationContext, PresentationScene, ReviewSlide, WorkspaceReview } from '../../../domain/src/review-types.ts';
import type { Deck, DeckElement, DeckPage, ImageSource, LayoutId } from './deck.ts';
import { castGrid, castPortraits, closing, copyDivider, coverFloward, GRID_PAGE_CAPACITY, header, note, pageNumber, PORTRAIT_FOCAL, sectionDivider, type Portrait, type PortraitCaption } from './layouts.ts';

export const POSITION_LABELS = { main: 'Main', backup: 'Backup', option: 'Option' } as const;
/** Default highlighted note on the page of a role that has nobody cast yet. */
export const PENDING_NOTE = 'Pending.';

export interface CastingDeckOptions { versionLabel?: string; versionNumber?: number; dateLabel?: string | null; logoNatural?: readonly [number, number]; agencyNatural?: readonly [number, number] }
export type DeckReview = Pick<WorkspaceReview, 'cover' | 'slides' | 'output_type'> & { presentation?: PresentationContext };

/** Frozen, timezone-independent cover date (UTC calendar day of capture). */
export function editorialDateLabel(iso: string) {
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', year: 'numeric', month: 'long', day: '2-digit' }).format(new Date(iso));
}
/** Trailing full stop is a deliberate style feature (design.md §5.3). */
export function sentence(value: string) { const trimmed = value.trim(); return /[.!?…:]$/u.test(trimmed) ? trimmed : `${trimmed}.`; }
const clean = (value: string | null | undefined) => typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
const asset = (asset_id: string): ImageSource => ({ type: 'asset', asset_id });

/** Unlabelled option pages: threes, ending with a pair or a three; never a lone person unless there is only one
 * (1 → 1, 2 → 2, 3 → 3, 4 → 2+2, 5 → 3+2, 6 → 3+3, 7 → 3+2+2, 8 → 3+3+2, 9 → 3+3+3 …). Order is kept. */
export function optionChunks<T>(items: readonly T[]): T[][] {
  const sizes: number[] = []; let left = items.length;
  while (left > 0) { if (left === 4) { sizes.push(2, 2); break; } if (left <= 3) { sizes.push(left); break; } sizes.push(3); left -= 3; }
  let start = 0; return sizes.map(size => { const chunk = items.slice(start, start + size); start += size; return chunk; });
}

interface Person { slide: ReviewSlide; source: number }
interface Slot { id: string | null; label: string; people: Person[]; note: string | null; sources: number[] }
interface Role { id: string | null; name: string; slots: Slot[]; note: string | null; sources: number[] }
/** Roles in captured order, each with its slots in captured order (the review lists slots role by role). */
function rolesOf(review: DeckReview): Role[] {
  const roles = new Map<string, Role>();
  review.slides.forEach((slide, n) => {
    const context = review.presentation?.slides[n]; const key = slide.role_id ?? `workspace:${n}`;
    let role = roles.get(key);
    if (!role) { role = { id: slide.role_id, name: slide.role_name, slots: [], note: clean(context?.role_note), sources: [] }; roles.set(key, role); }
    role.sources.push(n + 1);
    let slot = role.slots.find(item => item.id !== null && item.id === slide.slot_id);
    if (!slot) { slot = { id: slide.slot_id, label: slide.slot_label, people: [], note: clean(context?.slot_note), sources: [] }; role.slots.push(slot); }
    slot.sources.push(n + 1);
    if (slide.kind === 'candidate') slot.people.push({ slide, source: n + 1 });
  });
  return [...roles.values()];
}

// ---- 1.4.1 portrait captions: name, age, height ------------------------------------------------------------------
/** A captured slide value that was actually provided: not blank and not the review's "Not provided"/"Pending" text. */
export function providedValue(value: string | null | undefined): string | null {
  const trimmed = clean(value); return trimmed === null || /^(?:not provided|pending)$/i.test(trimmed) ? null : trimmed;
}
// Height grammar, mirrored by eps.editorial141_has_height (m23): ASCII classes, explicit ASCII word boundaries and
// spaces only, so JavaScript and PostgreSQL agree on whether a height is present.
const HEIGHT_UNIT = String.raw`centimet(?:er|re)s?|millimet(?:er|re)s?|met(?:er|re)s?|cm|mm|m|feet|foot|ft|inch(?:es)?|in(?! +[A-Za-z])`;
const HEIGHT_FEET = String.raw`[0-9] ?(?:'|′|ft|feet|foot) ?[0-9]{1,2}(?: ?(?:"|″|''|inch(?:es)?|in))?`;
const HEIGHT_NUMBER = String.raw`[0-9]{1,3}(?:[.,][0-9]{1,2})?`;
const HEIGHT_VALUE = String.raw`(?:(${HEIGHT_FEET})|(${HEIGHT_NUMBER})(?: ?(${HEIGHT_UNIT}))?)(?![A-Za-z0-9])`;
/** "Height: 173; weight: 77" / "height 180 cm" / "Height is 5'11"": the value after the word height. */
export const LABELLED_HEIGHT = new RegExp(String.raw`(?<![A-Za-z0-9_])height(?![A-Za-z0-9_]) *(?:[-:=]|is(?![A-Za-z0-9_]))? *${HEIGHT_VALUE}`, 'i');
/** A field that starts with a length: "180 cm", "1.80 m", "5'11"", "180 cm, 75 kg", or is only a number: "180". */
export const LEADING_HEIGHT = new RegExp(String.raw`^(?:${HEIGHT_FEET}(?![A-Za-z0-9])|${HEIGHT_NUMBER} ?(?:${HEIGHT_UNIT})(?![A-Za-z0-9])|${HEIGHT_NUMBER} *\.? *$)`, 'i');
const LEADING_VALUE = new RegExp(String.raw`^${HEIGHT_VALUE}`, 'i');
/** Only the height from free-text measurements ("Height: 173; weight: 77. Units not stated." → "173"): never the
 * weight or another measurement; the unit only when one is stated ("180 cm"), never an invented one. Null when no
 * height can be identified. */
export function captionHeight(measurements: string | null | undefined): string | null {
  const text = providedValue(measurements); if (text === null) return null;
  const match = LABELLED_HEIGHT.exec(text) ?? (LEADING_HEIGHT.test(text) ? LEADING_VALUE.exec(text) : null);
  if (!match) return null;
  if (match[1]) return match[1].replace(/[ ]+/gu, ' ');
  return match[3] ? `${match[2]} ${match[3]}` : match[2];
}
const AGE_UNIT = String.raw`(?:\s*(?:y|yr|yrs|year|years)(?:\s+old)?\.?)?`;
const AGE_SINGLE = new RegExp(String.raw`^(\d{1,3})${AGE_UNIT}$`, 'i');
const AGE_RANGE = new RegExp(String.raw`^(\d{1,3})\s*(?:-|–|—|to)\s*(\d{1,3})${AGE_UNIT}$`, 'i');
/** 1.4.4 age wording: "13", "34 years", "19 years old" → "N years old"; "25-30" → "25–30 years old"; anything else
 * (a stated description) prints exactly as provided. Null when no age was provided. */
export function formatAge(value: string | null | undefined): string | null {
  const text = providedValue(value); if (text === null) return null;
  const single = AGE_SINGLE.exec(text); if (single) return `${Number(single[1])} years old`;
  const range = AGE_RANGE.exec(text); if (range) return `${Number(range[1])}–${Number(range[2])} years old`;
  return text;
}
// 1.4.7 short names (owner 2026-12-10): a slide prints two names only, the first and the last word of the full name.
/** Words that belong to the name after them: a compound first name ("Abdel Rahman", "عبد الله") keeps its second
 * word, a family name with a particle ("El Sayed", "Abu Bakr", "Van Dyke") keeps its particle. */
const NAME_PARTICLES = new Set(['abd', 'abdel', 'abdul', 'abdal', 'abdol', 'el', 'al', 'abu', 'abou', 'bin', 'ibn', 'ben', 'bint', 'de', 'del', 'della', 'di', 'da', 'du', 'van', 'von', 'der', 'den', 'la', 'le', 'st', 'st.',
  'عبد', 'أبو', 'ابو', 'بن', 'ابن', 'بنت']);
const particle = (word: string) => NAME_PARTICLES.has(word.toLocaleLowerCase('en-US'));
/** The name printed under a portrait: the first and the last word of the full name ("Talia Essam Mohamed" →
 * "Talia Mohamed"), with a compound first name or a family-name particle kept whole ("Abdel Rahman Ahmed Ali" →
 * "Abdel Rahman Ali", "Omar Khaled El Sayed" → "Omar El Sayed"). A name of one or two words and anything that
 * reads as a casting ID (any digit) prints exactly as provided. The full name stays in the alt text and in the app. */
export function shortName(value: string): string {
  const trimmed = value.trim(); if (/\p{Nd}/u.test(trimmed)) return trimmed;
  const words = trimmed.split(/\s+/u).filter(Boolean); if (words.length <= 2) return trimmed;
  const first = particle(words[0]) ? 2 : 1; const last = words.length - first >= 2 && particle(words[words.length - 2]) ? 2 : 1;
  if (first + last >= words.length) return words.join(' ');
  return [...words.slice(0, first), ...words.slice(words.length - last)].join(' ');
}
/** The 1.4.4 caption of one person (owner decision 2026-12-03): the name, then the age as "N years old". Height is
 * no longer printed. Each line only when provided. 1.4.7: the name is the short name (shortName). */
export function portraitCaption(fields: Pick<ReviewSlide['fields'], 'name_or_id' | 'age_or_range'>): PortraitCaption | null {
  const full = providedValue(fields.name_or_id); const name = full === null ? null : shortName(full); const details = formatAge(fields.age_or_range);
  return name === null && details === null ? null : { name, details };
}
export const CAPTION_SEPARATOR = ' | ';

/** One portrait per person: the pinned project portrait (frame or photo, with its crop focus), else the first
 * selected frame; a deliberately empty picture or no picture at all draws the reference silhouette. Every person
 * is captioned with their name and age (1.4.4). */
function portrait(review: DeckReview, person: Person, label: string | null): Portrait {
  // Alt text names the person when a name was provided (never "Not provided").
  const context = review.presentation?.slides[person.source - 1]; const name = providedValue(person.slide.fields.name_or_id) ?? 'Unnamed person';
  const caption = portraitCaption(person.slide.fields);
  if (context?.picture_state !== 'intentionally_empty') {
    if (context?.portrait) {
      const picture = context.portrait;
      // 1.4.3: the person-specific crop, else house framing from the detected face, else the default focus.
      const framing = picture.framing === 'manual' ? { zoom: (picture.zoom ?? 1000) / 1000 } : picture.framing === 'auto' && picture.subject ? { subject: picture.subject } : {};
      return { source: asset(picture.asset_id), natural: [picture.width, picture.height], focal: [picture.focal[0] / 1000, picture.focal[1] / 1000], alt: `${name}, presentation picture`, label, owner: person.source, caption, ...framing };
    }
    const frame = person.slide.frames[0];
    if (frame) return { source: asset(frame.asset_id), natural: [frame.width, frame.height], focal: PORTRAIT_FOCAL, alt: `${name}, selected source frame`, label, owner: person.source, caption };
  }
  return { source: null, alt: `${name}, no picture`, label, owner: person.source, caption };
}
const silhouette = (label: string | null): Portrait => ({ source: null, alt: label ? `${label} not chosen` : 'Casting pending', label });

interface Body { layout: LayoutId; sources: number[]; portraits: Portrait[]; labels: boolean; note: string | null; slotName?: string | null; part?: number | null; slotId: string | null }
/** "Mother." → "Kids | Kid 1 (boy)." for a named slot, "Mother (2)." for a continuation page. */
export function slotSubtitle(subtitle: string, slotName: string | null | undefined, part: number | null | undefined) {
  const stem = subtitle.trim().replace(/\.$/u, '');
  return sentence(`${stem}${slotName ? ` | ${slotName}` : ''}${part ? ` (${part})` : ''}`);
}
const join = (notes: (string | null)[]) => { const kept = notes.filter((value): value is string => Boolean(value)); return kept.length ? kept.join(' ') : null; };
const POSITION_ORDER = { main: 0, option: 1, backup: 2 } as const;
/** 1.4.4 pages of one role: one grid page per slot with everyone on that slot, Main first, then Options, then
 * Backups (each group in the captured order), every person labelled with their position (1.4.7: in the Final lane only). More than eighteen people
 * continue on further pages of the same slot. A slot with nobody cast is a silhouette page ("Pending."). A role
 * with several slots names the slot after the role. A slot note goes on the slot's last page; the role or scene
 * note on the role's last page. */
function slotPages(review: DeckReview, role: Role, roleNote: string | null): Body[] {
  const bodies: Body[] = []; const named = role.slots.length > 1;
  // 1.4.7 (owner 2026-12-10): Option / Main / Backup print only in the Final lane; the other lanes draw no label row.
  const labelled = review.output_type === 'final';
  for (const slot of role.slots) {
    const people = [...slot.people].sort((a, b) => POSITION_ORDER[a.slide.position ?? 'option'] - POSITION_ORDER[b.slide.position ?? 'option'] || a.source - b.source);
    const base = named ? clean(slot.label) : null;
    if (!people.length) { bodies.push({ layout: 'cast_pending', sources: [slot.sources[0]], portraits: [silhouette(null)], labels: false, note: slot.note ?? PENDING_NOTE, slotName: base, slotId: slot.id }); continue; }
    const chunks: Person[][] = []; for (let n = 0; n < people.length; n += GRID_PAGE_CAPACITY) chunks.push(people.slice(n, n + GRID_PAGE_CAPACITY));
    chunks.forEach((chunk, n) => bodies.push({ layout: 'cast_slot_grid', sources: chunk.map(item => item.source),
      portraits: chunk.map(item => portrait(review, item, labelled && item.slide.position ? POSITION_LABELS[item.slide.position] : null)), labels: labelled,
      note: n === chunks.length - 1 ? slot.note : null, slotName: base, part: chunks.length > 1 ? n + 1 : null, slotId: slot.id }));
  }
  if (!bodies.length) bodies.push({ layout: 'cast_pending', sources: [role.sources[0]], portraits: [silhouette(null)], labels: false, note: null, slotId: null });
  const last = bodies[bodies.length - 1];
  last.note = join([last.note === PENDING_NOTE && roleNote ? null : last.note, roleNote ?? (last.layout === 'cast_pending' && !last.note ? PENDING_NOTE : null)]);
  return bodies;
}

interface Section { divider: string | null; items: { role: Role; subtitle: string; note: string | null }[] }
/** Scene flow. heading = sequence label, else scene title; place = occurrence setting, else scene setting (or the
 * scene title inside a sequence). Consecutive scenes of one sequence share one divider ("Heading." for several
 * scenes, "Heading | Place." for one scene with a place). A role prints once at its first `auto` occurrence,
 * captioned with every `auto` place of that role in the same divider group ("Front Door & Home Gathering");
 * `repeat` prints it again; `hidden` skips it. Roles that no scene prints come first, in role order, without a
 * divider. Without scenes every role follows in role order and there are no dividers. */
function sections(review: DeckReview, roles: Role[]): Section[] {
  const scenes = review.presentation?.scenes ?? [];
  if (!scenes.length) return [{ divider: null, items: roles.map(role => ({ role, subtitle: sentence(role.name), note: role.note })) }];
  const byId = new Map(roles.filter(role => role.id).map(role => [role.id!, role]));
  const groups: { sequence: string | null; scenes: PresentationScene[] }[] = [];
  for (const scene of scenes) {
    const sequence = clean(scene.sequence_label); const last = groups.at(-1);
    if (sequence && last?.sequence === sequence) last.scenes.push(scene); else groups.push({ sequence, scenes: [scene] });
  }
  const heading = (scene: PresentationScene) => clean(scene.sequence_label) ?? scene.title.trim();
  const scenePlace = (scene: PresentationScene) => clean(scene.setting) ?? (clean(scene.sequence_label) ? scene.title.trim() : null);
  const place = (scene: PresentationScene, occurrence: PresentationScene['occurrences'][number]) => clean(occurrence.setting_override) ?? scenePlace(scene);
  const scened = new Set(scenes.flatMap(scene => scene.occurrences.filter(item => item.deck_placement !== 'hidden' && byId.has(item.role_id)).map(item => item.role_id)));
  const result: Section[] = [{ divider: null, items: roles.filter(role => !role.id || !scened.has(role.id)).map(role => ({ role, subtitle: sentence(role.name), note: role.note })) }];
  const printed = new Set<string>();
  for (const group of groups) {
    const first = group.scenes[0]; const only = group.scenes.length === 1 ? scenePlace(first) : null;
    const section: Section = { divider: sentence(only ? `${heading(first)} | ${only}` : heading(first)), items: [] };
    for (const scene of group.scenes) for (const occurrence of scene.occurrences) {
      const role = byId.get(occurrence.role_id); if (!role || occurrence.deck_placement === 'hidden') continue;
      let places: (string | null)[];
      if (occurrence.deck_placement === 'auto') {
        if (printed.has(occurrence.role_id)) continue; printed.add(occurrence.role_id);
        places = group.scenes.flatMap(item => item.occurrences.filter(other => other.role_id === occurrence.role_id && other.deck_placement === 'auto').map(other => place(item, other)));
      } else places = [place(scene, occurrence)];
      const caption = [...new Set(places.filter((value): value is string => value !== null))].join(' & ');
      section.items.push({ role, subtitle: sentence([heading(scene), caption || null, clean(occurrence.display_title) ?? role.name].filter(Boolean).join(' | ')), note: clean(occurrence.presentation_note) ?? role.note });
    }
    result.push(section);
  }
  return result;
}

/** A composed page before numbering, with what the 1.4.5 Copy pass needs: the section it was printed in and, on a
 * body page, the slot it shows (null for a page without a slot id). */
type Draft = Omit<DeckPage, 'index' | 'number'> & { section: number; slot?: string | null; copy?: string };
/** Automatic Copy name: N is the copy's order of appearance in the deck. */
export const copyAutoTitle = (n: number) => `Copy ${n}`;

/** 1.4.5 Copies (cycle 11, m41). A copy is a named group of slots (`presentation.copies`; a slot in several copies
 * belongs to the first listed). A body page belongs to the copy of its slot, so a slot's continuation pages
 * ("Role (2).") follow it. Walking the 1.4.4 pages in their natural order, at the first page of a copy not yet
 * printed the deck prints the copy's title page (`copy_divider`: the copy title, else "Copy N" with N = 1, 2, … in
 * the order copies are first printed, and the subtitle when there is one) followed by every page of that copy in
 * natural order, so members elsewhere in the deck are pulled together there; then the walk continues. A copy with
 * no printed page prints nothing and takes no number. A scene divider whose pages were all pulled into an earlier
 * copy is dropped (never left empty), and a kept divider points at its first remaining page. The title page's
 * source is its first member page's first source. Without copies the pages are exactly the 1.4.4 pages. */
function applyCopies(review: DeckReview, drafts: Draft[]): Draft[] {
  const copies = review.presentation?.copies ?? []; if (!copies.length) return drafts;
  const owner = new Map<string, number>();
  copies.forEach((copy, n) => { for (const slot of copy.slot_ids) if (!owner.has(slot)) owner.set(slot, n); });
  const copyOf = (page: Draft) => page.layout === 'section_divider' || page.slot === undefined || page.slot === null ? undefined : owner.get(page.slot);
  const members = new Map<number, Draft[]>();
  for (const page of drafts) { const copy = copyOf(page); if (copy !== undefined) { const list = members.get(copy) ?? []; list.push(page); members.set(copy, list); } }
  const result: Draft[] = []; const emitted = new Set<number>(); let number = 0;
  for (let n = 0; n < drafts.length; n++) {
    const page = drafts[n];
    if (page.layout === 'section_divider') {
      // The section's pages that are still to print here (not pulled into a copy printed earlier).
      const remaining: Draft[] = [];
      for (let m = n + 1; m < drafts.length && drafts[m].section === page.section; m++) { const copy = copyOf(drafts[m]); if (copy === undefined || !emitted.has(copy)) remaining.push(drafts[m]); }
      if (!remaining.length) continue;
      const first = remaining[0].sources?.[0] ?? remaining[0].source_index;
      result.push({ ...page, source_index: first, sources: [first] }); continue;
    }
    const copy = copyOf(page);
    if (copy === undefined) { result.push(page); continue; }
    if (emitted.has(copy)) continue;
    emitted.add(copy); number += 1;
    const group = members.get(copy)!; const item = copies[copy]; const first = group[0].sources?.[0] ?? group[0].source_index;
    result.push({ layout: 'copy_divider', section: page.section, copy: item.copy_id, source_index: first, sources: [first], elements: copyDivider(clean(item.title) ?? copyAutoTitle(number), clean(item.subtitle)) });
    for (const member of group) result.push({ ...member, copy: item.copy_id });
  }
  return result;
}

/** Deterministic Everyone Film casting deck (1.4.5 = 1.4.4 with Copy title pages, see applyCopies; 1.4.4 = 1.4.3 with one grid page per slot holding everyone on it, see
 * slotPages; 1.4.3 = 1.4.2 with every portrait framed to the same face size and eye line; 1.4.2 = 1.4.1 plus an optional agency logo lower left on the cover): the 1.4.0 Floward cast shortlist layout from captured review
 * data only: cover → (scene divider → cast pages)… → THANK YOU!. Cast pages show portraits with, under each person,
 * only their name and age (whichever were provided; other facts stay in the app): "Cast Selection." /
 * "Cast Shortlist." / "Final Cast.", a "Scene | Setting | Role." path and an optional note. Captions never change the pages.
 * `copy` on a page (1.4.5) names the copy a Copy title page or body page belongs to. */
// 1.4.7 = 1.4.6 with position labels in the Final lane only (the portrait takes the freed label row elsewhere) and
// shorter, smaller names (first + last word; 30 on one row, 21 on two rows).
export function composeCastingDeck(review: DeckReview, options: CastingDeckOptions = {}): Deck {
  // 1.4.6 (m69d casting model): the stored lane ids are unchanged, their names moved. shortlist = everyone = "Cast Selection.",
  // selection = the picked people = "Cast Shortlist.", final = "Final Cast.".
  const heading = review.output_type === 'shortlist' ? 'Cast Selection.' : review.output_type === 'final' ? 'Final Cast.' : 'Cast Shortlist.';
  const logo = review.cover.logo_asset_id; const agency = review.cover.agency_logo_asset_id ?? null;
  const title = sentence(`${review.cover.project_name} | ${heading.slice(0, -1)}${options.versionNumber ? ` - V${options.versionNumber}` : ''}`);
  const pages: Omit<DeckPage, 'index' | 'number'>[] = [];
  pages.push({ layout: 'cover_floward', source_index: 0, elements: coverFloward({ title, date: options.dateLabel ?? options.versionLabel ?? 'Draft preview', titleFit: 'project_name',
    note: clean(review.presentation?.cover_note), noteFit: 'cover_note', agency: agency ? asset(agency) : null, client: logo ? asset(logo) : null, clientName: logo ? null : review.cover.client_name }) });
  const drafts: Draft[] = [];
  sections(review, rolesOf(review)).forEach((section, sectionIndex) => {
    const bodies = section.items.flatMap(item => slotPages(review, item.role, item.note).map(body => ({ ...body, subtitle: slotSubtitle(item.subtitle, body.slotName, body.part) })));
    if (!bodies.length) return;
    if (section.divider) drafts.push({ layout: 'section_divider', section: sectionIndex, source_index: bodies[0].sources[0], sources: [bodies[0].sources[0]], elements: sectionDivider(section.divider, 'scene_title') });
    for (const body of bodies) {
      const people = body.layout === 'cast_slot_grid' ? castGrid(body.portraits, { labels: body.labels }) : castPortraits(body.portraits, { labels: body.labels });
      const elements: DeckElement[] = [...header(heading, body.subtitle, { subtitleFit: 'presentation.subtitle' }), ...people];
      if (body.note) elements.push({ ...note('small', body.note), fit: 'presentation.note' });
      drafts.push({ layout: body.layout, section: sectionIndex, slot: body.slotId, source_index: body.sources[0], sources: body.sources, elements });
    }
  });
  for (const draft of applyCopies(review, drafts)) pages.push({ layout: draft.layout, source_index: draft.source_index, ...draft.sources ? { sources: draft.sources } : {}, ...draft.copy === undefined ? {} : { copy: draft.copy }, elements: draft.elements });
  pages.push({ layout: 'closing_thank_you', source_index: review.slides.length, elements: closing() });

  const last = pages.length - 1;
  return { canvas: { width: 1920, height: 1080 }, title, pages: pages.map((page, index) => {
    const numbered = index !== 0 && index !== last; const number = numbered ? index + 1 : null;
    const elements = [...page.elements];
    if (number !== null) elements.push(pageNumber(number));
    if (index === 0) for (const element of elements) if (element.kind === 'image' && element.role === 'logo') {
      const natural = element.alt === 'Agency logo' ? options.agencyNatural : options.logoNatural;
      if (natural) element.natural = natural;
    }
    return { ...page, index, number, elements };
  }) };
}

/** Counts the worker proves and the database re-derives (eps.editorial_deck_counts_1_4_7) from the frozen snapshot. */
export interface DeckCounts { pages: number; candidate_fields: number; frame_draws: number; logo_draws: number; video_links: number; text_regions: number; static_images: number; placeholder_draws: number }
export function deckCounts(deck: Deck): DeckCounts {
  const all = deck.pages.flatMap(page => page.elements.flatMap(element => element.kind === 'stack' ? element.items : [element]));
  return {
    pages: deck.pages.length,
    // Captions are presentation regions (name, age | height), not the ten candidate fields, which stay in the app.
    candidate_fields: 0,
    frame_draws: all.filter(element => element.kind === 'image' && element.role === 'frame').length,
    logo_draws: all.filter(element => element.kind === 'image' && element.role === 'logo').length,
    video_links: all.filter(element => element.kind === 'link').length,
    text_regions: all.filter(element => (element.kind === 'text' || element.kind === 'runs') && element.region || element.kind === 'link').length,
    static_images: all.filter(element => element.kind === 'image' && element.source.type === 'static').length,
    placeholder_draws: all.filter(element => element.kind === 'image' && element.role === 'placeholder').length,
  };
}
