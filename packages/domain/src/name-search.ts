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

/* ── c17: scored name match (migration m77, eps.name_match_*) ────────────────────────────────────────────────────────
 * The database scores every name match 0–1 and says how sure it is; these functions are the same rules, checked
 * against the database on the shared cases (name-search-cases.json "scores").
 *
 *  1. nameMatchFold: a same-script spelling fold. Latin: ou/oo → u, ee/ei/ie → i, aa → a, ph → f, q → k, ck → k, then
 *     e → i, o → u, y → i, doubled letters once, a final h dropped (4+ letters). Arabic: ة → ه, ى ئ → ي, ؤ → و, doubled
 *     letters once. Never one consonant for another, so Mohamed and Mahmoud stay apart.
 *  2. nameMatchWord(typed, stored): 1 exact (also without al-/el-/ال), 0.95 same fold, 0.95·r when the vowel-weighted
 *     edit similarity r ≥ 0.88 (strong); 0.8 when the stored word starts with the typed word (3+ letters); 0.8·r when
 *     r ≥ 0.7; 0.4 for a 1–2 letter initial; 0.6 across scripts when the consonant keys are equal (sounds like).
 *  3. nameMatchAlign: typed words against a name's words — 0.55 × best pairs (any order) + 0.2 × pairs in order
 *     + 0.15 × the first typed word against the first name word + 0.1 × trigram overlap, minus 0.02 per extra name word
 *     (at most 0.08), 0.03 per skipped word between matches, 0.1 when every word matched but out of order; 1 for the
 *     exact full name.
 *  4. A result is "matched" (safe to use without a person checking) only when every typed word matched strongly, in
 *     order from the first name word, with score ≥ 0.85, and no other person matching every word scores within 0.24
 *     (see public.eps_search_candidates); "check" when the score is ≥ 0.45; otherwise "not_found". */

const ARABIC_LETTER = /[ء-ي]/u;
const isArabic = (text: string) => ARABIC_LETTER.test(text);

export function nameMatchBare(token: string): string {
  if (/^(?:al|el)[a-z]{4,}$/u.test(token)) return token.slice(2);
  if (/^ال[ء-ي]{3,}$/u.test(token)) return token.slice(2);
  return token;
}

export function nameMatchFold(token: string): string {
  if (isArabic(token)) return token.replace(/[ةىئؤ]/gu, c => ({ 'ة': 'ه', 'ى': 'ي', 'ئ': 'ي', 'ؤ': 'و' })[c]!).replace(/([^0-9٠-٩])\1+/gu, '$1');
  let k = token;
  for (const [from, to] of [['ou', 'u'], ['oo', 'u'], ['ee', 'i'], ['ei', 'i'], ['ie', 'i'], ['aa', 'a'], ['ph', 'f'], ['q', 'k'], ['ck', 'k']]) k = k.split(from).join(to);
  k = k.replace(/[eoy]/gu, c => ({ e: 'i', o: 'u', y: 'i' })[c]!).replace(/([^0-9٠-٩])\1+/gu, '$1');
  if (k.length > 3 && k.endsWith('h')) k = k.slice(0, -1);
  return k;
}

/** Edit cost: vowel substitution 0.5, vowel insert/delete 0.75, anything else 1 (vowels a i u after the fold; ا و ي). */
export function nameMatchWlev(a: string, b: string): number {
  if (a === b) return 0;
  const vowels = isArabic(a) || isArabic(b) ? 'اوي' : 'aiu';
  const A = [...a]; const B = [...b];
  const ins = B.map(c => (vowels.includes(c) ? 0.75 : 1));
  let prev = [0]; for (let j = 0; j < B.length; j++) prev.push(prev[j] + ins[j]);
  for (const ca of A) {
    const del = vowels.includes(ca) ? 0.75 : 1;
    const cur = [prev[0] + del];
    for (let j = 1; j <= B.length; j++) {
      const sub = ca === B[j - 1] ? 0 : del === 0.75 && ins[j - 1] === 0.75 ? 0.5 : 1;
      cur.push(Math.min(prev[j - 1] + sub, prev[j] + del, cur[j - 1] + ins[j - 1]));
    }
    prev = cur;
  }
  return prev[B.length];
}

export type NameWordKind = 'exact' | 'spelling' | 'prefix' | 'initial' | 'sounds';
export interface NameWordMatch { sim: number; kind: NameWordKind | null; strong: boolean }

/** A typed word against a stored word (both from nameTokens); consonant keys are used only across scripts. */
export function nameMatchWord(a: string, b: string, skA: string | null = nameSkeleton(a), skB: string | null = nameSkeleton(b)): NameWordMatch {
  const none: NameWordMatch = { sim: 0, kind: null, strong: false };
  if (!a || !b) return none;
  if (a === b || nameMatchBare(a) === nameMatchBare(b)) return { sim: 1, kind: 'exact', strong: true };
  if (isArabic(a) !== isArabic(b)) return skA && skA === skB && skA.length >= 2 ? { sim: 0.6, kind: 'sounds', strong: false } : none;
  const ka = nameMatchFold(nameMatchBare(a)); const kb = nameMatchFold(nameMatchBare(b));
  if (ka === kb) return { sim: 0.95, kind: 'spelling', strong: true };
  if ([...a].length <= 2) return b.startsWith(a) ? { sim: 0.4, kind: 'initial', strong: false } : none;
  const la = [...ka].length; const lb = [...kb].length; const lmax = Math.max(la, lb);
  // Each letter of length difference costs at least 0.75: a gap this large can never reach 0.7 (integer test, as in SQL).
  const r = Math.abs(la - lb) * 75 > 30 * lmax ? 0 : 1 - nameMatchWlev(ka, kb) / lmax;
  if (r >= 0.88) return { sim: 0.95 * r, kind: 'spelling', strong: true };
  if ([...a].length >= 3 && b.startsWith(a)) return { sim: 0.8, kind: 'prefix', strong: false };
  if (r >= 0.7) return { sim: 0.8 * r, kind: 'spelling', strong: false };
  return none;
}

/** Trigram set as pg_trgm builds it for a normalised name: each word padded "  w ". */
export function nameMatchTrigrams(text: string): Set<string> {
  const out = new Set<string>();
  for (const word of text.split(' ')) {
    if (!word) continue;
    const w = [...`  ${word} `];
    for (let i = 0; i + 3 <= w.length; i++) out.add(w.slice(i, i + 3).join(''));
  }
  return out;
}

export function nameMatchJaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let common = 0; for (const t of a) if (b.has(t)) common++;
  return common / (a.size + b.size - common);
}

export interface NameAlignment {
  score: number; missing: number; strong: boolean; firstStrong: boolean; inOrder: boolean; prefix: boolean; exactFull: boolean; usedKinds: NameWordKind[];
}

/** n typed words against m name words; cells[i][j] = nameMatchWord(typed i, name word j). */
export function nameMatchAlign(cells: NameWordMatch[][], tri: number, same: boolean): NameAlignment {
  const n = cells.length; const m = n ? cells[0].length : 0;
  const out: NameAlignment = { score: 0, missing: n, strong: false, firstStrong: false, inOrder: false, prefix: false, exactFull: false, usedKinds: [] };
  if (!n || !m) return out;
  const d = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) d[i][j] = Math.max(d[i - 1][j], d[i][j - 1], d[i - 1][j - 1] + cells[i - 1][j - 1].sim);
  const ordered = d[n][m] / n;
  // Greedy best pairs: highest similarity first; ties in reading order (earlier typed word, then earlier name word).
  const ui = new Array<boolean>(n).fill(false); const uj = new Array<boolean>(m).fill(false); const used = new Array<number>(n).fill(-1);
  let total = 0; let count = 0;
  for (;;) {
    let best = 0; let bi = -1; let bj = -1;
    for (let i = 0; i < n; i++) {
      if (ui[i]) continue;
      for (let j = 0; j < m; j++) {
        if (uj[j]) continue;
        const s = cells[i][j].sim;
        if (s > best) { best = s; bi = i; bj = j; }
      }
    }
    if (bi < 0) break;
    ui[bi] = true; uj[bj] = true; used[bi] = bj; total += best; count++;
    const kind = cells[bi][bj].kind; if (kind && !out.usedKinds.includes(kind)) out.usedKinds.push(kind);
  }
  out.missing = n - count; const extra = m - count; let gaps = 0;
  if (out.missing === 0) {
    out.strong = used.every((j, i) => cells[i][j].strong);
    out.inOrder = used.every((j, i) => i === n - 1 || j < used[i + 1]);
    out.prefix = out.inOrder && used.every((j, i) => j === i);
    if (out.inOrder) gaps = used[n - 1] - used[0] + 1 - n;
    out.exactFull = out.prefix && m === n && used.every((_, i) => cells[i][i].kind === 'exact');
  }
  out.firstStrong = cells[0][0].strong;
  let score = 0.55 * total / n + 0.2 * ordered + 0.15 * cells[0][0].sim + 0.10 * tri - Math.min(0.08, 0.02 * extra) - 0.03 * gaps - (out.missing === 0 && !out.inOrder ? 0.1 : 0);
  if (out.exactFull || same) { score = 1; out.exactFull = true; }
  out.score = Math.max(0, Math.min(1, score));
  return out;
}

export type NameMatchReason = 'exact' | 'alias' | 'spelling' | 'arabic' | 'sounds_like' | 'casting_id' | 'text';
export type NameMatchConfidence = 'matched' | 'check' | 'not_found';
/** The match object every name-search result carries (public.eps_search_candidates, find_people, search-batch). */
export interface NameMatch { tier: number; score: number; reason: NameMatchReason; duplicate_group: string | null; confidence: NameMatchConfidence }

export interface NamePersonScore extends NameAlignment { variant: 'en' | 'ar'; reason: NameMatchReason | null }

/** Best alignment of a typed name against a person's name and Arabic name (English wins a tie), with the reason the
 *  database gives when every typed word matched. */
export function nameMatchPerson(q: string, person: { name: string | null; name_ar?: string | null }): NamePersonScore | null {
  const qText = normaliseName(q); const typed = nameTokens(qText); if (!typed.length) return null;
  const qTri = nameMatchTrigrams(qText); const typedSk = typed.map(nameSkeleton);
  let best: NamePersonScore | null = null;
  for (const [variant, value] of [['en', person.name ?? null], ['ar', person.name_ar ?? null]] as const) {
    const text = normaliseName(value); const words = nameTokens(text); if (!words.length) continue;
    const wordSk = words.map(nameSkeleton);
    const cells = typed.map((t, i) => words.map((w, j) => nameMatchWord(t, w, typedSk[i], wordSk[j])));
    const a = nameMatchAlign(cells, nameMatchJaccard(qTri, nameMatchTrigrams(text)), qText === text);
    if (!best || a.score > best.score) {
      const reason: NameMatchReason | null = a.missing > 0 ? null : variant === 'ar' && isArabic(qText) ? 'arabic'
        : a.usedKinds.includes('sounds') ? 'sounds_like' : a.usedKinds.includes('spelling') ? 'spelling' : 'exact';
      best = { ...a, variant, reason };
    }
  }
  return best;
}

/** Whether a scored result may be "matched" on its own merits (competitors are checked in the database). */
export function nameMatchConfidentAlone(a: NameAlignment, tier: number): boolean {
  return tier < 5 && a.strong && a.firstStrong && (a.exactFull || a.prefix) && a.score >= 0.85;
}
