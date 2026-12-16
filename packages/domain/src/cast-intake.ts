/** c18 "Bring in cast": turn a dropped folder (or a link's file list) into people before anything is uploaded.
 *
 * Real batches (audited 2026-12-16 on "CAST - BATCH 3") look like  batch → category → person:
 *  - a loose tape in a category folder is one person, named by the file ("Hero/احمد شرباش.mp4");
 *  - a person folder has a Latin name and holds photos and 0–3 tapes ("Omar ashraf/عمر اشرف عطيه.mp4", "IMG_1234.jpg");
 *  - photo and tape names are often generic (IMG_, PHOTO-, WhatsApp, VIDEO-, Screenshot, Instagram exports);
 *  - category folders may say the gender (Male, Hero Women, بنات, شباب) or a country (الامارات, الكويت);
 *  - project words (Hero, Real, batch numbers) are not facts and are ignored.
 * The same rules run in the browser, in Claude's local script and in the link-import worker, so they live here. */

import { nameMatchPerson, nameSkeleton, nameTokens, normaliseName } from './name-search.ts';

export const TAPE_EXTENSIONS = ['mp4', 'mov', 'webm', 'mkv', 'm4v'] as const;
export const PHOTO_EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp', 'heic', 'heif'] as const;
/** Same limits as candidate_video uploads today (owner 2026-12-16: bigger tapes are listed as Too big and skipped). */
export const TAPE_MAX_BYTES = 256 * 1024 * 1024;
export const TAPE_MAX_MS = 30 * 60 * 1000;
/** Photos are converted to JPEG (≤4096 px, ≤5 MB) before upload; anything larger than this is not a usable photo. */
export const PHOTO_MAX_BYTES = 40 * 1024 * 1024;
/** A person folder holds at most this many tapes; a leaf folder with more is a category of loose tapes. */
const PERSON_FOLDER_MAX_TAPES = 3;

export type IntakeFileKind = 'tape' | 'photo' | 'other';
export interface IntakeFileInput { path: string; size: number }
export interface IntakeFile { path: string; name: string; dir: string; size: number; kind: IntakeFileKind; skip: null | 'too_big' | 'unsupported' | 'empty' }

export function fileKind(name: string): IntakeFileKind {
  const ext = name.includes('.') ? name.split('.').at(-1)!.toLowerCase() : '';
  if ((TAPE_EXTENSIONS as readonly string[]).includes(ext)) return 'tape';
  if ((PHOTO_EXTENSIONS as readonly string[]).includes(ext)) return 'photo';
  return 'other';
}

/** "a\\b/./c.mp4" → "a/b/c.mp4"; refuses absolute paths and "..". */
export function cleanPath(path: string): string {
  const parts = path.replace(/\\/gu, '/').split('/').filter(part => part && part !== '.');
  if (!parts.length || parts.some(part => part === '..')) throw new Error(`Unusable path: ${path}`);
  return parts.join('/');
}

export function intakeFile(input: IntakeFileInput): IntakeFile {
  const path = cleanPath(input.path); const cut = path.lastIndexOf('/');
  const name = path.slice(cut + 1); const dir = cut < 0 ? '' : path.slice(0, cut); const kind = fileKind(name);
  const skip = input.size <= 0 ? 'empty' : kind === 'other' ? 'unsupported' : kind === 'tape' && input.size > TAPE_MAX_BYTES ? 'too_big'
    : kind === 'photo' && input.size > PHOTO_MAX_BYTES ? 'too_big' : null;
  return { path, name, dir, size: input.size, kind, skip };
}

// ---------------------------------------------------------------------------------------------------------------
// File names → person names
// ---------------------------------------------------------------------------------------------------------------

/** Names cameras, phones and apps give files. A file with such a name says nothing about who is in it. */
const GENERIC = [
  /^(img|image|dsc|dscn|dcim|mvi|mov|vid|video|photo|pic|picture|pxl|screenshot|screen shot|screen recording|scan|snapchat|signal|telegram|whatsapp|wa|fb|ig|insta(gram)?|received|download|untitled|copy|new|file|clip|recording|trim|edited|export|final)\b/iu,
  /^(img|vid|dsc|pxl|mvi)[_-]?\d/iu,
  /^[\d\s_.()-]+$/u,
  /^\d+_\d+_\d+_[a-z]$/iu,
  /^[a-z]\d+$/iu,
  /^[a-z0-9._]+_\d{6,}(?:_\d+)*$/iu,
  /^[0-9a-f]{8}-[0-9a-f]{4}-/iu,
  /^(صورة|صوره|فيديو|مقطع|تسجيل)(\s|$)/u,
];
/** Words that mark a take or a copy, not a name. */
const NOISE_WORDS = new Set(['take', 'final', 'copy', 'edit', 'edited', 'new', 'old', 'self', 'selftape', 'self-tape', 'tape', 'intro', 'introduction', 'casting',
  'audition', 'video', 'photo', 'pic', 'hd', 'hq', 'fhd', 'uhd', '4k', '1080p', '720p', 'compressed', 'trim', 'trimmed', 'نسخة', 'نسخه', 'جديد', 'فيديو', 'كاستنج', 'تقديم']);

export interface ParsedFileName {
  /** The person's name as written (tidied), or null when the file name is generic. */
  name: string | null;
  /** Several people in one file ("Ahmed & Sara", "احمد و ساره"): the group always goes to Check. */
  names: string[];
  generic: boolean;
  /** A casting ID written in the name ("EPS-1234 Ahmed"), when present. */
  castingId: string | null;
}

const CASTING_ID = /\b([A-Z]{2,5}-\d{3,6})\b/u;
const DATE_PART = /\b(?:19|20)\d{2}[-_.]\d{1,2}[-_.]\d{1,2}(?:[ _T-]+(?:at\s+)?\d{1,2}[-_.:]\d{2}(?:[-_.:]\d{2})?(?:\s*[AP]M)?)?\b/giu;
const TIME_PART = /\bat\s+\d{1,2}[.:]\d{2}(?:[.:]\d{2})?(?:\s*[AP]M)?\b/giu;

function stripExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 && name.length - dot <= 6 ? name.slice(0, dot) : name;
}

/** Tidy the words of a file or folder name: copy numbers, takes, dates, a trailing single letter (K/M/S in "zinab K (1)"). */
export function tidyName(raw: string): string {
  let text = raw.normalize('NFC').replace(/[_]+/gu, ' ').replace(DATE_PART, ' ').replace(TIME_PART, ' ');
  text = text.replace(/\(\s*\d+\s*\)/gu, ' ').replace(/\[[^\]]*\]/gu, ' ').replace(/\s-\s.*$/u, ' ');
  text = text.replace(/\b(?:take|v|ver|version|part)\s*\d+\b/giu, ' ').replace(/[#~+=]/gu, ' ');
  let words = text.split(/\s+/u).filter(Boolean);
  words = words.filter(word => !NOISE_WORDS.has(word.toLowerCase()) && !/^\d+$/u.test(word));
  // A trailing lone Latin letter is a code, not a name ("zinab K", "hisham atef M"); a lone letter alone is kept.
  while (words.length > 1 && /^[A-Za-z]$/u.test(words.at(-1)!)) words.pop();
  return words.join(' ').replace(/^[\s.,-]+|[\s.,-]+$/gu, '');
}

/** Split "A & B", "A and B", "A + B", "A و B" (Arabic "and" as its own word) into several names. */
function splitNames(text: string): string[] {
  return text.split(/\s*(?:&|\+|،|,|\band\b|\s+و\s+)\s*/iu).map(part => part.trim()).filter(part => normaliseName(part).length > 1);
}

export function parseFileName(fileName: string): ParsedFileName {
  const base = stripExtension(fileName).trim();
  const castingId = base.match(CASTING_ID)?.[1] ?? null;
  const withoutId = castingId ? base.replace(castingId, ' ') : base;
  if (GENERIC.some(pattern => pattern.test(withoutId.trim()))) return { name: null, names: [], generic: true, castingId };
  const tidy = tidyName(withoutId);
  if (!tidy || !/\p{L}{2}/u.test(tidy)) return { name: null, names: [], generic: true, castingId };
  const names = splitNames(tidy);
  return { name: tidy, names: names.length ? names : [tidy], generic: false, castingId };
}

/** A folder name as a person's name (same tidying, never "generic" unless it has no letters). */
export function parseFolderName(folder: string): string | null {
  const tidy = tidyName(folder);
  return tidy && /\p{L}{2}/u.test(tidy) ? tidy : null;
}

const ARABIC = /[؀-ۿ]/u;
export function isArabic(text: string): boolean { return ARABIC.test(text); }
export function wordCount(text: string): number { return nameTokens(normaliseName(text)).length; }

// ---------------------------------------------------------------------------------------------------------------
// Category folders → suggested labels
// ---------------------------------------------------------------------------------------------------------------

export type IntakeLabel =
  | { kind: 'gender'; value: 'female' | 'male'; from: string; on: boolean }
  | { kind: 'country'; value: string; from: string; on: boolean };

const GENDER_WORDS: [RegExp, 'female' | 'male'][] = [
  [/\b(female|females|women|woman|girls?|ladies|lady)\b|بنات|ستات|سيدات|نساء|اناث|إناث|بنت/iu, 'female'],
  [/\b(male|males|men|man|boys?|guys|gents)\b|شباب|رجال|رجاله|ذكور|ولاد|اولاد|أولاد|شاب/iu, 'male'],
];
const COUNTRY_WORDS: [RegExp, string][] = [
  [/\b(uae|emirates|dubai|abu dhabi)\b|الامارات|الإمارات|دبي|ابوظبي|أبوظبي/iu, 'United Arab Emirates'],
  [/\b(kuwait)\b|الكويت|كويت/iu, 'Kuwait'],
  [/\b(ksa|saudi|riyadh|jeddah)\b|السعودية|السعوديه|الرياض|جدة|جده/iu, 'Saudi Arabia'],
  [/\b(egypt|cairo)\b|مصر|القاهرة|القاهره/iu, 'Egypt'],
  [/\b(qatar|doha)\b|قطر|الدوحة/iu, 'Qatar'],
  [/\b(bahrain)\b|البحرين/iu, 'Bahrain'],
  [/\b(oman|muscat)\b|عمان|مسقط/iu, 'Oman'],
  [/\b(jordan|amman)\b|الاردن|الأردن/iu, 'Jordan'],
  [/\b(lebanon|beirut)\b|لبنان|بيروت/iu, 'Lebanon'],
];

/** Suggested labels for one category folder name. Gender is on by default; a country is only offered (owner 2026-12-16). */
export function folderLabels(folder: string): IntakeLabel[] {
  const out: IntakeLabel[] = [];
  // "Female" contains "male": test female first and stop at the first gender found.
  for (const [pattern, value] of GENDER_WORDS) if (pattern.test(folder)) { out.push({ kind: 'gender', value, from: folder, on: true }); break; }
  for (const [pattern, value] of COUNTRY_WORDS) if (pattern.test(folder)) { out.push({ kind: 'country', value, from: folder, on: false }); break; }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Grouping: files → people
// ---------------------------------------------------------------------------------------------------------------

export type NameSourceKind = 'tape' | 'folder' | 'photo';
export interface NameSource { kind: NameSourceKind; text: string; arabic: boolean; words: number }
export interface IntakeGroup {
  /** Stable within one listing: the person folder's path, or the loose tape's path. */
  ref: string;
  layout: 'person_folder' | 'loose_tape' | 'loose_photos';
  /** Best first: a non-generic tape name, the folder name, the common prefix of photo names. */
  sources: NameSource[];
  name: string | null;
  /** For a new profile: the fullest Arabic and Latin names among the sources (either may be null). */
  nameAr: string | null;
  nameLatin: string | null;
  /** Several people in one file name, or name sources that point at different people. */
  flags: ('several_names' | 'sources_disagree' | 'one_word_name' | 'no_name')[];
  castingId: string | null;
  labels: IntakeLabel[];
  files: IntakeFile[];
}
export interface IntakeListing { groups: IntakeGroup[]; skipped: IntakeFile[]; categories: { path: string; labels: IntakeLabel[] }[] }

function nameSource(kind: NameSourceKind, text: string): NameSource {
  return { kind, text, arabic: isArabic(text), words: wordCount(text) };
}

/** The most common non-generic photo-name prefix ("hisham atef M (3).jpg" → "hisham atef"), when it covers at least half of the photos. */
function photoPrefix(photos: IntakeFile[]): string | null {
  const counts = new Map<string, { text: string; n: number }>();
  for (const photo of photos) {
    const parsed = parseFileName(photo.name); if (!parsed.name) continue;
    const key = normaliseName(parsed.name); const hit = counts.get(key);
    if (hit) hit.n += 1; else counts.set(key, { text: parsed.name, n: 1 });
  }
  const best = [...counts.values()].sort((a, b) => b.n - a.n)[0];
  return best && best.n * 2 >= photos.length ? best.text : null;
}

/** First names the sound keys cannot tell apart (Mohamed and Mahmoud both give "mhmd"). Different entries = different people. */
const FIRST_NAME_IDENTITY: [RegExp, string][] = [
  [/^(?:mohamm?[ae]d|muhamm?[ae]d|mohamm?ad|mohd|mhmd|محمد)$/u, 'muhammad'],
  [/^(?:mahm(?:ou|u|o)d|محمود)$/u, 'mahmud'],
  [/^(?:ahm[ae]d|احمد)$/u, 'ahmad'],
  [/^(?:hamm?[ae]d|hamid|حامد|حماد)$/u, 'hamid'],
];
function firstNameIdentity(text: string): string | null {
  const first = normaliseName(text).split(' ')[0] ?? '';
  return FIRST_NAME_IDENTITY.find(([pattern]) => pattern.test(first))?.[1] ?? null;
}

/** Do two names describe the same person? Uses the c17 name match (cross-script, typo-tolerant); short names only need to be contained. */
export function namesAgree(a: string, b: string): boolean {
  const idA = firstNameIdentity(a); const idB = firstNameIdentity(b);
  if (idA && idB && idA !== idB) return false;
  const [shorter, longer] = wordCount(a) <= wordCount(b) ? [a, b] : [b, a];
  const score = nameMatchPerson(shorter, isArabic(longer) ? { name: null, name_ar: longer } : { name: longer, name_ar: null });
  if (score && score.missing === 0 && score.strong) return true;
  // Fallback for cross-script pairs the scorer does not align: every word of the shorter name sounds like a word of the longer one.
  const keys = (text: string) => nameTokens(normaliseName(text)).map(nameSkeleton).filter(Boolean);
  const long = keys(longer); const short = keys(shorter);
  return short.length > 0 && short.every(key => long.some(other => other === key || (key.length >= 3 && other.startsWith(key))));
}

function finishGroup(group: Omit<IntakeGroup, 'name' | 'nameAr' | 'nameLatin' | 'flags' | 'castingId'> & { castingId?: string | null; several?: boolean }): IntakeGroup {
  const flags: IntakeGroup['flags'] = [];
  const sources = group.sources;
  const name = sources[0]?.text ?? null;
  if (group.several) flags.push('several_names');
  if (!name) flags.push('no_name');
  else if (sources.every(source => source.words < 2)) flags.push('one_word_name');
  for (let i = 1; i < sources.length; i++) if (!namesAgree(sources[0]!.text, sources[i]!.text)) { flags.push('sources_disagree'); break; }
  const pick = (arabic: boolean) => sources.filter(source => source.arabic === arabic).sort((x, y) => y.words - x.words)[0]?.text ?? null;
  return { ref: group.ref, layout: group.layout, sources, name, nameAr: pick(true), nameLatin: pick(false), flags, castingId: group.castingId ?? null, labels: group.labels, files: group.files };
}

/**
 * Group a listing into people. A leaf folder with photos and at most three tapes is one person; a leaf folder holding
 * only tapes (more than one, each with its own name) is a category of loose tapes. Every other tape is its own person,
 * named by its file. Photos outside person folders are grouped by their name prefix, else left as "loose photos" to check.
 */
export function groupIntake(inputs: readonly IntakeFileInput[]): IntakeListing {
  const files = inputs.map(intakeFile);
  const skipped = files.filter(file => file.skip);
  const usable = files.filter(file => !file.skip);
  const byDir = new Map<string, IntakeFile[]>();
  const dirs = new Set<string>([''])
  for (const file of files) {
    const parts = file.dir ? file.dir.split('/') : [];
    for (let i = 1; i <= parts.length; i++) dirs.add(parts.slice(0, i).join('/'));
  }
  for (const file of usable) byDir.set(file.dir, [...(byDir.get(file.dir) ?? []), file]);
  const parents = new Set<string>();
  for (const dir of dirs) if (dir) parents.add(dir.includes('/') ? dir.slice(0, dir.lastIndexOf('/')) : '');
  const hasChildDir = (dir: string) => parents.has(dir);
  const personCache = new Map<string, boolean>();
  const isPersonFolder = (dir: string): boolean => {
    const cached = personCache.get(dir); if (cached !== undefined) return cached;
    const result = isPersonFolderUncached(dir); personCache.set(dir, result); return result;
  };
  const isPersonFolderUncached = (dir: string) => {
    if (!dir || hasChildDir(dir)) return false;
    const here = byDir.get(dir) ?? []; const tapes = here.filter(f => f.kind === 'tape'); const photos = here.filter(f => f.kind === 'photo');
    if (photos.length > 0) return tapes.length <= PERSON_FOLDER_MAX_TAPES;
    // Tapes only: one person when every tape is generic or carries the folder's name (a category folder holding one
    // named tape, e.g. "بنات/نورا الشمري.mp4", is not a person called "بنات").
    const last = dir.split('/').at(-1)!; const folder = parseFolderName(last);
    if (!folder || folderLabels(last).length) return false;
    return tapes.length <= 2 && tapes.every(tape => { const p = parseFileName(tape.name); return !p.name || namesAgree(folder, p.name); });
  };
  const labelsFor = (dir: string): IntakeLabel[] => {
    const parts = dir ? dir.split('/') : []; const found = new Map<string, IntakeLabel>();
    // Nearest folder wins per label kind; a person folder's own name is not a category.
    const upto = isPersonFolder(dir) ? parts.length - 1 : parts.length;
    for (let i = 0; i < upto; i++) for (const label of folderLabels(parts[i]!)) found.set(label.kind, label);
    return [...found.values()];
  };

  const groups: IntakeGroup[] = [];
  for (const [dir, here] of [...byDir.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (isPersonFolder(dir)) {
      const tapes = here.filter(f => f.kind === 'tape'); const photos = here.filter(f => f.kind === 'photo');
      const sources: NameSource[] = [];
      let castingId: string | null = null; let several = false;
      for (const tape of tapes) {
        const parsed = parseFileName(tape.name); castingId ??= parsed.castingId;
        if (parsed.names.length > 1) several = true;
        if (parsed.name && !sources.some(s => normaliseName(s.text) === normaliseName(parsed.name!))) sources.push(nameSource('tape', parsed.name));
      }
      const folder = parseFolderName(dir.split('/').at(-1)!);
      if (folder) sources.push(nameSource('folder', folder));
      const prefix = photoPrefix(photos);
      if (prefix && !sources.some(s => namesAgree(s.text, prefix) && s.words >= wordCount(prefix))) sources.push(nameSource('photo', prefix));
      // Prefer the fullest name first: a two-plus-word tape name, else the source with the most words.
      sources.sort((a, b) => (Number(b.kind === 'tape' && b.words >= 2) - Number(a.kind === 'tape' && a.words >= 2)) || (b.words - a.words));
      groups.push(finishGroup({ ref: dir, layout: 'person_folder', sources, castingId, several, labels: labelsFor(dir), files: here }));
      continue;
    }
    const loosePhotos: IntakeFile[] = [];
    for (const file of here) {
      if (file.kind === 'photo') { loosePhotos.push(file); continue; }
      const parsed = parseFileName(file.name);
      groups.push(finishGroup({ ref: file.path, layout: 'loose_tape', sources: parsed.name ? [nameSource('tape', parsed.name)] : [], castingId: parsed.castingId,
        several: parsed.names.length > 1, labels: labelsFor(dir), files: [file] }));
    }
    // Loose photos: one group per name prefix ("zinab K (1..5).jpg"), the unnamed rest together as one group to check.
    const byName = new Map<string, IntakeFile[]>(); const unnamed: IntakeFile[] = [];
    for (const photo of loosePhotos) {
      const parsed = parseFileName(photo.name);
      if (!parsed.name) { unnamed.push(photo); continue; }
      const key = normaliseName(parsed.name); byName.set(key, [...(byName.get(key) ?? []), photo]);
    }
    for (const photos of byName.values()) {
      const text = parseFileName(photos[0]!.name).name!;
      groups.push(finishGroup({ ref: `${dir}/#${normaliseName(text)}`, layout: 'loose_photos', sources: [nameSource('photo', text)], labels: labelsFor(dir), files: photos }));
    }
    if (unnamed.length) groups.push(finishGroup({ ref: `${dir}/#unnamed`, layout: 'loose_photos', sources: [], labels: labelsFor(dir), files: unnamed }));
  }
  const categories = [...dirs].filter(dir => dir && !isPersonFolder(dir)).sort()
    .map(path => ({ path, labels: folderLabels(path.split('/').at(-1)!) })).filter(category => category.labels.length);
  return { groups, skipped, categories };
}

// ---------------------------------------------------------------------------------------------------------------
// Duplicates inside one batch
// ---------------------------------------------------------------------------------------------------------------

export interface FileDigest { path: string; sha256: string; perceptualHash?: string | null }
export interface MergedGroup extends IntakeGroup {
  /** Refs of other groups folded into this one (the same person twice in the batch). */
  mergedRefs: string[];
  /** Paths dropped because the same bytes are already in this group. */
  repeatPaths: string[];
  /** Other groups whose name only sounds like this one ("مشتها" / "مشتهي"): shown together, never merged automatically. */
  similarRefs: string[];
}

/**
 * Fold the same person appearing twice in one batch into one group: groups sharing identical bytes, or with the
 * same normalised name. Identical files inside a group are kept once. Names that only sound alike are linked, not merged.
 */
export function mergeWithinBatch(groups: readonly IntakeGroup[], digests: readonly FileDigest[]): MergedGroup[] {
  const hashOf = new Map(digests.map(d => [d.path, d.sha256]));
  const parent = groups.map((_, i) => i);
  const find = (i: number): number => { while (parent[i] !== i) { parent[i] = parent[parent[i]!]!; i = parent[i]!; } return i; };
  const union = (a: number, b: number) => { const ra = find(a); const rb = find(b); if (ra !== rb) parent[Math.max(ra, rb)] = Math.min(ra, rb); };
  const byHash = new Map<string, number>(); const byName = new Map<string, number>();
  groups.forEach((group, i) => {
    // Unnamed loose photos never pull other groups together by name.
    if (group.name && !group.flags.includes('several_names')) {
      const key = normaliseName(group.name); const seen = byName.get(key); if (seen === undefined) byName.set(key, i); else union(seen, i);
    }
    for (const file of group.files) {
      const hash = hashOf.get(file.path); if (!hash) continue;
      const seen = byHash.get(hash);
      // A tape shared by groups with several names is a group tape: it must not merge people (m30 rule).
      if (seen === undefined) byHash.set(hash, i); else if (!group.flags.includes('several_names') && !groups[seen]!.flags.includes('several_names')) union(seen, i);
    }
  });
  const merged = new Map<number, MergedGroup>();
  groups.forEach((group, i) => {
    const root = find(i); const into = merged.get(root);
    if (!into) { merged.set(root, { ...group, files: [...group.files], sources: [...group.sources], labels: [...group.labels], mergedRefs: [], repeatPaths: [], similarRefs: [] }); return; }
    into.mergedRefs.push(group.ref);
    into.files.push(...group.files);
    for (const source of group.sources) if (!into.sources.some(s => normaliseName(s.text) === normaliseName(source.text))) into.sources.push(source);
    for (const label of group.labels) if (!into.labels.some(l => l.kind === label.kind)) into.labels.push(label);
    into.sources.sort((a, b) => b.words - a.words);
    into.name = into.sources[0]?.text ?? into.name;
    into.nameAr = into.sources.find(s => s.arabic)?.text ?? null;
    into.nameLatin = into.sources.find(s => !s.arabic)?.text ?? null;
  });
  const out = [...merged.values()];
  for (const group of out) {
    const seen = new Set<string>(); const kept: IntakeFile[] = [];
    for (const file of group.files) {
      const hash = hashOf.get(file.path);
      if (hash && seen.has(hash)) { group.repeatPaths.push(file.path); continue; }
      if (hash) seen.add(hash); kept.push(file);
    }
    group.files = kept;
  }
  // Similar names (same sound keys, different spelling) stay separate but point at each other.
  const soundKey = (name: string) => nameTokens(normaliseName(name)).map(nameSkeleton).join(' ');
  const bySound = new Map<string, MergedGroup[]>();
  for (const group of out) {
    if (!group.name || group.flags.includes('one_word_name')) continue;
    const key = soundKey(group.name); bySound.set(key, [...(bySound.get(key) ?? []), group]);
  }
  for (const same of bySound.values()) for (const a of same) for (const b of same) if (a !== b) a.similarRefs.push(b.ref);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Perceptual hash for photos (archive photos were stored re-encoded, so their sha256 never matches the original)
// ---------------------------------------------------------------------------------------------------------------

/** 64-bit difference hash from a 9×8 greyscale image (row-major, 72 values 0–255), as 16 hex characters. */
export function dHash(grey9x8: ArrayLike<number>): string {
  if (grey9x8.length !== 72) throw new Error('dHash needs 9×8 = 72 grey values.');
  let bits = 0n;
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) bits = (bits << 1n) | (grey9x8[y * 9 + x]! < grey9x8[y * 9 + x + 1]! ? 1n : 0n);
  return bits.toString(16).padStart(16, '0');
}

/** Number of differing bits between two dHash values. */
export function hammingDistance(a: string, b: string): number {
  let x = BigInt(`0x${a}`) ^ BigInt(`0x${b}`); let n = 0;
  while (x) { n += Number(x & 1n); x >>= 1n; }
  return n;
}

/** Two photos are the same picture (re-saved, resized, recompressed) at this distance or less. */
export const PHOTO_SAME_DISTANCE = 6;

// ---------------------------------------------------------------------------------------------------------------
// Verdicts: who each group is, and which of its files are new
// ---------------------------------------------------------------------------------------------------------------

/** What the library holds for one fingerprint: the active profiles (merged profiles resolved to the kept one) that hold it. */
export interface FileLookupHit { ref: string; how: 'sha256' | 'fingerprint' | 'perceptual'; candidate_ids: string[] }
/** A stored tape of a candidate, for the "same tape re-saved" test. */
export interface StoredTape { candidate_id: string; duration_ms: number | null; size_bytes: number }
/** The name search answer for one name source of a group (c17 batch search, m79). */
export interface SourceLookup { source: NameSource; confidence: 'matched' | 'check' | 'not_found'; options: { candidate_id: string; name: string | null; name_ar: string | null }[] }
export interface FileProbe { path: string; duration_ms?: number | null }

export type GroupVerdict = 'known' | 'new' | 'skip';
export type FileVerdict = 'already_there' | 'new_tape' | 'new_photo' | 'repeat_in_batch';
/**
 * Why the automatic decision was careful (owner 2026-12-16: no person checks anything). Each one makes the person new
 * and linked to the likely profiles as "probably the same person", or (several_names, no_name on loose photos) skips them.
 */
export type CheckReason = 'several_names' | 'sources_disagree' | 'name_uncertain' | 'namesakes' | 'files_on_several_profiles' | 'files_and_name_disagree'
  | 'no_name' | 'one_word_name';
export interface GroupDecision {
  ref: string;
  verdict: GroupVerdict;
  /** The library profile for a known person. */
  candidate_id: string | null;
  /** How a known person was recognised, best first. */
  matched_by: ('file' | 'name')[];
  /** Library profiles this person may also be (best first, at most 4): a new person is linked to them as a probable duplicate. */
  maybe_same: string[];
  reasons: CheckReason[];
  files: { path: string; kind: IntakeFileKind; verdict: FileVerdict }[];
}

/** At most this many "probably the same person" links per new person. */
export const MAYBE_SAME_MAX = 4;

/** A re-saved tape: same length within half a second and size within 2 %. */
export function sameTape(a: { duration_ms: number | null | undefined; size_bytes: number }, b: { duration_ms: number | null | undefined; size_bytes: number }): boolean {
  if (a.duration_ms == null || b.duration_ms == null) return false;
  return Math.abs(a.duration_ms - b.duration_ms) <= 500 && Math.abs(a.size_bytes - b.size_bytes) <= 0.02 * Math.max(a.size_bytes, b.size_bytes);
}

/**
 * Decide one group, with no person checking anything (owner 2026-12-16). A wrong merge (someone's material on another
 * person's profile) is the costly mistake; an extra profile is cheap (it is linked as "probably the same person" and
 * the library offers Merge / Different person). So:
 *  - Strong file evidence decides: a tape the library already holds (same bytes or quick fingerprint), or two or more
 *    photos on the same profile. The bytes are proof; the name is not (the m30 auto-merge would join them anyway).
 *    Several profiles with strong evidence: the one holding most of the files (the confident name breaks a tie).
 *  - Otherwise a confident name match (c17 "matched") of the best name source, or of a lesser source that does not
 *    disagree with it, decides; one photo on that profile agrees with it. A one-word name is never enough.
 *  - Anything less (likely names, namesakes, one photo, a one-word name, names pointing at different people) makes a
 *    new person linked to the likely profiles.
 *  - Several names in one file (a group tape) and unnamed loose photos cannot be given to one person: skipped.
 */
export function decideGroup(group: MergedGroup, sources: readonly SourceLookup[], hits: readonly FileLookupHit[], tapes: readonly StoredTape[],
  probes: readonly FileProbe[] = []): GroupDecision {
  const reasons = new Set<CheckReason>();
  const maybe: string[] = [];
  const offer = (id: string) => { if (!maybe.includes(id)) maybe.push(id); };
  const hitsByPath = new Map<string, FileLookupHit[]>();
  for (const hit of hits) if (hit.candidate_ids.length) hitsByPath.set(hit.ref, [...(hitsByPath.get(hit.ref) ?? []), hit]);

  // File evidence per profile: tapes count as strong, photos as one each (two or more photos = strong).
  const tapeHits = new Map<string, number>(); const photoHits = new Map<string, number>(); const shared = new Set<string>();
  const kindOf = new Map(group.files.map(f => [f.path, f.kind]));
  for (const file of group.files) for (const hit of hitsByPath.get(file.path) ?? []) {
    if (hit.candidate_ids.length > 1) { reasons.add('files_on_several_profiles'); hit.candidate_ids.forEach(id => shared.add(id)); continue; }
    const id = hit.candidate_ids[0]!; const into = kindOf.get(file.path) === 'tape' && hit.how !== 'perceptual' ? tapeHits : photoHits;
    into.set(id, (into.get(id) ?? 0) + 1);
  }
  const fileScore = (id: string) => (tapeHits.get(id) ?? 0) * 100 + (photoHits.get(id) ?? 0);
  const strong = [...new Set([...tapeHits.keys(), ...[...photoHits].filter(([, n]) => n >= 2).map(([id]) => id)])];

  // Name evidence: the best source first (sources are sorted best first).
  const matchedOf = (s: SourceLookup) => s.confidence === 'matched' && s.options[0] ? s.options[0].candidate_id : null;
  const matched = sources.map(matchedOf).filter((id): id is string => Boolean(id));
  const best = sources[0] ? matchedOf(sources[0]) : null;
  const nameCandidates = new Set(matched);
  const disagree = group.flags.includes('sources_disagree') || nameCandidates.size > 1;
  if (disagree) reasons.add('sources_disagree');
  const nameId = best ?? (!disagree && nameCandidates.size === 1 ? matched[0]! : null);
  const unsure = sources.filter(s => s.confidence === 'check' && s.options.length);

  let id: string | null = null; let matchedBy: GroupDecision['matched_by'] = [];
  if (group.flags.includes('several_names')) reasons.add('several_names');
  else if (strong.length) {
    const top = Math.max(...strong.map(fileScore));
    const tied = strong.filter(c => fileScore(c) === top).sort();
    id = nameId && tied.includes(nameId) ? nameId : tied[0]!;
    matchedBy = id === nameId ? ['file', 'name'] : ['file'];
    if (nameId && nameId !== id) reasons.add('files_and_name_disagree');
  } else if (nameId && !group.flags.includes('one_word_name')) {
    id = nameId; matchedBy = ['name'];
    if ((photoHits.get(nameId) ?? 0) > 0) matchedBy = ['file', 'name'];
  } else if (!group.name) reasons.add('no_name');
  else if (nameId) reasons.add('one_word_name');
  else if (unsure.length) reasons.add(unsure.some(s => s.options.length > 1) ? 'namesakes' : 'name_uncertain');

  // The likely profiles a new person is linked to (and, for a known person, nothing: they are on their profile).
  [...strong].sort((a, b) => fileScore(b) - fileScore(a)).forEach(offer); [...photoHits.keys()].forEach(offer);
  if (nameId) offer(nameId); matched.forEach(offer); [...shared].sort().forEach(offer);
  for (const s of unsure) s.options.forEach(o => offer(o.candidate_id));

  const skip = group.flags.includes('several_names') || (!group.name && group.layout === 'loose_photos');
  const verdict: GroupVerdict = skip ? 'skip' : id ? 'known' : 'new';
  const theirTapes = id ? tapes.filter(t => t.candidate_id === id) : [];
  const duration = new Map(probes.map(p => [p.path, p.duration_ms ?? null]));
  const files = [
    ...group.files.map(file => {
      const onThem = id !== null && (hitsByPath.get(file.path) ?? []).some(hit => hit.candidate_ids.includes(id!));
      const resaved = id !== null && file.kind === 'tape' && theirTapes.some(t => sameTape(t, { duration_ms: duration.get(file.path), size_bytes: file.size }));
      const fileVerdict: FileVerdict = onThem || resaved ? 'already_there' : file.kind === 'tape' ? 'new_tape' : 'new_photo';
      return { path: file.path, kind: file.kind, verdict: fileVerdict };
    }),
    ...group.repeatPaths.map(path => ({ path, kind: fileKind(path), verdict: 'repeat_in_batch' as const })),
  ];
  return { ref: group.ref, verdict, candidate_id: verdict === 'known' ? id : null, matched_by: verdict === 'known' ? matchedBy : [],
    maybe_same: verdict === 'new' ? maybe.slice(0, MAYBE_SAME_MAX) : [], reasons: [...reasons], files };
}

// ---------------------------------------------------------------------------------------------------------------
// The whole check: listing + fingerprints → people with verdicts (shared by HTTP, MCP and Claude's script)
// ---------------------------------------------------------------------------------------------------------------

export const CAST_INTAKE_MAX_FILES = 5000;
const HEX64 = /^[a-f0-9]{64}$/u; const HEX16 = /^[a-f0-9]{16}$/u;

/** One file of a check request: its path inside the dropped folder, its size and whatever fingerprints the client made. */
export interface CastIntakeFile { path: string; size: number; sha256?: string; quick_fingerprint?: string; perceptual_hash?: string; duration_ms?: number }
export interface CastIntakeCheckInput { files: CastIntakeFile[]; workspace_id?: string }
/** A library person as the sorting screen shows them (from the c17 batch search or the batch profile read). */
export interface CastIntakePerson { candidate_id: string; name: string | null; name_ar: string | null; thumbnail_asset_id: string | null; tape_count: number | null }
export interface CastIntakePeopleRow extends GroupDecision {
  layout: IntakeGroup['layout'];
  name: string | null; name_ar: string | null; name_latin: string | null;
  sources: NameSource[]; labels: IntakeLabel[]; flags: IntakeGroup['flags'];
  merged_refs: string[]; similar_refs: string[];
}
export interface CastIntakeCheckResult {
  people: CastIntakePeopleRow[];
  /** Library people named in people[].candidate_id / maybe_same, keyed by id. */
  library: Record<string, CastIntakePerson>;
  skipped: { path: string; reason: NonNullable<IntakeFile['skip']> }[];
  categories: { path: string; labels: IntakeLabel[] }[];
  counts: { files: number; people: number; known: number; new: number; skipped_people: number; maybe_same: number; new_tapes: number; new_photos: number; already_there: number; repeats: number; skipped: number };
}
/** The database calls the check needs (the central service in production, fakes in tests). */
export interface CastIntakePorts {
  lookup(files: { ref: string; kind: 'tape' | 'photo'; sha256?: string; quick_fingerprint?: string; perceptual_hash?: string }[], candidateIds: string[]): Promise<{ hits: FileLookupHit[]; tapes: StoredTape[] }>;
  /** Up to 100 names per call (the c17 batch search). */
  searchNames(names: { ref: string; name: string }[]): Promise<{ ref: string; confidence: SourceLookup['confidence']; options: CastIntakePerson[] }[]>;
  /** Card fields for people only found by a file (up to 100 per call); may be absent. */
  people?(ids: string[]): Promise<CastIntakePerson[]>;
}

export class CastIntakeInputError extends Error { constructor(message: string) { super(message); this.name = 'CastIntakeInputError'; } }

export function parseCastIntakeCheck(raw: unknown): CastIntakeCheckInput {
  const fail = (message: string): never => { throw new CastIntakeInputError(message); };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('Send {files: [...]}.');
  const body = raw as Record<string, unknown>;
  if (Object.keys(body).some(key => !['files', 'workspace_id'].includes(key))) fail('Only files and workspace_id are accepted.');
  if (body.workspace_id !== undefined && (typeof body.workspace_id !== 'string' || !/^[0-9a-f-]{36}$/iu.test(body.workspace_id))) fail('workspace_id must be an id.');
  if (!Array.isArray(body.files) || !body.files.length) fail('files must list at least one file.');
  const list = body.files as unknown[];
  if (list.length > CAST_INTAKE_MAX_FILES) fail(`At most ${CAST_INTAKE_MAX_FILES} files per check. Split the folder.`);
  const seen = new Set<string>();
  const files = list.map((item, i): CastIntakeFile => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) fail(`files[${i}] must be an object.`);
    const f = item as Record<string, unknown>;
    if (Object.keys(f).some(key => !['path', 'size', 'sha256', 'quick_fingerprint', 'perceptual_hash', 'duration_ms'].includes(key))) fail(`files[${i}] has an unknown field.`);
    if (typeof f.path !== 'string' || !f.path.trim() || f.path.length > 1000 || /[\p{Cc}]/u.test(f.path)) fail(`files[${i}].path must be a relative path.`);
    let path = ''; try { path = cleanPath(f.path as string); } catch { fail(`files[${i}].path must be a relative path.`); }
    if (seen.has(path)) fail(`The path ${path} is listed twice.`); seen.add(path);
    if (!Number.isSafeInteger(f.size) || (f.size as number) < 0) fail(`files[${i}].size must be a whole number of bytes.`);
    for (const [key, pattern] of [['sha256', HEX64], ['quick_fingerprint', HEX64], ['perceptual_hash', HEX16]] as const) {
      if (f[key] !== undefined && (typeof f[key] !== 'string' || !pattern.test(f[key] as string))) fail(`files[${i}].${key} must be lower-case hex.`);
    }
    if (f.duration_ms !== undefined && (!Number.isSafeInteger(f.duration_ms) || (f.duration_ms as number) < 0)) fail(`files[${i}].duration_ms must be whole milliseconds.`);
    return { path, size: f.size as number, ...(f.sha256 ? { sha256: f.sha256 as string } : {}), ...(f.quick_fingerprint ? { quick_fingerprint: f.quick_fingerprint as string } : {}),
      ...(f.perceptual_hash ? { perceptual_hash: f.perceptual_hash as string } : {}), ...(f.duration_ms !== undefined ? { duration_ms: f.duration_ms as number } : {}) };
  });
  return { files, ...(body.workspace_id ? { workspace_id: body.workspace_id as string } : {}) };
}

async function inChunks<T, R>(items: readonly T[], size: number, run: (chunk: T[]) => Promise<R[]>, parallel = 3): Promise<R[]> {
  const chunks: T[][] = []; for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size));
  const out: R[][] = new Array(chunks.length); let next = 0;
  await Promise.all(Array.from({ length: Math.min(parallel, chunks.length) }, async () => { while (next < chunks.length) { const i = next++; out[i] = await run(chunks[i]!); } }));
  return out.flat();
}

/** Check a listing against the library. Nothing is written. */
export async function checkCastFiles(input: CastIntakeCheckInput, ports: CastIntakePorts): Promise<CastIntakeCheckResult> {
  const listing = groupIntake(input.files.map(f => ({ path: f.path, size: f.size })));
  const byPath = new Map(input.files.map(f => [cleanPath(f.path), f]));
  const digests: FileDigest[] = input.files.filter(f => f.sha256).map(f => ({ path: cleanPath(f.path), sha256: f.sha256!, perceptualHash: f.perceptual_hash ?? null }));
  const groups = mergeWithinBatch(listing.groups, digests);

  // Names: every source of every group, one search per distinct normalised name.
  const nameRefs = new Map<string, string>(); const searches: { ref: string; name: string }[] = [];
  for (const group of groups) for (const source of group.sources) {
    const key = normaliseName(source.text); if (!key || nameRefs.has(key)) continue;
    const ref = `n${searches.length}`; nameRefs.set(key, ref); searches.push({ ref, name: source.text });
  }
  const answers = new Map((await inChunks(searches, 100, chunk => ports.searchNames(chunk))).map(a => [a.ref, a]));
  const library: Record<string, CastIntakePerson> = {};
  for (const answer of answers.values()) for (const person of answer.options) library[person.candidate_id] ??= person;

  // Files: everything usable with a fingerprint; tapes of everyone the names point at.
  const lookupFiles = groups.flatMap(group => group.files).map(file => ({ file, digest: byPath.get(file.path)! }))
    .filter(({ digest }) => digest.sha256 || digest.quick_fingerprint || digest.perceptual_hash)
    .map(({ file, digest }) => ({ ref: file.path, kind: file.kind as 'tape' | 'photo',
      ...(file.kind === 'tape' && digest.sha256 ? { sha256: digest.sha256 } : {}), ...(file.kind === 'tape' && digest.quick_fingerprint ? { quick_fingerprint: digest.quick_fingerprint } : {}),
      ...(file.kind === 'photo' && digest.perceptual_hash ? { perceptual_hash: digest.perceptual_hash } : {}) }))
    .filter(f => Object.keys(f).length > 2);
  const nameIds = [...new Set([...answers.values()].flatMap(a => a.options.map(o => o.candidate_id)))];
  const first = await ports.lookup(lookupFiles, nameIds.slice(0, 1000));
  const hits = [...first.hits]; const tapes = [...first.tapes];
  const fileIds = [...new Set(hits.flatMap(h => h.candidate_ids))];
  const moreIds = [...nameIds.slice(1000), ...fileIds.filter(id => !nameIds.includes(id))];
  for (let i = 0; i < moreIds.length; i += 1000) tapes.push(...(await ports.lookup([], moreIds.slice(i, i + 1000))).tapes);
  const unknown = fileIds.filter(id => !library[id]);
  if (unknown.length && ports.people) for (const person of await inChunks(unknown, 100, chunk => ports.people!(chunk))) library[person.candidate_id] = person;

  const people: CastIntakePeopleRow[] = groups.map(group => {
    const sources: SourceLookup[] = group.sources.map(source => {
      const answer = answers.get(nameRefs.get(normaliseName(source.text)) ?? '');
      return { source, confidence: answer?.confidence ?? 'not_found', options: (answer?.options ?? []).map(o => ({ candidate_id: o.candidate_id, name: o.name, name_ar: o.name_ar })) };
    });
    const probes = group.files.map(f => ({ path: f.path, duration_ms: byPath.get(f.path)?.duration_ms ?? null }));
    const decision = decideGroup(group, sources, hits, tapes, probes);
    return { ...decision, layout: group.layout, name: group.name, name_ar: group.nameAr, name_latin: group.nameLatin, sources: group.sources, labels: group.labels,
      flags: group.flags, merged_refs: group.mergedRefs, similar_refs: group.similarRefs };
  });
  const used = new Set(people.flatMap(p => [...(p.candidate_id ? [p.candidate_id] : []), ...p.maybe_same]));
  for (const id of Object.keys(library)) if (!used.has(id)) delete library[id];
  const fileVerdicts = people.flatMap(p => p.files);
  return {
    people, library,
    skipped: listing.skipped.map(file => ({ path: file.path, reason: file.skip! })),
    categories: listing.categories,
    counts: {
      files: input.files.length, people: people.length,
      known: people.filter(p => p.verdict === 'known').length, new: people.filter(p => p.verdict === 'new').length,
      skipped_people: people.filter(p => p.verdict === 'skip').length, maybe_same: people.filter(p => p.maybe_same.length).length,
      new_tapes: fileVerdicts.filter(f => f.verdict === 'new_tape').length, new_photos: fileVerdicts.filter(f => f.verdict === 'new_photo').length,
      already_there: fileVerdicts.filter(f => f.verdict === 'already_there').length, repeats: fileVerdicts.filter(f => f.verdict === 'repeat_in_batch').length,
      skipped: listing.skipped.length,
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// Start: after the check, create the new people and add everyone without a tape to the project.
// Tapes and photos then upload one by one with the person's id (tapes: the existing upload; photos: the c18 photo
// upload). A person with a tape joins the project when that tape's scan finishes, with the tape chosen, exactly as a
// single upload does; adding them first would pin an empty picture.
// ---------------------------------------------------------------------------------------------------------------

export const CAST_INTAKE_MAX_PEOPLE = 1000;
export interface CastIntakeStartPerson {
  /** The sorting screen's row (people[].ref of the check). */
  ref: string;
  action: 'existing' | 'new';
  /** existing: the profile the files go to. */
  candidate_id?: string;
  /** new: the name to create the profile with (Latin or Arabic), and the Arabic name when there is one. */
  name?: string;
  name_ar?: string;
  /** Folder labels the user kept on. */
  gender?: 'male' | 'female';
  country?: string;
  /** This person has tapes to upload in this batch (they join the project when the scan finishes). */
  has_tapes: boolean;
  /** new: library profiles this person may also be; linked as "probably the same person" (at most 4). */
  maybe_same?: string[];
}
/** workspace_id omitted: the library only (no project); the files go to the library's own storage. */
export interface CastIntakeStartInput { workspace_id?: string; batch_id: string; people: CastIntakeStartPerson[] }
export interface CastIntakeStartRow {
  ref: string;
  candidate_id: string | null;
  created: boolean;
  /** added / already_member: now in the project; with_tape: joins when the tape is scanned; refused: see error;
   * library: brought into the library only (no project). */
  project: 'added' | 'already_member' | 'with_tape' | 'refused' | 'not_done' | 'library';
  /** new: how many "probably the same person" links were made. */
  linked?: number;
  error: { code: string; message: string } | null;
}
export interface CastIntakeStartPorts {
  createPerson(person: { name: string; gender: 'male' | 'female' | null }, key: string): Promise<{ candidate_id: string; row_version: number }>;
  /** Profile fields of a new person (name_ar, country_of_residence); best effort. */
  setProfile(candidateId: string, rowVersion: number, fields: { name_ar?: string; country_of_residence?: string }, key: string): Promise<void>;
  addToProject(workspaceId: string, candidateId: string, key: string): Promise<{ already_member: boolean }>;
  /** Link a new profile to the profiles it may also be (probable duplicates); best effort, repeatable. */
  linkMaybeSame?(candidateId: string, otherIds: string[], batchId: string): Promise<{ linked: number }>;
  /** A stable idempotency key (16-200 characters) for one step of one row of one batch. */
  keyFor(batchId: string, ref: string, step: 'create' | 'profile' | 'add'): string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
export function parseCastIntakeStart(raw: unknown): CastIntakeStartInput {
  const fail = (message: string): never => { throw new CastIntakeInputError(message); };
  const text = (value: unknown, what: string, max: number): string | undefined => {
    if (value === undefined || value === null) return undefined;
    if (typeof value !== 'string' || /[\p{Cc}]/u.test(value) || value.trim().length > max) fail(`${what} must be text up to ${max} characters.`);
    return (value as string).trim() || undefined;
  };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('Send {workspace_id, batch_id, people: [...]}.');
  const body = raw as Record<string, unknown>;
  if (Object.keys(body).some(key => !['workspace_id', 'batch_id', 'people'].includes(key))) fail('Only workspace_id, batch_id and people are accepted.');
  if (body.workspace_id !== undefined && (typeof body.workspace_id !== 'string' || !UUID_RE.test(body.workspace_id))) fail('workspace_id must be an id (leave it out to bring people into the library only).');
  if (typeof body.batch_id !== 'string' || !UUID_RE.test(body.batch_id)) fail('batch_id must be an id (make one per folder and reuse it when retrying).');
  if (!Array.isArray(body.people) || !body.people.length) fail('people must list at least one person.');
  if ((body.people as unknown[]).length > CAST_INTAKE_MAX_PEOPLE) fail(`At most ${CAST_INTAKE_MAX_PEOPLE} people per call.`);
  const refs = new Set<string>();
  const people = (body.people as unknown[]).map((item, i): CastIntakeStartPerson => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) fail(`people[${i}] must be an object.`);
    const p = item as Record<string, unknown>;
    if (Object.keys(p).some(key => !['ref', 'action', 'candidate_id', 'name', 'name_ar', 'gender', 'country', 'has_tapes', 'maybe_same'].includes(key))) fail(`people[${i}] has an unknown field.`);
    const ref = text(p.ref, `people[${i}].ref`, 1000); if (!ref) fail(`people[${i}].ref is required.`);
    if (refs.has(ref!)) fail(`people[${i}].ref is listed twice.`); refs.add(ref!);
    if (typeof p.has_tapes !== 'boolean') fail(`people[${i}].has_tapes must be true or false.`);
    if (p.gender !== undefined && p.gender !== null && p.gender !== 'male' && p.gender !== 'female') fail(`people[${i}].gender must be male or female.`);
    const country = text(p.country, `people[${i}].country`, 200);
    if (p.action === 'existing') {
      if (typeof p.candidate_id !== 'string' || !UUID_RE.test(p.candidate_id)) fail(`people[${i}].candidate_id must be an id.`);
      if (p.name !== undefined || p.name_ar !== undefined || p.maybe_same !== undefined) fail(`people[${i}]: name, name_ar and maybe_same are only for new people.`);
      return { ref: ref!, action: 'existing', candidate_id: (p.candidate_id as string).toLowerCase(), has_tapes: p.has_tapes as boolean,
        ...(p.gender ? { gender: p.gender as 'male' | 'female' } : {}), ...(country ? { country } : {}) };
    }
    if (p.action !== 'new') fail(`people[${i}].action must be existing or new.`);
    if (p.candidate_id !== undefined) fail(`people[${i}]: a new person has no candidate_id.`);
    const name = text(p.name, `people[${i}].name`, 200); const nameAr = text(p.name_ar, `people[${i}].name_ar`, 500);
    if (!name) fail(`people[${i}].name is required for a new person.`);
    if (p.maybe_same !== undefined && (!Array.isArray(p.maybe_same) || p.maybe_same.length > MAYBE_SAME_MAX || p.maybe_same.some(id => typeof id !== 'string' || !UUID_RE.test(id))))
      fail(`people[${i}].maybe_same must list at most ${MAYBE_SAME_MAX} profile ids.`);
    const maybeSame = [...new Set(((p.maybe_same ?? []) as string[]).map(id => id.toLowerCase()))];
    return { ref: ref!, action: 'new', name: name!, ...(nameAr ? { name_ar: nameAr } : {}), has_tapes: p.has_tapes as boolean, ...(maybeSame.length ? { maybe_same: maybeSame } : {}),
      ...(p.gender ? { gender: p.gender as 'male' | 'female' } : {}), ...(country ? { country } : {}) };
  });
  return { ...(body.workspace_id ? { workspace_id: (body.workspace_id as string).toLowerCase() } : {}), batch_id: (body.batch_id as string).toLowerCase(), people };
}

function stepError(error: unknown): { code: string; message: string } {
  if (error && typeof error === 'object' && typeof (error as { code?: unknown }).code === 'string')
    return { code: (error as { code: string }).code, message: String((error as { message?: unknown }).message ?? 'Failed.') };
  return { code: 'DEPENDENCY_UNAVAILABLE', message: 'This step could not finish. Run the same start again; finished steps are not repeated.' };
}

/**
 * Create the new people and add those without tapes to the project. Each step has its own idempotency key, so a
 * retry with the same batch_id repeats nothing that finished. One person's failure never stops the others.
 * Existing people's folder labels are not applied here: their facts may be reviewed or typed by staff.
 */
export async function startCastIntake(input: CastIntakeStartInput, ports: CastIntakeStartPorts, parallel = 4): Promise<{ batch_id: string; people: CastIntakeStartRow[] }> {
  const rows: CastIntakeStartRow[] = new Array(input.people.length);
  let next = 0;
  async function one(person: CastIntakeStartPerson): Promise<CastIntakeStartRow> {
    const row: CastIntakeStartRow = { ref: person.ref, candidate_id: person.candidate_id ?? null, created: false, project: 'not_done', error: null };
    try {
      if (person.action === 'new') {
        const made = await ports.createPerson({ name: person.name!, gender: person.gender ?? null }, ports.keyFor(input.batch_id, person.ref, 'create'));
        row.candidate_id = made.candidate_id; row.created = true;
        const fields = { ...(person.name_ar && person.name_ar !== person.name ? { name_ar: person.name_ar } : {}), ...(person.country ? { country_of_residence: person.country } : {}) };
        if (Object.keys(fields).length) {
          try { await ports.setProfile(made.candidate_id, made.row_version, fields, ports.keyFor(input.batch_id, person.ref, 'profile')); }
          catch (error) { row.error = stepError(error); }
        }
        // A wrong guess stays visible as a probable duplicate (Merge / Different person in the library); never blocks.
        if (person.maybe_same?.length && ports.linkMaybeSame) {
          try { row.linked = (await ports.linkMaybeSame(made.candidate_id, person.maybe_same, input.batch_id)).linked; } catch { row.linked = 0; }
        }
      }
      if (!input.workspace_id) { row.project = 'library'; return row; }
      if (person.has_tapes) { row.project = 'with_tape'; return row; }
      try {
        const added = await ports.addToProject(input.workspace_id!, row.candidate_id!, ports.keyFor(input.batch_id, person.ref, 'add'));
        row.project = added.already_member ? 'already_member' : 'added';
      } catch (error) { row.project = 'refused'; row.error = stepError(error); }
    } catch (error) { row.error = stepError(error); }
    return row;
  }
  await Promise.all(Array.from({ length: Math.min(parallel, input.people.length) }, async () => {
    while (next < input.people.length) { const i = next++; rows[i] = await one(input.people[i]!); }
  }));
  return { batch_id: input.batch_id, people: rows };
}

// ---------------------------------------------------------------------------------------------------------------
// Claude's local folders (c18 phase 4): the listing Claude's cast-folder script hands over with a ticket
// ---------------------------------------------------------------------------------------------------------------

/** A photo the script has already turned into the JPEG original and thumbnail that will be uploaded. */
export interface PreparedPhoto { size_bytes: number; sha256: string; width: number; height: number; thumb_size_bytes: number; thumb_sha256: string; thumb_width: number; thumb_height: number }
export interface CastIntakeListing { files: CastIntakeFile[]; photos: Record<string, PreparedPhoto>; tool: string | null }

/** The script's listing: the same files as a check, plus each prepared photo keyed by its path. Untrusted input. */
export function parseCastIntakeListing(raw: unknown): CastIntakeListing {
  const fail = (message: string): never => { throw new CastIntakeInputError(message); };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) fail('Send the listing as {files, photos}.');
  const body = raw as Record<string, unknown>;
  if (Object.keys(body).some(key => !['version', 'files', 'photos', 'tool'].includes(key))) fail('Only version, files, photos and tool are accepted.');
  if (body.version !== undefined && body.version !== 1) fail('This listing version is not supported. Update the cast-folder script.');
  if (body.tool !== undefined && (typeof body.tool !== 'string' || body.tool.length > 100 || /[\p{Cc}]/u.test(body.tool))) fail('tool must be a short name.');
  const { files } = parseCastIntakeCheck({ files: body.files });
  const kinds = new Map(files.map(f => [f.path, fileKind(f.path.split('/').at(-1)!)]));
  const photos: Record<string, PreparedPhoto> = {};
  if (body.photos !== undefined) {
    if (!body.photos || typeof body.photos !== 'object' || Array.isArray(body.photos)) fail('photos must map a photo path to its prepared JPEGs.');
    const int = (value: unknown, max: number) => Number.isSafeInteger(value) && (value as number) >= 1 && (value as number) <= max;
    for (const [rawPath, value] of Object.entries(body.photos as Record<string, unknown>)) {
      let path = ''; try { path = cleanPath(rawPath); } catch { fail(`photos: ${rawPath.slice(0, 80)} is not a relative path.`); }
      if (kinds.get(path) !== 'photo') fail(`photos: ${path.slice(0, 80)} is not a photo in files.`);
      if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`photos[${path.slice(0, 80)}] must be an object.`);
      const p = value as Record<string, unknown>;
      const keys = ['size_bytes', 'sha256', 'width', 'height', 'thumb_size_bytes', 'thumb_sha256', 'thumb_width', 'thumb_height'];
      if (Object.keys(p).sort().join() !== [...keys].sort().join()) fail(`photos[${path.slice(0, 80)}] needs exactly ${keys.join(', ')}.`);
      if (!int(p.size_bytes, 5242880) || !int(p.width, 4096) || !int(p.height, 4096) || !int(p.thumb_size_bytes, 1048576) || !int(p.thumb_width, 1024) || !int(p.thumb_height, 1024)
        || typeof p.sha256 !== 'string' || !HEX64.test(p.sha256) || typeof p.thumb_sha256 !== 'string' || !HEX64.test(p.thumb_sha256))
        fail(`photos[${path.slice(0, 80)}]: the JPEG must be at most 5 MB and 4096 px, the thumbnail at most 1 MB and 1024 px, with lower-case hex sha256.`);
      photos[path] = p as unknown as PreparedPhoto;
    }
  }
  return { files, photos, tool: typeof body.tool === 'string' ? body.tool : null };
}
