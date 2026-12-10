/** The only layout the app offers: Everyone Film Editorial 1.4.7 — 1.4.6 with Option / Main / Backup printed in the Final
 * lane only (the portrait takes the freed label row in Selection and Shortlist) and short, smaller names (first + last
 * word; owner 2026-12-10). 1.4.6 is 1.4.5 (one slide per slot holding everyone on it, Copy
 * title slides before grouped slides) with the fixed-gap slot grid (owner decision 2026-12-07: one row up to four people,
 * two rows up to twelve, the same 6-unit gap and a small size change only). New series use it once it is the Studio
 * default; series and saved versions made with earlier templates keep them and stay readable. */
export const CURRENT_TEMPLATE = '1.4.7';
/** The slide editor draws the working draft in the current template. */
export const EDITOR_TEMPLATE = CURRENT_TEMPLATE;
/** Whether saved versions print copies (1.4.5 and later). */
export const copiesPrint = () => GENERATION_TEMPLATES.some(version => version === '1.4.5' || version === '1.4.6' || version === '1.4.7');
export const isCurrentTemplate = (version: string | null | undefined) => version === CURRENT_TEMPLATE;
/** Series that can still generate new versions: 1.4.5 (series made before 1.4.6), 1.4.6 (series made before 1.4.7) and 1.4.7.
 * Earlier series stay readable (no conversion). */
export const GENERATION_TEMPLATES: readonly string[] = ['1.4.5', '1.4.6', '1.4.7'];
/** Templates that draw the agency logo (lower left on the cover). */
export const drawsAgencyLogo = (version: string | null | undefined) => version === '1.4.2' || version === '1.4.3' || version === '1.4.4' || version === '1.4.5' || version === '1.4.6' || version === '1.4.7';
export const isGenerationTemplate = (version: string | null | undefined) => typeof version === 'string' && GENERATION_TEMPLATES.includes(version);
/** Templates whose pages are the Floward portrait layout (archive photos, scenes, notes). */
export const isPortraitTemplate = (version: string | null | undefined) => version === '1.4.7' || version === '1.4.6' || version === '1.4.5' || version === '1.4.4' || version === '1.4.3' || version === '1.4.2' || version === '1.4.1' || version === '1.4.0';
/** Display names for registered presentation templates. */
export const templateName = (version: string) => version === '1.4.7' ? 'Everyone Film Editorial 1.4.7' : version === '1.4.6' ? 'Everyone Film Editorial 1.4.6' : version === '1.4.5' ? 'Everyone Film Editorial 1.4.5' : version === '1.4.4' ? 'Everyone Film Editorial 1.4.4'
  : version === '1.4.3' ? 'Everyone Film Editorial 1.4.3 (earlier layout)'
  : version === '1.4.2' ? 'Everyone Film Editorial 1.4.2'
  : version === '1.4.1' ? 'Everyone Film Editorial 1.4.1 (no agency logo)'
  : version === '1.4.0' ? 'Everyone Film Editorial 1.4.0 (no captions)'
  : version === '1.3.0' ? 'Everyone Film Editorial 1.3.0 (earlier template)'
  : version === '1.2.0' ? 'Everyone Film Editorial 1.2.0 (earlier template)' : `Everyone Casting ${version} (earlier template)`;
export const isEditorialVersion = (version: string): version is '1.2.0' | '1.3.0' | '1.4.0' | '1.4.1' | '1.4.2' | '1.4.3' | '1.4.4' | '1.4.5' | '1.4.6' | '1.4.7' => version === '1.2.0' || version === '1.3.0' || version === '1.4.0' || version === '1.4.1' || version === '1.4.2' || version === '1.4.3' || version === '1.4.4' || version === '1.4.5' || version === '1.4.6' || version === '1.4.7';
