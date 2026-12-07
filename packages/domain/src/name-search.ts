/** Package F: one name search for the Cast Library, the slide add-cast picker and Claude's find_people.
 *
 * The database ranks results (eps.name_search_* functions and eps.candidate_name_keys, migration wp_f_smart_search);
 * this module is the same rules in TypeScript. The web app uses it to show why a row matched (the highlighted part).
 * tests/fixtures/name-search-cases.json keeps the two implementations equal: tests/domain/name-search.test.ts checks
 * this module against it and tests/db/wp-f/smart-search.sql checks the database against the same cases.
 *
 *  1. normaliseName: Unicode NFKD, lower case, accents and Arabic diacritics (tashkeel), tatweel and standalone hamza
 *     removed; hamza seats fold to their base letter (أ إ آ → ا, ؤ → و, ئ → ي), ٱ → ا, ى → ي, ة → ه, ک ی → ك ي;
 *     Arabic-Indic digits → 0–9; apostrophes dropped; anything else that is not a letter or digit → one space.
 *  2. nameTokens: words. "Abdel Rahman", "Abdelrahman", "عبد الرحمن" and "عبدالرحمن" all give abd + rahman (or the
 *     Arabic equivalent); lone particles (al, el, ul, il, ال) are dropped. tokenVariants adds each word without an
 *     al-/el-/ال prefix ("Elsayed" → also "sayed").
 *  3. nameSkeleton: the cross-script "sounds like" key. Letters fold into consonant classes shared by both scripts
 *     (ح ه h → h, خ kh 5 → x, ش sh ch → s, ت ث ط th 6 → t, ق ك q c k → k, ج j g → j, غ gh 8 → g, ز ذ ظ z → z, س ص 9 → s,
 *     د ض dh → d, ف f v ph → f, ب b p → b); vowels and a non-initial w/y (و ي) are dropped; a final h and a leading
 *     article (al-, el-, ال) are dropped. Mohamed, Muhammad, Mohammed, Mo7amed and محمد all give "mhmd"; Youssef,
 *     Yusuf and يوسف give "ysf". Known overlap: Mahmoud / محمود also give "mhmd" (they rank as "sounds like").
 *  4. Tiers (lower ranks first): 0 exact name or casting ID; 1 starts with (the whole name, or every typed word starts
 *     a name word); 2 contains (name or casting ID); 3 sounds like (every typed word's skeleton starts a name word's
 *     skeleton, or equals it when under three classes; aliases included; typed numbers must still start a word); 4 one typo (a skeleton one edit away). The database adds tier 5 for matches in
 *     other profile text (city, tags…), which the Library has always searched. */

const MARK = /[̀-ًͯ-ٰٟـء]/u;
const APOSTROPHE = /['’‘`ʿʾ]/u;
const LETTER = /[a-z0-9ء-ي]/u;
/** One-to-one folds (the database uses translate() with the same strings). */
export const NAME_FOLD_FROM = 'ٱىةکیøłđıß٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹';
export const NAME_FOLD_TO = 'ايهكيoldis01234567890123456789';
const FOLD = new Map([...NAME_FOLD_FROM].map((char, i) => [char, [...NAME_FOLD_TO][i]]));

/** The normalised text plus, per normalised character, the index of the original character it came from. */
export function normaliseWithMap(text: string): { text: string; map: number[] } {
  let out = ''; const map: number[] = []; let index = 0;
  for (const char of text) {
    for (const raw of char.normalize('NFKD').toLowerCase()) {
      if (APOSTROPHE.test(raw) || MARK.test(raw)) continue;
      const part = FOLD.get(raw) ?? raw;
      const kept = LETTER.test(part) ? part : ' ';
      if (kept === ' ' && (out === '' || out.endsWith(' '))) continue;
      out += kept; map.push(index);
    }
    index += char.length;
  }
  if (out.endsWith(' ')) { out = out.slice(0, -1); map.pop(); }
  return { text: out, map };
}

export function normaliseName(text: string | null | undefined): string {
  return text ? normaliseWithMap(text).text : '';
}

const PARTICLES = new Set(['al', 'el', 'ul', 'il', 'ال']);

/** Words of a normalised name, with the abd + rest split and lone particles dropped. */
export function nameTokens(normalised: string): string[] {
  const out: string[] = [];
  for (const word of normalised.split(' ')) {
    if (!word || PARTICLES.has(word)) continue;
    if (/^abd(?:el|ul|al|il)$/u.test(word)) { out.push('abd'); continue; }
    const latin = /^abd(?:el|ul|al|il)?([a-z]{3,})$/u.exec(word);
    const arabic = /^عبد(?:ال)?([ء-ي]{3,})$/u.exec(word);
    // "Abdullah" / "عبدالله" stay one word: the rest would be lah / الله, not a name of its own.
    if (latin && !/^[aeiu]?l?lah?$/u.test(latin[1])) out.push('abd', latin[1]);
    else if (arabic && !/^(?:ا)?ل?له$/u.test(arabic[1])) out.push('عبد', arabic[1]);
    // "Abd Allah" / "عبد الله" are Abdullah: one word.
    else if (/^(?:allah|ullah|alla|ulla)$/u.test(word) && out.at(-1) === 'abd') out[out.length - 1] = `abd${word}`;
    else if (/^(?:الله|لله)$/u.test(word) && out.at(-1) === 'عبد') out[out.length - 1] = `عبد${word}`;
    else out.push(word);
  }
  return out;
}

/** Each token plus its form without an al-/el- prefix (four letters left) or ال prefix (three letters left). */
export function tokenVariants(tokens: readonly string[]): string[] {
  const out = new Set(tokens);
  for (const token of tokens) {
    const latin = /^(?:al|el)([a-z]{4,})$/u.exec(token); if (latin) out.add(latin[1]);
    const arabic = /^ال([ء-ي]{3,})$/u.exec(token); if (arabic) out.add(arabic[1]);
  }
  return [...out];
}

/** Arabic letters → consonant class ('-' = vowel). The database uses translate() with these strings. */
export const SKELETON_ARABIC_FROM = 'اعبتثجحخدذرزسشصضطظغفقكلمنهوي';
export const SKELETON_ARABIC_TO = '--bttjhxdzrzsssdtzgfkklmnhwy';
/** Latin (after the digraphs kh→x gh→G sh→s ch→s th→t dh→d ph→f ck→k) → class. Arabizi digits included. */
export const SKELETON_LATIN_FROM = 'aeioubcdfghjklmnpqrstvwxyzG23456789';
export const SKELETON_LATIN_TO = '-----bkdfjhjklmnbkrstfwxyzg---xthgs';
const ARABIC_CLASS = new Map([...SKELETON_ARABIC_FROM].map((c, i) => [c, SKELETON_ARABIC_TO[i]]));
const LATIN_CLASS = new Map([...SKELETON_LATIN_FROM].map((c, i) => [c, SKELETON_LATIN_TO[i]]));
export const SKELETON_DIGRAPHS: ReadonlyArray<readonly [string, string]> = [['kh', 'x'], ['gh', 'G'], ['sh', 's'], ['ch', 's'], ['th', 't'], ['dh', 'd'], ['ph', 'f'], ['ck', 'k']];

/** Consonant-class key of one token ('' when it has none, or is digits only). Repeats collapse only when the letters
 * are side by side in Latin script (Muhammad's mm, Youssef's ss); Arabic writes a doubled consonant once (with
 * shadda), so two equal Arabic letters in a row are two sounds (ممدوح = Mamdouh). لله is the one written double. */
export function nameSkeleton(token: string): string {
  if (!token || /^[0-9]+$/u.test(token)) return '';
  const arabic = /[ء-ي]/u.test(token);
  // The article never counts: "Elsayed" and "السيد" sound like "Sayed", "الرحمن" like "Rahman".
  let source = arabic
    ? token.replace(/^ال(?=[ء-ي]{3,}$)/u, '').replaceAll('لله', 'له')
    : token.replace(/^(?:al|el)(?=[a-z]{4,}$)/u, '');
  if (!arabic) for (const [pair, replacement] of SKELETON_DIGRAPHS) source = source.replaceAll(pair, replacement);
  let out = ''; let previous = '-'; let first = true;
  for (const char of source) {
    let cls = (arabic ? ARABIC_CLASS.get(char) : LATIN_CLASS.get(char)) ?? '-';
    if ((cls === 'w' || cls === 'y') && !first) cls = '-';
    first = false;
    if (cls !== '-' && (arabic || cls !== previous)) out += cls;
    previous = cls;
  }
  if (out.length > 1 && out.endsWith('h')) out = out.slice(0, -1);
  return out;
}

/** The skeleton with one class removed, at each position (none for skeletons under three classes). */
export function skeletonDeletes(skeleton: string): string[] {
  if (skeleton.length < 3) return [];
  return [...skeleton].map((_, i) => skeleton.slice(0, i) + skeleton.slice(i + 1));
}

/** One-typo keys of a stored skeleton: s:<skeleton> (three classes or more), d:<one class removed> (five or more, so
 * a query missing one class matches; shorter keys would join distinct names such as Ahmed hmd and Mohamed mhmd) and p:<position>:<one class removed> (equal keys from both sides = one class
 * swapped at that position). typoQueryKeys are the mirror image, so the two sets overlap only at one edit. */
export function typoStoredKeys(skeleton: string): string[] {
  if (skeleton.length < 3) return [];
  const deletes = skeletonDeletes(skeleton);
  return [`s:${skeleton}`, ...(skeleton.length >= 5 ? deletes.map(d => `d:${d}`) : []), ...deletes.map((d, i) => `p:${i}:${d}`)];
}
export function typoQueryKeys(skeleton: string): string[] {
  if (skeleton.length < 3) return [];
  const deletes = skeletonDeletes(skeleton);
  return [`d:${skeleton}`, ...(skeleton.length >= 5 ? deletes.map(d => `s:${d}`) : []), ...deletes.map((d, i) => `p:${i}:${d}`)];
}

/** Built-in aliases between skeletons that sound-alike folding cannot join (short and foreign forms). The database
 * table eps.name_search_aliases starts with these rows; staff can add more there. */
export const NAME_SEARCH_ALIASES: ReadonlyArray<readonly [alias: string, canonical: string]> = [
  ['mhd', 'mhmd'], ['jsf', 'ysf'], ['bjrhm', 'brhm'], ['brm', 'brhm'], ['jsmn', 'ysmn'], ['mrm', 'mrym'],
];

export function nameSkeletonAlias(skeleton: string, aliases: ReadonlyArray<readonly [string, string]> = NAME_SEARCH_ALIASES): string | null {
  for (const [alias, canonical] of aliases) if (alias === skeleton) return canonical;
  return null;
}

/** Search keys stored per person (eps.candidate_name_keys has the same columns). */
export interface NameKeys {
  full: string[];             // normalised whole names (English, Arabic)
  prefixes: string[];         // every prefix of every token and variant
  skeletonPrefixes: string[]; // every prefix (three classes or more) of every skeleton and alias, and each whole one as =<skeleton>
  typo: string[];             // typoStoredKeys of every skeleton and alias
  castingId: string;          // normalised casting ID
}

/** How a typed sound key is looked up: three classes or more match the start of a word's key, shorter ones only a whole
 * word ("Sara" finds Sarah, not Serena or Shared). */
export function skeletonLookup(skeleton: string): string {
  return skeleton.length >= 3 ? skeleton : `=${skeleton}`;
}

function addSkeleton(skeleton: string, prefixes: Set<string>, typo: Set<string>) {
  prefixes.add(`=${skeleton}`);
  for (let n = 3; n <= skeleton.length; n++) prefixes.add(skeleton.slice(0, n));
  for (const key of typoStoredKeys(skeleton)) typo.add(key);
}

export function nameKeys(name: string | null, nameAr: string | null, castingId: string | null, aliases = NAME_SEARCH_ALIASES): NameKeys {
  const full = [...new Set([normaliseName(name), normaliseName(nameAr)].filter(Boolean))];
  const tokens = tokenVariants(full.flatMap(nameTokens));
  const prefixes = new Set<string>(); const skelPrefixes = new Set<string>(); const typo = new Set<string>();
  for (const token of tokens) {
    for (let n = 1; n <= token.length; n++) prefixes.add(token.slice(0, n));
    const skeleton = nameSkeleton(token); if (!skeleton) continue;
    addSkeleton(skeleton, skelPrefixes, typo);
    const alias = nameSkeletonAlias(skeleton, aliases); if (alias) addSkeleton(alias, skelPrefixes, typo);
  }
  const sorted = (set: Set<string>) => [...set].sort();
  return { full, prefixes: sorted(prefixes), skeletonPrefixes: sorted(skelPrefixes), typo: sorted(typo), castingId: normaliseName(castingId) };
}

export type NameMatchTier = 0 | 1 | 2 | 3 | 4;
export const NAME_MATCH_LABEL: Record<NameMatchTier, string> = { 0: 'Exact match', 1: 'Starts with', 2: 'Contains', 3: 'Sounds like', 4: 'Similar spelling' };

/** bare = typed words without a sound key (numbers): a sound or spelling match still needs each to start a name word. */
export interface NameQuery { text: string; tokens: string[]; skeletons: string[]; bare: string[]; }

export function nameQuery(q: string): NameQuery {
  const text = normaliseName(q);
  const tokens = nameTokens(text);
  return { text, tokens, skeletons: tokens.map(nameSkeleton).filter(Boolean), bare: tokens.filter(token => !nameSkeleton(token)) };
}

type Aliases = ReadonlyArray<readonly [string, string]>;
function skeletonSounds(s: string, keys: NameKeys, aliases: Aliases): boolean {
  const alias = nameSkeletonAlias(s, aliases);
  return keys.skeletonPrefixes.includes(skeletonLookup(s)) || (alias !== null && keys.skeletonPrefixes.includes(skeletonLookup(alias)));
}
function skeletonClose(s: string, keys: NameKeys, aliases: Aliases): boolean {
  return skeletonSounds(s, keys, aliases) || typoQueryKeys(s).some(key => keys.typo.includes(key));
}

/** Best tier for a person's name / casting ID, or null when neither matches (other profile text may still match). */
export function nameMatchTier(query: NameQuery, keys: NameKeys, aliases: Aliases = NAME_SEARCH_ALIASES): NameMatchTier | null {
  if (!query.text) return null;
  const id = keys.castingId;
  if (keys.full.includes(query.text) || id === query.text) return 0;
  if (keys.full.some(value => value.startsWith(query.text)) || (query.tokens.length > 0 && query.tokens.every(t => keys.prefixes.includes(t)))) return 1;
  if (keys.full.some(value => value.includes(query.text)) || (id !== '' && id.includes(query.text))) return 2;
  if (!query.skeletons.length || !query.bare.every(t => keys.prefixes.includes(t))) return null;
  if (query.skeletons.every(s => skeletonSounds(s, keys, aliases))) return 3;
  if (query.skeletons.some(s => s.length >= 3) && query.skeletons.every(s => skeletonClose(s, keys, aliases))) return 4;
  return null;
}

export interface NameMatchExplanation { tier: NameMatchTier; label: string; field: 'name' | 'name_ar' | 'casting_id'; ranges: [start: number, end: number][]; }

/** Why a row matched, with ranges in the ORIGINAL text to highlight; null when neither name nor casting ID matches. */
export function explainNameMatch(q: string, person: { name: string | null; name_ar?: string | null; casting_id?: string | null }): NameMatchExplanation | null {
  const query = nameQuery(q);
  if (!query.text) return null;
  let best: NameMatchExplanation | null = null;
  for (const [field, value] of [['name', person.name ?? null], ['name_ar', person.name_ar ?? null]] as const) {
    if (!value) continue;
    const tier = nameMatchTier(query, nameKeys(value, null, null));
    if (tier === null || (best && best.tier <= tier)) continue;
    best = { tier, label: NAME_MATCH_LABEL[tier], field, ranges: highlightRanges(value, query, tier) };
  }
  const id = normaliseWithMap(person.casting_id ?? ''); const at = id.text ? id.text.indexOf(query.text) : -1;
  if (at >= 0) {
    const tier: NameMatchTier = id.text === query.text ? 0 : 2;
    if (!best || tier < best.tier) best = { tier, label: NAME_MATCH_LABEL[tier], field: 'casting_id', ranges: [[id.map[at], id.map[at + query.text.length - 1] + 1]] };
  }
  return best;
}

const TRAILING_MARK = /[̀-ًͯ-ٰٟـ\udc00-\udfff]/u;

function highlightRanges(original: string, query: NameQuery, tier: NameMatchTier): [number, number][] {
  const { text, map } = normaliseWithMap(original);
  const span = (start: number, end: number): [number, number] => {
    let to = map[end - 1] + 1;
    while (to < original.length && TRAILING_MARK.test(original[to])) to++;
    return [map[start], to];
  };
  if (tier <= 2) { const at = text.indexOf(query.text); if (at >= 0) return [span(at, at + query.text.length)]; }
  // Word by word: highlight each whole word a typed word starts, sounds like or (tier 4) nearly spells.
  const out: [number, number][] = []; let start = 0;
  for (const word of text.split(' ')) {
    const tokens = tokenVariants(nameTokens(word)); const keys = nameKeys(word, null, null);
    const hit = query.tokens.some(t => tokens.some(token => token.startsWith(t)))
      || (tier >= 3 && query.skeletons.some(s => tier >= 4 ? skeletonClose(s, keys, NAME_SEARCH_ALIASES) : skeletonSounds(s, keys, NAME_SEARCH_ALIASES)));
    if (hit && word) out.push(span(start, start + word.length));
    start += word.length + 1;
  }
  return out;
}
