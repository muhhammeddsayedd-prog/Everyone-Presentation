import { COPY_SLOT_LIMIT, COPY_SUBTITLE_LIMIT, COPY_TITLE_LIMIT } from './copies-types.ts';
import type { PresentationContext } from './review-types.ts';

/** Template versions whose review, snapshot, render context and manifest carry a `presentation` context.
 * Earlier versions never accept it, so their validation is unchanged. */
export const PRESENTATION_CONTEXT_VERSIONS: readonly string[] = ['1.4.0', '1.4.1', '1.4.2', '1.4.3', '1.4.4', '1.4.5', '1.4.6', '1.4.7'];
export const hasPresentationContext = (version: unknown) => typeof version === 'string' && PRESENTATION_CONTEXT_VERSIONS.includes(version);
/** Template versions whose portraits always carry `framing` (with `zoom` for manual, `subject` for auto). Earlier versions reject those keys. */
export const FRAMED_PORTRAIT_VERSIONS: readonly string[] = ['1.4.3', '1.4.4', '1.4.5', '1.4.6', '1.4.7'];
export const hasFramedPortraits = (version: unknown) => typeof version === 'string' && FRAMED_PORTRAIT_VERSIONS.includes(version);
/** Template versions whose presentation context always carries `copies` (see copies-types.ts). Earlier versions reject the key. */
export const COPIES_VERSIONS: readonly string[] = ['1.4.5', '1.4.6', '1.4.7'];
export const hasCopies = (version: unknown) => typeof version === 'string' && COPIES_VERSIONS.includes(version);
const PORTRAIT_FRAMINGS: readonly string[] = ['manual', 'auto', 'pending', 'no_face'];

const plain = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value) && [Object.prototype, null].includes(Object.getPrototypeOf(value));
function safe(value: string) {
  for (const char of value) { const cp = char.codePointAt(0)!; if (cp >= 0xd800 && cp <= 0xdfff || cp < 32 && ![9, 10, 13].includes(cp) || cp === 127) return false; }
  return true;
}
/** Strict structural parser shared by the live review DTO and the frozen snapshot/render context/manifest.
 * `slides` is the number of captured slides it accompanies (cover excluded); `fail` throws the caller's error;
 * `version` is the template version (1.4.3 portraits carry framing, earlier ones never do). */
export function parsePresentationContext(value: unknown, slides: number, fail: (reason?: string) => never, version: unknown): PresentationContext {
  // A failed record names where and which keys (never values), for the caller's contract log.
  const record = (input: unknown, keys: readonly string[], where = 'presentation') => {
    if (!plain(input)) fail(`${where}: expected an object with [${keys.join(',')}]`);
    if (Object.keys(input).length !== keys.length || keys.some(key => !Object.hasOwn(input, key))) fail(`${where}: expected [${keys.join(',')}] for template ${typeof version === 'string' ? version.slice(0, 20) : '?'}, got [${Object.keys(input).slice(0, 40).map(key => /^[A-Za-z0-9_]{1,64}$/u.test(key) ? key : '?').sort().join(',')}]`);
    return input as Record<string, unknown>;
  };
  const id = (input: unknown) => { if (typeof input !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9-]{0,199}$/u.test(input)) fail(); return input as string; };
  const words = (input: unknown, maximum: number) => { if (input === null) return null; if (typeof input !== 'string' || !input.trim() || input.length > maximum || !safe(input)) fail(); return input as string; };
  const integer = (input: unknown, min: number, max: number) => { if (typeof input !== 'number' || !Number.isSafeInteger(input) || input < min || input > max) fail(); return input as number; };
  const copied = hasCopies(version);
  const row = record(value, ['cover_note', 'scenes', 'slides', ...(copied ? ['copies'] : [])]);
  words(row.cover_note, 500);
  if (!Array.isArray(row.scenes) || row.scenes.length > 1000 || !Array.isArray(row.slides) || row.slides.length !== slides) fail();
  const sceneIds = new Set<string>(); const occurrenceIds = new Set<string>();
  for (const scene of row.scenes as unknown[]) {
    const item = record(scene, ['scene_id', 'scene_number', 'title', 'sequence_label', 'setting', 'occurrences'], 'presentation.scenes[]');
    if (sceneIds.has(id(item.scene_id))) fail(); sceneIds.add(item.scene_id as string);
    words(item.scene_number, 40); if (words(item.title, 300) === null) fail(); words(item.sequence_label, 300); words(item.setting, 300);
    if (!Array.isArray(item.occurrences) || item.occurrences.length > 1000) fail();
    const roles = new Set<string>();
    for (const occurrence of item.occurrences as unknown[]) {
      const entry = record(occurrence, ['occurrence_id', 'role_id', 'display_title', 'setting_override', 'presentation_note', 'deck_placement'], 'presentation.scenes[].occurrences[]');
      if (occurrenceIds.has(id(entry.occurrence_id)) || roles.has(id(entry.role_id))) fail(); occurrenceIds.add(entry.occurrence_id as string); roles.add(entry.role_id as string);
      words(entry.display_title, 300); words(entry.setting_override, 300); words(entry.presentation_note, 500);
      if (!['auto', 'repeat', 'hidden'].includes(entry.deck_placement as string)) fail();
    }
  }
  for (const slide of row.slides as unknown[]) {
    const item = record(slide, ['role_note', 'slot_note', 'picture_state', 'portrait'], 'presentation.slides[]');
    words(item.role_note, 500); words(item.slot_note, 500);
    if (item.picture_state !== null && !['unset', 'pinned', 'intentionally_empty'].includes(item.picture_state as string)) fail();
    if (item.portrait !== null) {
      const framed = hasFramedPortraits(version); const framing = plain(item.portrait) ? item.portrait.framing : undefined;
      if (framed && !PORTRAIT_FRAMINGS.includes(framing as string)) fail();
      const portrait = record(item.portrait, ['asset_id', 'source', 'width', 'height', 'sha256', 'focal',
        ...(framed ? ['framing', ...(framing === 'manual' ? ['zoom'] : []), ...(framing === 'auto' ? ['subject'] : [])] : [])], 'presentation.slides[].portrait');
      id(portrait.asset_id); integer(portrait.width, 1, 10000); integer(portrait.height, 1, 10000);
      if (!['frame', 'photo'].includes(portrait.source as string) || typeof portrait.sha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(portrait.sha256)
        || !Array.isArray(portrait.focal) || portrait.focal.length !== 2 || item.picture_state !== 'pinned') fail();
      for (const value of portrait.focal as unknown[]) integer(value, 0, 1000);
      if (framing === 'manual') integer(portrait.zoom, 1000, 4000);
      if (framing === 'auto') {
        const subject = record(portrait.subject, ['face', 'eyes'], 'presentation.slides[].portrait.subject');
        if (!Array.isArray(subject.face) || subject.face.length !== 4) fail();
        const [, , width, height] = (subject.face as unknown[]).map(value => integer(value, 0, 1000)); if (width < 1 || height < 1) fail();
        if (subject.eyes !== null) {
          if (!Array.isArray(subject.eyes) || subject.eyes.length !== 2) fail();
          for (const eye of subject.eyes as unknown[]) { if (!Array.isArray(eye) || eye.length !== 2) fail(); for (const value of eye as unknown[]) integer(value, 0, 1000); }
        }
      }
    }
  }
  if (copied) {
    // 1.4.5 copies: distinct ids, an optional title and subtitle, and at least one slot; a slot is in at most one copy.
    if (!Array.isArray(row.copies) || row.copies.length > 1000) fail();
    const copyIds = new Set<string>(); const slotIds = new Set<string>();
    for (const copy of row.copies as unknown[]) {
      const item = record(copy, ['copy_id', 'title', 'subtitle', 'slot_ids'], 'presentation.copies[]');
      if (copyIds.has(id(item.copy_id))) fail(); copyIds.add(item.copy_id as string);
      words(item.title, COPY_TITLE_LIMIT); words(item.subtitle, COPY_SUBTITLE_LIMIT);
      if (!Array.isArray(item.slot_ids) || !item.slot_ids.length || item.slot_ids.length > COPY_SLOT_LIMIT) fail();
      for (const slot of item.slot_ids as unknown[]) { if (slotIds.has(id(slot))) fail(); slotIds.add(slot as string); }
    }
  }
  return structuredClone(row) as unknown as PresentationContext;
}
/** Portrait assets a presentation context draws (distinct, in first-use order). */
export const presentationPortraitAssets = (context: PresentationContext | undefined) => [...new Set((context?.slides ?? []).flatMap(slide => slide.portrait ? [slide.portrait.asset_id] : []))];
