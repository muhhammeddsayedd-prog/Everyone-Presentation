/** The only layout the app offers (owner decision 2026-12-04): Everyone Film Editorial 1.4.5 — the 1.4.4 grid (one slide
 * per slot holding everyone on it) plus Copy title slides before grouped slides. New series use it; series and saved
 * versions made with earlier templates keep them and stay readable, and new versions are made in a 1.4.5 series. */
export const CURRENT_TEMPLATE = '1.4.5';
/** The slide editor draws the working draft in the current template. */
export const EDITOR_TEMPLATE = CURRENT_TEMPLATE;
/** Whether saved versions print copies (the generation template is 1.4.5). */
export const copiesPrint = () => GENERATION_TEMPLATES.includes('1.4.5');
export const isCurrentTemplate = (version: string | null | undefined) => version === CURRENT_TEMPLATE;
/** Series that can still generate new versions: 1.4.5 only. Earlier series stay readable (no conversion). */
export const GENERATION_TEMPLATES: readonly string[] = ['1.4.5'];
/** Templates that draw the agency logo (lower left on the cover). */
export const drawsAgencyLogo = (version: string | null | undefined) => version === '1.4.2' || version === '1.4.3' || version === '1.4.4' || version === '1.4.5';
export const isGenerationTemplate = (version: string | null | undefined) => typeof version === 'string' && GENERATION_TEMPLATES.includes(version);
/** Templates whose pages are the Floward portrait layout (archive photos, scenes, notes). */
export const isPortraitTemplate = (version: string | null | undefined) => version === '1.4.5' || version === '1.4.4' || version === '1.4.3' || version === '1.4.2' || version === '1.4.1' || version === '1.4.0';
/** Display names for registered presentation templates. */
export const templateName = (version: string) => version === '1.4.5' ? 'Everyone Film Editorial 1.4.5' : version === '1.4.4' ? 'Everyone Film Editorial 1.4.4'
  : version === '1.4.3' ? 'Everyone Film Editorial 1.4.3 (earlier layout)'
  : version === '1.4.2' ? 'Everyone Film Editorial 1.4.2'
  : version === '1.4.1' ? 'Everyone Film Editorial 1.4.1 (no agency logo)'
  : version === '1.4.0' ? 'Everyone Film Editorial 1.4.0 (no captions)'
  : version === '1.3.0' ? 'Everyone Film Editorial 1.3.0 (earlier template)'
  : version === '1.2.0' ? 'Everyone Film Editorial 1.2.0 (earlier template)' : `Everyone Casting ${version} (earlier template)`;
export const isEditorialVersion = (version: string): version is '1.2.0' | '1.3.0' | '1.4.0' | '1.4.1' | '1.4.2' | '1.4.3' | '1.4.4' | '1.4.5' => version === '1.2.0' || version === '1.3.0' || version === '1.4.0' || version === '1.4.1' || version === '1.4.2' || version === '1.4.3' || version === '1.4.4' || version === '1.4.5';
